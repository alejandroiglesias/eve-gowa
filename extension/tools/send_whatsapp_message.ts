import { join } from "node:path";
import { defineTool } from "eve/tools";
import { forOwnerOnly } from "../lib/caller.ts";
import { z } from "zod";
import { sendIfAsked, wasAsked } from "../lib/asked.ts";
import { Recipient } from "../lib/chat.ts";
import { config } from "../lib/config.ts";
import { ledger } from "../lib/ledger.ts";
import { chatName } from "../lib/directory.ts";
import { sendText } from "../lib/gowa.ts";
import { deliverOnce, sendKey } from "../lib/outbox.ts";

export default defineTool({
  approval: forOwnerOnly,
  description: "Send a WhatsApp text to a person or a group. Repeating the same text in one request does not send it twice.",
  inputSchema: z.object({
    to: z.string().describe("The chat of a person or a group, or a phone number with country code"),
    text: z.string().trim().min(1).max(4_000),
  }),
  async execute({ to, text }, ctx) {
    const recipient = Recipient.safeParse(to);
    if (!recipient.success) return { status: "rejected", reason: "Only a person or a group is allowed." };
    const message = { to: recipient.data, text };
    const request = `${ctx.session.id}:${ctx.session.turn.id}`;
    return deliverOnce(join(config.DATA_DIR, "sends"), sendKey(request, message), () =>
      sendIfAsked(async () => wasAsked(ledger.get(), { chat: message.to, to: await chatName(message.to), text }), () => sendText(message)));
  },
});
