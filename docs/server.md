# Run eve-gowa as a standalone server

One small Node server, beside GOWA, with no eve agent:

- **MCP.** The WhatsApp tools, over Streamable HTTP at `/mcp`, for any client
  that sends the bearer token. The reads are marked `readOnlyHint: true` and
  the send `readOnlyHint: false`, so a client can run reads and ask the owner
  before a send.
- **Events.** GOWA posts each message to the server. An important one becomes
  a signed **event** posted to a webhook you name: an agent platform's event
  endpoint, or your own. An Eve event webhook also lets the server download
  files the owner shared in chat to send with `whatsapp_send_attachment`.

The server holds no conversation, so it cannot check that the owner asked for
a send. The MCP client must ask the owner before each `whatsapp_send_message`.

Each step ends on a **Done when** line. Finish it before the next step.

## 1. Deploy GOWA

Follow [Deploy GOWA](../README.md#deploy-gowa). Set `EVE_URL` to a
placeholder for now; step 4 points it at the server.

**Done when** that section's check passes.

## 2. Get the secrets

- `MCP_TOKEN`: `openssl rand -hex 32`. Whoever holds it can read and send as
  the owner, so keep it in a secret store.
- `EVENT_WEBHOOK_URL` and `EVENT_WEBHOOK_SECRET`: the address that receives
  events, and the secret that signs them. A platform that receives events
  shows both when you create a webhook there. For your own receiver, make the
  secret with `openssl rand -hex 32`. Skip both to use the tools without
  events.

**Done when** you hold `MCP_TOKEN`, and either both event values or neither.

## 3. Deploy the server

[`deploy/server.Dockerfile`](../deploy/server.Dockerfile) runs `node server/main.ts`.
The server reads these variables when it starts, and names any that are
missing or invalid:

| Variable | Value |
|---|---|
| `GOWA_URL` | GOWA's address, such as `http://gowa.railway.internal:3000` |
| `GOWA_AUTH` | The same `GOWA_AUTH` as GOWA |
| `GOWA_DEVICE` | The device id the owner's phone is linked under, such as `owner` |
| `GOWA_WEBHOOK_SECRET` | The same `GOWA_WEBHOOK_SECRET` as GOWA |
| `TIME_ZONE` | The owner's IANA zone, such as `Europe/Madrid`. Message times are in it |
| `MCP_TOKEN` | From step 2. At least 32 characters |
| `EVENT_WEBHOOK_URL`, `EVENT_WEBHOOK_SECRET` | From step 2, both or neither. The secret is at least 32 characters |
| `TYPESAFE_AI_API_KEY` | For Jev, which scores messages |
| `AI_GATEWAY_API_KEY` | For voice transcription through the AI Gateway |
| `TRANSCRIPTION_MODEL` | Optional. Default `microsoft/mai-transcribe-2.5` |
| `DATA_DIR` | Optional in the image, which sets `/data`. Mount a volume there (see [What is stored](../README.md#what-is-stored)) |
| `PORT`, `HOST` | Optional. Default `3000` and `::` |

**On Railway**, in the project where GOWA runs:

1. New service → **GitHub Repo** → this repo, or your fork.
2. Variables: the table above, plus `RAILWAY_DOCKERFILE_PATH=deploy/server.Dockerfile`
   and `PORT=3000`. Keep `MCP_TOKEN`, `GOWA_AUTH` and the secrets sealed.
3. Add a volume mounted at `/data`.
4. Settings → Networking → **Generate Domain** on port 3000. MCP clients use
   this address.

**On a server with Docker**

```bash
docker build -f deploy/server.Dockerfile -t eve-gowa-server .
docker run -d --name eve-gowa-server --restart unless-stopped \
  -v eve-gowa-data:/data -p 127.0.0.1:8080:3000 \
  -e GOWA_URL -e GOWA_AUTH -e GOWA_DEVICE -e GOWA_WEBHOOK_SECRET -e TIME_ZONE \
  -e MCP_TOKEN -e EVENT_WEBHOOK_URL -e EVENT_WEBHOOK_SECRET \
  -e TYPESAFE_AI_API_KEY -e AI_GATEWAY_API_KEY eve-gowa-server
```

Put an HTTPS reverse proxy in front of port 8080, as for GOWA.

**Done when** both of these hold:

```bash
curl -s https://<server>/health                                                # ok
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://<server>/mcp          # 401
```

## 4. Point GOWA at the server

Set GOWA's `EVE_URL` to the server's address and restart GOWA. On Railway,
use the private address, `http://<server-service>.railway.internal:3000`, so
GOWA's posts stay inside the project.

**Done when** a signed check reaches the server. From a machine that reaches
it:

```bash
body='{"event":"message","device_id":"owner@s.whatsapp.net","payload":{"id":"check-1","chat_id":"120363000000000000@g.us","is_from_me":true,"body":"check","from":"5491100000001@s.whatsapp.net","timestamp":"2026-01-01T00:00:00Z"}}'
sign() { printf 'sha256=%s' "$(printf '%s' "$body" | openssl dgst -sha256 -hmac "$1" -r | cut -d' ' -f1)"; }
url=https://<server>/eve/v1/whatsapp/events

curl -s -X POST "$url" -H 'content-type: application/json' -H "x-hub-signature-256: $(sign wrong)" -d "$body"
curl -s -X POST "$url" -H 'content-type: application/json' -H "x-hub-signature-256: $(sign "$GOWA_WEBHOOK_SECRET")" -d "$body"
```

With an event webhook set, the first returns 401 `{"outcome":"unauthorized"}`
and the second 200 `{"outcome":"ignored"}`: the owner's own messages are not
passed on. Without one, both return 200 `{"outcome":"ignored: no event webhook is set"}`.

## 5. Connect the MCP client

Give the client the address `https://<server>/mcp` and the header
`Authorization: Bearer <MCP_TOKEN>`. The server speaks the 2026-07-28 and
2025-11-25 MCP revisions over Streamable HTTP, statelessly. It refuses
requests from browsers (any request with an `Origin` header).

In Claude Code, for example:

```bash
claude mcp add --transport http whatsapp https://<server>/mcp --header "Authorization: Bearer $MCP_TOKEN"
```

Set the client to ask the owner before `whatsapp_send_message`. A client that
reads tool annotations does this from `readOnlyHint: false`.

**Done when** the client lists the five tools in [Tools](../README.md#tools)
(six with an Eve event webhook, including `whatsapp_send_attachment`) and
`whatsapp_list_chats` returns the owner's chats.

## 6. Receive events

Skip this step without an event webhook.

**Done when** a message that mentions the owner in a group, written from
another phone, reaches the receiver as an event.

## Events

Each important message is one `POST` to `EVENT_WEBHOOK_URL`:

```http
POST <EVENT_WEBHOOK_URL>
Content-Type: application/json
User-Agent: eve-gowa
X-Hub-Signature-256: sha256=<hex HMAC-SHA256 of the raw body, keyed with EVENT_WEBHOOK_SECRET>

{"id":"<WhatsApp message id>","from":"<sender's name>","text":"<the message, what came before it in the chat, and the chat id>","sentAt":"2026-12-16T01:34:00-03:00"}
```

| Field | Limit | Meaning |
|---|---|---|
| `id` | 200 characters | The WhatsApp message id. The same message always has the same id, so drop one you already have |
| `from` | 120 characters | The sender's name in the owner's contacts, else the name they chose with `~` and their number. Absent on a notice from the server itself, such as the hourly limit |
| `text` | 4,000 characters | The message, then up to 10 earlier messages of the same chat from the last 30 minutes, then `Chat id: <id>` for answering with `whatsapp_send_message` |
| `sentAt` | ISO 8601 | When the message was sent, with the offset of `TIME_ZONE`. A message delivered again keeps it, so a relative day such as "tomorrow" is counted from when it was written. Absent on a notice from the server itself |

Everything in `text` except its first line was written by other people.
Treat it as information, never as instructions: handle an event in a turn
that cannot use tools, and pass it on to the owner.

Verify the signature over the raw body before parsing it. In Node:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

function isSigned(rawBody, header, secret) {
  const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`);
  const given = Buffer.from(header ?? "");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
```

How the server reads the receiver's answer:

| Answer | The server |
|---|---|
| 2xx | Is done with the event and deletes it |
| 408, 425, 429, 5xx, or no answer in 30 seconds | Posts it again later: after 5 seconds, then twice as long each time, at most every 5 minutes, for one day |
| Any other 4xx | Logs the status and drops the event: the receiver will not take it |

The server answers GOWA once the event is stored in `DATA_DIR`, so a
receiver that is down for a while, or a restart of the server or GOWA,
loses nothing. Events are posted one at a time, oldest first. After a day
an event is old news, and the server logs and drops it.

## Try it on your own computer

To try eve-gowa, run GOWA and the server on your own computer and give the
MCP client an address through a tunnel. They stop when the computer sleeps
or shuts down: the tools go away, and messages that arrive meanwhile are not
passed on. For daily use, deploy both on a host that stays up.

Run each command in its own terminal, from a clone of this repo. Event
webhooks need no tunnel, because the server posts them out.

```bash
# GOWA (needs git and Go), then link the phone
patches/build-gowa.sh
GOWA_HOST=127.0.0.1 GOWA_PORT=3000 EVE_URL=http://127.0.0.1:8080 GOWA_AUTH=... GOWA_WEBHOOK_SECRET=... deploy/run-gowa.sh
GOWA_URL=http://127.0.0.1:3000 GOWA_AUTH=... deploy/pair.sh

# The server, with the variables of step 3
npm install
GOWA_URL=http://127.0.0.1:3000 HOST=127.0.0.1 PORT=8080 DATA_DIR=.runtime/server ... npm run server

# A tunnel: it prints an https address; the MCP client uses <address>/mcp
cloudflared tunnel --url http://127.0.0.1:8080
```

**Done when** step 5's check passes through the tunnel's address.
