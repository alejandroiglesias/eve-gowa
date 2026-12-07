import { z } from "zod";
import { config } from "./config.ts";
import type { Delivery, Message } from "./outbox.ts";

const TIMEOUT_MS = 30_000;
const Sent = z.object({ results: z.object({ message_id: z.string().min(1) }) });

/** Read on each request, after the mount binds the settings. */
export const gowaHeaders = (): Record<string, string> => ({
  authorization: `Basic ${Buffer.from(config.GOWA_AUTH).toString("base64")}`,
  "x-device-id": config.GOWA_DEVICE,
});

const REQUEST_TIMEOUT = 408;

const READ_TIMEOUT_MS = 10_000;

/** Reads JSON from GOWA and checks its shape. */
export async function readGowa<T>(path: string, shape: z.ZodType<T>): Promise<T> {
  const response = await fetch(`${config.GOWA_URL}${path}`, { headers: gowaHeaders(), signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
  if (!response.ok) {
    await response.text();
    throw new Error(`GOWA did not answer (HTTP ${response.status})`);
  }
  return shape.parse(await response.json());
}

/** Reads a list, which Go writes as null when it is empty. */
export async function readList<T>(path: string, item: z.ZodType<T>): Promise<T[]> {
  const { results } = await readGowa(path, z.object({ results: z.object({ data: z.array(item).nullable() }) }));
  return results.data || [];
}

/** A 4xx means GOWA refused before sending, except its own timeout. Any other failure leaves the outcome open. */
export function interpret(status: number, body: unknown): Delivery {
  if (status >= 400 && status < 500 && status !== REQUEST_TIMEOUT) return { status: "rejected", reason: `GOWA refused the message (HTTP ${status})` };
  const sent = Sent.safeParse(body);
  return status === 200 && sent.success ? { status: "accepted", messageId: sent.data.results.message_id } : { status: "unknown" };
}

export async function sendText(message: Message): Promise<Delivery> {
  try {
    const response = await fetch(`${config.GOWA_URL}/send/message`, {
      method: "POST",
      headers: { ...gowaHeaders(), "content-type": "application/json" },
      body: JSON.stringify({ phone: message.to, message: message.text }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return interpret(response.status, await response.json().catch(() => null));
  } catch {
    return { status: "unknown" };
  }
}
