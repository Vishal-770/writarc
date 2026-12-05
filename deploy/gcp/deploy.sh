#!/usr/bin/env bash
set -euo pipefail

# Writarc GCP Compute Engine + Secret Manager provisioning script (run when ready to deploy)
PROJECT_ID="${GCP_PROJECT_ID:?Set GCP_PROJECT_ID}"
REGION="${GCP_REGION:-us-central1}"
ZONE="${GCP_ZONE:-${REGION}-a}"
VM_NAME="${GCP_VM_NAME:-writarc-api-vm}"
MACHINE_TYPE="${GCP_MACHINE_TYPE:-e2-standard-2}"
DISK_SIZE="${GCP_DISK_SIZE:-50GB}"
SA_NAME="${GCP_SA_NAME:-writarc-api-sa}"
SA_EMAIL="${SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
BACKEND_DOMAIN="${WRITARC_BACKEND_DOMAIN:?Set WRITARC_BACKEND_DOMAIN (e.g. api.writarc.example.com)}"
API_IMAGE="${WRITARC_API_IMAGE:-writarc-api:latest}"

gcloud config set project "$PROJECT_ID"

# 1. Enable required APIs
gcloud services enable compute.googleapis.com secretmanager.googleapis.com

# 2. Create restricted VM service account (Secret Manager accessor + logging/monitoring only)
gcloud iam service-accounts describe "$SA_EMAIL" >/dev/null 2>&1 || \
  gcloud iam service-accounts create "$SA_NAME" \
    --display-name="Writarc API VM Service Account"

for ROLE in roles/secretmanager.secretAccessor roles/logging.logWriter roles/monitoring.metricWriter; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" \
    --member="serviceAccount:${SA_EMAIL}" \
    --role="$ROLE" >/dev/null
done

# 3. Create secrets in GCP Secret Manager (populate values securely via stdin)
for SECRET in \
  writarc-postgres-password \
  writarc-alchemy-rpc-url \
  writarc-session-pepper \
  writarc-payload-key \
  writarc-broadcaster-key \
  writarc-gmail-app-password \
  writarc-gmail-code-pepper; do
  gcloud secrets describe "$SECRET" >/dev/null 2>&1 || gcloud secrets create "$SECRET" --replication-policy="automatic"
done

# 4. Firewall rules: allow ONLY 80/433 (Caddy) and SSH (22); never expose 4000 or 5432
gcloud compute firewall-rules describe writarc-allow-web >/dev/null 2>&1 || \
  gcloud compute firewall-rules create writarc-allow-web \
    --allow=tcp:80,tcp:443 \
    --target-tags=writarc-api \
    --source-ranges=0.0.0.0/0 \
    --description="Allow Caddy HTTP/HTTPS to Writarc API VM"

# 5. Provision Compute Engine VM (e2-standard-2, 50GB pd-balanced)
gcloud compute instances describe "$VM_NAME" --zone="$ZONE" >/dev/null 2>&1 || \
  gcloud compute instances create "$VM_NAME" \
    --zone="$ZONE" \
    --machine-type="$MACHINE_TYPE" \
    --boot-disk-size="$DISK_SIZE" \
    --boot-disk-type=pd-balanced \
    --image-family=debian-12 \
    --image-project=debian-cloud \
    --service-account="$SA_EMAIL" \
    --scopes=https://www.googleapis.com/auth/cloud-platform \
    --tags=writarc-api \
    --metadata="API_DOMAIN=${BACKEND_DOMAIN},WRITARC_API_IMAGE=${API_IMAGE}"

echo "VM provisioned ($VM_NAME, $MACHINE_TYPE, $DISK_SIZE in $ZONE)."
echo "Next:"
echo "  1. Point DNS A record for ${BACKEND_DOMAIN} to the VM external IP."
echo "  2. SSH in, install Docker + Compose plugin, fetch secrets from Secret Manager into .env."
echo "  3. Run: docker compose -f deploy/docker/docker-compose.yml run --rm migrate"
echo "  4. Run: docker compose -f deploy/docker/docker-compose.yml up -d"
