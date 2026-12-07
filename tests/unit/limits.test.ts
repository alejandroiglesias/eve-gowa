import assert from "node:assert/strict";
import { test } from "node:test";
import { atMost, hourlyLimit } from "../../extension/lib/limits.ts";

test("a key is within its limit, reaches it once, and is then over it until an hour after it started", () => {
  let now = 0;
  const limit = hourlyLimit(2, () => now);
  assert.deepEqual(["a", "b", "c", "d", "e"].map((id) => limit("k", id)), ["within", "within", "reached", "over", "over"]);
  assert.equal(limit("other", "f"), "within");
  now = 3_599_999;
  assert.equal(limit("k", "g"), "over");
  now = 3_600_000;
  assert.deepEqual(["g", "h", "i", "j"].map((id) => limit("k", id)), ["within", "within", "reached", "over"]);
});

test("a message that comes again gets the same answer and does not count twice", () => {
  const limit = hourlyLimit(1, () => 0);
  assert.deepEqual(["a", "a", "b", "b", "a", "c"].map((id) => limit("k", id)), ["within", "within", "reached", "reached", "within", "over"]);
});

test("no more work than allowed runs at once, in order, and a failure frees its place", async () => {
  const run = atMost(2);
  const log: string[] = [];
  const ends: (() => void)[] = [];
  const work = (name: string) => run(async () => {
    log.push(name);
    await new Promise<void>((resolve) => ends.push(resolve));
    if (name === "a") throw new Error("failed");
    return name;
  });
  const results = Promise.allSettled(["a", "b", "c", "d"].map(work));
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  await tick();
  assert.deepEqual(log, ["a", "b"]);
  ends[0]?.();
  await tick();
  assert.deepEqual(log, ["a", "b", "c"]);
  ends[1]?.();
  ends[2]?.();
  await tick();
  assert.deepEqual(log, ["a", "b", "c", "d"]);
  ends[3]?.();
  assert.deepEqual((await results).map((r) => (r.status === "fulfilled" ? r.value : r.status)), ["rejected", "b", "c", "d"]);
  const last = work("e");
  await tick();
  ends[4]?.();
  assert.equal(await last, "e");
});
