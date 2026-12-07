import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { remount } from "./mount.ts";
import { test } from "node:test";
import { GroupChat, Recipient } from "../../extension/lib/chat.ts";
import { config } from "../../extension/lib/config.ts";
import {
  chatName,
  findChats,
  formatNumber,
  groupName,
  indexContacts,
  matchChats,
  recentChats,
  resolvePersonName,
  senderName,
  stripDevice,
} from "../../extension/lib/directory.ts";
import { AUTH, serve } from "./serve.ts";

const person = (name: string, jid = "1@lid") => ({ jid, name });
const detailed = (jid: string, fields: Record<string, string> = {}) => ({ jid, ...fields });
const names = (book: readonly unknown[], query: string) => matchChats(book, query).matches.map((match) => match.name);

test("a search returns the chats whose name has every word, whatever the case, accents or order", () => {
  const book = [person("John Smith"), person("John Doe"), person("José Pérez"), person("Johnny")];
  assert.deepEqual(names(book, "john"), ["John Smith", "John Doe", "Johnny"]);
  assert.deepEqual(names(book, "SMITH  john"), ["John Smith"]);
  assert.deepEqual(names(book, "jose perez"), ["José Pérez"]);
  assert.deepEqual(names(book, "Pérez"), ["José Pérez"]);
  assert.deepEqual(names(book, "mary"), []);
});

test("a match says whether it is a person or a group; nameless and other entries are left out", () => {
  const book = [person("John", "5491100000001@s.whatsapp.net"), person("John team", "1@g.us"), person("John list", "1@broadcast"), { jid: "2@lid" }, person(""), null];
  assert.deepEqual(matchChats(book, "john"), { more: false, matches: [
    { name: "John", chat: "5491100000001@s.whatsapp.net", kind: "person" },
    { name: "John team", chat: "1@g.us", kind: "group" },
  ] });
});

test("a blank search returns nothing, and a wide one is cut", () => {
  const book = Array.from({ length: 21 }, (_, i) => person(`John ${i}`));
  assert.deepEqual(matchChats(book, "  "), { matches: [], more: false });
  assert.deepEqual([matchChats(book, "john").matches.length, matchChats(book, "john").more], [20, true]);
  assert.deepEqual([matchChats(book.slice(1), "john").matches.length, matchChats(book.slice(1), "john").more], [20, false]);
});

test("contact name priority prefers address book over push name, business name and formatted number", () => {
  const known = indexContacts([
    { jid: "10@lid", full_name: "", first_name: "", push_name: "Sandra Push", business_name: "" },
    { jid: "5491100000012@s.whatsapp.net", lid: "10@lid", full_name: "Sandra Saved", first_name: "Sandra", push_name: "Sandra Push", business_name: "Sandra Biz" },
    { jid: "5491100000001@s.whatsapp.net", full_name: "", first_name: "First Only", push_name: "Push", business_name: "Biz" },
    { jid: "5491100000002@s.whatsapp.net", full_name: "", first_name: "", push_name: "", business_name: "Biz" },
    { jid: "5491100000002@s.whatsapp.net", full_name: "", first_name: "", push_name: "Push Only", business_name: "" },
    { jid: "5491100000003@s.whatsapp.net", full_name: "", first_name: "", push_name: "", business_name: "Biz Only" },
    { jid: "5491100000003@s.whatsapp.net", full_name: "", first_name: "", push_name: "", business_name: "Second Biz" },
    { jid: "5491100000004@s.whatsapp.net", full_name: "", first_name: "", push_name: "", business_name: "" },
  ]);
  assert.equal(resolvePersonName("5491100000012:12@s.whatsapp.net", "Sandra Push", known), "Sandra Saved");
  assert.equal(resolvePersonName("10@lid", "Sandra Push", known), "Sandra Saved");
  assert.equal(resolvePersonName("5491100000001@s.whatsapp.net", "", known), "First Only");
  assert.equal(resolvePersonName("5491100000002@s.whatsapp.net", "", known), "~Push Only (+5491100000002)");
  assert.equal(resolvePersonName("5491100000003@s.whatsapp.net", "5491100000003", known), "~Biz Only (+5491100000003)");
  assert.equal(resolvePersonName("5491100000004@s.whatsapp.net", "5491100000004", known), "+5491100000004");
  assert.equal(resolvePersonName("5491100000005@s.whatsapp.net", "5491100000005@s.whatsapp.net", known), "+5491100000005");
  assert.equal(resolvePersonName("5491100000005@s.whatsapp.net", "Live Push", known), "~Live Push (+5491100000005)");
  assert.equal(resolvePersonName("99@lid", "", known), "99@lid");
  assert.equal(resolvePersonName("0@s.whatsapp.net", "0", known, "WhatsApp Business"), "WhatsApp Business");
  assert.equal(resolvePersonName("0@s.whatsapp.net", "0", known), "WhatsApp");
  assert.equal(stripDevice("5491100000001:4@s.whatsapp.net"), "5491100000001@s.whatsapp.net");
  assert.equal(formatNumber("5491100000001@s.whatsapp.net"), "+5491100000001");
  assert.equal(formatNumber("99@lid"), "99@lid");
});

