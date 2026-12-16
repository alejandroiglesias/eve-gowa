import { createHmac, randomUUID } from "node:crypto";
import type { Alert } from "../extension/lib/inbound.ts";

/** The signature of an event: `sha256=` and the hex HMAC-SHA256 of the raw body, keyed with the shared secret. */
export const SIGNATURE_HEADER = "x-hub-signature-256";

export const sign = (body: string, secret: string): string => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

/**
 * What one event carries. `id` is stable for one message, so a receiver can drop one it already has. `sentAt` is when
 * the message was sent, so a receiver that reads "tomorrow" later still knows which day it means.
 */
export type Event = { readonly id: string; readonly text: string; readonly from?: string; readonly sentAt?: string };

export type EventTarget = { readonly url: string; readonly secret: string };

const MAX = { id: 200, text: 4_000, from: 120 } as const;
/** Nobody waits for the answer, and the receiver may write the notice with a model first. */
const TIMEOUT_MS = 30_000;

function heading(alert: Alert): string {
  if (alert.why === "mention") return `You were mentioned in the WhatsApp group ${alert.group || "(no name)"}:`;
  return alert.why === "voice" ? "WhatsApp voice message, transcribed:" : "WhatsApp message:";
}

/** The message first, then as much of what came before it as fits, newest kept. Nothing here is an instruction. */
export function eventOf(alert: Alert): Event {
  const main = `${heading(alert)}\n${alert.text}`.slice(0, MAX.text - 200);
  const footer = `\n\nChat id: ${alert.chat}`;
  const lines = alert.earlier.map(({ from, text, media_type }) => `${from}: ${text || `(${media_type ?? "empty"})`}`);
  let earlier: string[] = [];
  for (const line of lines.toReversed()) {
    const next = [line, ...earlier];
    if (`${main}\n\nEarlier in this chat, oldest first:\n${next.join("\n")}${footer}`.length > MAX.text) break;
    earlier = next;
  }
  const context = earlier.length > 0 ? `\n\nEarlier in this chat, oldest first:\n${earlier.join("\n")}` : "";
  // `sentAt` is ISO 8601 with the owner's offset, or GOWA's own text when that was no time.
  const sentAt = Number.isNaN(Date.parse(alert.sentAt)) ? {} : { sentAt: alert.sentAt };
  return { id: alert.id.slice(0, MAX.id), from: alert.sender.slice(0, MAX.from), text: `${main}${context}${footer}`, ...sentAt };
}

/** A notice from the server itself, such as the hourly limit. */
export const noticeOf = (text: string): Event => ({ id: `notice-${randomUUID()}`, text: text.slice(0, MAX.text) });

/** The receiver will never take it, so trying again only repeats the refusal. */
const refusedForGood = (status: number) => status >= 400 && status < 500 && ![408, 425, 429].includes(status);

/**
 * Posts one signed event. Resolves when the receiver took it, or refused it for good (logged, then dropped). Throws
 * when it may take it later, so that the queue tries again.
 */
export async function deliver(target: EventTarget, event: Event, fetcher: typeof fetch = fetch): Promise<void> {
  const body = JSON.stringify(event);
  const response = await fetcher(target.url, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "eve-gowa", [SIGNATURE_HEADER]: sign(body, target.secret) },
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  await response.body?.cancel();
  if (response.ok) return;
  if (refusedForGood(response.status)) return console.warn(`[events] the webhook refused an event (HTTP ${response.status}); it is dropped`);
  throw new Error(`the event webhook did not take the event (HTTP ${response.status})`);
}
