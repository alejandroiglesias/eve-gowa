import { defineTool } from "eve/tools";
import { forOwnerOnly } from "../lib/caller.ts";
import { z } from "zod";
import { findChats } from "../lib/directory.ts";

export default defineTool({
  approval: forOwnerOnly,
  description: "Find people and groups in the owner's WhatsApp by name, also those never written to. Returns the chat to read or write to. If there is more than one match, ask the owner.",
  inputSchema: z.object({ name: z.string().trim().min(1).max(100) }),
  execute: ({ name }) => findChats(name),
});
