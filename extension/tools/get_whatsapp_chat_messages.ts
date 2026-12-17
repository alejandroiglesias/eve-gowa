import { defineTool } from "eve/tools";
import { forOwnerOnly } from "../lib/caller.ts";
import { z } from "zod";
import { Chat } from "../lib/chat.ts";
import { MAX_MESSAGES, readMessages } from "../lib/reading.ts";

const Time = z.iso.datetime({ offset: true }).optional();

export default defineTool({
  approval: forOwnerOnly,
  description: "Read the messages of one WhatsApp chat, newest first. Use from_owner: true to read only messages the owner wrote, such as when matching their writing style; read further back with end_time if needed.",
  inputSchema: z.object({
    chat: Chat,
    limit: z.int().min(1).max(MAX_MESSAGES).default(MAX_MESSAGES),
    search: z.string().min(1).optional().describe("Only messages with this text"),
    start_time: Time.describe("ISO 8601 with time zone"),
    end_time: Time.describe("ISO 8601 with time zone. To read further back, use the time of the oldest message you have"),
    from_owner: z.boolean().optional().describe("Only messages the owner wrote"),
  }),
  execute: ({ chat, ...filters }) => readMessages(chat, filters),
});
