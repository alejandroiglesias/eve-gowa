# eve Extension Package

This package is an eve extension — a reusable package of tools, channels,
connections, skills, schedules, subagents, hooks, and instruction fragments that a consuming agent
mounts under `agent/extensions/`.

Before writing code, read the Extensions guide from the installed eve package
docs. In most installs, those docs are at `node_modules/eve/docs/extensions/index.md`.
In workspaces or local package installs, resolve the installed `eve` package
location first and read its `docs/extensions/index.md`. If package docs are
unavailable, use https://eve.dev/docs/extensions as a fallback.

## Authoring

- Declare the extension in `extension/extension.ts` with `defineExtension` from
  `eve/extension`. Config is optional; read bound values via the handle's
  `.config` in tools, channels, schedules, hooks, and tools inside contributed subagents.
- Add contributions under `extension/` the same way as in an agent:
  `tools/`, `channels/`, `connections/`, `skills/`, `schedules/`, `subagents/`, `hooks/`, and
  optional instruction fragments. Names come from file paths; the mount supplies the namespace, so
  name tools for what they do (`search`, not `crm_search`).
- The extension root cannot declare `agent.ts`, `sandbox`, or nested
  `extensions/`. A subagent under `extension/subagents/` owns its own agent
  configuration and sandbox.

## Build and publish

`eve extension build` (wired to `build`/`prepare`) transforms the complete
agent-shaped source tree into `dist/extension/`, emits type declarations and a
compatibility manifest, and fills the package `exports` map. Ship `dist/` only.
Keep `eve` as a required wildcard peer so the consumer's eve is the one that runs;
eve validates extension compatibility from the generated manifest. Keep the eve
development dependency pinned exactly so builds remain reproducible. Upgrade it
when the extension intentionally adopts a newer eve authoring API.

## Resource & Railway invariants

Memory accounts for ~98% of Railway cost (`cgroup memory.current`, including Linux page cache):

- **Keep `server/` startup lazy:** `eve-gowa` runs on Railway Serverless and wakes on demand. Keep `whatsappInbound` separated from `eve/channels` (`extension/lib/inbound-handler.ts`), and load `ai`, `eve/ai`, and `@ai-sdk/typesafe-ai` dynamically inside `hear()` / `triage()` rather than at top level. Enforced by `tests/unit/budget.test.ts`.
- **Keep webhook filtering in sync:** Any change to accepted message types in `extension/lib/incoming.ts` (`parseIncoming`) must be mirrored in `patches/gowa-webhook-filter.patch` so GOWA neither drops valid alerts nor wakes sleeping `eve-gowa` on ignored events.
- **Keep `gowa` and `eve-gowa` separate:** `gowa` stays awake 24/7 for WhatsApp's WebSocket while `eve-gowa` sleeps to 0 MB. Keep `gowa`'s Railway container memory limit tight so Linux evicts SQLite page cache instead of billing it; avoid moving services across regions without planning volume migration.
- **Verify GOWA patches and secrets:** Run `npm run test:gowa` after changing `patches/` or `deploy/run-gowa.sh`. Use only allowlisted invented IDs from `.gitleaks.toml` in tests and patches.
