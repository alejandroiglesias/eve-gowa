import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { atMost } from "../extension/lib/limits.ts";
import type { Event } from "./events.ts";

/** How long an event waits for a receiver that does not take it. After that it is old news, and it is dropped. */
const KEEP_MS = 24 * 3_600_000;
const FIRST_WAIT_MS = 5_000;
/** Each try can cost the receiver a model call, so a long outage is tried at most every five minutes. */
const LAST_WAIT_MS = 5 * 60_000;

const Stored = z.object({ since: z.number(), event: z.object({ id: z.string(), text: z.string(), from: z.string().optional() }) });
type Stored = z.infer<typeof Stored>;

export type QueueOptions = {
  /** Where waiting events are kept. It must survive restarts. */
  readonly dir: string;
  /** Resolves when the receiver took the event or refused it for good. Throws when it may take it later. */
  readonly send: (event: Event) => Promise<void>;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
};

const nap = (ms: number) => new Promise<void>((done) => setTimeout(done, ms).unref());

const AlreadyStored = z.object({ code: z.literal("EEXIST") });

/** Stores the event unless it already is. A file appears whole or not at all, so a reader never sees half of one. */
async function storeOnce(dir: string, file: string, kept: Stored): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const draft = join(dir, `${randomUUID()}.draft`);
  await writeFile(draft, JSON.stringify(kept), { mode: 0o600 });
  try {
    await link(draft, file);
  } catch (error) {
    if (!AlreadyStored.safeParse(error).success) throw error;
  } finally {
    await rm(draft);
  }
}

async function stored(file: string): Promise<Stored | null> {
  const parsed = Stored.safeParse(await readFile(file, "utf8").then(JSON.parse).catch(() => null));
  return parsed.success ? parsed.data : null;
}

async function drop(file: string, why: string): Promise<void> {
  console.warn(`[events] ${why}; it is dropped`);
  await rm(file);
}

type Found = { readonly file: string; readonly kept: Stored };

/** The stored events of a previous run, oldest first. One that cannot be read is dropped. */
async function leftOver(dir: string): Promise<Found[]> {
  const names = await readdir(dir).catch(() => []);
  const found: Found[] = [];
  for (const file of names.filter((name) => name.endsWith(".json")).map((name) => join(dir, name))) {
    const kept = await stored(file);
    if (kept) found.push({ file, kept });
    else await drop(file, "a stored event could not be read");
  }
  return found.toSorted((a, b) => a.kept.since - b.kept.since);
}

type Sender = Required<Omit<QueueOptions, "dir">>;

/**
 * Sends one stored event until it is taken or a day old. It is given the event already read, so sends start in the
 * order they were tracked, and only this run changes the file meanwhile.
 */
async function settle({ file, kept }: Found, { send, now, sleep }: Sender): Promise<void> {
  for (let wait = FIRST_WAIT_MS; now() - kept.since < KEEP_MS; wait = Math.min(wait * 2, LAST_WAIT_MS)) {
    try {
      await send(kept.event);
      return rm(file);
    } catch (error) {
      console.warn(`[events] the event webhook did not take an event; trying again in ${wait} ms`, error instanceof Error ? error.message : "");
      await sleep(wait);
    }
  }
  return drop(file, "an event was not taken in a day");
}

/**
 * Keeps each event on disk until the receiver takes it, also across restarts, so an answer to GOWA can come as soon
 * as the event is stored. The same id is one event while it waits. Events are sent one at a time.
 */
export function eventQueue(options: QueueOptions) {
  const { dir, send, now = Date.now, sleep = nap } = options;
  const one = atMost(1);
  const sender: Sender = { send: (event) => one(() => send(event)), now, sleep };
  const running = new Map<string, Promise<void>>();

  function track(found: Found): void {
    const { file } = found;
    if (running.has(file)) return;
    const work = settle(found, sender)
      .catch((error: unknown) => console.warn("[events] a stored event could not be handled", error instanceof Error ? error.message : ""))
      .finally(() => running.delete(file));
    running.set(file, work);
  }

  return {
    /** Resolves once the event is on disk. */
    async add(event: Event): Promise<void> {
      const file = join(dir, `${createHash("sha256").update(event.id).digest("hex")}.json`);
      const kept: Stored = { since: now(), event };
      await storeOnce(dir, file, kept);
      track({ file, kept }); // A file that is already being sent is not sent twice.
    },
    /** Sends what a previous run left, oldest first. */
    async start(): Promise<void> {
      for (const found of await leftOver(dir)) track(found);
    },
    /** Resolves when nothing is being sent or waiting in this run. */
    async settled(): Promise<void> {
      while (running.size > 0) await Promise.all(running.values());
    },
  };
}
