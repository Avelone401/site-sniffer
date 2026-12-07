#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "[Site Sniffer] Node.js 20+ required. Install from https://nodejs.org"
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "[Site Sniffer] Installing dependencies..."
  npm install
fi

if [ ! -f "bin/yt-dlp" ]; then
  echo "[Site Sniffer] Setting up yt-dlp, FFmpeg, and FFprobe..."
  npm run setup
fi

if [ ! -f "dist/index.html" ]; then
  echo "[Site Sniffer] Building frontend..."
  npm run build
fi

echo "[Site Sniffer] Registering browser bridge..."
node scripts/install-native-host.mjs || true

echo "[Site Sniffer] Starting in background at http://127.0.0.1:3456"
nohup node server/index.mjs >/dev/null 2>&1 &
(sleep 1.5 && (open "http://127.0.0.1:3456" 2>/dev/null || xdg-open "http://127.0.0.1:3456" 2>/dev/null || true)) &
