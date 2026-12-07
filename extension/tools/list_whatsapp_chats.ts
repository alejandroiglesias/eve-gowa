import { defineTool } from "eve/tools";
import { forOwnerOnly } from "../lib/caller.ts";
import { z } from "zod";
import { recentChats } from "../lib/directory.ts";

export default defineTool({
  approval: forOwnerOnly,
  description: "List the owner's WhatsApp chats that have messages, most recent first. To look for a chat by name, use find_whatsapp_chats.",
  inputSchema: z.object({ limit: z.int().min(1).max(100).default(25) }),
  execute: ({ limit }) => recentChats(limit),
});
