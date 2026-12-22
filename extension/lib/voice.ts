import type { transcribe } from "ai";
import { z } from "zod";
import type { Chat } from "./chat.ts";
import { config } from "./config.ts";
import { fetchBytes } from "./fetch-bytes.ts";
import { gowaHeaders, readGowa } from "./gowa.ts";

const TIMEOUT_MS = 60_000;
const Download = z.object({ results: z.object({ file_url: z.url() }) });

export type SpeechModel = Parameters<typeof transcribe>[0]["model"];

/** What a voice says, or null if it could not be heard. It never throws: an unheard voice must not be lost. */
export async function hear(audio: () => Promise<Uint8Array>, model: SpeechModel = config.TRANSCRIPTION_MODEL): Promise<string | null> {
  try {
    const [{ transcribe: runTranscribe }, bytes] = await Promise.all([import("ai"), audio()]);
    const { text } = await runTranscribe({ model, audio: bytes, maxRetries: 0, abortSignal: AbortSignal.timeout(TIMEOUT_MS) });
    return text.trim() || null;
  } catch (error) {
    console.warn("[voice] not heard", error instanceof Error ? error.name : "");
    return null;
  }
}

/** Asks GOWA for the file and reads it from GOWA itself, not from the host in its answer. */
export async function whatsappVoice(chat: Chat, id: string): Promise<Uint8Array> {
  const { results } = await readGowa(`/message/${encodeURIComponent(id)}/download?phone=${encodeURIComponent(chat)}`, Download);
  return fetchBytes(`${config.GOWA_URL}${new URL(results.file_url).pathname}`, gowaHeaders());
}

export const UNHEARD = "(a voice message that could not be understood)";
