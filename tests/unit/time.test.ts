import assert from "node:assert/strict";
import { test } from "node:test";
import { localTime } from "../../extension/lib/time.ts";

test("a time is told in the owner's time zone, with its offset", () => {
  assert.equal(localTime("2026-11-29T06:25:06Z", "America/Argentina/Buenos_Aires"), "2026-11-29T03:25:06-03:00");
  assert.equal(localTime("2026-11-30T01:34:43Z", "America/Argentina/Buenos_Aires"), "2026-11-29T22:34:43-03:00");
  assert.equal(localTime("2026-07-01T23:00:00+05:30", "Europe/Madrid"), "2026-07-01T19:30:00+02:00");
  assert.equal(localTime("2026-01-01T00:00:00Z", "UTC"), "2026-01-01T00:00:00+00:00");
});

test("the local time is the same moment", () => {
  const time = "2026-03-08T07:30:00.000Z";
  assert.equal(new Date(localTime(time, "America/New_York")).toISOString(), time);
});

test("what is not a time stays as it is", () => {
  for (const other of ["", "t"]) assert.equal(localTime(other, "UTC"), other);
});
