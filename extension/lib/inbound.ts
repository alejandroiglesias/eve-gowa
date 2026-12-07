import type { Chat, GroupChat } from "./chat.ts";
import { type DirectText, type DirectVoice, type IncomingMessage, isSigned, type Mention, nameMentions, parseIncoming } from "./incoming.ts";
import { parseJson } from "./json.ts";
import type { Admission } from "./limits.ts";
import type { Message } from "./reading.ts";
import type { Relevance, Scorable } from "./triage.ts";
import { thirdPartyPrompt } from "./third-party.ts";
import { UNHEARD } from "./voice.ts";

const MAX_BODY = 256 * 1024;

type Told = { readonly relevance: Exclude<Relevance, "irrelevant"> };
/** What the model may read: no JID of the sender or of anyone mentioned. */
type Clean<T> = T extends unknown ? Omit<T, "senderJid" | "mentioned"> : never;

/** What the owner is told about. A voice carries what was heard. A mention carries the name of its group, and is not scored. */
type Judged =
  | (Clean<DirectText> & Told)
  | (Clean<DirectVoice> & Told & { readonly text: string })
  | (Clean<Mention> & { readonly relevance: "mentioned"; readonly group?: string | undefined });

/** An alert also carries what was said before it in its chat, because a message is often written in parts. */
export type Alert = Judged & { readonly earlier: readonly Message[] };

export type Inbound = {
  readonly secret: string;
  readonly hear: (voice: Clean<DirectVoice>) => Promise<string | null>;
  readonly triage: (message: Scorable) => Promise<Relevance>;
  readonly groupName: (chat: GroupChat) => Promise<string | undefined>;
  readonly senderName: (jid: string, fallback: string) => Promise<string>;
  /** The word for the owner where a mention of them stays in the text. */
  readonly ownerMention?: string;
  /** What was said in the chat before the message. It never fails. */
  readonly earlier: (chat: Chat, id: string) => Promise<readonly Message[]>;
  /** Anyone can write, and each message costs model calls. */
  readonly admit: (message: IncomingMessage) => Admission;
  /** Tells the owner that the limit was reached. */
  readonly tooMany: (sender: string) => Promise<void>;
  /** Resolves when Eve has accepted the message. */
  readonly alert: (alert: Alert) => Promise<void>;
  /** Shares the work of a message that GOWA delivers again. */
  readonly once: (messageId: string, work: () => Promise<Outcome>) => Promise<Outcome>;
};

export type Outcome = "irrelevant" | "accepted";

const reply = (status: number, outcome: string) => Response.json({ outcome }, { status });

/**
 * One GOWA webhook. Acknowledges only after Eve accepted the message, so GOWA delivers it again otherwise. GOWA waits
 * 10 s for an answer, and a voice can take longer.
 */
export async function receive(request: Request, inbound: Inbound): Promise<Response> {
  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_BODY) return reply(200, "too large"); // GOWA would deliver it again for a day.
  const raw = new TextDecoder().decode(body);
  if (!isSigned(raw, request.headers.get("x-hub-signature-256") || "", inbound.secret)) return reply(401, "unauthorized");
  const message = parseIncoming(parseJson(raw));
  if (!message) return reply(200, "ignored");
  const outcome = await inbound.once(message.id, () => tell(message, inbound));
  return reply(outcome === "accepted" ? 202 : 200, outcome);
}

async function tell(message: IncomingMessage, inbound: Inbound): Promise<Outcome> {
  const admission = inbound.admit(message);
  if (admission === "over") return "irrelevant";
  const sender = await inbound.senderName(message.senderJid, message.sender);
  if (admission === "reached") {
    await inbound.tooMany(sender);
    return "irrelevant";
  }
  const judged = await judge({ ...message, sender }, inbound);
  if (!judged) return "irrelevant";
  await inbound.alert({ ...judged, earlier: await inbound.earlier(judged.chat, judged.id) });
  return "accepted";
}

/** Mentions are always told, texts are scored, and a voice is scored by what was heard. */
async function judge(message: IncomingMessage, inbound: Inbound): Promise<Judged | null> {
  if (message.why === "mention") {
    const { senderJid: _, mentioned, ...mention } = message;
    const [text, group] = await Promise.all([nameMentions(mention.text, mentioned, inbound.senderName, inbound.ownerMention), inbound.groupName(mention.chat)]);
    return { ...mention, text, group, relevance: "mentioned" };
  }
  const { senderJid: _, ...clean } = message;
  if (clean.why === "direct") return scored(clean, inbound);
  const text = await inbound.hear(clean);
  return text === null ? { ...clean, text: UNHEARD, relevance: "unscored" } : scored({ ...clean, text }, inbound);
}

async function scored<T extends Scorable>(message: T, inbound: Inbound): Promise<(T & Told) | null> {
  const relevance = await inbound.triage(message);
  return relevance === "irrelevant" ? null : { ...message, relevance };
}

const ALERT_REQUEST =
  "A WhatsApp message arrived. Pass it on to the owner the way a friend mentions it in conversation, in one or two short sentences in the language the owner uses: " +
  "the sender's name exactly as it is here, that it came by WhatsApp or in which group, and what they need. " +
  "`earlier` holds what was said before it in the same chat, oldest first, and `owner` is the owner. Use it only to say what the message refers to.";

export const alertPrompt = (alert: Alert): string => thirdPartyPrompt(ALERT_REQUEST, alert);
