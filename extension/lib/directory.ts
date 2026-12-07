import { join } from "node:path";
import { z } from "zod";
import { Chat, type GroupChat, isGroup } from "./chat.ts";
import { claim } from "./claim.ts";
import { config } from "./config.ts";
import { gowaHeaders, readGowa, readList } from "./gowa.ts";
import { localTime } from "./time.ts";

const LIMIT = 20;
const PROBE_TIMEOUT_MS = 10_000;

/** What GOWA writes as the time of a chat without messages. */
const NEVER = "0001-01-01T00:00:00Z";

/** WhatsApp's own account, which it shows by name. */
export const WHATSAPP_ITSELF = "0@s.whatsapp.net";
const PHONE_JID = /^(\d+)@s\.whatsapp\.net$/;

const Entry = z.object({
  jid: Chat,
  name: z.string().default(""),
  last_message_time: z.string().optional(),
  archived: z.boolean().default(false),
}).transform(({ jid, name, last_message_time, archived }) => ({
  name,
  chat: jid,
  kind: isGroup(jid) ? ("group" as const) : ("person" as const),
  ...(last_message_time === undefined || last_message_time === NEVER ? {} : { last_message_at: localTime(last_message_time) }),
  ...(archived ? { archived: true as const } : {}),
}));
type Entry = z.infer<typeof Entry>;

const Group = z.object({ JID: z.string(), Name: z.string() }).transform(({ JID, Name }) => ({ jid: JID, name: Name }));

const DetailedContact = z.object({
  jid: Chat,
  lid: Chat.optional(),
  full_name: z.string().default(""),
  first_name: z.string().default(""),
  push_name: z.string().default(""),
  business_name: z.string().default(""),
});
type DetailedContact = z.infer<typeof DetailedContact>;

const Status = z.object({ results: z.object({ is_business: z.boolean().default(false) }) });

/** Strips the device suffix (`:12`) from a JID so it matches the address book. */
export const stripDevice = (jid: string): string => jid.replace(/:\d+@/, "@");

export function formatNumber(jid: string): string {
  const phone = PHONE_JID.exec(jid)?.[1];
  return phone ? `+${phone}` : jid;
}

const isBarePhone = (jid: string, name: string) => name === "" || name === jid || jid === `${name}@s.whatsapp.net`;

type ContactRow = {
  readonly jid: string;
  readonly lid?: string | undefined;
  readonly full_name: string;
  readonly first_name: string;
  readonly push_name: string;
  readonly business_name: string;
};

/** Name priority: address book > self-chosen push name > business name. */
function rankedName(contact: ContactRow): { name: string; rank: number } | null {
  const saved = contact.full_name || contact.first_name;
  if (saved) return { name: saved, rank: SAVED };
  if (contact.push_name) return { name: contact.push_name, rank: 1 };
  if (contact.business_name) return { name: contact.business_name, rank: 0 };
  return null;
}

/** A name that a person gave themselves can be anyone's, so it is marked as WhatsApp does and says whose number it is. */
const selfChosen = (name: string, jid: string) => `~${name.replace(/\s+/g, " ").slice(0, 50)} (${formatNumber(jid)})`;

const SAVED = 2;

/** Maps every contact JID and its LID to the highest-priority name. */
export function indexContacts(rows: readonly ContactRow[]): Map<string, string> {
  const best = new Map<string, { name: string; rank: number }>();
  for (const row of rows) {
    const picked = rankedName(row);
    if (!picked) continue;
    for (const key of row.lid ? [row.jid, row.lid] : [row.jid]) {
      const current = best.get(key);
      if (!current || current.rank < picked.rank) best.set(key, picked);
    }
  }
  return new Map([...best].map(([key, { name, rank }]) => [key, rank === SAVED ? name : selfChosen(name, key)]));
}

/** Resolves a person's display name: official account > address book > self-chosen/business > formatted number. */
export function resolvePersonName(
  jid: string,
  fallback: string,
  known: ReadonlyMap<string, string>,
  official = "WhatsApp",
): string {
  const base = stripDevice(jid);
  if (base === WHATSAPP_ITSELF) return official;
  const fromBook = known.get(base);
  if (fromBook) return fromBook;
  return isBarePhone(base, fallback) ? formatNumber(base) : selfChosen(fallback, base);
}

/** Leaves out what is not a chat, such as status and channels. */
const chats = (rows: readonly unknown[]) => rows.map((row) => Entry.safeParse(row)).flatMap((entry) => (entry.success ? [entry.data] : []));

