// Binds a test configuration, as an agent's mount file would. The values are invented.
import type { TestContext } from "node:test";
import gowa from "../../extension/extension.ts";

const settings = {
  gowa: { url: "http://127.0.0.1:1", auth: "user:password", device: "owner", webhookSecret: "secret" },
  owner: { principalId: "telegram:777", authenticator: "telegram-webhook" },
  timeZone: "America/Argentina/Buenos_Aires",
  dataDir: "/nonexistent",
};

let current = settings;
gowa(current);

/** Mounts again with another GOWA or data folder for one test, and back afterwards. */
export function remount(t: TestContext, change: { readonly gowaUrl?: string; readonly dataDir?: string }): void {
  const before = current;
  current = {
    ...before,
    gowa: { ...before.gowa, url: change.gowaUrl ?? before.gowa.url },
    dataDir: change.dataDir ?? before.dataDir,
  };
  gowa(current);
  t.after(() => {
    current = before;
    gowa(before);
  });
}
