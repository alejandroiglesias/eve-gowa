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

export type Filters = {
  readonly limit: number;
  readonly search?: string | undefined;
  readonly start_time?: string | undefined;
  readonly end_time?: string | undefined;
  /** Only messages the owner wrote, so their own voice can be read without other people's replies. */
  readonly from_owner?: boolean | undefined;
};

/** How many pages of raw messages `from_owner` reads to find the requested owner messages. */
const OWNER_PAGES = 5;

function publicMessage(message: z.infer<typeof RawMessage>, from: string): Message {
  return {
    id: message.id,
    from,
    at: localTime(message.timestamp),
    text: message.content,
    ...(message.media_type === "" ? {} : { media_type: message.media_type }),
  };
}

async function readRawPage(chat: Chat, filters: Filters, endTime: string | undefined, queryLimit: number): Promise<z.infer<typeof RawMessage>[]> {
  const query = Object.entries({
    limit: queryLimit,
    search: filters.search,
    start_time: filters.start_time,
    end_time: endTime,
  }).flatMap(([name, value]) => (value === undefined ? [] : [[name, String(value)]]));
  const raw = await readList(`/chat/${encodeURIComponent(chat)}/messages?${new URLSearchParams(query)}`, RawMessage);
  return raw.slice(0, MAX_MESSAGES);
}

function collectOwner(fresh: z.infer<typeof RawMessage>[], seen: Set<string>, found: z.infer<typeof RawMessage>[]) {
  for (const message of fresh) {
    seen.add(message.id);
    if (message.is_from_me) found.push(message);
  }
}

async function readOwnerMessages(chat: Chat, filters: Filters): Promise<Message[]> {
  const found: z.infer<typeof RawMessage>[] = [];
  const seen = new Set<string>();
  let cursor = filters.end_time;
  for (let page = 0; page < OWNER_PAGES && found.length < filters.limit; page++) {
    const raw = await readRawPage(chat, filters, cursor, MAX_MESSAGES);
    const fresh = raw.filter((message) => !seen.has(message.id));
    if (fresh.length === 0) break;
    collectOwner(fresh, seen, found);
    const oldest = fresh.at(-1)?.timestamp;
    if (raw.length < MAX_MESSAGES || !oldest) break;
    const next = localTime(oldest);
    if (next === cursor) break;
    cursor = next;
  }
  return found.slice(0, filters.limit).map((message) => publicMessage(message, "owner"));
}

/** The model sees only these fields, and nothing of an answer with another shape. */
export async function readMessages(chat: Chat, filters: Filters): Promise<Message[]> {
  if (filters.from_owner) return readOwnerMessages(chat, filters);
  const [raw, known] = await Promise.all([readRawPage(chat, filters, filters.end_time, filters.limit), knownContacts()]);
  const official = await officialWhatsAppName(raw.map(({ sender_jid }) => sender_jid));
  return raw.map((message) => publicMessage(message, message.is_from_me ? "owner" : resolvePersonName(message.sender_jid, message.sender_display_name, known, official)));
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