export type Found = { readonly matches: readonly Entry[]; readonly more: boolean };

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The people and groups whose name contains every word of the query. */
export function matchChats(book: readonly unknown[], query: string): Found {
  const wanted = plain(query).split(/\s+/).filter(Boolean);
  const found = wanted.length === 0 ? [] : chats(book).filter(({ name }) => wanted.every((word) => plain(name).includes(word)));
  return { matches: found.slice(0, LIMIT), more: found.length > LIMIT };
}

const groups = () => readList("/user/my/groups", Group);

const detailedContacts = () => readList("/user/my/contacts/detailed", DetailedContact);

const businessCache = new Map<string, boolean>();

/** Detects whether the linked WhatsApp account is Business; cached per GOWA URL. */
export async function officialWhatsAppName(jids: readonly string[]): Promise<string> {
  if (!jids.some((jid) => stripDevice(jid) === WHATSAPP_ITSELF)) return "WhatsApp";
  let business = businessCache.get(config.GOWA_URL);
  if (business === undefined) {
    business = await readGowa("/app/status", Status).then(({ results }) => results.is_business, () => false);
    businessCache.set(config.GOWA_URL, business);
  }
  return business ? "WhatsApp Business" : "WhatsApp";
}

/** Probes GOWA once per nameless recent phone chat so whatsmeow caches any verified business name. */
async function probeNameless(entries: readonly Entry[], known: ReadonlyMap<string, string>): Promise<boolean> {
  const candidates = entries.filter(({ chat, name, kind }) =>
    kind === "person" && chat !== WHATSAPP_ITSELF && PHONE_JID.test(chat) && !known.has(chat) && isBarePhone(chat, name));
  let refreshed = false;
  for (const { chat } of candidates) {
    if (!(await claim(join(config.DATA_DIR, "probed-profiles", `${chat}.done`)))) continue;
    const ok = await fetch(`${config.GOWA_URL}/user/info?phone=${encodeURIComponent(chat)}`, {
      headers: gowaHeaders(),
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    }).then(async (response) => {
      await response.text();
      return response.ok;
    }, () => false);
    refreshed ||= ok;
  }
  return refreshed;
}

/** Lists recent chats with preferred names, archived flags, and one-time business name lookup for nameless numbers. */
export async function recentChats(limit: number): Promise<Entry[]> {
  const [recent, book] = await Promise.all([readList(`/chats?limit=${limit}`, z.unknown()), detailedContacts()]);
  const entries = chats(recent).filter(({ last_message_at }) => last_message_at !== undefined);
  let known = indexContacts(book);
  if (await probeNameless(entries, known)) {
    known = indexContacts(await detailedContacts().catch(() => book));
  }
  const official = await officialWhatsAppName(entries.map(({ chat }) => chat));
  return entries.map((entry) => ({
    ...entry,
    name: entry.kind === "group" ? entry.name : resolvePersonName(entry.chat, entry.name, known, official),
  }));
}

/** Searches the whole address book, which stays here: the model only sees the matches. */
export async function findChats(query: string): Promise<Found> {
  const [book, joined] = await Promise.all([detailedContacts(), groups()]);
  const known = indexContacts(book);
  const coveredLids = new Set(book.flatMap(({ lid }) => (lid ? [lid] : [])));
  const people = book
    .filter(({ jid }) => !coveredLids.has(jid))
    .flatMap(({ jid }) => {
      const name = known.get(jid);
      return name ? [{ jid, name }] : [];
    });
  return matchChats([...people, ...joined], query);
}

/** Best effort: resolves a map of known contacts without failing callers. */
export const knownContacts = (): Promise<Map<string, string>> => detailedContacts().then(indexContacts, () => new Map());

/** Best effort: resolves a single sender JID for an incoming alert. */
export async function senderName(jid: string, fallback: string): Promise<string> {
  const [known, official] = await Promise.all([knownContacts(), officialWhatsAppName([jid])]);
  return resolvePersonName(jid, fallback, known, official).slice(0, 80);
}

/** Best effort: an alert does not wait for a name. */
export async function groupName(chat: GroupChat): Promise<string | undefined> {
  const joined = await groups().catch(() => []);
  return joined.find(({ jid }) => jid === chat)?.name;
}

/** Best effort: names the chat of a send. */
export async function chatName(chat: Chat): Promise<string> {
  if (!isGroup(chat)) return senderName(chat, chat);
  const name = await groupName(chat);
  return name ? `${name} (group)` : chat;
}
