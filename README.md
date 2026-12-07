# eve-gowa

An [eve](https://eve.dev) extension that connects an agent to the **owner's**
own WhatsApp through [GOWA](https://github.com/aldinokemal/go-whatsapp-web-multidevice)
(go-whatsapp-web-multidevice). The **owner** is the one person whose WhatsApp
account GOWA is linked to, and the only caller that may use the tools.

- **Tools.** The agent lists, finds and reads chats, transcribes voice
  messages, and sends texts, in turns the owner started. Before each send, Jev
  (TypeSafe AI) checks in code that the owner asked for it, judging from the
  owner's own words only.
- **Alerts.** A webhook channel receives GOWA's events. Jev scores every new
  message from someone else in code. An important message, or a mention in a
  group, becomes an **alert** that your agent delivers on a channel you choose,
  such as Telegram.
- **Limits.** Jev scores at most 60 messages per sender and 300 in total per
  hour, because each one costs model calls.

This bridge reads and writes as the owner. Use it with your own WhatsApp
account only, and check that your use complies with WhatsApp's terms.

## Set up

Each step ends on a **Done when** line. Finish it before the next step.

### 1. Install

```bash
pnpm add https://github.com/alejandroiglesias/eve-gowa/releases/download/v0.1.0/eve-gowa-0.1.0.tgz
```

**Done when** `eve-gowa` is in the agent's `package.json`.

### 2. Run GOWA

eve-gowa needs GOWA v9.11.0 with the patches in [`patches/`](patches/). The
release tarball ships only `dist/`, so build GOWA from a clone of this repo:

```bash
git clone https://github.com/alejandroiglesias/eve-gowa && cd eve-gowa
patches/build-gowa.sh   # needs git and Go; writes .runtime/bin/gowa
```

Run `.runtime/bin/gowa rest` with these settings. Each secret has the same
value on both sides:

| GOWA setting | Value | Matches in the mount |
|---|---|---|
| `APP_BASIC_AUTH` | `user:password` | `gowa.auth` |
| `WHATSAPP_WEBHOOK` | `https://<your-agent>/eve/v1/whatsapp/events` | `path` of the channel (step 5) |
| `WHATSAPP_WEBHOOK_SECRET` | a random string (`openssl rand -hex 32`) | `gowa.webhookSecret` |
| `WHATSAPP_WEBHOOK_EVENTS` | `message` | — |
| `WHATSAPP_WEBHOOK_IGNORE_JIDS` | `@broadcast,@newsletter` | — |
| `WHATSAPP_AUTO_DOWNLOAD_MEDIA` | `false` (the tools download what they need) | — |
| `WHATSAPP_AUTO_MARK_READ` | `false` (the owner's chats stay unread) | — |

Link the owner's phone to GOWA under a device id. The mount's `gowa.device`
is that id.

**Done when** the agent's host reaches GOWA's address over HTTPS with the
basic auth, and the owner's phone shows GOWA as a linked device.

### 3. Mount the extension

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
| `gowa.auth` | Yes | GOWA's basic auth, `user:password` |
| `gowa.device` | Yes | The device id the owner's phone is linked under |
| `gowa.webhookSecret` | Yes | The secret GOWA signs each webhook with |
| `owner.principalId` | Yes | The owner's `principalId` in the agent's auth (step 4) |
| `owner.authenticator` | No | Also require this authenticator for the owner |
| `timeZone` | Yes | IANA zone for message times, such as `Europe/Madrid` |
| `dataDir` | Yes | A durable directory, shared by every instance of the agent (see [What is stored](#what-is-stored)) |
| `transcriptionModel` | No | AI SDK model for voice. Default `openai/gpt-transcribe`, through the AI Gateway |

Jev reads `TYPESAFE_AI_API_KEY` from the environment.

**Done when** `eve build` lists the five tools in [Tools](#tools) under the
mount name.

### 4. Authenticate the owner's turns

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

### 5. Add the alert channel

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

### 6. Check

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

## Tools

Names below are without the mount prefix. Each tool runs only for the owner.

| Tool | Does |
|---|---|
| `list_whatsapp_chats` | Lists chats that have messages, most recent first |
| `find_whatsapp_chats` | Finds people and groups by name, also ones never written to |
| `get_whatsapp_chat_messages` | Reads one chat's messages, newest first |
| `transcribe_whatsapp_voice_messages` | Transcribes the voice messages of one chat, by message id |
| `send_whatsapp_message` | Sends a text to a person or a group, after Jev confirms the owner asked for it. A repeat in one turn sends once |

## What is stored

- **GOWA** keeps the owner's chats in its own SQLite database, on GOWA's host.
- **`dataDir`** holds a record of each send (hashes and status, never the
  text) and cached contact names. The send records make a retried step send
  once, so `dataDir` must survive restarts and be the same directory for every
  instance of the agent. On a serverless host, `/tmp` is neither: there, a
  retry after a cold start can send a message twice.
- **The agent's session transcripts** hold the alert text and the owner's
  conversation.

## GOWA patches

The patches add chat times and archive state, mentions of everyone in a
group, private media files, small downloads, and webhook retries. Some are
proposed upstream; the pinned version and commit are in
[`patches/build-gowa.sh`](patches/build-gowa.sh).

## Develop

```bash
git config core.hooksPath .githooks   # gitleaks scans each commit for secrets and personal data
npm install
```

Before a commit, `npm run typecheck`, `npm test` and `npm run build` all pass.
Tests and patches use invented phone numbers only; `.gitleaks.toml` lists them.

## License

MIT. GOWA is MIT, by its authors; the patches in `patches/` are MIT, like this package.
