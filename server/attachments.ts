import { z } from "zod";
import { config } from "../extension/lib/config.ts";
import { gowaHeaders, interpret } from "../extension/lib/gowa.ts";
import type { Delivery } from "../extension/lib/outbox.ts";
import { sign, SIGNATURE_HEADER, type EventTarget } from "./events.ts";

export const attachmentInput = z.strictObject({
  to: z.string().min(1).max(100),
  fileId: z.uuid(),
  caption: z.string().trim().max(1024).optional(),
});

type Attachment = z.infer<typeof attachmentInput>;

/** Matches the largest file a person can attach in the connected Eve app. */
const MAX_ATTACHMENT_BYTES = 30 * 1024 * 1024;

/** Neither the model nor a redirect chooses where the signed request goes. */
async function download(target: EventTarget, id: string, fetcher: typeof fetch) {
  const receiver = new URL(target.url);
  const hook = receiver.pathname.match(/^\/eve\/v1\/events\/([\w-]+)$/)?.[1];
  if (!hook || receiver.protocol !== "https:") return;
  const url = new URL(`/api/attachments/${hook}/${id}`, receiver);
  const response = await fetcher(url, {
    headers: { [SIGNATURE_HEADER]: sign("attachment:" + id, target.secret) },
    redirect: "error", signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) return;
  const name = decodeURIComponent(response.headers.get("x-file-name") ?? "file");
  const blob = await response.blob();
  if (!blob.size || blob.size > MAX_ATTACHMENT_BYTES) return;
  return { name, blob };
}

export async function sendAttachment(target: EventTarget, input: Attachment, fetcher: typeof fetch): Promise<Delivery> {
  const file = await download(target, input.fileId, fetcher).catch(() => undefined);
  if (!file) return { status: "rejected", reason: "Cannot read this attachment from the connected app" };
  const kind = ["image/jpeg", "image/png", "image/webp"].includes(file.blob.type) ? "image" : "file";
  const body = new FormData();
  body.set("phone", input.to);
  body.set(kind, file.blob, file.name);
  if (input.caption) body.set("caption", input.caption);
  try {
    const response = await fetch(`${config.GOWA_URL}/send/${kind}`, {
      method: "POST", headers: gowaHeaders(), body, signal: AbortSignal.timeout(30_000),
    });
    return interpret(response.status, await response.json().catch(() => null));
  } catch {
    return { status: "unknown" };
  }
}
