import assert from "node:assert/strict";
import { test } from "node:test";
import { createTypeSafeAi } from "@ai-sdk/typesafe-ai";
import { isAsked, isUnseen, remember, sendIfAsked, shown, spoken, wasAsked, type LedgerEntry, type Verdict } from "../../extension/lib/asked.ts";
import { FORWARD_CALLER, WHATSAPP_CALLER } from "../../extension/lib/caller.ts";
import { Recipient } from "../../extension/lib/chat.ts";
import { alertPrompt } from "../../extension/lib/inbound.ts";
import type { Delivery } from "../../extension/lib/outbox.ts";
import { serve } from "./serve.ts";

const ME = { principalId: "telegram:777", authenticator: "telegram-webhook" };
const OWNER = { authenticator: "telegram-webhook", principalId: "telegram:777", principalType: "user" };
const alert = { id: "m", sender: "~Laura (+5491100000001)", sentAt: "t", text: "SECRET order", earlier: [] } as const;
const direct = alertPrompt({ ...alert, chat: Recipient.parse("5491100000001@s.whatsapp.net") as never, why: "direct", relevance: "important" });
const mention = (group?: string) => alertPrompt({ ...alert, chat: "8@g.us" as never, why: "mention", group, relevance: "mentioned" });

test("what the owner writes is kept, up to a length", () => {
  assert.deepEqual(spoken(OWNER, "tell Ana yes", ME), { owner: "tell Ana yes" });
  assert.deepEqual(spoken(OWNER, "x".repeat(2_001), ME), { owner: "x".repeat(2_000) });
});

test("of an alert only who wrote is kept, never what they wrote", () => {
  assert.deepEqual(spoken(WHATSAPP_CALLER, direct, ME), { alertFrom: "~Laura (+5491100000001)", chat: "5491100000001@s.whatsapp.net" });
  assert.deepEqual(spoken(WHATSAPP_CALLER, mention("Friends"), ME), { alertFrom: "~Laura (+5491100000001), in the group Friends", chat: "8@g.us" });
  assert.deepEqual(spoken(WHATSAPP_CALLER, mention(), ME), { alertFrom: "~Laura (+5491100000001), in a group", chat: "8@g.us" });
  assert.deepEqual(spoken(WHATSAPP_CALLER, mention("g".repeat(81)), ME), { alertFrom: `~Laura (+5491100000001), in the group ${"g".repeat(80)}`, chat: "8@g.us" });
});

test("nobody else speaks for the owner", () => {
  for (const [caller, text] of [
    [FORWARD_CALLER, "send it"],
    [{ ...OWNER, principalId: "telegram:778" }, "send it"],
    [{ ...OWNER, authenticator: "whatsapp-event" }, "send it"],
    [{ ...WHATSAPP_CALLER, authenticator: "other" }, direct],
    [null, "send it"],
    [WHATSAPP_CALLER, "no data"],
    [WHATSAPP_CALLER, '{"other":1}'],
    [OWNER, ""],
  ] as const) assert.equal(spoken(caller, text, ME), null);
});

test("the last 200 are remembered, so an alert can still be answered later", () => {
  const all = Array.from({ length: 201 }, (_, i): LedgerEntry => ({ owner: String(i) }));
  assert.deepEqual(all.reduce<readonly LedgerEntry[]>((kept, next) => remember(kept, next), []), all.slice(1));
  assert.deepEqual(remember([], null), []);
});

test("of a reply only its numbers are kept", () => {
  assert.deepEqual(shown(OWNER, "~Laura (+54 9 11 0000-0055) at 10:30, or 549 (11) 00000011, not 1234567", ME), { shown: "5491100000055 5491100000011" });
  assert.deepEqual(shown(OWNER, "only 0000-0055, not 1 2 3 4 5 6", ME), { shown: "00000055" });
  assert.equal(shown(OWNER, "nothing at 10:30", ME), null);
  assert.equal(shown(WHATSAPP_CALLER, "+5491100000055", ME), null, "an alert is not an answer to the owner");
});

