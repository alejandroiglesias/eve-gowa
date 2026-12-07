import { setTimeout } from "node:timers/promises";
import { z } from "zod";
import type { Chat } from "./chat.ts";
import { knownContacts, officialWhatsAppName, resolvePersonName } from "./directory.ts";
import { readList } from "./gowa.ts";
import { localTime } from "./time.ts";

export const MAX_MESSAGES = 50;

/** GOWA writes an empty text for what a message does not have. */
const RawMessage = z.object({
  id: z.string(),
  content: z.string(),
  timestamp: z.string(),
  is_from_me: z.boolean(),
  sender_jid: z.string(),
  sender_display_name: z.string().default(""),
  media_type: z.string(),
});

export type Message = {
  readonly id: string;
  readonly from: string;
  readonly at: string;
  readonly text: string;
  readonly media_type?: string;
};

export type Filters = { readonly limit: number; readonly search?: string | undefined; readonly start_time?: string | undefined; readonly end_time?: string | undefined };

/** The model sees only these fields, and nothing of an answer with another shape. */
export async function readMessages(chat: Chat, filters: Filters): Promise<Message[]> {
  const query = Object.entries(filters).flatMap(([name, value]) => (value === undefined ? [] : [[name, String(value)]]));
  const [raw, known] = await Promise.all([
    readList(`/chat/${encodeURIComponent(chat)}/messages?${new URLSearchParams(query)}`, RawMessage),
    knownContacts(),
  ]);
  const sliced = raw.slice(0, MAX_MESSAGES);
  const official = await officialWhatsAppName(sliced.map(({ sender_jid }) => sender_jid));
  return sliced.map((message) => ({
    id: message.id,
    from: message.is_from_me ? "owner" : resolvePersonName(message.sender_jid, message.sender_display_name, known, official),
    at: localTime(message.timestamp),
    text: message.content,
    ...(message.media_type === "" ? {} : { media_type: message.media_type }),
  }));
}

const EARLIER = { messages: 10, minutes: 30, characters: 1_000, timeoutMs: 3_000 } as const;

/**
 * What was said in a chat before a message, oldest first, so that an alert can say what the message refers to. Gives
 * nothing when GOWA does not answer in time, because GOWA waits only 10 s for its webhook.
 */
export async function readEarlier(chat: Chat, id: string): Promise<Message[]> {
  const start_time = new Date(Date.now() - EARLIER.minutes * 60_000).toISOString();
  const late = setTimeout(EARLIER.timeoutMs, "late" as const);
  try {
    const messages = await Promise.race([readMessages(chat, { limit: EARLIER.messages + 1, start_time }), late]);
    if (messages === "late") {
      console.warn("[whatsapp] earlier messages took too long");
      return [];
    }
    return messages
      .filter((message) => message.id !== id)
      .slice(0, EARLIER.messages)
      .map((message) => ({ ...message, text: message.text.slice(0, EARLIER.characters) }))
      .reverse();
  } catch (error) {
    console.warn("[whatsapp] earlier messages unavailable", error instanceof Error ? error.name : "");
    return [];
  }
}
