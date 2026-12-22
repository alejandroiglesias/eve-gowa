import { config } from "./config.ts";
import { groupName, senderName } from "./directory.ts";
import { plainAlert, tellIfSilent, tooManyNotice } from "./fallback.ts";
import { type Alert, type Outcome, receive } from "./inbound.ts";
import { atMost, hourlyLimit } from "./limits.ts";
import { sharedWork } from "./once.ts";
import { readEarlier } from "./reading.ts";
import { triage } from "./triage.ts";
import { hear, whatsappVoice } from "./voice.ts";

/** How a turn that an alert started ended, as eve reports it. */
export type AlertEnd = { readonly outcome: string; readonly status: string; readonly reply?: string | undefined };

export type InboundOptions<Context> = {
  /** Hands an alert on. Resolves once it was accepted, with how it ended; GOWA delivers the message again otherwise. */
  readonly alert: (alert: Alert, context: Context) => Promise<() => Promise<AlertEnd>>;
  /** Tells the owner a plain text without the model: the hourly limit, or an alert that nobody told. */
  readonly tell: (text: string, context: Context) => Promise<void>;
  /** Messages heard from one person, and from everyone, per hour. */
  readonly perHour?: { readonly fromOne: number; readonly fromAll: number };
  /** The word for the owner where a mention of them stays in the text. Defaults to `owner`, the word the alert uses. */
  readonly ownerMention?: string;
};

/** Work that may finish after the answer to GOWA. */
type Background = { readonly waitUntil: (work: Promise<unknown>) => void };

/**
 * GOWA's webhook as a plain request handler. Each new message from someone else is scored by Jev in code, never at
 * the model's choice; an important one becomes an alert. The owner's settings come from the extension's mount.
 */
export function whatsappInbound<Context extends Background>(options: InboundOptions<Context>) {
  const once = sharedWork<Outcome>(1_000);
  const fromOne = hourlyLimit(options.perHour?.fromOne ?? 60);
  const fromAll = hourlyLimit(options.perHour?.fromAll ?? 300);
  const voices = atMost(3);
  return (request: Request, context: Context): Promise<Response> =>
    receive(request, {
      secret: config.GOWA_WEBHOOK_SECRET,
      hear: ({ chat, id }) => voices(() => hear(() => whatsappVoice(chat, id))),
      triage,
      groupName,
      senderName,
      earlier: readEarlier,
      ownerMention: options.ownerMention,
      once,
      admit({ senderJid, id }) {
        const admission = fromOne(senderJid, id);
        return admission === "within" ? fromAll("", id) : admission;
      },
      tooMany: (sender) => options.tell(tooManyNotice(sender), context),
      async alert(alert) {
        const ended = await options.alert(alert, context);
        context.waitUntil(tellIfSilent(ended, () => options.tell(plainAlert(alert), context)));
      },
    });
}
