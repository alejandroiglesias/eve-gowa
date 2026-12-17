import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { DirectChat } from "../../extension/lib/chat.ts";
import type { Alert } from "../../extension/lib/inbound.ts";
import { createApp, GOWA_WEBHOOK_PATH, MCP_PATH } from "../../server/app.ts";
import { deliver, eventOf, SIGNATURE_HEADER, sign } from "../../server/events.ts";
import { readSettings } from "../../server/settings.ts";
import { CHARACTER_LIMIT, fitMessages } from "../../server/tools.ts";
import { remount } from "./mount.ts";
import { serve } from "./serve.ts";

// Invented values, as everywhere in these tests.
const TOKEN = "t".repeat(40);
const HOOK_SECRET = "h".repeat(40);
const ME = "5491100000000@s.whatsapp.net";
const CHAT = "5491100000099@s.whatsapp.net";

const environment = {
  GOWA_URL: "http://gowa.internal:3000/",
  GOWA_AUTH: "user:password",
  GOWA_DEVICE: "owner",
  GOWA_WEBHOOK_SECRET: "secret",
  TIME_ZONE: "America/Argentina/Buenos_Aires",
  DATA_DIR: "/data",
  MCP_TOKEN: TOKEN,
};

test("settings come from the environment, and a problem is named without its value", () => {
  const settings = readSettings({ ...environment, EVENT_WEBHOOK_URL: "https://receiver.example/hook", EVENT_WEBHOOK_SECRET: HOOK_SECRET });
  assert.equal(settings.gowa.url, "http://gowa.internal:3000");
  assert.equal(settings.port, 3000);
  assert.deepEqual(settings.events, { url: "https://receiver.example/hook", secret: HOOK_SECRET });
  assert.equal(readSettings(environment).events, undefined);
  assert.throws(() => readSettings({ ...environment, MCP_TOKEN: "short-and-secret" }), (error: Error) =>
    error.message.includes("MCP_TOKEN: use at least 32") && !error.message.includes("short-and-secret"));
  assert.throws(() => readSettings({ ...environment, EVENT_WEBHOOK_URL: "https://receiver.example/hook" }), /together, or neither/);
  assert.throws(() => readSettings({ ...environment, GOWA_URL: undefined }), /GOWA_URL/);
});

const alert = (change: Partial<Alert> = {}): Alert => ({
  why: "direct", id: "m1", chat: DirectChat.parse(CHAT), sender: "Ana", text: "Are you coming?", sentAt: "t", relevance: "important", earlier: [],
  ...change,
} as Alert);

test("an event carries the message, what came before it, and the chat to answer in", () => {
  const event = eventOf(alert({ earlier: [{ id: "m0", from: "owner", at: "t", text: "See you at 8" }, { id: "m00", from: "Ana", at: "t", text: "", media_type: "image" }] }));
  assert.deepEqual(event, {
    id: "m1",
    from: "Ana",
    text: `WhatsApp message:\nAre you coming?\n\nEarlier in this chat, oldest first:\nowner: See you at 8\nAna: (image)\n\nChat id: ${CHAT}`,
  });
  assert.equal(eventOf(alert({ sentAt: "2026-12-16T01:34:00-03:00" })).sentAt, "2026-12-16T01:34:00-03:00", "it carries when the message was sent");
  const mention = eventOf({ ...alert(), why: "mention", relevance: "mentioned", group: "Family" } as Alert);
  assert.match(mention.text, /^You were mentioned in the WhatsApp group Family:/);
});

test("an event stays under 4,000 characters, dropping the oldest context first", () => {
  const earlier = Array.from({ length: 10 }, (_, n) => ({ id: `e${n}`, from: "Ana", at: "t", text: `${n} ${"x".repeat(900)}` }));
  const event = eventOf(alert({ text: "y".repeat(5_000), earlier }));
  assert.ok(event.text.length <= 4_000);
  assert.ok(event.text.endsWith(`Chat id: ${CHAT}`));
  const short = eventOf(alert({ earlier }));
  assert.ok(short.text.length <= 4_000);
  assert.ok(short.text.includes("9 xxx") && !short.text.includes("0 xxx"));
});

