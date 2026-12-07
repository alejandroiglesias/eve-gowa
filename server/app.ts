import { createMcpHandler } from "@modelcontextprotocol/server";
import { type AlertEnd, whatsappInbound } from "../extension/lib/channel.ts";
import { sameSecret } from "../extension/lib/secret.ts";
import { deliver, type EventTarget, eventOf, noticeOf } from "./events.ts";
import type { Handler } from "./http.ts";
import { createWhatsAppServer } from "./tools.ts";

export const MCP_PATH = "/mcp";
/** The path deploy/run-gowa.sh points GOWA's webhook at. */
export const GOWA_WEBHOOK_PATH = "/eve/v1/whatsapp/events";

export type AppOptions = {
  readonly mcpToken: string;
  readonly events?: EventTarget | undefined;
  readonly fetcher?: typeof fetch;
};

/** The receiver took it, so nothing else needs to tell the owner. */
const DELIVERED: AlertEnd = { outcome: "delivered", status: "completed", reply: "delivered" };

const background = { waitUntil: (work: Promise<unknown>) => void work.catch(() => {}) };

function bearer(header: string | null): string {
  const [scheme, token, ...rest] = (header ?? "").trim().split(/\s+/);
  return scheme?.toLowerCase() === "bearer" && token !== undefined && rest.length === 0 ? token : "";
}

/**
 * The whole server: the WhatsApp tools over MCP for a client that holds the token, and GOWA's webhook, whose important
 * messages go to the event webhook. Reads the mount's settings, so bind them first.
 */
export function createApp(options: AppOptions): Handler {
  const mcp = createMcpHandler(createWhatsAppServer, { onerror: (error) => console.warn("[mcp]", error.message) });
  const { events, fetcher = fetch } = options;
  const inbound = events
    ? whatsappInbound<typeof background>({
        // The event speaks to the owner, so a mention of them that stays in the text reads "@you".
        ownerMention: "you",
        async alert(alert) {
          await deliver(events, eventOf(alert), fetcher);
          return async () => DELIVERED;
        },
        async tell(text) {
          await deliver(events, noticeOf(text), fetcher).catch((error: unknown) => console.warn("[events] a notice was lost", error instanceof Error ? error.message : ""));
        },
      })
    : undefined;

  return async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === "/health") return new Response("ok");
    if (pathname === MCP_PATH) {
      // Server-to-server only: a browser page could otherwise borrow a token it should never hold.
      if (request.headers.has("origin")) return Response.json({ error: "Browsers may not call this server." }, { status: 403 });
      if (!sameSecret(bearer(request.headers.get("authorization")), options.mcpToken)) {
        return Response.json({ error: "Send Authorization: Bearer <MCP_TOKEN>." }, { status: 401, headers: { "www-authenticate": 'Bearer realm="eve-gowa"' } });
      }
      return mcp.fetch(request);
    }
    if (pathname === GOWA_WEBHOOK_PATH && request.method === "POST") {
      if (!inbound) return Response.json({ outcome: "ignored: no event webhook is set" });
      return inbound(request, background);
    }
    return Response.json({ error: "not found" }, { status: 404 });
  };
}
