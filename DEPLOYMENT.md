# Writarc — Production Deployment Guide

## Architecture
- **Backend VM (GCP Compute Engine):** `e2-standard-2` (configurable), 50 GB `pd-balanced` disk, running Docker Compose (`postgres:18`, one-shot `migrate`, `@writarc/api` with embedded workers/event poller/outbox, and `caddy:2-alpine` HTTPS reverse proxy).
- **Frontend (Vercel):** `@writarc/web` (Next.js 15 App Router) using same-origin `/api/v1/*` proxy to `API_INTERNAL_ORIGIN`.
- **MPC Participants (External):** `@writarc/mpc-participant` Party 0 and Party 1 run on separate operator-controlled hosts outside the backend VM.

---

## Required External Credentials
- **Alchemy Base Sepolia RPC URL** (`ALCHEMY_RPC_URL`)
- **Restricted Broadcaster EOA Private Key** (`BROADCASTER_PRIVATE_KEY`) — funded with Base Sepolia ETH for gas only; never reuse owner/approver keys
- **WalletConnect Cloud Project ID** (`NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID`)
- **Optional Gmail SMTP App Password** (`GMAIL_USER`, `GMAIL_APP_PASSWORD`) when `GMAIL_ENABLED=true`
- **Generated Secrets:**
  - `POSTGRES_PASSWORD` (32+ chars)
  - `SESSION_TOKEN_PEPPER` (32+ chars)
  - `PAYLOAD_ENCRYPTION_KEY` (64 hex chars: `openssl rand -hex 32`)
  - `GMAIL_CODE_PEPPER` (16+ chars: `openssl rand -hex 16`)

---

## 1. Provision GCP VM & Secrets
```bash
GCP_PROJECT_ID=<your-project-id> \
WRITARC_BACKEND_DOMAIN=api.yourdomain.com \
./deploy/gcp/deploy.sh
```
Populate the created GCP Secret Manager secrets (`writarc-postgres-password`, `writarc-alchemy-rpc-url`, `writarc-session-pepper`, `writarc-payload-key`, `writarc-broadcaster-key`, `writarc-gmail-app-password`, `writarc-gmail-code-pepper`) and point DNS `A` record for `api.yourdomain.com` to the VM's external IP.

---

## 2. Configure & Start Backend Stack (On VM)
Create `.env` from `apps/api/.env.example` (plus `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `API_DOMAIN=api.yourdomain.com`, `APP_ORIGIN=https://app.yourdomain.com`, `CORS_ORIGINS=https://app.yourdomain.com`, `TRUST_PROXY=true`):

```bash
# 1. Build images
docker compose -f deploy/docker/docker-compose.yml build

# 2. Run explicit pre-deploy database migrations (aborts rollout if migration fails)
docker compose -f deploy/docker/docker-compose.yml run --rm migrate

# 3. Start PostgreSQL, API + workers, and Caddy HTTPS proxy
docker compose -f deploy/docker/docker-compose.yml up -d
```

---

## 3. Deploy Frontend (Vercel)
Configure Vercel Root Directory to `apps/web` (uses `apps/web/vercel.json`) and set:
- `API_INTERNAL_ORIGIN=https://api.yourdomain.com` (server-only)
- `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID=<your-project-id>`
- Optional: `NEXT_PUBLIC_MPC_PEER0_URL`, `NEXT_PUBLIC_MPC_PEER1_URL`

---

## 4. Health Checks & Logs
```bash
curl -fsS https://api.yourdomain.com/v1/health/live
curl -fsS https://api.yourdomain.com/v1/health/ready
docker compose -f deploy/docker/docker-compose.yml ps
docker compose -f deploy/docker/docker-compose.yml logs -f api caddy
```

---

## 5. Backup & Restoration
```bash
# Backup PostgreSQL to ./backups/governance_<timestamp>.sql.gz
./deploy/docker/backup-postgres.sh ./backups

# Restore into a target database
./deploy/docker/restore-postgres.sh ./backups/governance_<timestamp>.sql.gz
```

---

## 6. Rollback
```bash
git checkout <previous-verified-commit>
docker compose -f deploy/docker/docker-compose.yml up -d --build api caddy
```
*(Never run `prisma migrate reset` on production. Restore from `./deploy/docker/restore-postgres.sh` into a staging/recovery database if schema rollback is required.)*
