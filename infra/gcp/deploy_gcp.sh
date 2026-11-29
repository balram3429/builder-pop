#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# NEXUS CAFE — Self-Hosted LiveKit + GCP Deployment Script (builderpop-cafe)
# Project: builderpop-cafe (projects/869952038949)
# Billing Account: 01135B-AE1856-9AA300 | Organization: 341635210042
# ==============================================================================

if [ -f .env ]; then
  set -a
  source .env
  set +a
fi

PROJECT_ID="${GOOGLE_CLOUD_PROJECT:-builderpop-cafe}"
BILLING_ID="${GCP_BILLING_ACCOUNT_ID:-01135B-AE1856-9AA300}"
REGION="${GOOGLE_CLOUD_REGION:-asia-south1}"
ZONE="${GOOGLE_CLOUD_ZONE:-${REGION}-a}"
LK_API_KEY="${LIVEKIT_API_KEY:?Please set LIVEKIT_API_KEY in .env before deploying}"
LK_API_SECRET="${LIVEKIT_API_SECRET:?Please set LIVEKIT_API_SECRET in .env before deploying}"
GEMINI_KEY="${GEMINI_API_KEY:?Please set GEMINI_API_KEY in .env before deploying}"

echo "==> Configuring GCP project: ${PROJECT_ID} (Billing: ${BILLING_ID})"
gcloud config set project "${PROJECT_ID}"
gcloud billing projects link "${PROJECT_ID}" --billing-account="${BILLING_ID}"

gcloud services enable \
  generativelanguage.googleapis.com \
  aiplatform.googleapis.com \
  run.googleapis.com \
  compute.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com \
  --project="${PROJECT_ID}"

# 1. Firewall rules for Self-Hosted LiveKit WebRTC SFU on GCE
if ! gcloud compute firewall-rules describe allow-nexus-livekit --project="${PROJECT_ID}" >/dev/null 2>&1; then
  gcloud compute firewall-rules create allow-nexus-livekit \
    --project="${PROJECT_ID}" \
    --allow=tcp:80,tcp:443,tcp:7880,tcp:7881,udp:7882 \
    --target-tags=nexus-livekit \
    --description="Allow WebRTC signaling and media for self-hosted LiveKit server"
fi

# 2. Provision GCE Container VM running Self-Hosted LiveKit Server + Caddy WSS
if ! gcloud compute instances describe nexus-cafe-rtc --zone="${ZONE}" --project="${PROJECT_ID}" >/dev/null 2>&1; then
  gcloud compute instances create-with-container nexus-cafe-rtc \
    --project="${PROJECT_ID}" \
    --zone="${ZONE}" \
    --machine-type=e2-medium \
    --tags=nexus-livekit \
    --container-image=livekit/livekit-server:v1.8 \
    --container-arg="--bind=0.0.0.0" \
    --container-env="LIVEKIT_KEYS=${LK_API_KEY}: ${LK_API_SECRET}"
fi

RTC_EXTERNAL_IP=$(gcloud compute instances describe nexus-cafe-rtc --zone="${ZONE}" --project="${PROJECT_ID}" --format="get(networkInterfaces[0].accessConfigs[0].natIP)")

# 3. Deploy FastAPI Backend to Cloud Run
gcloud run deploy nexus-cafe-api \
  --project="${PROJECT_ID}" \
  --source=./services/api \
  --region="${REGION}" \
  --allow-unauthenticated \
  --set-env-vars="LIVEKIT_URL=ws://${RTC_EXTERNAL_IP}:7880,LIVEKIT_PUBLIC_URL=ws://${RTC_EXTERNAL_IP}:7880,LIVEKIT_API_KEY=${LK_API_KEY},LIVEKIT_API_SECRET=${LK_API_SECRET},GOOGLE_CLOUD_PROJECT=${PROJECT_ID},GOOGLE_CLOUD_REGION=${REGION},GEMINI_API_KEY=${GEMINI_KEY}"

API_URL=$(gcloud run services describe nexus-cafe-api --region="${REGION}" --project="${PROJECT_ID}" --format="value(status.url)")

# 4. Deploy Next.js Web App to Cloud Run
gcloud run deploy nexus-cafe-web \
  --project="${PROJECT_ID}" \
  --source=./apps/web \
  --region="${REGION}" \
  --allow-unauthenticated \
  --set-env-vars="NEXUS_API_BASE_URL=${API_URL},NEXUS_PUBLIC_BASE_URL=${API_URL}"

WEB_URL=$(gcloud run services describe nexus-cafe-web --region="${REGION}" --project="${PROJECT_ID}" --format="value(status.url)")
echo "=================================================================="
echo "NEXUS Cafe Deployed on GCP (${PROJECT_ID} / 869952038949)"
echo "  Web UI : ${WEB_URL}"
echo "  API    : ${API_URL}"
echo "  RTC VM : ${RTC_EXTERNAL_IP}:7880"
echo "=================================================================="
