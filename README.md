# eve-gowa

An [eve](https://eve.dev) extension that connects an agent to one person's own
WhatsApp through [GOWA](https://github.com/aldinokemal/go-whatsapp-web-multidevice)
(go-whatsapp-web-multidevice).

- **Tools.** The agent can list, find and read chats, transcribe voice
  messages, and send a message. Only a turn started by the owner may use them.
  Before each send, Jev checks in code that the owner asked for it, judging
  from the owner's own words, never from what others wrote.
- **Alerts.** A webhook channel receives GOWA's events. Every new message from
  someone else is scored by Jev (TypeSafe AI) in code, never at the
  model's choice. An important message, or a mention in a group, becomes an
  alert that your agent delivers on a channel you choose, such as Telegram.
- **Limits.** At most 60 messages per sender and 300 in total are scored per
  hour, because each one costs model calls.

This is a bridge for personal use: it reads and writes as you. Use it only
with your own WhatsApp account, and check that this complies with WhatsApp's terms.

## Install

```bash
pnpm add https://github.com/alejandroiglesias/eve-gowa/releases/download/v0.1.0/eve-gowa-0.1.0.tgz
```

## Mount the extension

```ts
// agent/extensions/whatsapp.ts
import gowa from "eve-gowa";

export default gowa({
  gowa: {
    url: process.env.GOWA_URL!,            // GOWA's address
    auth: process.env.GOWA_AUTH!,          // GOWA's basic auth, "user:password"
    device: "owner",                       // GOWA device id
    webhookSecret: process.env.GOWA_WEBHOOK_SECRET!,
  },
  owner: { principalId: "<the owner's principal id in your agent>" },
  timeZone: "America/Argentina/Buenos_Aires",
  dataDir: "/var/lib/eve-gowa",            // sent-message records and contact names
});
```

Tools appear as `whatsapp__list_whatsapp_chats`, `whatsapp__send_whatsapp_message`
and so on, after the mount name.

## Add the alert channel

The channel decides nothing about delivery. You give it two functions, and it
calls them with eve's cross-channel route.

```ts
// agent/channels/whatsapp.ts
import { alertPrompt, WHATSAPP_CALLER, whatsappChannel } from "eve-gowa/channel";
import telegram from "./telegram";

const chatId = process.env.TELEGRAM_OWNER_ID!;

export default whatsappChannel({
  // An important message. Resolve once eve accepted it, so GOWA retries otherwise.
  async alert(alert, { to }) {
    const delivery = await to(telegram, { chatId }).send(alertPrompt(alert), {
      auth: WHATSAPP_CALLER,
      idempotencyKey: `whatsapp:${alert.id}`,
      turnPolicy: "queue",
    });
    return () => delivery.result();
  },
  // A plain notice, such as "too many messages from X".
  async tell(text, { to }) {
    await to(telegram, { chatId }).send(text, { auth: WHATSAPP_CALLER, turnPolicy: "queue" });
  },
});
```

Then point GOWA's webhook at `https://<your-agent>/eve/v1/whatsapp/events`,
with the same `webhookSecret`. Requests with a wrong signature get 401.

Jev reads `TYPESAFE_AI_API_KEY`. Voice transcription uses the AI SDK model in
`transcriptionModel` (default `openai/gpt-transcribe` through the AI Gateway).

## GOWA

Build GOWA v9.11.0 with the patches in [`patches/`](patches/):

```bash
patches/build-gowa.sh   # needs git and Go; writes .runtime/bin/gowa
```

The patches add chat times and archive state, mentions of everyone in a group,
private media files, small downloads, and webhook retries. Some are proposed
upstream.

## What is stored

GOWA keeps your chats in its own SQLite database. This extension keeps hashes
and status of what it sent, and contact names, in `dataDir`. Alert text goes
into your agent's session transcripts.

## Develop

```bash
git config core.hooksPath .githooks   # scans each commit with gitleaks
npm install
npm run typecheck
npm test
npm run build
```

## License

MIT. GOWA is MIT, by its authors; the patches in `patches/` are MIT, like this package.
