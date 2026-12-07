import { createHash } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { Chat } from "./chat.ts";
import { claim } from "./claim.ts";

/** What is known about one send. `unknown` means it may have left, so nobody repeats it automatically. */
const Delivery = z.discriminatedUnion("status", [
  z.object({ status: z.literal("accepted"), messageId: z.string() }),
  z.object({ status: z.literal("rejected"), reason: z.string() }),
  z.object({ status: z.literal("unknown") }),
]);
export type Delivery = z.infer<typeof Delivery>;

export type Message = { readonly to: Chat; readonly text: string };

/** The same text to the same person inside one request of the owner is one send. */
export function sendKey(request: string, message: Message): string {
  return createHash("sha256").update(JSON.stringify([request, message.to, message.text])).digest("hex");
}

/** Runs a send at most once per key, also across crashes. A claim without an outcome is a send that was interrupted: `unknown`. */
export async function deliverOnce(dir: string, key: string, send: () => Promise<Delivery>): Promise<Delivery> {
  const file = join(dir, `${key}.json`);
  if (!(await claim(file, JSON.stringify({ status: "unknown" } satisfies Delivery)))) return recorded(file);
  const delivery = await send();
  if (delivery.status === "rejected") await rm(file); // It did not leave, so it can be tried again.
  else await record(file, delivery);
  return delivery;
}

async function record(file: string, delivery: Delivery): Promise<void> {
  await writeFile(`${file}.new`, JSON.stringify(delivery), { mode: 0o600 });
  await rename(`${file}.new`, file);
}

async function recorded(file: string): Promise<Delivery> {
  const parsed = Delivery.safeParse(await readFile(file, "utf8").then(JSON.parse).catch(() => null));
  return parsed.success ? parsed.data : { status: "unknown" };
}
