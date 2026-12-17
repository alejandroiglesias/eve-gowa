# eve-gowa

Connects the **owner's** own WhatsApp to an AI agent through
[GOWA](https://github.com/aldinokemal/go-whatsapp-web-multidevice)
(go-whatsapp-web-multidevice). The **owner** is the one person whose WhatsApp
account GOWA is linked to, and the only one the tools act for.

It gives an agent two things:

- **Tools.** List, find and read chats, transcribe voice messages, and send
  texts as the owner.
- **Alerts.** GOWA posts every new message to eve-gowa. Jev (TypeSafe AI)
  scores each message from someone else in code. An important message, or a
  mention in a group, is passed on to the owner. Jev scores at most 60 messages
  per sender and 300 in total per hour, because each one costs model calls.

This bridge reads and writes as the owner. Use it with your own WhatsApp
account only, and check that your use complies with WhatsApp's terms.

## Choose a mode

| Mode | Use it when | Tools reach the agent as | Alerts reach the owner as | Setup |
|---|---|---|---|---|
| **eve extension** | Your agent is an [eve](https://eve.dev) agent you deploy | Tools of your agent | A turn on your agent's channel, such as Telegram | [docs/extension.md](docs/extension.md) |
| **Standalone server** | Any MCP client: another agent platform, Claude, your own code | An MCP server, with a bearer token | A signed event posted to a webhook you name | [docs/server.md](docs/server.md) |

Both modes need GOWA running first: [Deploy GOWA](#deploy-gowa).

The modes guard sends differently. The extension checks each send with Jev
against the owner's own words in the conversation. The server never sees the
conversation, so the MCP client must ask the owner before each send.

## Deploy GOWA

GOWA is a long-running server of its own. It needs a **volume**, because it
holds the WhatsApp session; without one, every restart unlinks the phone.
[`deploy/gowa.Dockerfile`](deploy/gowa.Dockerfile) builds GOWA v9.11.0 with
the patches in [`patches/`](patches/). [`deploy/run-gowa.sh`](deploy/run-gowa.sh)
starts it and sets all of GOWA's own settings from these variables:

| Variable | Value |
|---|---|
| `GOWA_AUTH` | `user:password`, long and random: `eve:$(openssl rand -hex 24)` |
| `GOWA_WEBHOOK_SECRET` | `openssl rand -hex 32` |
| `EVE_URL` | Where GOWA posts each message: your eve agent's address, or the standalone server's. GOWA posts to `$EVE_URL/eve/v1/whatsapp/events` |
| `GOWA_PORT` | Optional. Default `$PORT`, else `3000` |
| `GOWA_HOST` | Optional. Default `[::]`, every interface |

GOWA's basic auth guards full access to the owner's WhatsApp, so keep
`GOWA_AUTH` in the host's secret store (sealed variables on Railway).

**On Railway**

1. New service → **GitHub Repo** → this repo, or your fork.
2. Variables: the table above, plus `RAILWAY_DOCKERFILE_PATH=deploy/gowa.Dockerfile`.
3. Add a volume mounted at `/app/.runtime/gowa`.
4. Only for an eve agent on another host: Settings → Networking →
   **Generate Domain** on port 3000. The standalone server on Railway reaches
   GOWA over the private network instead, at `http://<gowa-service>.railway.internal:3000`.

**On a server with Docker**

```bash
git clone https://github.com/alejandroiglesias/eve-gowa && cd eve-gowa
docker build -f deploy/gowa.Dockerfile -t gowa .
docker run -d --name gowa --restart unless-stopped \
  -v gowa-session:/app/.runtime/gowa -p 127.0.0.1:3000:3000 \
  -e GOWA_AUTH -e GOWA_WEBHOOK_SECRET -e EVE_URL gowa
```

For an agent on another host, put an HTTPS reverse proxy in front of port
3000, such as Caddy with `gowa.example.com { reverse_proxy 127.0.0.1:3000 }`.

**Without Docker**

`patches/build-gowa.sh` (needs git and Go) writes `.runtime/bin/gowa`, and
`deploy/run-gowa.sh` runs it with the same variables. To try eve-gowa on your
own computer, see [Try it on your own computer](docs/server.md#try-it-on-your-own-computer).

**Link the owner's phone**

```bash
GOWA_URL=<gowa-address> GOWA_AUTH=user:password deploy/pair.sh
```

It shows a QR; scan it in WhatsApp → Linked devices → Link a device. The
device id is `owner`; set `GOWA_DEVICE` for another.

**Done when** both of these hold, from a machine that reaches GOWA:

```bash
curl -s -o /dev/null -w '%{http_code}\n' <gowa-address>/devices         # 401
curl -s -u "$GOWA_AUTH" <gowa-address>/devices/owner/status             # "is_logged_in":true
```

## Tools

| eve extension (after the mount prefix) | Standalone server | Does |
|---|---|---|
| `list_whatsapp_chats` | `whatsapp_list_chats` | Lists chats that have messages, most recent first |
| `find_whatsapp_chats` | `whatsapp_find_chats` | Finds people and groups by name, also ones never written to |
| `get_whatsapp_chat_messages` | `whatsapp_read_messages` | Reads one chat's messages, newest first; `from_owner: true` keeps only the owner's |
| `transcribe_whatsapp_voice_messages` | `whatsapp_transcribe_voice_messages` | Transcribes the voice messages of one chat, by message id |
| `send_whatsapp_message` | `whatsapp_send_message` | Sends a text to a person or a group. The extension sends a text once per turn; the server sends the same text to the same chat once per 10 minutes |
| — | `whatsapp_send_attachment` | Sends an image or file shared in the connected Eve app, by its file UUID. Available when an event webhook is set |

## What is stored

- **GOWA** keeps the owner's chats in its own SQLite database, on GOWA's host.
- **The data directory** (`dataDir` in the extension, `DATA_DIR` in the
  server) holds a record of each send (hashes and status, never the text) and
  cached contact names. The send records keep a retried send from going out
  twice, so the directory must survive restarts and be shared by every
  instance. On a serverless host, `/tmp` is neither.
- **Alerts** carry what others wrote. The extension leaves them in the agent's
  session transcripts. The server keeps each in the data directory until
  your webhook takes it, at most one day, and then deletes it.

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
