#!/usr/bin/env bash
# Links the owner's phone to a running GOWA: shows one QR and waits until it is scanned or expires.
# Needs GOWA_URL, GOWA_AUTH and GOWA_DEVICE (default "owner") in the environment.
set -euo pipefail
: "${GOWA_URL:?}" "${GOWA_AUTH:?}"
device=${GOWA_DEVICE:-owner}
seconds=${QR_SECONDS:-55} # WhatsApp accepts the first QR for 60 s.
api() { printf 'user = "%s"\n' "$GOWA_AUTH" | curl -sS -K - "$@"; }
linked() { api "$GOWA_URL/devices/$device/status" | grep -q '"is_logged_in":true'; }
if linked; then echo "Already linked."; exit; fi
api "$GOWA_URL/devices" | grep -q "\"id\":\"$device\"" ||
  api -f -X POST -H 'content-type: application/json' -d "{\"device_id\":\"$device\"}" "$GOWA_URL/devices" > /dev/null
link=$(api "$GOWA_URL/devices/$device/login" | sed -n 's/.*"qr_link":"\([^"]*\)".*/\1/p')
[ -n "$link" ] || { echo "GOWA gave no QR." >&2; exit 1; }
qr=$(mktemp -t gowa-qr).png
trap 'rm -f "$qr"' EXIT
api -f -o "$qr" "$GOWA_URL/${link#http*://*/}"
open "$qr" 2>/dev/null || xdg-open "$qr" 2>/dev/null || echo "Open $qr"
echo "Scan it within $seconds s: WhatsApp > Linked devices > Link a device."
for _ in $(seq "$seconds"); do
  sleep 1
  if linked; then echo "Linked."; exit; fi
done
echo "Expired: close the image and do not scan it. Wait before you try again." >&2
exit 1
