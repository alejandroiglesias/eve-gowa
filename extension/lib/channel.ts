import { defineChannel, POST, type RouteHandlerArgs } from "eve/channels";
import { type InboundOptions, whatsappInbound } from "./inbound-handler.ts";

export { alertPrompt, type Alert } from "./inbound.ts";
export { WHATSAPP_CALLER } from "./caller.ts";
export { plainAlert, tooManyNotice } from "./fallback.ts";
export { type AlertEnd, type InboundOptions, whatsappInbound } from "./inbound-handler.ts";

/**
 * For an alert, `alert` hands it to the conversation where the owner talks to the agent, for example
 * `to(telegram, { chatId }).send(alertPrompt(alert), { auth: WHATSAPP_CALLER, turnPolicy: "queue" })`.
 */
export type WhatsAppChannelOptions = InboundOptions<RouteHandlerArgs> & {
  /** Defaults to GOWA's webhook path in eve's namespace. */
  readonly path?: string;
};

/** GOWA's webhook as an eve channel, where an important message becomes an alert that the agent's own channel delivers. */
export function whatsappChannel(options: WhatsAppChannelOptions) {
  const inbound = whatsappInbound<RouteHandlerArgs>(options);
  return defineChannel({ routes: [POST(options.path ?? "/eve/v1/whatsapp/events", inbound)] });
}
