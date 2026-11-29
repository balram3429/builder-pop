#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# BuilderPOP Cafe — Sequential Orchestrator for Local & Google Cloud (GCP)
# Usage:
#   ./start-cafe.sh local      # Launch all 4 services locally in strict sequence
#   ./start-cafe.sh status     # Check health of all local Cafe services
#   ./start-cafe.sh stop       # Stop all local Cafe background services
#   ./start-cafe.sh gcp        # Deploy & launch sequentially on Google Cloud (builderpop-cafe)
#   ./start-cafe.sh stop-gcp   # Pause/stop GCE VM on Google Cloud to save credits
# ==============================================================================

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT_DIR"
LOG_DIR="$ROOT_DIR/.logs"
PID_DIR="$ROOT_DIR/.pids"
mkdir -p "$LOG_DIR" "$PID_DIR"

if [ -f "$ROOT_DIR/.env" ]; then
  set -a
  source "$ROOT_DIR/.env"
  set +a
fi

MODE="${1:-local}"
API_PORT="${CAFE_API_PORT:-8000}"
WEB_PORT="${CAFE_WEB_PORT:-3000}"
LK_PORT="${CAFE_LK_PORT:-7880}"
LIVEKIT_API_KEY="${LIVEKIT_API_KEY:?Please set LIVEKIT_API_KEY in .env before starting local services}"
LIVEKIT_API_SECRET="${LIVEKIT_API_SECRET:?Please set LIVEKIT_API_SECRET in .env before starting local services}"

wait_for_http() {
  local name="$1"
  local url="$2"
  local retries="${3:-30}"
  for ((i=1; i<=retries; i++)); do
    if curl -s -o /dev/null --max-time 2 "$url"; then
      echo "   [OK] $name is online -> $url"
      return 0
    fi
    sleep 1
  done
  echo "   [WARN] $name did not respond at $url within ${retries}s (check $LOG_DIR)"
  return 1
}

stop_local() {
  echo "==> Stopping BuilderPOP Cafe local processes..."
  for svc in web worker api livekit; do
    if [ -f "$PID_DIR/$svc.pid" ]; then
      pid=$(cat "$PID_DIR/$svc.pid" || true)
      if [ -n "${pid:-}" ] && kill -0 "$pid" 2>/dev/null; then
        kill "$pid" 2>/dev/null || true
        echo "   Stopped $svc (PID $pid)"
      fi
      rm -f "$PID_DIR/$svc.pid"
    fi
  done
  docker compose down >/dev/null 2>&1 || true
  echo "==> All local Cafe processes stopped."
}

status_local() {
  echo "=================================================================="
  echo "BuilderPOP Cafe — Local Subsystem Status"
  echo "=================================================================="
  curl -s -o /dev/null --max-time 2 "http://127.0.0.1:${LK_PORT}" && echo "  [ONLINE]  1. Self-Hosted LiveKit : ws://127.0.0.1:${LK_PORT}" || echo "  [OFFLINE] 1. Self-Hosted LiveKit : ws://127.0.0.1:${LK_PORT}"
  curl -s -o /dev/null --max-time 2 "http://127.0.0.1:${API_PORT}/health" && echo "  [ONLINE]  2. FastAPI Cafe API    : http://127.0.0.1:${API_PORT}" || echo "  [OFFLINE] 2. FastAPI Cafe API    : http://127.0.0.1:${API_PORT}"
  if [ -f "$PID_DIR/worker.pid" ] && kill -0 "$(cat "$PID_DIR/worker.pid")" 2>/dev/null; then
    echo "  [ONLINE]  3. Barista Voice Agent : PID $(cat "$PID_DIR/worker.pid") (nexus-cafe-barista)"
  else
    echo "  [OFFLINE] 3. Barista Voice Agent : nexus-cafe-barista"
  fi
  curl -s -o /dev/null --max-time 2 "http://127.0.0.1:${WEB_PORT}" && echo "  [ONLINE]  4. Next.js Cafe Web UI : http://localhost:${WEB_PORT}" || echo "  [OFFLINE] 4. Next.js Cafe Web UI : http://localhost:${WEB_PORT}"
  echo "=================================================================="
}

