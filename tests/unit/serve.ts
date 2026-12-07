import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";

export type Seen = { readonly method: string; readonly url: string; readonly auth: string; readonly device: unknown; readonly signature?: string; readonly body: string };
export type Answer = { readonly status?: number; readonly body: string | Uint8Array | object };

/** A server for one test. It keeps what it was asked, and answers nothing as 404. */
export async function serve(t: TestContext, answer: (request: Seen) => Answer | undefined) {
  const seen: Seen[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const { method = "", url = "", headers } = request;
    const asked = { method, url, auth: headers.authorization ?? "-", device: headers["x-device-id"], body, ...(headers["x-hub-signature-256"] ? { signature: String(headers["x-hub-signature-256"]) } : {}) };
    seen.push(asked);
    const { status = 200, body: content } = answer(asked) ?? { status: 404, body: "" };
    response.writeHead(status, { "content-type": "application/json" });
    response.end(typeof content === "string" || content instanceof Uint8Array ? content : JSON.stringify(content));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  return { seen, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

export const AUTH = `Basic ${btoa("user:password")}`;
