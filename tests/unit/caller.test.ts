import assert from "node:assert/strict";
import { test } from "node:test";
import { FORWARD_CALLER, isOwner, ownerOnly, WHATSAPP_CALLER } from "../../extension/lib/caller.ts";

const ME = { principalId: "telegram:777", authenticator: "telegram-webhook" };
const owner = { authenticator: "telegram-webhook", principalType: "user", principalId: "telegram:777" };

test("only the configured user, through the configured authenticator, is the owner", () => {
  assert.equal(isOwner(owner, ME), true);
  for (const other of [
    null,
    WHATSAPP_CALLER,
    FORWARD_CALLER,
    { ...owner, authenticator: "local-dev" },
    { ...owner, principalType: "service" },
    { ...owner, principalId: "telegram:778" },
  ]) assert.equal(isOwner(other, ME), false);
});

test("tools are left to their own decision for the owner and denied to anyone else", () => {
  assert.equal(ownerOnly(owner, ME), undefined);
  assert.equal(ownerOnly(WHATSAPP_CALLER, ME)?.type, "denied");
  assert.equal(ownerOnly(null, ME)?.type, "denied");
});

test("without an authenticator, the owner is the user with that id through any authenticator", () => {
  const anyWay = { principalId: "telegram:777" };
  assert.equal(isOwner({ ...owner, authenticator: "app-session" }, anyWay), true);
  assert.equal(isOwner({ ...owner, principalType: "service" }, anyWay), false);
  assert.equal(isOwner({ ...owner, principalId: "telegram:778" }, anyWay), false);
});

test("every WhatsApp tool is for the mounted owner only", async () => {
  const { forOwnerOnly } = await import("../../extension/lib/caller.ts");
  const turn = (current: unknown) => ({ session: { auth: { current } } }) as Parameters<typeof forOwnerOnly>[0];
  assert.equal(forOwnerOnly(turn(owner)), undefined);
  assert.equal(forOwnerOnly(turn({ ...owner, principalId: "telegram:778" }))?.type, "denied");
  assert.equal(forOwnerOnly(turn(WHATSAPP_CALLER))?.type, "denied");
  assert.equal(forOwnerOnly(turn(null))?.type, "denied");
});
