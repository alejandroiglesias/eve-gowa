import { defineTool } from "eve/tools";
import { forOwnerOnly } from "../lib/caller.ts";
import { z } from "zod";
import { Chat } from "../lib/chat.ts";
import { MAX_MESSAGES, readMessages } from "../lib/reading.ts";

const Time = z.iso.datetime({ offset: true }).optional();

export default defineTool({
  approval: forOwnerOnly,
  description: "Read the messages of one WhatsApp chat, newest first.",
  inputSchema: z.object({
    chat: Chat,
    limit: z.int().min(1).max(MAX_MESSAGES).default(MAX_MESSAGES),
    search: z.string().min(1).optional().describe("Only messages with this text"),
    start_time: Time.describe("ISO 8601 with time zone"),
    end_time: Time.describe("ISO 8601 with time zone. To read further back, use the time of the oldest message you have"),
  }),
  execute: ({ chat, ...filters }) => readMessages(chat, filters),
});
