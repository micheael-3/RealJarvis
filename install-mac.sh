#!/bin/bash
# Install the Jarvis Mac agent.
#
#   ./install-mac.sh
#
# Copies the agent to ~/jarvis, drops a double-clickable launcher on the
# Desktop, and starts it.

set -e

HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$HERE/mac/jarvis.js"
DEST="$HOME/jarvis"

if [ ! -f "$SRC" ]; then
  echo "Cannot find mac/jarvis.js next to this script."
  exit 1
fi

if ! command -v osascript >/dev/null 2>&1; then
  echo "This version needs macOS (JavaScript for Automation)."
  exit 1
fi

if ! curl -s -m 5 http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then
  echo "Ollama is not running. Open the Ollama app first, then run this again."
  exit 1
fi

mkdir -p "$DEST"
cp "$SRC" "$DEST/jarvis.js"
[ -f "$HERE/browser/galaxy.html" ] && cp "$HERE/browser/galaxy.html" "$DEST/galaxy.html"
[ -f "$HERE/galaxy/make-galaxy.js" ] && cp "$HERE/galaxy/make-galaxy.js" "$DEST/make-galaxy.js"
echo "Agent installed at $DEST/jarvis.js"

mkdir -p "$HOME/Desktop"
LAUNCHER="$HOME/Desktop/Jarvis.command"
cat > "$LAUNCHER" <<'EOF'
#!/bin/bash
exec osascript -l JavaScript "$HOME/jarvis/jarvis.js"
EOF
chmod +x "$LAUNCHER"
xattr -d com.apple.quarantine "$LAUNCHER" 2>/dev/null || true
echo "Launcher installed at $LAUNCHER (double-click it from now on)"

osascript -l JavaScript "$DEST/jarvis.js"
