#!/usr/bin/env bash
# Applies every patch in patches/ to the pinned GOWA commit, runs all patch tests, and verifies the binary builds.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=$(sed -n 's/^VERSION=//p' patches/build-gowa.sh)
COMMIT=$(sed -n 's/^COMMIT=//p' patches/build-gowa.sh)
: "${VERSION:?}" "${COMMIT:?}"

source=$(mktemp -d)
trap 'rm -rf "$source"' EXIT
git -c advice.detachedHead=false clone -q --depth 1 -b "$VERSION" https://github.com/aldinokemal/go-whatsapp-web-multidevice "$source"
[ "$(git -C "$source" rev-parse HEAD)" = "$COMMIT" ] || { echo "GOWA $VERSION is not the pinned commit." >&2; exit 1; }
for patch in patches/*.patch; do
  echo "Applying $(basename "$patch")"
  git -C "$source" apply "$PWD/$patch"
done

cd "$source/src"
go test -v ./pkg/sqlite/...
go test -v ./infrastructure/whatsapp -run 'TestShouldForwardActionableMessage|TestBuildEventPayloadMentionsEveryone|TestProcessConversationMessagesRecentPreservesNewerTimestampAndArchive'
go test -v ./infrastructure/chatstorage -run TestCreateMessageSkipsEmptyWithoutBumpingChatTime
go test -v ./ui/rest -run TestIsBusinessAccount
go test -v ./usecase -run TestResolveChatArchivedReadsDirectAndLIDSettings
go build -trimpath -ldflags "-s -w" -o "$source/gowa" .
