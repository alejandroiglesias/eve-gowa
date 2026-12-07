import { createHmac } from "node:crypto";
import { z } from "zod";
import { Chat, type DirectChat, type GroupChat, isGroup } from "./chat.ts";
import { stripDevice } from "./directory.ts";
import { sameSecret } from "./secret.ts";
import { localTime } from "./time.ts";

/** GOWA's webhook, narrowed to the events this agent reads: a new text or voice from someone else. */
const MessageEvent = z.object({
  event: z.literal("message"),
  /** The owner's own JID, the one a mention carries. */
  device_id: z.string().optional(),
  payload: z.object({
    id: z.string().min(1),
    chat_id: Chat,
    is_from_me: z.literal(false),
    /** The text, or the caption of a photo, video or document. */
    body: z.string().trim().transform((text) => text.slice(0, 4_000)).default(""),
    audio: z.unknown().optional(),
    mentions: z.array(z.string()).default([]),
    /** Added to GOWA by patches/gowa-mentions-everyone.patch. */
    mentions_everyone: z.boolean().default(false),
    /** Who wrote. In a group it is not the chat. */
    from: z.string().optional(),
    sender_display_name: z.string().optional(),
    timestamp: z.string().default(""),
  }),
});

type From = { readonly id: string; readonly sender: string; readonly senderJid: string; readonly sentAt: string };
export type DirectText = From & { readonly why: "direct"; readonly chat: DirectChat; readonly text: string };
export type DirectVoice = From & { readonly why: "voice"; readonly chat: DirectChat };
export type Mention = From & { readonly why: "mention"; readonly chat: GroupChat; readonly text: string };
export type IncomingMessage = DirectText | DirectVoice | Mention;

type GroupPayload = { readonly body: string; readonly mentions: readonly string[]; readonly mentions_everyone: boolean };

/** Whether a group text mentions the owner, by name or with everyone else. */
function mentionsOwner(me: string | undefined, { body, mentions, mentions_everyone }: GroupPayload): boolean {
  return body !== "" && (mentions_everyone || mentions.some((jid) => jid === me));
}

export function parseIncoming(event: unknown): IncomingMessage | null {
  const parsed = MessageEvent.safeParse(event);
  if (!parsed.success) return null;
  const { device_id: me, payload } = parsed.data;
  const senderJid = stripDevice(payload.from || payload.chat_id);
  const sender = (payload.sender_display_name || senderJid).slice(0, 80);
  const from = { id: payload.id, sender, senderJid, sentAt: localTime(payload.timestamp) };
  const chat = payload.chat_id;
  if (!isGroup(chat)) return directMessage({ ...from, chat }, payload);
  return mentionsOwner(me, payload) ? { ...from, chat, text: payload.body, why: "mention" } : null;
}

function directMessage(from: From & { readonly chat: DirectChat }, { body, audio }: { body: string; audio?: unknown }): DirectText | DirectVoice | null {
  if (body !== "") return { ...from, text: body, why: "direct" };
  return audio === undefined ? null : { ...from, why: "voice" };
}

/** GOWA signs the raw body: `X-Hub-Signature-256: sha256=<hex>`. */
export function isSigned(raw: string, signature: string, secret: string): boolean {
  return sameSecret(signature, `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`);
}
