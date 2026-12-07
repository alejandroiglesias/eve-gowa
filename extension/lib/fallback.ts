import type { Alert } from "./inbound.ts";

/** An alert for when the model cannot write it. */
export function plainAlert(message: Alert): string {
  const where = message.why === "mention" ? `, in ${message.group || "a group"}` : "";
  return `WhatsApp (the agent could not answer)\n${message.sender}${where}: ${message.text}`;
}

/** The owner hears this instead of more alerts. */
export const tooManyNotice = (sender: string): string =>
  `Too many WhatsApp messages came in an hour, the last from ${sender}. For up to an hour you will not be told about more ` +
  "from there, or from anyone if they come from many people. Look in WhatsApp.";

type End = { readonly outcome: string; readonly status: string; readonly reply?: string | undefined };

/** Eve ignores a message it already has. */
const wasTold = ({ outcome, status, reply }: End) => outcome === "ignored" || (status === "completed" && Boolean(reply));

/** GOWA already handed the message over, so a turn that ends without telling the owner would lose it. */
export async function tellIfSilent(result: () => Promise<End>, tell: () => Promise<void>): Promise<void> {
  if (!(await result().then(wasTold, () => false))) await tell();
}
