import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { promisify } from "node:util";

const exec = promisify(execFile);

/** Heavy SDKs that must stay lazy-loaded so the standalone server boots fast and light. */
const LAZY_AT_STARTUP = ["eve/channels", "eve/ai", "ai", "@ai-sdk/typesafe-ai"];
/** OS-independent V8 heap ceiling in MB (measured ~22 MB heapTotal vs ~70 MB before lazy loading). */
const MAX_STARTUP_HEAP_TOTAL_MB = 35;

test("the standalone server boots within its memory budget without eagerly loading heavy SDKs", async () => {
  const probe = `
    import { registerHooks } from "node:module";
    const loaded = [];
    registerHooks({
      resolve(specifier, context, nextResolve) {
        loaded.push(specifier);
        return nextResolve(specifier, context);
      },
    });
    const { default: gowa } = await import("./extension/extension.ts");
    const { createApp } = await import("./server/app.ts");
    gowa({
      gowa: { url: "http://127.0.0.1:1", auth: "u:p", device: "owner", webhookSecret: "s" },
      owner: { principalId: "mcp-token" },
      timeZone: "UTC",
      dataDir: "/tmp/eve-gowa-budget-probe",
    });
    const app = createApp({ mcpToken: "a".repeat(32), events: { url: "http://127.0.0.1:1/e", secret: "b".repeat(32) } });
    const res = await app(new Request("http://localhost/health"));
    const mem = process.memoryUsage();
    console.log(JSON.stringify({
      status: res.status,
      heapUsedMB: Number((mem.heapUsed / 1_048_576).toFixed(1)),
      heapTotalMB: Number((mem.heapTotal / 1_048_576).toFixed(1)),
      loaded,
    }));
  `;
  const { stdout } = await exec(process.execPath, ["--max-old-space-size=96", "--optimize-for-size", "--input-type=module", "-e", probe], {
    cwd: process.cwd(),
  });
  const result = JSON.parse(stdout.trim()) as { status: number; heapUsedMB: number; heapTotalMB: number; loaded: string[] };
  assert.equal(result.status, 200);
  assert.ok(result.heapTotalMB < MAX_STARTUP_HEAP_TOTAL_MB, `startup heapTotal ${result.heapTotalMB} MB (heapUsed ${result.heapUsedMB} MB) exceeded budget ${MAX_STARTUP_HEAP_TOTAL_MB} MB`);
  const eager = LAZY_AT_STARTUP.filter((pkg) => result.loaded.some((spec) => spec === pkg || spec.startsWith(`${pkg}/`)));
  assert.deepEqual(eager, [], `heavy modules loaded eagerly at startup: ${eager.join(", ")}`);
});

test("deploy configs preserve memory bounds and webhook filtering", async () => {
  await exec("bash", ["-n", "deploy/run-gowa.sh"], { cwd: process.cwd() });
  const [runGowa, serverDockerfile] = await Promise.all([
    readFile("deploy/run-gowa.sh", "utf8"),
    readFile("deploy/server.Dockerfile", "utf8"),
  ]);
  for (const setting of ["WHATSAPP_WEBHOOK_ONLY_ACTIONABLE", "CHAT_STORAGE_MAX_OPEN_CONNS", "GOGC", "GOMEMLIMIT"]) {
    assert.match(runGowa, new RegExp(`\\b${setting}=`), `deploy/run-gowa.sh must set ${setting}`);
  }
  assert.match(serverDockerfile, /--max-old-space-size=\d+/, "deploy/server.Dockerfile must cap V8 old-space size");
  assert.match(serverDockerfile, /--optimize-for-size/, "deploy/server.Dockerfile must pass --optimize-for-size");
});
