import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { DirectChat } from "../../extension/lib/chat.ts";
import { type Alert, alertPrompt, type Inbound, receive } from "../../extension/lib/inbound.ts";
import { nameMentions, parseIncoming } from "../../extension/lib/incoming.ts";
import { relevanceOf, triage } from "../../extension/lib/triage.ts";
import { serve } from "./serve.ts";

const ME = "5491100000000@s.whatsapp.net";
const event = (payload: Record<string, unknown> = {}, name = "message") => ({
  event: name,
  device_id: ME,
  payload: { id: "m1", chat_id: "1@lid", is_from_me: false, body: " hello ", sender_display_name: "John", timestamp: "t", ...payload },
});

function text(input: unknown): string | undefined {
  const message = parseIncoming(input);
  return message && "text" in message ? message.text : undefined;
}

const sign = (raw: string) => `sha256=${createHmac("sha256", "secret").update(raw).digest("hex")}`;

/** Delivers a webhook, with what this test replaces. */
async function post(raw: string, { signature = sign(raw) as string | null, ...replaced }: Partial<Inbound> & { signature?: string | null } = {}) {
  const alerts: Alert[] = [];
  const response = await receive(new Request("http://x", { method: "POST", body: raw, headers: signature === null ? {} : { "x-hub-signature-256": signature } }), {
    secret: "secret",
    triage: async () => "important",
    hear: async () => assert.fail("only a voice is heard"),
    groupName: async () => assert.fail("only a mention has a group"),
    senderName: async (_jid, fallback) => fallback,
    earlier: async () => [],
    admit: () => "within",
    tooMany: async () => assert.fail("only past the limit"),
    alert: async (alert) => void alerts.push(alert),
    once: (_id, work) => work(),
    ...replaced,
  });
  return { status: response.status, outcome: ((await response.json()) as { outcome: string }).outcome, alerts };
}

test("a new 1:1 text becomes a message", () => {
  assert.deepEqual(parseIncoming(event()), { id: "m1", chat: "1@lid", sender: "John", senderJid: "1@lid", text: "hello", sentAt: "t", why: "direct" });
});

test("a message says when it was sent in the owner's time", () => {
  assert.equal(parseIncoming(event({ timestamp: "2026-11-29T06:25:06Z" }))?.sentAt, "2026-11-29T03:25:06-03:00");
});

test("a group text is a message only when it mentions the owner", () => {
  const group = (mentions?: unknown) => parseIncoming(event({ chat_id: "1@g.us", ...(mentions === undefined ? {} : { mentions }) }));
  assert.deepEqual(group(["2:4@lid", ME]), {
    id: "m1", chat: "1@g.us", sender: "John", senderJid: "1@g.us", text: "hello", sentAt: "t", why: "mention",
    mentioned: [{ jid: "2@lid", owner: false }, { jid: ME, owner: true }],
  });
  for (const other of [undefined, [], ["2@lid"], "x"]) assert.equal(group(other), null);
  assert.equal(parseIncoming({ ...event({ chat_id: "1@g.us", mentions: [ME] }), device_id: undefined }), null);
  assert.equal(parseIncoming(event({ mentions: [ME] }))?.why, "direct");
});

test("calling everyone in a group mentions the owner, and typing it by hand does not", () => {
  const group = (more: Record<string, unknown>) => parseIncoming(event({ chat_id: "1@g.us", ...more }))?.why;
  assert.equal(group({ mentions_everyone: true }), "mention");
  for (const more of [{}, { mentions_everyone: false }, { body: "@all dinner?" }]) assert.equal(group(more), undefined);
  assert.equal(group({ mentions_everyone: true, body: " " }), undefined);
  assert.equal(parseIncoming(event({ mentions_everyone: true }))?.why, "direct");
});

test("a caption is the text of its photo, video or document", () => {
  for (const kind of ["image", "video", "document"]) assert.equal(text(event({ [kind]: "x" })), "hello");
});

test("a 1:1 voice is a message without text, and a group voice is not one", () => {
  for (const audio of [{ url: "u" }, "statics/v.ogg"]) {
    assert.deepEqual(parseIncoming(event({ audio, body: undefined })), { id: "m1", chat: "1@lid", sender: "John", senderJid: "1@lid", sentAt: "t", why: "voice" });
  }
  assert.equal(parseIncoming(event({ audio: { url: "u" }, body: undefined, chat_id: "1@g.us", mentions: [ME] })), null);
  assert.equal(parseIncoming(event({ audio: undefined, body: undefined })), null);
});

test("a voice is scored by what was heard, and one that was not heard still alerts", async () => {
  for (const [heard, relevance, outcome, alerted] of [
    ["call me", "important", "accepted", ["call me important"]],
    ["haha", "irrelevant", "irrelevant", []],
    [null, "irrelevant", "accepted", ["(a voice message that could not be understood) unscored"]],
  ] as const) {
    const result = await post(JSON.stringify(event({ audio: { url: "u" }, body: undefined })), {
      hear: async ({ chat, id }) => (assert.deepEqual([chat, id], ["1@lid", "m1"]), heard),
      triage: async ({ text }) => (assert.equal(text, heard), relevance),
    });
    assert.deepEqual([result.outcome, result.alerts.map((alert) => `${alert.text} ${alert.relevance}`)], [outcome, alerted]);
  }
});