test("an event is signed, a refusal for good is dropped, and a passing failure is thrown to try again", async (t) => {
  const receiver = await serve(t, ({ url }) => ({ status: Number(url.slice(1)), body: {} }));
  const target = (status: number) => ({ url: `${receiver.url}/${status}`, secret: HOOK_SECRET });
  await deliver(target(202), { id: "m1", text: "hello" });
  await deliver(target(409), { id: "m1", text: "hello" });
  await deliver(target(400), { id: "m1", text: "hello" });
  await assert.rejects(deliver(target(500), { id: "m1", text: "hello" }), /HTTP 500/);
  await assert.rejects(deliver(target(503), { id: "m1", text: "hello" }), /HTTP 503/);
  await assert.rejects(deliver(target(429), { id: "m1", text: "hello" }), /HTTP 429/);
  assert.equal(sign('{"id":"m1","text":"hello"}', HOOK_SECRET), `sha256=${createHmac("sha256", HOOK_SECRET).update('{"id":"m1","text":"hello"}').digest("hex")}`);
});

test("a long chat is cut to the newest messages that fit, with how to read further back", () => {
  const messages = Array.from({ length: 50 }, (_, n) => ({ id: `${n}`, from: "Ana", at: `2026-12-01T10:${String(n).padStart(2, "0")}:00-03:00`, text: "z".repeat(1_000) }));
  const page = fitMessages(messages) as { messages: unknown[]; more: string };
  assert.ok(JSON.stringify(page).length <= CHARACTER_LIMIT);
  assert.ok(page.messages.length < 50);
  assert.match(page.more, /end_time 2026-12-01T10:\d\d:00-03:00/);
  assert.deepEqual(fitMessages(messages.slice(0, 2)), { messages: messages.slice(0, 2) });
});

async function connect(t: TestContext, app: (request: Request) => Promise<Response>) {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://eve-gowa.test${MCP_PATH}`), {
    requestInit: { headers: { authorization: `Bearer ${TOKEN}` } },
    fetch: (url, init) => app(new Request(url, init)),
  }));
  t.after(() => client.close());
  return client;
}

