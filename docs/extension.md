# Use eve-gowa as an eve extension

Your eve agent gets the WhatsApp tools, and important messages become
**alerts**: turns on a channel of your agent, such as Telegram. Before each
send, Jev checks in code that the owner asked for it, judging from the owner's
own words only.

Each step ends on a **Done when** line. Finish it before the next step.

## 1. Deploy GOWA

Follow [Deploy GOWA](../README.md#deploy-gowa), with `EVE_URL` set to your
agent's address.

**Done when** that section's check passes.

## 2. Install

```bash
pnpm add https://github.com/alejandroiglesias/eve-gowa/releases/download/v0.2.0/eve-gowa-0.2.0.tgz
```

**Done when** `eve-gowa` is in the agent's `package.json`.

## 3. Mount the extension

The file name under `agent/extensions/` is the mount name, and it prefixes
every tool: `whatsapp.ts` gives `whatsapp__send_whatsapp_message`.

```ts
// agent/extensions/whatsapp.ts
import gowa from "eve-gowa";

export default gowa({
  gowa: {
    url: process.env.GOWA_URL!,
    auth: process.env.GOWA_AUTH!,
    device: "owner",
    webhookSecret: process.env.GOWA_WEBHOOK_SECRET!,
  },
  owner: { principalId: process.env.OWNER_PRINCIPAL_ID! },
  timeZone: "America/Argentina/Buenos_Aires",
  dataDir: "/var/lib/eve-gowa",
});
```

| Field | Required | Meaning |
|---|---|---|
| `gowa.url` | Yes | GOWA's address |
| `gowa.auth` | Yes | `GOWA_AUTH`, `user:password` |
| `gowa.device` | Yes | The device id the owner's phone is linked under |
| `gowa.webhookSecret` | Yes | `GOWA_WEBHOOK_SECRET` |
| `owner.principalId` | Yes | The owner's `principalId` in the agent's auth (step 4) |
| `owner.authenticator` | No | Also require this authenticator for the owner |
| `timeZone` | Yes | IANA zone for message times, such as `Europe/Madrid` |
| `dataDir` | Yes | A durable directory, shared by every instance of the agent (see [What is stored](../README.md#what-is-stored)) |
| `transcriptionModel` | No | AI SDK model for voice. Default `microsoft/mai-transcribe-2.5`, through the AI Gateway |

Jev reads `TYPESAFE_AI_API_KEY` from the environment.

**Done when** `eve build` lists the five tools in [Tools](../README.md#tools)
under the mount name.

## 4. Authenticate the owner's turns

A tool runs only in a turn whose caller is the owner: `principalType` is
`"user"` and `principalId` equals `owner.principalId` (and `authenticator`
equals `owner.authenticator`, when set). Every channel the owner talks on
must give the owner that same `principalId`. The web app usually already does;
a chat channel such as Telegram maps its own user id to it:

```ts
// agent/channels/telegram.ts
import { telegramChannel } from "eve/channels/telegram";

const ownerTelegramId = process.env.TELEGRAM_OWNER_ID!;

export default telegramChannel({
  botUsername: process.env.TELEGRAM_BOT_USERNAME!,
  async onMessage(_ctx, message) {
    const fromOwner = message.chat.type === "private"
      && String(message.from?.id) === ownerTelegramId
      && message.from?.isBot !== true;
    if (!fromOwner) return null;
    return {
      auth: {
        authenticator: "telegram-webhook",
        issuer: "<your agent's user issuer>",
        principalId: process.env.OWNER_PRINCIPAL_ID!,
        principalType: "user",
        attributes: { telegram_user_id: ownerTelegramId },
      },
    };
  },
});
```

**Done when** the owner asks the agent "list my WhatsApp chats" on each of
their channels and gets the chats.

## 5. Add the alert channel

The channel scores messages and builds alerts; your code delivers them.
Give it two functions, and it calls them with eve's cross-channel route:

```ts
// agent/channels/whatsapp.ts
import { alertPrompt, WHATSAPP_CALLER, whatsappChannel } from "eve-gowa/channel";
import telegram from "./telegram";

const chatId = process.env.TELEGRAM_OWNER_ID!;

export default whatsappChannel({
  async alert(alert, { to }) {
    const delivery = await to(telegram, { chatId }).send(alertPrompt(alert), {
      auth: WHATSAPP_CALLER,
      idempotencyKey: `whatsapp:${alert.id}`,
      turnPolicy: "queue",
    });
    return () => delivery.result();
  },
  async tell(text, { to }) {
    await to(telegram, { chatId }).send(text, { auth: WHATSAPP_CALLER, turnPolicy: "queue" });
  },
});
```

Keep these three choices from the example:

- **`auth: WHATSAPP_CALLER`.** An alert carries text that someone else wrote.
  This caller is a service, not the owner, so the turn it starts has no tools,
  and the alert's text cannot send anything.
- **`idempotencyKey: whatsapp:${alert.id}`.** GOWA delivers a message again
  until the webhook answers. The key makes a repeat the same turn.
- **Return `() => delivery.result()`.** When the turn fails or ends without a
  reply, the channel sends a plain alert through `tell` instead, so every
  important message reaches the owner.

`tell` sends text without the model: the plain alert, and the notice that a
sender passed the hourly limit. `path` (default `/eve/v1/whatsapp/events`) and
`perHour` (default `{ fromOne: 60, fromAll: 300 }`) are optional.

**Done when** the check below passes.

## 6. Check

Sign a GOWA event with the webhook secret and send it to the agent:

```bash
body='{"event":"message","device_id":"owner@s.whatsapp.net","payload":{"id":"check-1","chat_id":"120363000000000000@g.us","is_from_me":true,"body":"check","from":"5491100000001@s.whatsapp.net","timestamp":"2026-01-01T00:00:00Z"}}'
sign() { printf 'sha256=%s' "$(printf '%s' "$body" | openssl dgst -sha256 -hmac "$1" -r | cut -d' ' -f1)"; }
url=https://<your-agent>/eve/v1/whatsapp/events

curl -s -X POST "$url" -H 'content-type: application/json' -H "x-hub-signature-256: $(sign wrong)" -d "$body"
curl -s -X POST "$url" -H 'content-type: application/json' -H "x-hub-signature-256: $(sign "$GOWA_WEBHOOK_SECRET")" -d "$body"
```

**Done when** the first request returns 401 `{"outcome":"unauthorized"}` and
the second returns 200 `{"outcome":"ignored"}` (the owner's own messages are
ignored). Then write to the owner's WhatsApp from another phone: an important
message reaches the owner's channel.
