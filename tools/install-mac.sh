#!/usr/bin/env bash
# One-command macOS installer for Kineta (Apple Silicon & Intel).
# Downloads the latest verified release from GitHub, checks SHA-512, installs to /Applications/Kineta.app,
# clears first-run Gatekeeper quarantine, and opens Kineta. Subsequent updates install inside Kineta.
set -euo pipefail

REPO="${KINETA_REPO:-Varunshetty-anon/kineta}"
MANIFEST_URL="${KINETA_UPDATE_URL:-https://github.com/${REPO}/releases/latest/download/release.json}"

if [ "$(uname -s)" != "Darwin" ]; then
  echo "Error: install-mac.sh must be run on macOS." >&2
  exit 1
fi

ARCH="$(uname -m)"
if [ "$ARCH" = "x86_64" ]; then
  # Detect Rosetta shell running on Apple Silicon so we install the native arm64 build
  if [ "$(/usr/sbin/sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = "1" ]; then
    ARCH="arm64"
  fi
fi

if [ "$ARCH" = "arm64" ]; then
  PLATFORM_KEY="darwin-arm64"
else
  PLATFORM_KEY="darwin-x64"
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/kineta-install.XXXXXX")"
cleanup() { rm -rf "$TMP_DIR"; }
trap cleanup EXIT

echo "==> Checking latest Kineta release for ${PLATFORM_KEY}..."
/usr/bin/curl -fsSL "${MANIFEST_URL}?_t=$(date +%s)" -o "$TMP_DIR/release.json"

PARSED="$(/usr/bin/osascript -l JavaScript -e "
  const fs = $.NSString.stringWithContentsOfFileEncodingError('$TMP_DIR/release.json', $.NSUTF8StringEncoding, null);
  const data = JSON.parse(ObjC.unwrap(fs));
  const asset = data.platforms && data.platforms['$PLATFORM_KEY'];
  if (!asset || !asset.url || !asset.sha512) $.exit(1);
  [data.version, asset.url, asset.sha512, asset.file || 'Kineta.zip'].join('\n');
")"

VERSION="$(printf '%s\n' "$PARSED" | sed -n '1p')"
ZIP_URL="$(printf '%s\n' "$PARSED" | sed -n '2p')"
EXPECTED_SHA="$(printf '%s\n' "$PARSED" | sed -n '3p' | tr '[:upper:]' '[:lower:]')"
ZIP_FILE="$(printf '%s\n' "$PARSED" | sed -n '4p')"

echo "==> Downloading Kineta v${VERSION} (${ZIP_FILE})..."
/usr/bin/curl -fL --progress-bar "$ZIP_URL" -o "$TMP_DIR/$ZIP_FILE"

echo "==> Verifying SHA-512 integrity..."
ACTUAL_SHA="$(/usr/bin/shasum -a 512 "$TMP_DIR/$ZIP_FILE" | awk '{print tolower($1)}')"
if [ "$ACTUAL_SHA" != "$EXPECTED_SHA" ]; then
  echo "Error: SHA-512 mismatch! Expected ${EXPECTED_SHA}, got ${ACTUAL_SHA}." >&2
  exit 1
fi

STAGE_DIR="$TMP_DIR/staged"
mkdir -p "$STAGE_DIR"
/usr/bin/ditto -x -k "$TMP_DIR/$ZIP_FILE" "$STAGE_DIR"

DEST_DIR="/Applications"
if [ ! -w "$DEST_DIR" ]; then
  DEST_DIR="$HOME/Applications"
  mkdir -p "$DEST_DIR"
fi
TARGET_APP="$DEST_DIR/Kineta.app"

if pgrep -x "Kineta" >/dev/null 2>&1; then
  echo "==> Closing running Kineta instance..."
  osascript -e 'tell application "Kineta" to quit' >/dev/null 2>&1 || pkill -x "Kineta" || true
  sleep 1
fi

echo "==> Installing to ${TARGET_APP}..."
rm -rf "$TARGET_APP"
/usr/bin/ditto "$STAGE_DIR/Kineta.app" "$TARGET_APP"
/usr/bin/xattr -cr "$TARGET_APP" 2>/dev/null || true

echo "==> Kineta v${VERSION} installed. Launching..."
/usr/bin/open "$TARGET_APP"
echo "==> Done! Future updates download and install directly inside Kineta."
