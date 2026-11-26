#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"

echo "Installing Kestrel Linux Desktop Assistant in $APP_DIR..."

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js (>= 20) is required. Install Node.js first."
  exit 1
fi

npm install
npm run build

# Install Electron desktop wrapper dependencies
cd "$APP_DIR/desktop"
npm install

# Register native desktop entry in ~/.local/share/applications
DESKTOP_DIR="$HOME/.local/share/applications"
mkdir -p "$DESKTOP_DIR"
cat > "$DESKTOP_DIR/kestrel.desktop" <<EOF
[Desktop Entry]
Name=Kestrel
Comment=Minimalist Linux desktop voice assistant
Exec=bash -c "cd '$APP_DIR/desktop' && npx electron ."
Icon=utilities-terminal
Terminal=false
Type=Application
Categories=Utility;
StartupNotify=false
EOF

echo "Installed kestrel.desktop to $DESKTOP_DIR/kestrel.desktop"
echo "Starting Kestrel native corner assistant..."
exec npx electron .