start_local_sequence() {
  stop_local >/dev/null 2>&1 || true
  echo "=================================================================="
  echo "Launching BuilderPOP Cafe Locally (Strict 4-Step Sequence)"
  echo "=================================================================="

  # STEP 1: Self-Hosted LiveKit Server
  echo "==> [Step 1/4] Starting Self-Hosted LiveKit Server (ws://127.0.0.1:${LK_PORT})..."
  if command -v livekit-server >/dev/null 2>&1; then
    nohup livekit-server --config "$ROOT_DIR/infra/livekit.yaml" --keys "${LIVEKIT_API_KEY}: ${LIVEKIT_API_SECRET}" --node-ip 127.0.0.1 >"$LOG_DIR/livekit.log" 2>&1 &
    echo $! >"$PID_DIR/livekit.pid"
  else
    docker compose up -d
  fi
  wait_for_http "Self-Hosted LiveKit Server" "http://127.0.0.1:${LK_PORT}" 20

  # STEP 2: FastAPI Cafe + ISL Backend
  echo "==> [Step 2/4] Starting FastAPI Cafe & ISL Backend (http://127.0.0.1:${API_PORT})..."
  (
    cd "$ROOT_DIR/services/api"
    nohup "$ROOT_DIR/.venv/bin/uvicorn" main:app --host 0.0.0.0 --port "$API_PORT" >"$LOG_DIR/api.log" 2>&1 &
    echo $! >"$PID_DIR/api.pid"
  )
  wait_for_http "FastAPI Cafe Backend" "http://127.0.0.1:${API_PORT}/health" 25

  # STEP 3: LiveKit Gemini Live Barista Worker
  echo "==> [Step 3/4] Starting LiveKit Gemini Voice Worker (nexus-cafe-barista)..."
  (
    cd "$ROOT_DIR/services/voice-worker"
    nohup "$ROOT_DIR/.venv/bin/python" worker.py start >"$LOG_DIR/worker.log" 2>&1 &
    echo $! >"$PID_DIR/worker.pid"
  )
  sleep 2
  echo "   [OK] Barista Voice Worker registered with ws://127.0.0.1:${LK_PORT}"

  # STEP 4: Next.js 14 Cafe + ISL Web App
  echo "==> [Step 4/4] Starting Next.js 14 Cafe & ISL Web UI (http://localhost:${WEB_PORT})..."
  (
    cd "$ROOT_DIR/apps/web"
    nohup npx next dev -p "$WEB_PORT" >"$LOG_DIR/web.log" 2>&1 &
    echo $! >"$PID_DIR/web.pid"
  )
  wait_for_http "Next.js Cafe Web UI" "http://127.0.0.1:${WEB_PORT}" 40

  echo "=================================================================="
  echo "BuilderPOP Cafe is LIVE Locally!"
  echo "  Cafe Voice & ISL UI : http://localhost:${WEB_PORT}"
  echo "  FastAPI OpenAPI Docs: http://127.0.0.1:${API_PORT}/docs"
  echo "  Self-Hosted LiveKit : ws://127.0.0.1:${LK_PORT}"
  echo "  Logs Directory      : $LOG_DIR"
  echo "  Stop Command        : ./start-cafe.sh stop"
  echo "=================================================================="
}

