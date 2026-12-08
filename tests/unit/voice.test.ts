import assert from "node:assert/strict";
import { remount } from "./mount.ts";
import { test } from "node:test";
import { APICallError } from "ai";
import { MockTranscriptionModelV4 } from "ai/test";
import { Chat } from "../../extension/lib/chat.ts";
import { config } from "../../extension/lib/config.ts";
import { hear, whatsappVoice } from "../../extension/lib/voice.ts";
import { transcriptionModel as echo } from "../obedient-model.ts";
import { AUTH, serve } from "./serve.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

test("the default transcription model is Microsoft MAI Transcribe 2.5", () => {
  assert.equal(config.TRANSCRIPTION_MODEL, "microsoft/mai-transcribe-2.5");
});

test("a voice is heard as trimmed text", async () => {
  assert.equal(await hear(async () => bytes(" call me "), echo), "call me");
});

test("silence, a failed download and a failed model are not heard", async (t) => {
  t.mock.method(console, "warn", () => {});
  let tries = 0;
  const broken = new MockTranscriptionModelV4({ doGenerate: async () => { tries += 1; throw new APICallError({ message: "busy", url: "u", requestBodyValues: {}, statusCode: 503, isRetryable: true }); } });
  assert.equal(await hear(async () => bytes("  "), echo), null);
  assert.equal(await hear(() => Promise.reject(new Error("gone")), echo), null);
  assert.equal(await hear(async () => bytes("x"), broken), null);
  assert.equal(tries, 1, "GOWA is waiting, so a failure is not retried");
});

test("a WhatsApp voice is downloaded through GOWA, whatever host it names", async (t) => {
  const { seen, url } = await serve(t, (asked) => asked.url.startsWith("/statics/") ? { body: bytes("ogg") }
    : asked.url.startsWith("/message/a%2Fb/") ? { body: { results: { file_url: "http://elsewhere/statics/media/v%20n.ogg" } } } : undefined);
  remount(t, { gowaUrl: url });
  assert.deepEqual(await whatsappVoice(Chat.parse("1@g.us"), "a/b"), bytes("ogg"));
  assert.deepEqual(seen.map((asked) => [asked.method, asked.url, asked.auth]), [["GET", "/message/a%2Fb/download?phone=1%40g.us", AUTH], ["GET", "/statics/media/v%20n.ogg", AUTH]]);
  await assert.rejects(whatsappVoice(Chat.parse("1@g.us"), "missing"), /HTTP 404/);
});

test("a voice file that is gone is an error", async (t) => {
  const { url } = await serve(t, (asked) => asked.url.startsWith("/message/") ? { body: { results: { file_url: "http://x/statics/v.ogg" } } } : undefined);
  remount(t, { gowaUrl: url });
  await assert.rejects(whatsappVoice(Chat.parse("1@lid"), "m"), /HTTP 404/);
});
