import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { Readable } from "node:stream";

export type Handler = (request: Request) => Promise<Response>;

/** Node's request as a web Request. The body streams; nothing is read before the handler asks. */
function toRequest(incoming: IncomingMessage): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers)) {
    for (const one of [value ?? []].flat()) headers.append(name, one);
  }
  const method = incoming.method ?? "GET";
  const body = method === "GET" || method === "HEAD" ? undefined : (Readable.toWeb(incoming) as ReadableStream<Uint8Array>);
  const url = new URL(incoming.url ?? "/", `http://${incoming.headers.host ?? "localhost"}`);
  return new Request(url, { method, headers, body, duplex: "half" } as RequestInit);
}

/** Streams the answer, so a server-sent event reaches the client when it is written. */
async function send(response: Response, outgoing: ServerResponse): Promise<void> {
  outgoing.writeHead(response.status, Object.fromEntries(response.headers));
  if (response.body === null) return void outgoing.end();
  for await (const chunk of response.body) outgoing.write(chunk);
  outgoing.end();
}

/** One web handler behind node:http. A handler that throws answers 500 and logs no request content. */
export function serveHandler(handler: Handler): Server {
  return createServer((incoming, outgoing) => {
    handler(toRequest(incoming))
      .catch((error: unknown) => {
        console.error("[server] a request failed", error instanceof Error ? error.message : "");
        return Response.json({ error: "internal error" }, { status: 500 });
      })
      .then((response) => send(response, outgoing))
      .catch(() => outgoing.destroy());
  });
}
