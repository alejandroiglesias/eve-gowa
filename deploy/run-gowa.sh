#!/usr/bin/env bash
# Runs the patched GOWA for eve-gowa. Settings come from the environment:
#   GOWA_AUTH            basic auth, user:password (required)
#   GOWA_WEBHOOK_SECRET  the secret GOWA signs webhooks with (required)
#   EVE_URL              the agent's or the standalone server's address; GOWA posts to $EVE_URL/eve/v1/whatsapp/events (required)
#   GOWA_HOST, GOWA_PORT where GOWA listens; default [::] and $PORT or 3000
# GOWA logs messages and who they are from or to, so those log lines are dropped and long numbers masked.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${GOWA_AUTH:?}" "${GOWA_WEBHOOK_SECRET:?}" "${EVE_URL:?}"
export APP_HOST="${GOWA_HOST:-[::]}" APP_PORT="${GOWA_PORT:-${PORT:-3000}}" APP_BASIC_AUTH="$GOWA_AUTH" APP_UI_ENABLED=false MCP_ENABLED=false \
  WHATSAPP_WEBHOOK="${EVE_URL%/}/eve/v1/whatsapp/events" WHATSAPP_WEBHOOK_SECRET="$GOWA_WEBHOOK_SECRET" \
  WHATSAPP_WEBHOOK_EVENTS=message WHATSAPP_WEBHOOK_IGNORE_JIDS=@broadcast,@newsletter WHATSAPP_WEBHOOK_ONLY_ACTIONABLE="${WHATSAPP_WEBHOOK_ONLY_ACTIONABLE:-true}" \
  WHATSAPP_AUTO_DOWNLOAD_MEDIA=false WHATSAPP_AUTO_MARK_READ=false WHATSAPP_PRESENCE_ON_CONNECT=unavailable WHATSAPP_PRESENCE_PULSE_ENABLED=false \
  CHAT_STORAGE_MAX_OPEN_CONNS="${CHAT_STORAGE_MAX_OPEN_CONNS:-2}" \
  GOGC="${GOGC:-20}" GOMEMLIMIT="${GOMEMLIMIT:-48MiB}"
mkdir -p .runtime/gowa && cd .runtime/gowa
# GOWA keeps every file it downloads and a copy of the imported history. Neither is needed after use.
tidy() { find statics/media storages -type f \( -path 'statics/media/*' -o -name 'history-*.json' \) "$@" -delete 2>/dev/null || true; }
while true; do tidy -mmin +9; sleep 900; done &
tidying=$!
../bin/gowa rest > >(sed -uE '/Received message/d; s/[0-9]{8,}/<id>/g') 2>&1 &
server=$!
trap 'kill $tidying 2>/dev/null; tidy' EXIT
trap 'kill -TERM $server 2>/dev/null; wait $server || true; exit 0' INT TERM
wait $server
