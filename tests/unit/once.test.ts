import assert from "node:assert/strict";
import { test } from "node:test";
import { sharedWork } from "../../extension/lib/once.ts";

test("repeats share the work while it runs and after it succeeded", async () => {
  const once = sharedWork<number>(10);
  let runs = 0;
  const work = async () => (runs += 1);
  assert.deepEqual(await Promise.all([once("a", work), once("a", work), once("b", work)]), [1, 1, 2]);
  assert.equal(await once("a", work), 1);
});

test("a failure reaches everyone who waited, and can be tried again", async () => {
  const once = sharedWork<number>(10);
  const failing = () => Promise.reject(new Error("down"));
  for (const result of await Promise.allSettled([once("a", failing), once("a", failing)])) assert.equal(result.status, "rejected");
  assert.equal(await once("a", async () => 7), 7);
});

test("only the last keys are remembered", async () => {
  const once = sharedWork<string>(2);
  for (const key of "abc") await once(key, async () => key);
  assert.equal(await once("c", async () => "again"), "c");
  assert.equal(await once("b", async () => "again"), "b");
  assert.equal(await once("a", async () => "again"), "again");
});