test("the MCP endpoint needs the token and refuses browsers", async () => {
  const app = createApp({ mcpToken: TOKEN });
  const call = (headers: Record<string, string>) =>
    app(new Request(`http://eve-gowa.test${MCP_PATH}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: "{}" }));
  assert.equal((await call({})).status, 401);
  assert.equal((await call({ authorization: `Bearer ${"x".repeat(40)}` })).status, 401);
  assert.equal((await call({ authorization: `Bearer ${TOKEN} extra` })).status, 401);
  assert.equal((await call({ authorization: `Bearer ${TOKEN}`, origin: "https://page.example" })).status, 403);
  assert.equal((await app(new Request("http://eve-gowa.test/health"))).status, 200);
  assert.equal((await app(new Request("http://eve-gowa.test/elsewhere"))).status, 404);
});

test("the tools are listed with hints that let a client run reads and ask before a send", async (t) => {
  const client = await connect(t, createApp({ mcpToken: TOKEN }));
  const { tools } = await client.listTools();
  const hints = Object.fromEntries(tools.map(({ name, annotations }) => [name, annotations?.readOnlyHint]));
  assert.deepEqual(hints, {
    whatsapp_find_chats: true,
    whatsapp_list_chats: true,
    whatsapp_read_messages: true,
    whatsapp_send_message: false,
    whatsapp_transcribe_voice_messages: true,
  });
  assert.ok(tools.every(({ title, description }) => title && description));
});

test("a read goes to GOWA, and a GOWA failure is an error the model can act on", async (t) => {
  const gowa = await serve(t, ({ url }) =>
    url.startsWith("/chat/") ? { body: { results: { data: [{ id: "m1", content: "hi", timestamp: "2026-12-01T13:00:00Z", is_from_me: false, sender_jid: CHAT, media_type: "" }] } } } : undefined);
  remount(t, { gowaUrl: gowa.url });
  const client = await connect(t, createApp({ mcpToken: TOKEN }));
  const read = await client.callTool({ name: "whatsapp_read_messages", arguments: { chat: CHAT, limit: 5 } });
  assert.equal(read.isError, undefined);
  assert.deepEqual((read.structuredContent as { messages: { text: string; at: string }[] }).messages.map(({ text, at }) => [text, at]), [["hi", "2026-12-01T10:00:00-03:00"]]);
  const failed = await client.callTool({ name: "whatsapp_list_chats", arguments: {} });
  assert.equal(failed.isError, true);
  assert.match(JSON.stringify(failed.content), /GOWA did not answer \(HTTP 404\)\. Check that the GOWA server runs/);
  const invalid = await client.callTool({ name: "whatsapp_read_messages", arguments: { chat: "status@broadcast" } });
  assert.equal(invalid.isError, true);
});

test("reading only the owner's messages works through the MCP tool", async (t) => {
  const messages = [
    { id: "m1", content: "other", timestamp: "2026-12-01T13:00:00Z", is_from_me: false, sender_jid: CHAT, media_type: "" },
    { id: "m2", content: "mine", timestamp: "2026-12-01T13:01:00Z", is_from_me: true, sender_jid: ME, media_type: "" },
  ];
  const gowa = await serve(t, ({ url }) => (url.startsWith("/chat/") ? { body: { results: { data: messages } } } : undefined));
  remount(t, { gowaUrl: gowa.url });
  const client = await connect(t, createApp({ mcpToken: TOKEN }));
  const read = await client.callTool({ name: "whatsapp_read_messages", arguments: { chat: CHAT, from_owner: true } });
  assert.equal(read.isError, undefined);
  assert.deepEqual((read.structuredContent as { messages: { id: string; from: string }[] }).messages.map(({ id, from }) => [id, from]), [["m2", "owner"]]);
});

test("a send goes out once, also when the client calls again", async (t) => {
  const gowa = await serve(t, ({ url }) => (url === "/send/message" ? { body: { results: { message_id: "w1" } } } : undefined));
  const dataDir = await mkdtemp(join(tmpdir(), "eve-gowa-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  remount(t, { gowaUrl: gowa.url, dataDir });
  const client = await connect(t, createApp({ mcpToken: TOKEN }));
  const send = () => client.callTool({ name: "whatsapp_send_message", arguments: { to: "+5491100000099", text: "On my way" } });
  const [first, second] = [await send(), await send()];
  assert.deepEqual(first.structuredContent, second.structuredContent);
  assert.equal((first.structuredContent as { status: string }).status, "accepted");
  assert.equal(gowa.seen.filter(({ url }) => url === "/send/message").length, 1);
  assert.deepEqual(JSON.parse(gowa.seen.find(({ url }) => url === "/send/message")?.body ?? ""), { phone: CHAT, message: "On my way" });
  const refused = await client.callTool({ name: "whatsapp_send_message", arguments: { to: "status@broadcast", text: "x" } });
  assert.equal(refused.isError, true);
});

const gowaEvent = (raw: string) =>
  new Request(`http://eve-gowa.test${GOWA_WEBHOOK_PATH}`, {
    method: "POST",
    body: raw,
    headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", "secret").update(raw).digest("hex")}` },
  });

const mention = (id: string) =>
  JSON.stringify({
    event: "message",
    device_id: ME,
    payload: { id, chat_id: "120363000000000000@g.us", is_from_me: false, body: "@5491100000000 Are you there? Bea asked @5491100000000 too", sender_display_name: "Ana", timestamp: "t", mentions: [ME] },
  });

/** A data folder of its own for one test, removed afterwards. */
async function dataDir(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "server-data-"));
  t.after(() => rm(dir, { recursive: true }));
  return dir;
}

async function until(condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let tries = 0; !(await condition()); tries += 1) {
    if (tries > 200) throw new Error("the condition never held");
    await new Promise((done) => setTimeout(done, 10));
  }
}

test("a mention from GOWA becomes a signed event at the webhook", async (t) => {
  const receiver = await serve(t, () => ({ status: 202, body: {} }));
  const gowa = await serve(t, () => undefined);
  remount(t, { gowaUrl: gowa.url, dataDir: await dataDir(t) });
  const app = createApp({ mcpToken: TOKEN, events: { url: `${receiver.url}/hook`, secret: HOOK_SECRET } });
  const response = await app(gowaEvent(mention("g1")));
  assert.equal(response.status, 202);
  await until(() => receiver.seen.length > 0);
  const [posted] = receiver.seen;
  assert.ok(posted);
  const event = JSON.parse(posted.body) as { id: string; from: string; text: string };
  assert.equal(event.id, "g1");
  assert.match(event.from, /^~Ana /);
  assert.match(event.text, /^You were mentioned in the WhatsApp group \(no name\):\nAre you there\? Bea asked @you too\n/);
  assert.equal(createHmac("sha256", HOOK_SECRET).update(posted.body).digest("hex"), posted.signature?.replace("sha256=", ""));
  assert.equal(SIGNATURE_HEADER, "x-hub-signature-256");
});

