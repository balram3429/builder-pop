#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT_DIR"

LK_PID=""
if command -v livekit-server >/dev/null 2>&1; then
  echo "==> 1. Starting Native Self-Hosted LiveKit Server (ws://127.0.0.1:7880)..."
  livekit-server --config "$ROOT_DIR/infra/livekit.yaml" --node-ip 127.0.0.1 &
  LK_PID=$!
else
  echo "==> 1. Starting Docker Self-Hosted LiveKit Server (ws://127.0.0.1:7880)..."
  docker compose up -d
fi

sleep 1

echo "==> 2. Starting FastAPI Cafe Backend (http://127.0.0.1:8000)..."
(cd services/api && "$ROOT_DIR/.venv/bin/uvicorn" main:app --host 0.0.0.0 --port 8000 --reload) &
API_PID=$!

echo "==> 3. Starting LiveKit Gemini Voice Worker (nexus-cafe-barista)..."
(cd services/voice-worker && "$ROOT_DIR/.venv/bin/python" worker.py dev) &
WORKER_PID=$!

echo "==> 4. Starting Next.js 14 Cafe UI (http://localhost:3000)..."
(cd apps/web && npm run dev) &
WEB_PID=$!

trap 'kill ${LK_PID:-} $API_PID $WORKER_PID $WEB_PID 2>/dev/null || true' EXIT INT TERM
wait
