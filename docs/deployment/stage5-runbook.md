# Stage 5 Deployment Runbook (GCP + Caddy + PostgreSQL + Vercel)

## 1. Architecture Summary
- **Frontend (`apps/web`)**: Deployed on Vercel (`apps/web` root directory). Same-origin proxy `/api/v1/[...path]` forwards cookies (`HttpOnly`, `SameSite=Lax`, `Secure`), `x-csrf-token`, and requests to `API_INTERNAL_ORIGIN` (the HTTPS Caddy endpoint on GCP).
- **Backend (`apps/api` + embedded `RunsService`)**: Containerized via `deploy/docker/api.Dockerfile`, running on a GCP Compute Engine `e2-small` VM behind **Caddy** (automatic Let's Encrypt TLS) and paired with **PostgreSQL 18** (`pg_data` persistent volume).
- **MPC Co-Signers (`@writarc/mpc-participant`)**: Hosted independently outside the GCP VM (e.g., operator laptop / separate host). Neither key share is stored on the GCP VM. Connectivity uses an authenticated SSH reverse tunnel (`ssh -N -R 4210:127.0.0.1:4210 -R 4211:127.0.0.1:4211 gwc-vm`) or WireGuard, plus per-request HMAC (`x-mpc-hmac`) and independent EIP-712 `typedIntent` verification.

## 2. Environment Variables

### GCP Docker Compose (`.env` populated from GCP Secret Manager)
| Variable | Source | Purpose |
| --- | --- | --- |
| `POSTGRES_PASSWORD` | `gwc-postgres-password` | PostgreSQL 18 credentials |
| `ALCHEMY_RPC_URL` | `gwc-alchemy-rpc-url` | Base Sepolia (`84532`) Alchemy HTTPS RPC |
| `SESSION_TOKEN_PEPPER` | `gwc-session-pepper` | >=32 char session hashing pepper |
| `PAYLOAD_ENCRYPTION_KEY` | `gwc-payload-key` | 64-hex AES-256-GCM key |
| `BROADCASTER_PRIVATE_KEY` | `gwc-broadcaster-key` | Funded Base Sepolia broadcaster EOA |
| `APP_ORIGIN` | Plain env | Exact Vercel origin (`https://your-app.vercel.app`) for SIWE & CORS |
| `API_DOMAIN` | Plain env | API domain (`api.your-domain.com`) for Caddy TLS |
| `GMAIL_ENABLED` | Plain env | `true` when Gmail credentials are provided |
| `GMAIL_USER` / `GMAIL_APP_PASSWORD` | `gwc-gmail-app-password` | Nodemailer Gmail SMTP |

### Vercel (`apps/web`)
| Variable | Value |
| --- | --- |
| `API_INTERNAL_ORIGIN` | `https://api.your-domain.com` |

## 3. Exact Deployment Commands

### Local Container Stack Verification
```bash
# Build & boot PostgreSQL 18 + API + Caddy locally
docker compose -f deploy/docker/docker-compose.yml up -d --build

# Verify health
curl -fsS http://127.0.0.1:4000/v1/health/live

# Backup & restore test
./deploy/docker/backup-postgres.sh ./backups
```

### GCP + Vercel Provisioning
```bash
# 1. Provision GCP VM, firewall (80/443 only), and Secret Manager placeholders
GCP_PROJECT_ID=your-project ./deploy/gcp/deploy.sh

# 2. On GCP VM: fetch secrets into .env (0600) and start Compose
docker compose -f deploy/docker/docker-compose.yml up -d --build

# 3. Deploy apps/web on Vercel with Root Directory = apps/web
```

## 4. Expected Monthly Costs (Estimated)
- **GCP Compute Engine `e2-small` + 30 GB `pd-balanced`**: ~\$13–\$18 / month
- **GCP Secret Manager**: <\$0.50 / month (6 secrets, low access volume)
- **Vercel Hobby / Pro**: \$0 (Hobby) or \$20 / month (Pro)
- **Alchemy Base Sepolia**: \$0 (Free tier)

## 5. Recovery & Troubleshooting
- **Container crash / VM reboot**: `restart: unless-stopped` restarts `postgres`, `api`, and `caddy`. `RunsService` reclaims expired `LEASED` jobs (`leaseUntil < now`) via fencing tokens (`generation` / `fence`) and idempotent `dedupeKey`s without double-broadcasting transactions.
- **Database restore**: `./deploy/docker/restore-postgres.sh ./backups/governance_<timestamp>.sql.gz`
- **MPC participant unreachable**: Sessions expire cleanly (`410 SESSION_EXPIRED`) after TTL without leaking shares or signing partial transactions.
- **MPC License Notice**: `@silencelaboratories/dkls-wasm-ll-node@1.2.0` is licensed under Silence Laboratories' Non-Commercial Use License (permitted for non-commercial hackathon demos with attribution/source; requires a Commercial Use License for commercial deployment).

## 6. Remaining Manual Verification Before Marking Stage 5 Complete
1. Live browser MetaMask/Rabby SIWE login + on-chain Base Sepolia settlement through deployed Vercel URL.
2. Live `claude` / `codex` / Antigravity MCP workflow execution against deployed API.
3. Live Gmail SMTP delivery with real `GMAIL_USER` + `GMAIL_APP_PASSWORD` / OAuth2 credentials.
4. Full E2E run on the provisioned GCP VM + Vercel deployment.
