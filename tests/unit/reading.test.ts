import assert from "node:assert/strict";
import { remount } from "./mount.ts";
import { test, type TestContext } from "node:test";
import { Chat } from "../../extension/lib/chat.ts";
import { config } from "../../extension/lib/config.ts";
import { type Filters, readEarlier, readMessages } from "../../extension/lib/reading.ts";
import { serve } from "./serve.ts";

const message = (more: Record<string, unknown> = {}) => ({
  id: "m1", chat_jid: "1@g.us", sender_jid: "2@lid", sender_display_name: "John", content: "hello", timestamp: "t",
  is_from_me: false, media_type: "", filename: "", url: "u", file_length: 0, created_at: "c", updated_at: "u", ...more,
});

async function gowa(t: TestContext, opts: { contacts?: unknown[]; business?: boolean } = {}) {
  let answer: unknown;
  const { seen, url } = await serve(t, (asked) => {
    if (asked.url === "/user/my/contacts/detailed") return { body: { results: { data: opts.contacts ?? [] } } };
    if (asked.url === "/app/status") return { body: { results: { is_business: opts.business ?? false } } };
    return { body: { results: { data: answer, chat_info: { jid: "x" } } } };
  });
  remount(t, { gowaUrl: url });
  return async (data: unknown, filters: Filters = { limit: 50 }) => {
    answer = data;
    const messages = await readMessages(Chat.parse("1@g.us"), filters);
    return { asked: seen.findLast((req) => req.url.startsWith("/chat/"))?.url, messages };
  };
}

test("the model reads who, when and what, and nothing else", async (t) => {
  const read = await gowa(t);
  assert.deepEqual((await read([message()])).messages, [{ id: "m1", from: "~John (2@lid)", at: "t", text: "hello" }]);
});

test("the model reads local times", async (t) => {
  const read = await gowa(t);
  assert.equal((await read([message({ timestamp: "2026-11-29T06:25:06Z" })])).messages[0]?.at, "2026-11-29T03:25:06-03:00");
});

test("the owner's messages say so, and sender names follow address-book priority", async (t) => {
  const read = await gowa(t, {
    business: true,
    contacts: [{ jid: "5491100000001@s.whatsapp.net", lid: "3@lid", full_name: "Saved Name", push_name: "Push" }],
  });
  const { messages } = await read([
    message({ is_from_me: true }),
    message({ sender_jid: "3@lid", sender_display_name: "Push" }),
    message({ sender_jid: "0@s.whatsapp.net", sender_display_name: "0" }),
    message({ sender_jid: "5491100000009@s.whatsapp.net", sender_display_name: "5491100000009" }),
    message({ sender_display_name: "" }),
    message({ sender_display_name: undefined }),
    message({ sender_display_name: "owner" }),
  ]);
  assert.deepEqual(messages.map(({ from }) => from), ["owner", "Saved Name", "WhatsApp Business", "+5491100000009", "2@lid", "2@lid", "~owner (2@lid)"]);
});

test("a message with media keeps its type, so a voice can be transcribed", async (t) => {
  const read = await gowa(t);
  assert.deepEqual((await read([message({ content: "", media_type: "audio" })])).messages, [{ id: "m1", from: "~John (2@lid)", at: "t", text: "", media_type: "audio" }]);
});

test("a reading stops at 50 messages, whatever GOWA answers", async (t) => {
  const read = await gowa(t);
  const { messages } = await read(Array.from({ length: 51 }, (_, i) => message({ id: `m${i}` })));
  assert.deepEqual([messages.length, messages.at(-1)?.id], [50, "m49"]);
});

test("an empty chat reads as no messages", async (t) => {
  const read = await gowa(t);
  for (const data of [[], null]) assert.deepEqual((await read(data)).messages, []);
});

test("an answer with another shape is an error that shows none of it", async (t) => {
  const read = await gowa(t);
  for (const data of [[message(), { secret: "hidden" }], "hidden", undefined]) {
    await assert.rejects(read(data), (error) => error instanceof Error && !error.message.includes("hidden"));
  }
});