test("a name that a person gave themselves says so, with their number, and cannot pass for another", () => {
  const known = indexContacts([
    { jid: "5491100000001@s.whatsapp.net", full_name: "Mary", first_name: "", push_name: "", business_name: "" },
    { jid: "5491100000009@s.whatsapp.net", full_name: "", first_name: "", push_name: "Mary", business_name: "" },
  ]);
  const name = (jid: string, fallback = "") => resolvePersonName(jid, fallback, known);
  assert.equal(name("5491100000001@s.whatsapp.net"), "Mary");
  assert.equal(name("5491100000009@s.whatsapp.net"), "~Mary (+5491100000009)");
  assert.equal(name("5491100000008@s.whatsapp.net", "owner"), "~owner (+5491100000008)");
  assert.equal(name("5491100000008:2@s.whatsapp.net", "a\n b\u2028c"), "~a b c (+5491100000008)");
  assert.equal(name("5491100000008@s.whatsapp.net", "x".repeat(99)), `~${"x".repeat(50)} (+5491100000008)`);
});

test("the directory is GOWA's detailed contacts and groups, deduplicating covered LIDs", async (t) => {
  let status = 200;
  const answers: Record<string, object> = {
    "/user/my/contacts/detailed": {
      results: {
        data: [
          detailed("5491100000001@s.whatsapp.net", { lid: "1@lid", full_name: "Mary Saved", push_name: "Mary Push" }),
          detailed("1@lid", { push_name: "Mary Push" }),
          detailed("2@lid", { business_name: "Mary Shop" }),
          detailed("3@lid", {}),
        ],
      },
    },
    "/user/my/groups": { results: { data: [{ JID: "7@g.us", Name: "Mary's party" }, { JID: "8@g.us", Name: "Work" }] } },
  };
  const { seen, url } = await serve(t, (asked) => ({ status, body: answers[asked.url] ?? {} }));
  remount(t, { gowaUrl: url });
  assert.deepEqual((await findChats("mary")).matches, [
    { name: "Mary Saved", chat: "5491100000001@s.whatsapp.net", kind: "person" },
    { name: "~Mary Shop (2@lid)", chat: "2@lid", kind: "person" },
    { name: "Mary's party", chat: "7@g.us", kind: "group" },
  ]);
  assert.deepEqual(seen.map((asked) => [asked.url, asked.auth, asked.device]).sort(), [["/user/my/contacts/detailed", AUTH, "owner"], ["/user/my/groups", AUTH, "owner"]]);
  assert.equal(await groupName(GroupChat.parse("8@g.us")), "Work");
  assert.equal(await groupName(GroupChat.parse("9@g.us")), undefined);
  answers["/user/my/contacts/detailed"] = answers["/user/my/groups"] = { results: { data: null } };
  assert.deepEqual(await findChats("mary"), { matches: [], more: false });
  answers["/user/my/groups"] = {};
  await assert.rejects(findChats("mary"));
  assert.equal(await groupName(GroupChat.parse("8@g.us")), undefined, "an alert does not wait for a name");
  status = 500;
  await assert.rejects(findChats("mary"), /HTTP 500/);
});

