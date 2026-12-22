import { join } from "node:path";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { type AlertEnd, whatsappInbound } from "../extension/lib/inbound-handler.ts";
import { config } from "../extension/lib/config.ts";
import { sameSecret } from "../extension/lib/secret.ts";
import { deliver, type EventTarget, eventOf, noticeOf } from "./events.ts";
import type { Handler } from "./http.ts";
import { eventQueue } from "./queue.ts";
import { createWhatsAppServer } from "./tools.ts";

export const MCP_PATH = "/mcp";
/** The path deploy/run-gowa.sh points GOWA's webhook at. */
export const GOWA_WEBHOOK_PATH = "/eve/v1/whatsapp/events";

export type AppOptions = {
  readonly mcpToken: string;
  readonly events?: EventTarget | undefined;
  readonly fetcher?: typeof fetch;
};

/** The event is stored and will reach the receiver, so nothing else needs to tell the owner. */
const DELIVERED: AlertEnd = { outcome: "delivered", status: "completed", reply: "delivered" };

const background = { waitUntil: (work: Promise<unknown>) => void work.catch(() => {}) };

function bearer(header: string | null): string {
  const [scheme, token, ...rest] = (header ?? "").trim().split(/\s+/);
  return scheme?.toLowerCase() === "bearer" && token !== undefined && rest.length === 0 ? token : "";
}

/** The MCP endpoint, for a server that holds the token. */
function mcpRoute(request: Request, mcpToken: string, mcp: { fetch: Handler }): Promise<Response> | Response {
  // Server-to-server only: a browser page could otherwise borrow a token it should never hold.
  if (request.headers.has("origin")) return Response.json({ error: "Browsers may not call this server." }, { status: 403 });
  if (!sameSecret(bearer(request.headers.get("authorization")), mcpToken)) {
    return Response.json({ error: "Send Authorization: Bearer <MCP_TOKEN>." }, { status: 401, headers: { "www-authenticate": 'Bearer realm="eve-gowa"' } });
  }
  return mcp.fetch(request);
}

/** GOWA's webhook, whose important messages become events. GOWA keeps a message it may deliver again only in memory, so it is answered once the event is on disk. */
function forwardEvents(events: EventTarget, fetcher: typeof fetch) {
  const queue = eventQueue({ dir: join(config.DATA_DIR, "events"), send: (event) => deliver(events, event, fetcher) });
  void queue.start().catch((error: unknown) => console.warn("[events] stored events could not be read", error instanceof Error ? error.message : ""));
  return whatsappInbound<typeof background>({
    // The event speaks to the owner, so a mention of them that stays in the text reads "@you".
    ownerMention: "you",
    async alert(alert) {
      await queue.add(eventOf(alert));
      return async () => DELIVERED;
    },
    async tell(text) {
      await queue.add(noticeOf(text)).catch((error: unknown) => console.warn("[events] a notice was lost", error instanceof Error ? error.message : ""));
    },
  });
}

/**
 * The whole server: the WhatsApp tools over MCP for a client that holds the token, and GOWA's webhook, whose important
 * messages go to the event webhook. Reads the mount's settings, so bind them first.
 */
export function createApp(options: AppOptions): Handler {
  const mcp = createMcpHandler(() => createWhatsAppServer(options.events, options.fetcher), { onerror: (error) => console.warn("[mcp]", error.message) });
  const { events, fetcher = fetch } = options;
  const inbound = events ? forwardEvents(events, fetcher) : undefined;

  return async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === "/health") return new Response("ok");
    if (pathname === MCP_PATH) return mcpRoute(request, options.mcpToken, mcp);
    if (pathname === GOWA_WEBHOOK_PATH && request.method === "POST") {
      if (!inbound) return Response.json({ outcome: "ignored: no event webhook is set" });
      return inbound(request, background);
    }
    return Response.json({ error: "not found" }, { status: 404 });
  };
}
