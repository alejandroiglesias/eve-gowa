import { defineChannel, POST, type RouteHandlerArgs } from "eve/channels";
import { config } from "./config.ts";
import { groupName, senderName } from "./directory.ts";
import { tellIfSilent, tooManyNotice, plainAlert } from "./fallback.ts";
import { type Alert, type Outcome, receive } from "./inbound.ts";
import { atMost, hourlyLimit } from "./limits.ts";
import { sharedWork } from "./once.ts";
import { readEarlier } from "./reading.ts";
import { triage } from "./triage.ts";
import { hear, whatsappVoice } from "./voice.ts";

export { alertPrompt, type Alert } from "./inbound.ts";
export { WHATSAPP_CALLER } from "./caller.ts";
export { plainAlert, tooManyNotice } from "./fallback.ts";

/** How a turn that an alert started ended, as eve reports it. */
export type AlertEnd = { readonly outcome: string; readonly status: string; readonly reply?: string | undefined };

export type WhatsAppChannelOptions = {
  /**
   * Hands an alert to the conversation where the owner talks to the agent, for example
   * `to(telegram, { chatId }).send(alertPrompt(alert), { auth: WHATSAPP_CALLER, turnPolicy: "queue" })`.
   * Resolves once eve accepted it, with how the turn ended; GOWA delivers the message again otherwise.
   */
  readonly alert: (alert: Alert, route: RouteHandlerArgs) => Promise<() => Promise<AlertEnd>>;
  /** Tells the owner a plain text without the model: the hourly limit, or an alert the model did not write. */
  readonly tell: (text: string, route: RouteHandlerArgs) => Promise<void>;
  /** Defaults to GOWA's webhook path in eve's namespace. */
  readonly path?: string;
  /** Messages heard from one person, and from everyone, per hour. */
  readonly perHour?: { readonly fromOne: number; readonly fromAll: number };
};

/**
 * GOWA's webhook as an eve channel. Each new message from someone else is scored by Jev in code, never at the
 * model's choice; an important one becomes an alert that the agent's own channel delivers. The owner's
 * settings come from the extension's mount.
 */
export function whatsappChannel(options: WhatsAppChannelOptions) {
  const once = sharedWork<Outcome>(1_000);
  const fromOne = hourlyLimit(options.perHour?.fromOne ?? 60);
  const fromAll = hourlyLimit(options.perHour?.fromAll ?? 300);
  const voices = atMost(3);
  return defineChannel({
    routes: [
      POST(options.path ?? "/eve/v1/whatsapp/events", (request, route) =>
        receive(request, {
          secret: config.GOWA_WEBHOOK_SECRET,
          hear: ({ chat, id }) => voices(() => hear(() => whatsappVoice(chat, id))),
          triage,
          groupName,
          senderName,
          earlier: readEarlier,
          once,
          admit({ senderJid, id }) {
            const admission = fromOne(senderJid, id);
            return admission === "within" ? fromAll("", id) : admission;
          },
          tooMany: (sender) => options.tell(tooManyNotice(sender), route),
          async alert(alert) {
            const ended = await options.alert(alert, route);
            route.waitUntil(tellIfSilent(ended, () => options.tell(plainAlert(alert), route)));
          },
        })),
    ],
  });
}