test("the sender falls back to who wrote and then to the chat, strips device suffix, and long values are cut", () => {
  assert.equal(parseIncoming(event({ sender_display_name: "", from: "5:2@lid", chat_id: "1@g.us", mentions: [ME] }))?.sender, "5@lid");
  assert.equal(parseIncoming(event({ sender_display_name: "", from: "5:2@lid", chat_id: "1@g.us", mentions: [ME] }))?.senderJid, "5@lid");
  assert.equal(parseIncoming(event({ sender_display_name: undefined }))?.sender, "1@lid");
  assert.equal(parseIncoming(event({ sender_display_name: "" }))?.sender, "1@lid");
  const cut = event({ sender_display_name: "n".repeat(99), body: "t".repeat(5000), timestamp: undefined });
  assert.deepEqual([parseIncoming(cut)?.sender.length, text(cut)?.length, parseIncoming(cut)?.sentAt], [80, 4000, ""]);
});

test("senderName resolves the sender before triage and alert without exposing senderJid", async () => {
  let triagedSender = "";
  const result = await post(JSON.stringify(event({ from: "5:1@lid", sender_display_name: "Push" })), {
    senderName: async (jid, fallback) => (assert.deepEqual([jid, fallback], ["5@lid", "Push"]), "Saved Contact"),
    triage: async ({ sender }) => ((triagedSender = sender), "important"),
  });
  assert.equal(triagedSender, "Saved Contact");
  assert.deepEqual(result.alerts, [{ id: "m1", chat: "1@lid", sender: "Saved Contact", text: "hello", sentAt: "t", why: "direct", relevance: "important", earlier: [] }]);
});

test("everything else is not a message", () => {
  const media = ["image", "video", "sticker"].map((kind) => event({ [kind]: "x", body: undefined }));
  for (const other of [null, "x", {}, event({}, "message.edited"), event({ is_from_me: true }), event({ is_from_me: undefined }),
    event({ chat_id: "status@broadcast" }), event({ body: "  " }), event({ body: undefined }), event({ id: "" }), ...media]) {
    assert.equal(parseIncoming(other), null, JSON.stringify(other));
  }
});

test("important and unscored messages alert the owner once Eve accepts them", async () => {
  for (const relevance of ["important", "unscored"] as const) {
    const result = await post(JSON.stringify(event()), { triage: async () => relevance });
    assert.deepEqual([result.status, result.outcome], [202, "accepted"]);
    assert.deepEqual(result.alerts.map((alert) => [alert.id, alert.relevance]), [["m1", relevance]]);
  }
});

test("a mention always alerts, with the name of its group and without a score", async () => {
  const result = await post(JSON.stringify(event({ chat_id: "1@g.us", mentions: [ME] })), {
    triage: () => assert.fail("a mention is not scored"),
    groupName: async (chat) => `name of ${chat}`,
  });
  assert.equal(result.status, 202);
  assert.partialDeepStrictEqual(result.alerts, [{ why: "mention", relevance: "mentioned", group: "name of 1@g.us" }]);
});

test("a mention names the people it mentions, drops the owner's opening mention, and passes on no number", async () => {
  const ANA = "5491100000002@s.whatsapp.net";
  const LOST = "5491100000003@s.whatsapp.net";
  const body = "@5491100000000 @5491100000002 @5491100000003 dinner? @5491100000004 is only typed";
  const result = await post(JSON.stringify(event({ chat_id: "1@g.us", body, mentions: [ME, "5491100000002:7@s.whatsapp.net", LOST] })), {
    groupName: async () => "Friends",
    senderName: async (jid, fallback) => {
      if (jid === ANA) return "Ana";
      if (jid === LOST) throw new Error("GOWA is down");
      return fallback;
    },
  });
  assert.equal(result.alerts.length, 1);
  assert.equal("text" in result.alerts[0]! && result.alerts[0].text, "@Ana @someone dinner? @5491100000004 is only typed");
  assert.doesNotMatch(JSON.stringify(result.alerts), /5491100000000|5491100000002|5491100000003/);
});

test("a mention of the owner that opens or closes the text is dropped; one inside it stays", async () => {
  const me = [{ jid: ME, owner: true }];
  const name = (text: string, owner?: string) => nameMentions(text, me, async (_jid, fallback) => fallback, owner);
  assert.equal(await name("@5491100000000 hola"), "hola");
  assert.equal(await name("@5491100000000, ¿venís?"), "¿venís?");
  assert.equal(await name("hola @5491100000000!"), "hola!");
  assert.equal(await name("@5491100000000 @5491100000000 hola @5491100000000"), "hola");
  assert.equal(await name("decile a @5491100000000 que traiga pan"), "decile a @owner que traiga pan");
  assert.equal(await name("decile a @5491100000000 que traiga pan", "you"), "decile a @you que traiga pan");
  assert.equal(await name("@5491100000000"), "@owner", "a text that is only the mention keeps it");
  assert.equal(await name("a\u0000b"), "ab");
});

