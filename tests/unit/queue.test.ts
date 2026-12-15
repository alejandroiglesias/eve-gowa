import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Event } from "../../server/events.ts";
import { eventQueue, type QueueOptions } from "../../server/queue.ts";

const DAY_MS = 24 * 3_600_000;
const event = (id: string): Event => ({ id, text: `text of ${id}` });

/** A queue in a new folder, with a clock that only moves when a wait passes, and the waits it asked for. */
async function queue(send: QueueOptions["send"], use: (q: ReturnType<typeof eventQueue>, dir: string, waits: number[], clock: { now: number }) => Promise<void>) {
  const dir = join(await mkdtemp(join(tmpdir(), "queue-")), "events");
  const clock = { now: 1_000 };
  const waits: number[] = [];
  const options = { dir, send, now: () => clock.now, sleep: async (ms: number) => void (waits.push(ms), (clock.now += ms)) };
  try {
    await use(eventQueue(options), dir, waits, clock);
  } finally {
    await rm(join(dir, ".."), { recursive: true });
  }
}

test("an event that was taken leaves nothing behind", () => queue(async () => {}, async (q, dir) => {
  await q.add(event("m1"));
  await q.settled();
  assert.deepEqual(await readdir(dir), []);
}));

test("a failed send is tried again, waiting longer each time up to five minutes", async () => {
  let failures = 12;
  const sent: string[] = [];
  await queue(async (e) => {
    sent.push(e.id);
    if (failures-- > 0) throw new Error("HTTP 502");
  }, async (q, dir, waits) => {
    await q.add(event("m1"));
    await q.settled();
    assert.equal(sent.length, 13);
    assert.deepEqual(waits, [5_000, 10_000, 20_000, 40_000, 80_000, 160_000, 300_000, 300_000, 300_000, 300_000, 300_000, 300_000]);
    assert.deepEqual(await readdir(dir), []);
  });
});

test("an event kept a day without being taken is dropped", () => queue(async () => {
  throw new Error("HTTP 502");
}, async (q, dir, waits) => {
  await q.add(event("m1"));
  await q.settled();
  assert.ok(waits.reduce((all, ms) => all + ms, 0) >= DAY_MS);
  assert.deepEqual(await readdir(dir), []);
}));

test("an event found a day after it was stored is dropped without a send", async () => {
  const sent: string[] = [];
  await queue(async () => {}, async (_unused, dir) => {
    const before = eventQueue({ dir, send: () => new Promise(() => {}), now: () => 1_000, sleep: async () => {} });
    await before.add(event("old"));
    const dayLater = eventQueue({ dir, send: async (e) => void sent.push(e.id), now: () => 1_000 + DAY_MS, sleep: async () => {} });
    await dayLater.start();
    await dayLater.settled();
    assert.deepEqual(sent, []);
    assert.deepEqual(await readdir(dir), []);
  });
});

test("the same id added again while it waits is one event", async () => {
  const sent: string[] = [];
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await queue(async (e) => {
    sent.push(e.id);
    await held;
  }, async (q, dir) => {
    await q.add(event("m1"));
    await q.add(event("m1"));
    assert.equal((await readdir(dir)).length, 1);
    release();
    await q.settled();
    assert.deepEqual(sent, ["m1"]);
  });
});

test("events stored before a restart are sent when the queue starts, oldest first", async () => {
  const sent: string[] = [];
  await queue(async () => {}, async (_unused, dir) => {
    const stuck = eventQueue({ dir, send: () => new Promise(() => {}), now: () => 1_000, sleep: async () => {} });
    await stuck.add(event("old"));
    const later = eventQueue({ dir, send: () => new Promise(() => {}), now: () => 2_000, sleep: async () => {} });
    await later.add(event("new"));
    await writeFile(join(dir, "broken.json"), "{not json", { mode: 0o600 });
    const restarted = eventQueue({ dir, send: async (e) => void sent.push(e.id), now: () => 3_000, sleep: async () => {} });
    await restarted.start();
    await restarted.settled();
    assert.deepEqual(sent, ["old", "new"]);
    assert.deepEqual(await readdir(dir), []);
  });
});

test("starting with no folder yet is not an error", () => queue(async () => {}, async (q) => {
  await q.start();
  await q.settled();
}));
