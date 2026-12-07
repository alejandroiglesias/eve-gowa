import { defineTool } from "eve/tools";
import { forOwnerOnly } from "../lib/caller.ts";
import { z } from "zod";
import { Chat } from "../lib/chat.ts";
import { hear, whatsappVoice } from "../lib/voice.ts";

export default defineTool({
  approval: forOwnerOnly,
  description: "Say what WhatsApp voice messages of one chat say. Pass the ids of its messages with media_type audio. A null text could not be understood.",
  inputSchema: z.object({ chat: Chat, ids: z.array(z.string().min(1)).min(1).max(10) }),
  execute: ({ chat, ids }) =>
    Promise.all(ids.map(async (id) => ({ id, text: await hear(() => whatsappVoice(chat, id)) }))),
});