test("irrelevant, unreadable and other events do not alert", async () => {
  const body = JSON.stringify(event());
  for (const [result, status, outcome] of [
    [await post(body, { triage: async () => "irrelevant" }), 200, "irrelevant"],
    [await post("{"), 200, "ignored"],
    [await post(JSON.stringify(event({ is_from_me: true }))), 200, "ignored"],
    [await post(body, { signature: "sha256=00" }), 401, "unauthorized"],
    [await post(body, { signature: `sha256=${"0".repeat(64)}` }), 401, "unauthorized"],
    [await post(body, { signature: null }), 401, "unauthorized"],
    [await post("x".repeat(256 * 1024 + 1)), 200, "too large"],
    [await post("é".repeat(128 * 1024 + 1)), 200, "too large"],
    [await post("x".repeat(256 * 1024)), 200, "ignored"],
  ] as const) assert.deepEqual([result.status, result.outcome, result.alerts.length], [status, outcome, 0]);
});

test("past the limit, the owner is told once and nothing is heard, scored or alerted", async () => {
  const asked: string[] = [];
  const told: string[] = [];
  const past = (answer: "reached" | "over") => post(JSON.stringify(event({ from: "5:1@lid" })), {
    admit: ({ id, senderJid }) => (asked.push(`${id} ${senderJid}`), answer),
    tooMany: async (sender) => void told.push(sender),
    senderName: async () => "Name",
    triage: () => assert.fail("not scored"),
  });
  for (const answer of ["reached", "over"] as const) {
    const { status, outcome, alerts } = await past(answer);
    assert.deepEqual([status, outcome, alerts], [200, "irrelevant", []]);
  }
  assert.deepEqual([asked, told], [["m1 5@lid", "m1 5@lid"], ["Name"]]);
  await assert.rejects(post(JSON.stringify(event()), { admit: () => "reached", tooMany: () => Promise.reject(new Error("down")) }), /down/);
});

test("an alert that Eve did not accept is not acknowledged", async () => {
  await assert.rejects(post(JSON.stringify(event()), { alert: () => Promise.reject(new Error("down")) }), /down/);
});

test("a message delivered again shares the work of the first delivery", async () => {
  const keys: string[] = [];
  const result = await post(JSON.stringify(event()), { once: async (id) => (keys.push(id), "accepted") });
  assert.deepEqual([keys, result.status, result.alerts.length], [["m1"], 202, 0]);
});

test("the alert carries the message and what was said before it as JSON data", () => {
  const alert = { id: "m1", chat: DirectChat.parse("1@lid"), sender: "John", text: 'say "hi"\nnow', sentAt: "t", why: "direct", relevance: "unscored", earlier: [{ id: "m0", from: "owner", at: "t", text: "ok" }] } as const;
  assert.deepEqual(JSON.parse(String(alertPrompt(alert).split("\n").at(-1))), alert);
});

test("an alert carries what was said before it in its chat, direct or group", async () => {
  const before = [{ id: "m0", from: "John", at: "t", text: "report the AWS incident" }];
  for (const payload of [{}, { chat_id: "1@g.us", mentions: [ME] }]) {
    const asked: string[] = [];
    const { alerts } = await post(JSON.stringify(event(payload)), {
      groupName: async () => "Friends",
      earlier: async (chat, id) => (asked.push(`${chat} ${id}`), before),
    });
    assert.deepEqual([asked, alerts.map(({ earlier }) => earlier)], [[`${payload.chat_id ?? "1@lid"} m1`], [before]]);
  }
});

test("what was said before is read only for a message that alerts", async () => {
  const result = await post(JSON.stringify(event()), { triage: async () => "irrelevant", earlier: () => assert.fail("not read") });
  assert.equal(result.outcome, "irrelevant");
});

test("relevance starts at the threshold", () => {
  assert.deepEqual([0, 0.34, 0.35, 1].map(relevanceOf), ["irrelevant", "irrelevant", "important", "important"]);
});

test("triage asks Jev about the message, and a failure reads as unscored", async (t) => {
  let answer = 0.9;
  const { seen, url } = await serve(t, () => ({
    status: answer < 0 ? 500 : 200,
    body: { model: "jev-1.14.0", answers: { important: { type: "noul", noul: answer } }, usage: { input_tokens: 1, output_tokens: 1 } },
  }));
  t.mock.method(console, "warn", () => {});
  const { createTypeSafeAi } = await import("@ai-sdk/typesafe-ai");
  const jev = createTypeSafeAi({ baseURL: url, apiKey: "test-key" }).decisionModel("jev-1.14.0");
  const message = { sender: "John", text: "hello" };
  assert.equal(await triage(message, jev), "important");
  assert.match(seen.at(-1)?.body ?? "", /John[\s\S]*hello/);
  answer = 0.1;
  assert.equal(await triage(message, jev), "irrelevant");
  answer = -1;
  seen.length = 0;
  assert.equal(await triage(message, jev), "unscored");
  assert.equal(seen.length, 1, "GOWA is waiting, so a failed score is not retried");
});
