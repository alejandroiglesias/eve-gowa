import assert from "node:assert/strict";
import { test } from "node:test";
import { DirectChat, GroupChat } from "../../extension/lib/chat.ts";
import { plainAlert, tellIfSilent, tooManyNotice } from "../../extension/lib/fallback.ts";

const from = { id: "m1", sender: "John", text: "call me", sentAt: "t", earlier: [] };

test("a plain alert says who wrote, in which group, and what", () => {
  assert.equal(plainAlert({ ...from, chat: DirectChat.parse("1@lid"), why: "direct", relevance: "important" }), "WhatsApp (the agent could not answer)\nJohn: call me");
  assert.equal(plainAlert({ ...from, chat: GroupChat.parse("1@g.us"), why: "mention", relevance: "mentioned", group: "Friends" }), "WhatsApp (the agent could not answer)\nJohn, in Friends: call me");
  assert.equal(plainAlert({ ...from, chat: GroupChat.parse("1@g.us"), why: "mention", relevance: "mentioned" }), "WhatsApp (the agent could not answer)\nJohn, in a group: call me");
});

test("the owner is told unless the turn completed with a reply", async () => {
  let told = 0;
  const tell = async () => { told += 1; };
  await tellIfSilent(async () => ({ outcome: "handled", status: "completed", reply: "John wrote" }), tell);
  await tellIfSilent(async () => ({ outcome: "ignored", status: "completed" }), tell); // Eve has it from before.
  assert.equal(told, 0);
  for (const end of [{ status: "completed", reply: undefined }, { status: "completed", reply: "" }, ...["failed", "awaiting-input", "cancelled"].map((status) => ({ status, reply: "half" }))]) {
    told = 0;
    await tellIfSilent(async () => ({ outcome: "handled", ...end }), tell);
    assert.equal(told, 1, JSON.stringify(end));
  }
  await tellIfSilent(() => Promise.reject(new Error("lost")), tell);
  assert.equal(told, 2);
});

test("the notice of too many messages says who wrote last", () => {
  assert.match(tooManyNotice("~John (+5491100000001)"), /^Too many WhatsApp messages came in an hour, the last from ~John \(\+5491100000001\)\. .*Look in WhatsApp\.$/);
});
