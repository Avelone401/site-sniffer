#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "[Studio IDM] Node.js 20+ required. Install from https://nodejs.org"
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "[Studio IDM] Installing dependencies..."
  npm install
fi

if [ ! -f "bin/yt-dlp" ]; then
  echo "[Studio IDM] Setting up yt-dlp, FFmpeg, and FFprobe..."
  npm run setup
fi

if [ ! -f "dist/index.html" ]; then
  echo "[Studio IDM] Building frontend..."
  npm run build
fi

echo "[Studio IDM] Starting at http://127.0.0.1:3456"
(sleep 2 && (open "http://127.0.0.1:3456" 2>/dev/null || xdg-open "http://127.0.0.1:3456" 2>/dev/null || true)) &
exec node server/index.mjs
