#!/usr/bin/env bash
set -euo pipefail

# GCP Compute Engine + Secret Manager provisioning script (run when ready to deploy)
PROJECT_ID="${GCP_PROJECT_ID:?Set GCP_PROJECT_ID}"
ZONE="${GCP_ZONE:-us-central1-a}"
VM_NAME="${GCP_VM_NAME:-gwc-api-vm}"

gcloud config set project "$PROJECT_ID"

# 1. Enable required APIs
gcloud services enable compute.googleapis.com secretmanager.googleapis.com

# 2. Create secrets in GCP Secret Manager (populate values securely via stdin)
for SECRET in gwc-postgres-password gwc-alchemy-rpc-url gwc-session-pepper gwc-payload-key gwc-broadcaster-key gwc-gmail-app-password; do
  gcloud secrets describe "$SECRET" >/dev/null 2>&1 || gcloud secrets create "$SECRET" --replication-policy="automatic"
done

# 3. Firewall rules: allow ONLY 80/443 (Caddy) and SSH (22); never expose 4000 or 5432
gcloud compute firewall-rules describe gwc-allow-web >/dev/null 2>&1 || \
  gcloud compute firewall-rules create gwc-allow-web \
    --allow=tcp:80,tcp:443 \
    --target-tags=gwc-api \
    --source-ranges=0.0.0.0/0 \
    --description="Allow Caddy HTTP/HTTPS to GWC API VM"

# 4. Provision Compute Engine VM (e2-small, 30GB pd-balanced)
gcloud compute instances describe "$VM_NAME" --zone="$ZONE" >/dev/null 2>&1 || \
  gcloud compute instances create "$VM_NAME" \
    --zone="$ZONE" \
    --machine-type=e2-small \
    --boot-disk-size=30GB \
    --boot-disk-type=pd-balanced \
    --image-family=debian-12 \
    --image-project=debian-cloud \
    --tags=gwc-api \
    --scopes=https://www.googleapis.com/auth/cloud-platform

echo "VM provisioned. Next: SSH in, install Docker, fetch secrets via gcloud secrets versions access, and run docker compose up -d."
