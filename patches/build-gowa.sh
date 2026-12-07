#!/usr/bin/env bash
# Builds the pinned, patched GOWA into .runtime/bin. Needs git and Go. Safe to run again.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=v9.11.0
COMMIT=aaab790e16862a163965b9b33330e03aceac5ad5
mkdir -p .runtime/bin
# The build is named after everything it is made of, so a new version or patch builds again.
build=$(cat patches/*.patch | openssl dgst -sha256 -r | cut -c1-12)-${COMMIT:0:12}
[ "$(cat .runtime/bin/build 2>/dev/null)" != "$build" ] || exit 0
source=$(mktemp -d)
trap 'rm -rf "$source"' EXIT
git -c advice.detachedHead=false clone -q --depth 1 -b "$VERSION" https://github.com/aldinokemal/go-whatsapp-web-multidevice "$source"
[ "$(git -C "$source" rev-parse HEAD)" = "$COMMIT" ] || { echo "GOWA $VERSION is not the pinned commit." >&2; exit 1; }
for patch in patches/*.patch; do git -C "$source" apply "$PWD/$patch"; done
(cd "$source/src" && go build -trimpath -ldflags "-s -w" -o "$source/gowa" .)
mv "$source/gowa" .runtime/bin/gowa
echo "$build" > .runtime/bin/build
