import { z } from "zod";

const Secret = (what: string) => z.string().min(32, `${what}: use at least 32 random characters, such as the output of openssl rand -hex 32`);

/** The server's settings, all from its environment. GOWA_* name the same values as in deploy/run-gowa.sh. */
const Environment = z
  .object({
    GOWA_URL: z.url(),
    GOWA_AUTH: z.string().regex(/^[^:]+:.+$/, "GOWA_AUTH: expected user:password"),
    GOWA_DEVICE: z.string().min(1),
    GOWA_WEBHOOK_SECRET: z.string().min(1),
    TIME_ZONE: z.string().min(1),
    DATA_DIR: z.string().min(1),
    TRANSCRIPTION_MODEL: z.string().min(1).optional(),
    MCP_TOKEN: Secret("MCP_TOKEN"),
    EVENT_WEBHOOK_URL: z.url({ protocol: /^https?$/ }).optional(),
    EVENT_WEBHOOK_SECRET: Secret("EVENT_WEBHOOK_SECRET").optional(),
    HOST: z.string().min(1).default("::"),
    PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  })
  .refine(({ EVENT_WEBHOOK_URL, EVENT_WEBHOOK_SECRET }) => (EVENT_WEBHOOK_URL === undefined) === (EVENT_WEBHOOK_SECRET === undefined), {
    message: "Set EVENT_WEBHOOK_URL and EVENT_WEBHOOK_SECRET together, or neither",
  });

export type Settings = {
  readonly gowa: { readonly url: string; readonly auth: string; readonly device: string; readonly webhookSecret: string };
  readonly timeZone: string;
  readonly dataDir: string;
  readonly transcriptionModel?: string | undefined;
  readonly mcpToken: string;
  /** Where important messages go. Without it, nothing is forwarded and the MCP tools still work. */
  readonly events?: { readonly url: string; readonly secret: string } | undefined;
  readonly host: string;
  readonly port: number;
};

/** Names every missing or invalid variable, never its value. */
export function readSettings(environment: Record<string, string | undefined>): Settings {
  const parsed = Environment.safeParse(environment);
  if (!parsed.success) {
    const problems = parsed.error.issues.map(({ path, message }) => (path.length > 0 ? `${path.join(".")}: ${message}` : message));
    throw new Error(`eve-gowa server settings are not valid:\n- ${problems.join("\n- ")}`);
  }
  const env = parsed.data;
  return {
    gowa: { url: env.GOWA_URL.replace(/\/+$/, ""), auth: env.GOWA_AUTH, device: env.GOWA_DEVICE, webhookSecret: env.GOWA_WEBHOOK_SECRET },
    timeZone: env.TIME_ZONE,
    dataDir: env.DATA_DIR,
    transcriptionModel: env.TRANSCRIPTION_MODEL,
    mcpToken: env.MCP_TOKEN,
    events: env.EVENT_WEBHOOK_URL && env.EVENT_WEBHOOK_SECRET ? { url: env.EVENT_WEBHOOK_URL, secret: env.EVENT_WEBHOOK_SECRET } : undefined,
    host: env.HOST,
    port: env.PORT,
  };
}