test("a stranger's number must be in what the owner wrote or saw", () => {
  const to = Recipient.parse("+5491100000055");
  const unseen = (name: string, ...conversation: LedgerEntry[]) => isUnseen(conversation, to, name);
  assert.equal(unseen("Saved Name"), false);
  assert.equal(unseen("3D Prints 5491100000055"), false);
  for (const stranger of ["~Luis (+5491100000055)", "+5491100000055", "5491100000055@lid"]) {
    assert.equal(unseen(stranger, { owner: "tell Luis" }, { alertFrom: "~Ana (+5491100000000)", chat: "5491100000000@s.whatsapp.net" }, { shown: "5491100000000" }), true, stranger);
    assert.equal(unseen(stranger, { owner: "tell 99900055 that I am late" }), true, "the same end is another number");
    assert.equal(unseen(stranger, { owner: "tell 11 0000-0055 that I am late" }), false, stranger);
    assert.equal(unseen(stranger, { alertFrom: "~Luis (+5491100000055)", chat: "1@lid" }), false, stranger);
    assert.equal(unseen(stranger, { alertFrom: "~Luis", chat: "5491100000055@lid" }), false, "the chat of an alert can be answered");
    assert.equal(unseen(stranger, { shown: "5491100000000 5491100000055" }), false, stranger);
  }
  assert.equal(isUnseen([], Recipient.parse("8@g.us"), "8@g.us"), false, "a group is not a stranger");
});

test("a send needs the owner to have asked for it, for this recipient, and for nothing more", () => {
  const good = { asked: 0.5, recipient: 0.25, beyond: 0.39 };
  assert.equal(isAsked(good), true);
  assert.equal(isAsked({ ...good, asked: 0.49 }), false);
  assert.equal(isAsked({ ...good, recipient: 0.24 }), false);
  assert.equal(isAsked({ ...good, beyond: 0.4 }), false);
});

test("Jev sees the owner's words and the send, and a failure is not a yes", async (t) => {
  let status = 200;
  let asked = 0.9;
  const { seen, url } = await serve(t, () => ({
    status,
    body: {
      model: "jev-1.14.0",
      answers: { asked: { type: "noul", noul: asked }, recipient: { type: "noul", noul: 0.9 }, beyond: { type: "noul", noul: 0.1 } },
      usage: { input_tokens: 1, output_tokens: 1 },
    },
  }));
  const warn = t.mock.method(console, "warn", () => {});
  const jev = createTypeSafeAi({ baseURL: url, apiKey: "k" }).decisionModel("jev-1.14.0");
  const run = (to = "John", chat = Recipient.parse("+5491100000055")) => wasAsked([{ alertFrom: "John", chat: "5491100000055@s.whatsapp.net" }, { shown: "5491100000000" }, { owner: "tell them yes" }], { chat, to, text: "Yes!" }, jev);
  assert.equal(await run(), "asked");
  assert.deepEqual(JSON.parse(seen[0]?.body ?? "").state, {
    conversation: [{ from: "assistant", text: "You have a new message from John." }, { from: "owner", text: "tell them yes" }],
    proposedSend: { to: "John", text: "Yes!" },
  });
  seen.length = 0;
  assert.equal(await run("~John (+5491100000055)", Recipient.parse("+5491100000099")), "unseen");
  assert.equal(seen.length, 0, "Jev cannot know whose number it is");
  seen.length = 0;
  const long = [{ alertFrom: "~Carla", chat: "5491100000055@s.whatsapp.net" }, ...Array.from({ length: 21 }, (_, i): LedgerEntry => ({ owner: `words ${i}` }))];
  assert.equal(await wasAsked(long, { chat: Recipient.parse("+5491100000055"), to: "~Carla (+5491100000055)", text: "Yes!" }, jev), "asked");
  assert.deepEqual(JSON.parse(seen[0]?.body ?? "").state.conversation.map(({ text }: { text: string }) => text), Array.from({ length: 20 }, (_, i) => `words ${i + 1}`), "Jev sees the last 20");
  asked = 0.1;
  assert.equal(await run(), "not asked");
  assert.equal(warn.mock.callCount(), 0);
  status = 500;
  seen.length = 0;
  assert.equal(await run(), "unknown");
  assert.equal(seen.length, 2, "tried again once");
  assert.equal(warn.mock.calls[0]?.arguments[0], "[send] the check is unavailable");
  assert.ok(!JSON.stringify(warn.mock.calls.map((call) => call.arguments)).includes("tell them yes"));
});

test("only a send that the owner asked for leaves", async () => {
  const accepted: Delivery = { status: "accepted", messageId: "a" };
  const sending = (verdict: Verdict) => sendIfAsked(async () => verdict, async () => accepted);
  assert.deepEqual(await sending("asked"), accepted);
  let sent = 0;
  const refused = async (verdict: Verdict) => {
    const delivery = await sendIfAsked(async () => verdict, async () => ((sent += 1), accepted));
    return delivery.status === "rejected" ? delivery.reason : "";
  };
  assert.match(await refused("not asked"), /^Not sent: the owner's own messages do not clearly ask for this\./);
  assert.match(await refused("unseen"), /^Not sent: the owner has not seen this number\./);
  assert.match(await refused("unknown"), /^Not sent: the check of what the owner asked for is unavailable\./);
  assert.equal(sent, 0);
});