start_gcp_sequence() {
  PROJECT_ID="${GOOGLE_CLOUD_PROJECT:-builderpop-cafe}"
  BILLING_ID="${GCP_BILLING_ACCOUNT_ID:-01135B-AE1856-9AA300}"
  REGION="${GOOGLE_CLOUD_REGION:-asia-south1}"
  ZONE="${GOOGLE_CLOUD_ZONE:-${REGION}-a}"
  LK_API_KEY="${LIVEKIT_API_KEY:?Please set LIVEKIT_API_KEY in .env before GCP mode}"
  LK_API_SECRET="${LIVEKIT_API_SECRET:?Please set LIVEKIT_API_SECRET in .env before GCP mode}"
  GEMINI_KEY="${GEMINI_API_KEY:?Please set GEMINI_API_KEY in .env before running GCP mode}"

  echo "=================================================================="
  echo "Launching BuilderPOP Cafe on Google Cloud (${PROJECT_ID} / 869952038949)"
  echo "=================================================================="

  echo "==> [Step 1/4] Verifying GCP Project, Billing (${BILLING_ID}), APIs & IAM..."
  gcloud config set project "${PROJECT_ID}" --quiet
  gcloud billing projects link "${PROJECT_ID}" --billing-account="${BILLING_ID}" --quiet
  gcloud services enable \
    generativelanguage.googleapis.com \
    aiplatform.googleapis.com \
    secretmanager.googleapis.com \
    run.googleapis.com \
    compute.googleapis.com \
    cloudbuild.googleapis.com \
    artifactregistry.googleapis.com \
    --project="${PROJECT_ID}" --quiet

  PROJ_NUM=$(gcloud projects describe "${PROJECT_ID}" --format="value(projectNumber)" --quiet)
  for ROLE in roles/storage.objectAdmin roles/artifactregistry.writer roles/logging.logWriter roles/cloudbuild.builds.builder; do
    gcloud projects add-iam-policy-binding "${PROJECT_ID}" --member="serviceAccount:${PROJ_NUM}-compute@developer.gserviceaccount.com" --role="$ROLE" --quiet >/dev/null
  done

  if ! gcloud compute firewall-rules describe allow-nexus-livekit --project="${PROJECT_ID}" >/dev/null 2>&1; then
    gcloud compute firewall-rules create allow-nexus-livekit \
      --project="${PROJECT_ID}" \
      --allow=tcp:80,tcp:443,tcp:7880,tcp:7881,udp:7882 \
      --target-tags=nexus-livekit
  fi

  echo "==> [Step 2/4] Starting Self-Hosted LiveKit Server VM on GCE (${ZONE})..."
  if ! gcloud compute instances describe nexus-cafe-rtc --zone="${ZONE}" --project="${PROJECT_ID}" >/dev/null 2>&1; then
    gcloud compute instances create-with-container nexus-cafe-rtc \
      --project="${PROJECT_ID}" \
      --zone="${ZONE}" \
      --machine-type=e2-medium \
      --tags=nexus-livekit \
      --container-image=livekit/livekit-server:v1.8 \
      --container-arg="--bind=0.0.0.0" \
      --container-env="LIVEKIT_KEYS=${LK_API_KEY}: ${LK_API_SECRET}"
  else
    gcloud compute instances start nexus-cafe-rtc --zone="${ZONE}" --project="${PROJECT_ID}"
  fi
  RTC_IP=$(gcloud compute instances describe nexus-cafe-rtc --zone="${ZONE}" --project="${PROJECT_ID}" --format="get(networkInterfaces[0].accessConfigs[0].natIP)")
  echo "   [OK] Self-Hosted GCE LiveKit IP: ${RTC_IP}"

  echo "==> [Step 3/4] Deploying FastAPI Cafe Backend to Cloud Run (${REGION})..."
  gcloud run deploy nexus-cafe-api \
    --project="${PROJECT_ID}" \
    --source="$ROOT_DIR/services/api" \
    --region="${REGION}" \
    --allow-unauthenticated \
    --set-env-vars="LIVEKIT_URL=ws://${RTC_IP}:7880,LIVEKIT_PUBLIC_URL=ws://${RTC_IP}:7880,LIVEKIT_API_KEY=${LK_API_KEY},LIVEKIT_API_SECRET=${LK_API_SECRET},GOOGLE_CLOUD_PROJECT=${PROJECT_ID},GOOGLE_CLOUD_REGION=${REGION},GEMINI_API_KEY=${GEMINI_KEY}"
  API_URL=$(gcloud run services describe nexus-cafe-api --region="${REGION}" --project="${PROJECT_ID}" --format="value(status.url)")

  echo "==> [Step 4/4] Deploying Next.js 14 Cafe Web App to Cloud Run (${REGION})..."
  gcloud run deploy nexus-cafe-web \
    --project="${PROJECT_ID}" \
    --source="$ROOT_DIR/apps/web" \
    --region="${REGION}" \
    --allow-unauthenticated \
    --set-env-vars="NEXUS_API_BASE_URL=${API_URL},NEXUS_PUBLIC_BASE_URL=${API_URL}"
  WEB_URL=$(gcloud run services describe nexus-cafe-web --region="${REGION}" --project="${PROJECT_ID}" --format="value(status.url)")

  echo "=================================================================="
  echo "BuilderPOP Cafe is LIVE on Google Cloud!"
  echo "  Cloud Run Web UI : ${WEB_URL}"
  echo "  Cloud Run API    : ${API_URL}"
  echo "  GCE LiveKit SFU  : ws://${RTC_IP}:7880"
  echo "=================================================================="
}

stop_gcp_sequence() {
  PROJECT_ID="${GOOGLE_CLOUD_PROJECT:-builderpop-cafe}"
  REGION="${GOOGLE_CLOUD_REGION:-asia-south1}"
  ZONE="${GOOGLE_CLOUD_ZONE:-${REGION}-a}"
  echo "==> Stopping GCE LiveKit VM (nexus-cafe-rtc) to pause compute billing..."
  gcloud compute instances stop nexus-cafe-rtc --zone="${ZONE}" --project="${PROJECT_ID}" || true
  echo "==> Cloud Run scales to zero automatically when idle."
}

case "$MODE" in
  local|start)
    start_local_sequence
    ;;
  status)
    status_local
    ;;
  stop)
    stop_local
    ;;
  gcp|google|cloud)
    start_gcp_sequence
    ;;
  stop-gcp|shutdown-gcp)
    stop_gcp_sequence
    ;;
  *)
    echo "Usage: $0 {local|status|stop|gcp|stop-gcp}"
    exit 1
    ;;
esac