test("GOWA is answered once the event is stored, while the webhook does not take it", async (t) => {
  const receiver = await serve(t, () => ({ status: 503, body: {} }));
  const gowa = await serve(t, () => undefined);
  const data = await dataDir(t);
  remount(t, { gowaUrl: gowa.url, dataDir: data });
  const app = createApp({ mcpToken: TOKEN, events: { url: `${receiver.url}/hook`, secret: HOOK_SECRET } });
  const response = await app(gowaEvent(mention("g2")));
  assert.equal(response.status, 202);
  await until(() => receiver.seen.length > 0);
  const [stored] = await readdir(join(data, "events"));
  assert.ok(stored);
  assert.equal(JSON.parse(await readFile(join(data, "events", stored), "utf8")).event.id, "g2");
});

test("GOWA's webhook takes only POST", async () => {
  const response = await createApp({ mcpToken: TOKEN })(new Request(`http://server${GOWA_WEBHOOK_PATH}`));
  assert.equal(response.status, 404);
});

test("without an event webhook, GOWA's messages are acknowledged and not scored", async () => {
  const response = await createApp({ mcpToken: TOKEN })(gowaEvent("{}"));
  assert.equal(response.status, 200);
});

test("an attachment is fetched only from the configured receiver and sent once as multipart", async (t) => {
  const gowa = await serve(t, ({ url }) => url === "/send/image" ? { body: { results: { message_id: "img" } } }
    : url === "/send/file" ? { body: { results: { message_id: "doc" } } } : undefined);
  remount(t, { gowaUrl: gowa.url, dataDir: await dataDir(t) });
  const imageId = crypto.randomUUID();
  const documentId = crypto.randomUUID();
  const client = await connect(t, createApp({
    mcpToken: TOKEN, events: { url: "https://eva.example/eve/v1/events/hook", secret: HOOK_SECRET },
    fetcher: async (url, init) => {
      const id = String(url).split("/").pop()!;
      assert.equal(String(url), "https://eva.example/api/attachments/hook/" + id);
      assert.equal(new Headers(init?.headers).get(SIGNATURE_HEADER), sign("attachment:" + id, HOOK_SECRET));
      if (id === imageId) return new Response("photo", { headers: { "content-type": "image/jpeg", "x-file-name": "photo.jpg" } });
      if (id === documentId) return new Response("pdf", { headers: { "content-type": "application/pdf", "x-file-name": "doc.pdf" } });
      return new Response("missing", { status: 404 });
    },
  }));
  const send = (fileId: string) => client.callTool({ name: "whatsapp_send_attachment", arguments: { to: CHAT, fileId, caption: "Hola" } });
  assert.equal((await send("https://elsewhere.example")).isError, true);
  for (let i = 0; i < 2; i++) assert.deepEqual((await send(imageId)).structuredContent, { status: "accepted", messageId: "img" });
  const image = gowa.seen.filter(r => r.url === "/send/image");
  assert.equal(image.length, 1);
  assert.ok(image[0]!.body.includes(CHAT));
  assert.match(image[0]!.body, /name="image"; filename="photo.jpg"/);
  assert.match(image[0]!.body, /Hola/);
  assert.deepEqual((await send(documentId)).structuredContent, { status: "accepted", messageId: "doc" });
  const file = gowa.seen.filter(r => r.url === "/send/file");
  assert.equal(file.length, 1);
  assert.match(file[0]!.body, /name="file"; filename="doc.pdf"/);
  assert.equal((await send(crypto.randomUUID())).isError, true);
  assert.deepEqual((await send(imageId)).structuredContent, { status: "accepted", messageId: "img" }, "the recorded send is reused after a failed download");
});
