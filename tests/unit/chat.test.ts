import assert from "node:assert/strict";
import { test } from "node:test";
import { Chat, DirectChat, GroupChat, Recipient } from "../../extension/lib/chat.ts";

const direct = ["5491100000001@s.whatsapp.net", "251556368777322@lid"];
const groups = ["120363000000000000@g.us", "5491100000001-1600000000@g.us"];
const neither = ["status@broadcast", "1@broadcast", "1@newsletter", "x1@s.whatsapp.net", "1@s.whatsapp.net.evil", "x@g.us", "1-@g.us", "-1@g.us", "1@g.us.evil", "@lid", ""];

test("a chat is one person or one group, and nothing else", () => {
  for (const chat of direct) assert.deepEqual([DirectChat.parse(chat), GroupChat.safeParse(chat).success], [chat, false]);
  for (const chat of groups) assert.deepEqual([GroupChat.parse(chat), DirectChat.safeParse(chat).success], [chat, false]);
  for (const chat of [...direct, ...groups]) assert.equal(Chat.parse(chat), chat);
  for (const chat of neither) assert.equal(Chat.safeParse(chat).success, false, chat);
});

test("a recipient is a chat or a phone number", () => {
  for (const chat of [...direct, ...groups]) assert.equal(Recipient.parse(chat), chat);
  for (const phone of ["5491100000001", "+5491100000001"]) assert.equal(Recipient.parse(phone), "5491100000001@s.whatsapp.net");
  for (const other of [...neither, "John", "1234567", "+1 555"]) assert.equal(Recipient.safeParse(other).success, false, other);
});