test("the filters reach GOWA, without those left out", async (t) => {
  const read = await gowa(t);
  assert.equal((await read([], { limit: 7, search: "a&b", end_time: undefined })).asked, "/chat/1%40g.us/messages?limit=7&search=a%26b");
});

test("from_owner returns only the owner's messages and never sends the flag to GOWA", async (t) => {
  const read = await gowa(t);
  const { asked, messages } = await read([
    message({ id: "a", content: "other", is_from_me: false }),
    message({ id: "b", content: "mine", is_from_me: true }),
    message({ id: "c", content: "other again", is_from_me: false }),
  ], { limit: 2, from_owner: true });
  assert.equal(asked, "/chat/1%40g.us/messages?limit=50");
  assert.deepEqual(messages, [{ id: "b", from: "owner", at: "t", text: "mine" }]);
});

test("from_owner reads older pages until it has enough owner messages", async (t) => {
  const first = Array.from({ length: 50 }, (_, i) => message({
    id: `a${i}`,
    timestamp: i === 49 ? "2026-12-01T10:00:00Z" : "2026-12-01T12:00:00Z",
    is_from_me: i === 10,
  }));
  const second = Array.from({ length: 50 }, (_, i) => message({
    id: `b${i}`,
    timestamp: "2026-12-01T09:00:00Z",
    is_from_me: i < 2,
  }));
  const { seen, url } = await serve(t, (asked) => {
    if (asked.url === "/user/my/contacts/detailed") return { body: { results: { data: [] } } };
    const params = new URL(asked.url, "http://gowa").searchParams;
    return { body: { results: { data: params.has("end_time") ? second : first } } };
  });
  remount(t, { gowaUrl: url });
  const messages = await readMessages(Chat.parse("1@g.us"), { limit: 3, from_owner: true });
  assert.deepEqual(messages.map(({ id, from }) => [id, from]), [["a10", "owner"], ["b0", "owner"], ["b1", "owner"]]);
  const requests = seen.filter((asked) => asked.url.startsWith("/chat/"));
  assert.equal(requests.length, 2);
  assert.equal(requests[1]?.url, "/chat/1%40g.us/messages?limit=50&end_time=2026-12-01T07%3A00%3A00-03%3A00");
});

test("what was said before a message is the last 10 others of the last 30 minutes, oldest first and cut short", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-01T22:00:00Z") });
  const newestFirst = Array.from({ length: 12 }, (_, i) => message({ id: `m${i}`, content: i === 1 ? "x".repeat(1_001) : `${i}` }));
  const { seen, url } = await serve(t, (asked) => ({ body: { results: { data: asked.url.startsWith("/chat/") ? newestFirst : [] } } }));
  remount(t, { gowaUrl: url });
  const earlier = await readEarlier(Chat.parse("1@g.us"), "m0");
  assert.deepEqual(earlier.map(({ id }) => id), ["m10", "m9", "m8", "m7", "m6", "m5", "m4", "m3", "m2", "m1"]);
  assert.equal(earlier.at(-1)?.text.length, 1_000);
  assert.equal(seen.find((asked) => asked.url.startsWith("/chat/"))?.url, "/chat/1%40g.us/messages?limit=11&start_time=2026-12-01T21%3A30%3A00.000Z");
});

test("what was said before a message is nothing when GOWA fails or is slow", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { url } = await serve(t, () => ({ status: 500, body: {} }));
  remount(t, { gowaUrl: url });
  assert.deepEqual(await readEarlier(Chat.parse("1@g.us"), "m0"), []);
  t.mock.method(globalThis, "fetch", () => new Promise(() => {}));
  const started = Date.now();
  assert.deepEqual(await readEarlier(Chat.parse("1@g.us"), "m0"), []);
  assert.ok(Date.now() - started < 4_000);
});
