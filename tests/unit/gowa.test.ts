import assert from "node:assert/strict";
import { remount } from "./mount.ts";
import { test } from "node:test";
import { DirectChat } from "../../extension/lib/chat.ts";
import { config } from "../../extension/lib/config.ts";
import { interpret, readGowa, sendText } from "../../extension/lib/gowa.ts";
import { z } from "zod";
import { AUTH, serve } from "./serve.ts";

const sent = { results: { message_id: "x" } };

test("only an explicit refusal is rejected, and only a confirmed id is accepted", () => {
  assert.deepEqual(interpret(200, sent), { status: "accepted", messageId: "x" });
  for (const status of [400, 401, 403, 404, 429, 499]) assert.equal(interpret(status, sent).status, "rejected", String(status));
  for (const status of [201, 399, 408, 500, 502]) assert.equal(interpret(status, sent).status, "unknown", String(status));
  for (const body of [null, {}, { results: { message_id: "" } }]) assert.equal(interpret(200, body).status, "unknown");
});

test("a send posts the text to the device and reads the outcome", async (t) => {
  const { seen, url } = await serve(t, () => ({ body: sent }));
  remount(t, { gowaUrl: url });
  assert.deepEqual(await sendText({ to: DirectChat.parse("1@lid"), text: "hi" }), { status: "accepted", messageId: "x" });
  assert.deepEqual(seen.map((asked) => ({ ...asked, body: JSON.parse(asked.body) })), [{ method: "POST", url: "/send/message", auth: AUTH, device: "owner", body: { phone: "1@lid", message: "hi" } }]);
});

test("a refusal without JSON is still a refusal", async (t) => {
  const { url } = await serve(t, () => ({ status: 401, body: "Unauthorized" }));
  remount(t, { gowaUrl: url });
  assert.equal((await sendText({ to: DirectChat.parse("1@lid"), text: "hi" })).status, "rejected");
});

test("a send that got no answer is unknown", async () => {
  assert.deepEqual(await sendText({ to: DirectChat.parse("1@lid"), text: "hi" }), { status: "unknown" });
});

test("a read that GOWA refuses does not say which chat, because Eve logs it", async (t) => {
  const { url } = await serve(t, () => ({ status: 500, body: {} }));
  remount(t, { gowaUrl: url });
  await assert.rejects(readGowa("/chat/1%40lid/messages?search=private", z.unknown()), { message: "GOWA did not answer (HTTP 500)" });
});