test("recent chats carry preferred names, archived flags, WhatsApp Business label, and probe nameless numbers once", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "eve-dir-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  remount(t, { dataDir: dir });

  const book = [detailed("5491100000001@s.whatsapp.net", { full_name: "John Smith", push_name: "Johnny" })];
  const chat = (jid: string, name: string, more: Record<string, unknown> = {}) => ({ jid, name, last_message_time: "2026-11-29T06:25:06Z", ...more });
  let probes = 0;
  const { seen, url } = await serve(t, (asked) => {
    if (asked.url === "/app/status") return { body: { results: { is_business: true } } };
    if (asked.url === "/user/my/contacts/detailed") return { body: { results: { data: book } } };
    if (asked.url.startsWith("/user/info?phone=")) {
      probes += 1;
      if (asked.url.includes("5491100000002")) {
        book.push(detailed("5491100000002@s.whatsapp.net", { business_name: "Acme Billing" }));
        return { body: { code: "SUCCESS" } };
      }
      return { status: 400, body: { code: "ERR" } };
    }
    return {
      body: {
        results: {
          data: [
            chat("5491100000001@s.whatsapp.net", "what John calls himself", { archived: true }),
            chat("8@g.us", "Work"),
            chat("5491100000002@s.whatsapp.net", "5491100000002"),
            chat("5491100000003@s.whatsapp.net", "5491100000003"),
            chat("0@s.whatsapp.net", "0", { archived: true }),
            chat("7@lid", ""),
            chat("status@broadcast", "Status"),
            chat("9@lid", "Never", { last_message_time: "0001-01-01T00:00:00Z" }),
          ],
        },
      },
    };
  });
  remount(t, { gowaUrl: url });

  const last_message_at = "2026-11-29T03:25:06-03:00";
  const expected = [
    { name: "John Smith", chat: "5491100000001@s.whatsapp.net", kind: "person", last_message_at, archived: true },
    { name: "Work", chat: "8@g.us", kind: "group", last_message_at },
    { name: "~Acme Billing (+5491100000002)", chat: "5491100000002@s.whatsapp.net", kind: "person", last_message_at },
    { name: "+5491100000003", chat: "5491100000003@s.whatsapp.net", kind: "person", last_message_at },
    { name: "WhatsApp Business", chat: "0@s.whatsapp.net", kind: "person", last_message_at, archived: true },
    { name: "7@lid", chat: "7@lid", kind: "person", last_message_at },
  ];
  assert.deepEqual(await recentChats(7), expected);
  assert.equal(probes, 2);

  seen.length = 0;
  assert.deepEqual(await recentChats(7), expected);
  assert.equal(probes, 2, "already probed numbers are not queried again");
  assert.deepEqual(seen.map((asked) => asked.url).sort(), ["/chats?limit=7", "/user/my/contacts/detailed"], "app status is cached and no extra probes run");
});

test("senderName resolves saved names, LIDs, and WhatsApp account label", async (t) => {
  const { seen, url } = await serve(t, (asked) => {
    if (asked.url === "/app/status") return { body: { results: { is_business: false } } };
    return {
      body: {
        results: {
          data: [detailed("5491100000001@s.whatsapp.net", { lid: "42@lid", full_name: "Saved Name", push_name: "Push" })],
        },
      },
    };
  });
  remount(t, { gowaUrl: url });
  assert.equal(await senderName("42@lid", "Push"), "Saved Name");
  assert.ok(!seen.some((req) => req.url === "/app/status"), "app status is only queried for 0@s.whatsapp.net");
  assert.equal(await senderName("5491100000001:3@s.whatsapp.net", "Push"), "Saved Name");
  assert.equal(await senderName("0@s.whatsapp.net", "0"), "WhatsApp");
  assert.equal(await senderName("5491100000009@s.whatsapp.net", "5491100000009"), "+5491100000009");
});

test("a chat is named after its saved person or its group, and otherwise by its number", async (t) => {
  const answers: Record<string, object> = {
    "/user/my/contacts/detailed": { results: { data: [detailed("5491100000001@s.whatsapp.net", { full_name: "Saved Name" })] } },
    "/user/my/groups": { results: { data: [{ JID: "8@g.us", Name: "Work" }] } },
  };
  const { url } = await serve(t, (asked) => ({ body: answers[asked.url] ?? {} }));
  remount(t, { gowaUrl: url });
  const name = (chat: string) => chatName(Recipient.parse(chat));
  assert.equal(await name("5491100000001@s.whatsapp.net"), "Saved Name");
  assert.equal(await name("+5491100000001"), "Saved Name");
  assert.equal(await name("5491100000009@s.whatsapp.net"), "+5491100000009");
  assert.equal(await name("8@g.us"), "Work (group)");
  assert.equal(await name("9@g.us"), "9@g.us");
});

test("senderName degrades cleanly when GOWA fails", async (t) => {
  const down = await serve(t, () => ({ status: 500, body: {} }));
  remount(t, { gowaUrl: down.url });
  assert.equal(await senderName("0@s.whatsapp.net", "0"), "WhatsApp");
  assert.equal(await senderName("5491100000009@s.whatsapp.net", "Fallback"), "~Fallback (+5491100000009)");
});

test("recentChats does not reload contacts when profile probes fail", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "eve-probe-fail-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  remount(t, { dataDir: dir });
  const { seen, url } = await serve(t, (asked) => {
    if (asked.url === "/user/my/contacts/detailed") return { body: { results: { data: [] } } };
    if (asked.url.startsWith("/user/info")) return { status: 500, body: {} };
    return { body: { results: { data: [{ jid: "5491100000009@s.whatsapp.net", name: "5491100000009", last_message_time: "2026-11-29T06:25:06Z" }] } } };
  });
  remount(t, { gowaUrl: url });
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
    String(input).includes("/user/info") ? Promise.reject(new Error("down")) : realFetch(input, init));
  const list = await recentChats(5);
  assert.equal(list[0]?.name, "+5491100000009");
  assert.equal(seen.filter((req) => req.url === "/user/my/contacts/detailed").length, 1);
});
