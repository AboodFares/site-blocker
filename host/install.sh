#!/bin/bash
# Focus Timer — Native Host Installer (macOS)
# Usage:  bash install.sh <extension-id>
# The extension ID is shown in the settings page under "App Tracking Setup".

set -e

HOST_NAME="com.focustimer.host"
MANIFEST_DIR="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
SCRIPT="$(cd "$(dirname "$0")" && pwd)/focustimer_host.py"

# ── Extension ID ──────────────────────────────────────────────────────────────
if [ -n "$1" ]; then
    EXT_ID="$1"
else
    echo ""
    echo "  Focus Timer — Native Host Installer"
    echo "  ────────────────────────────────────"
    echo "  Open the Focus Timer settings page in Chrome."
    echo "  Your extension ID is shown under 'App Tracking Setup'."
    echo ""
    printf "  Paste your extension ID here: "
    read -r EXT_ID
fi

if [ -z "$EXT_ID" ]; then
    echo "Error: no extension ID provided." >&2
    exit 1
fi

# ── Write manifest ────────────────────────────────────────────────────────────
mkdir -p "$MANIFEST_DIR"
cat > "$MANIFEST_DIR/$HOST_NAME.json" <<JSON
{
  "name": "$HOST_NAME",
  "description": "Focus Timer Native Host — reports the active macOS application",
  "path": "$SCRIPT",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$EXT_ID/"]
}
JSON

chmod +x "$SCRIPT"

echo ""
echo "  ✅  Native host installed!"
echo "      Manifest : $MANIFEST_DIR/$HOST_NAME.json"
echo "      Script   : $SCRIPT"
echo ""
echo "  Reload the Focus Timer extension in chrome://extensions to activate."
echo ""
