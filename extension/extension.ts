import { defineExtension } from "eve/extension";
import { z } from "zod";

function isTimeZone(name: string): boolean {
  try {
    return Boolean(new Intl.DateTimeFormat("en-US", { timeZone: name }));
  } catch {
    return false;
  }
}

export default defineExtension({
  config: z.object({
    /** The GOWA server that holds the owner's WhatsApp session. */
    gowa: z.object({
      url: z.url(),
      auth: z.string().regex(/^[^:]+:.+$/, "expected user:password"),
      device: z.string().min(1),
      webhookSecret: z.string().min(1),
    }),
    /** The one person whose WhatsApp this is. Only a turn this principal started may use the tools. */
    owner: z.object({
      principalId: z.string().min(1),
      /** When set, the turn must also come through this authenticator. */
      authenticator: z.string().min(1).optional(),
    }),
    /** The owner's, such as "Europe/Madrid". Every time the model sees is in it. */
    timeZone: z.string().refine(isTimeZone, "expected a time zone such as Europe/Madrid"),
    /** Where sends and probed profiles are recorded. It must survive restarts. */
    dataDir: z.string().min(1),
    /** The speech model voices are heard with. */
    transcriptionModel: z.string().min(1).default("microsoft/mai-transcribe-2.5"),
  }),
});
