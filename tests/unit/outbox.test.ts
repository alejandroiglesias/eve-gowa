import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DirectChat } from "../../extension/lib/chat.ts";
import { type Delivery, deliverOnce, sendKey } from "../../extension/lib/outbox.ts";

const to = DirectChat.parse("1@lid");
const accepted: Delivery = { status: "accepted", messageId: "a" };

async function outbox(use: (dir: string, attempt: (delivery: Delivery | Error) => Promise<Delivery>, sends: () => number) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "outbox-"));
  const dir = join(root, "nested", "sends");
  let count = 0;
  try {
    await use(dir, (delivery) => deliverOnce(dir, "k", async () => {
      count += 1;
      if (delivery instanceof Error) throw delivery;
      return delivery;
    }), () => count);
  } finally {
    await rm(root, { recursive: true });
  }
}

test("a delivered message is sent once and its outcome is remembered", () => outbox(async (dir, attempt, sends) => {
  assert.deepEqual(await attempt(accepted), accepted);
  assert.deepEqual(await attempt({ status: "unknown" }), accepted);
  assert.equal(sends(), 1);
  assert.deepEqual(await readdir(dir), ["k.json"]);
}));

test("concurrent attempts send once", () => outbox(async (_dir, attempt, sends) => {
  await Promise.all(Array.from({ length: 20 }, () => attempt(accepted)));
  assert.equal(sends(), 1);
}));

test("an unknown outcome is not sent again", () => outbox(async (_dir, attempt, sends) => {
  await attempt({ status: "unknown" });
  assert.deepEqual(await attempt(accepted), { status: "unknown" });
  assert.equal(sends(), 1);
}));

test("a crash between the claim and the outcome reads as unknown", () => outbox(async (_dir, attempt, sends) => {
  await assert.rejects(attempt(new Error("crash")), /crash/);
  assert.deepEqual(await attempt(accepted), { status: "unknown" });
  assert.equal(sends(), 1);
}));

test("a rejected message can be sent again", () => outbox(async (_dir, attempt, sends) => {
  assert.equal((await attempt({ status: "rejected", reason: "r" })).status, "rejected");
  assert.deepEqual(await attempt(accepted), accepted);
  assert.equal(sends(), 2);
}));

test("an unreadable record reads as unknown", () => outbox(async (dir, attempt, sends) => {
  await attempt(accepted);
  for (const content of ["", "{", '{"status":"other"}']) {
    await writeFile(join(dir, "k.json"), content);
    assert.deepEqual(await attempt(accepted), { status: "unknown" });
  }
  assert.equal(sends(), 1);
}));

test("a failure to claim is an error, not a send", () => outbox(async (dir) => {
  await assert.rejects(deliverOnce(dir, "k".repeat(300), async () => assert.fail("sent without a claim")), { code: "ENAMETOOLONG" });
}));

test("the key separates requests, people and texts", () => {
  const key = sendKey("r", { to, text: "t" });
  assert.equal(sendKey("r", { to, text: "t" }), key);
  for (const other of [sendKey("r2", { to, text: "t" }), sendKey("r", { to: DirectChat.parse("2@lid"), text: "t" }), sendKey("r", { to, text: "u" })]) assert.notEqual(other, key);
});
