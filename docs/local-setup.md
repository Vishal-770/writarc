# Local Setup Guide (Fedora + PostgreSQL 18.6)

## Prerequisites
- Node.js 22+ and `pnpm`
- Foundry (`forge`)
- PostgreSQL 18.6 running locally on `127.0.0.1:5432`

## 1. Environment Configuration
Configure `.env` at the repository root:
- `DATABASE_URL="postgresql://governance_dev:<password>@127.0.0.1:5432/governance_dev"`
- `BASE_SEPOLIA_RPC_URL`
- `OWNER_PRIVATE_KEY`, `BROADCASTER_PRIVATE_KEY`, `PROPOSER_PRIVATE_KEY`, `RISK_PRIVATE_KEY`, `APPROVER_PRIVATE_KEY`
- Optional Gmail SMTP (`GMAIL_ENABLED=true`, `GMAIL_AUTH_MODE=app_password` or `oauth2`, `GMAIL_USER`, `GMAIL_APP_PASSWORD` or OAuth2 vars)

## 2. Database Migrations & Build
```bash
set -a && source .env && set +a
pnpm --filter @gwc/database exec prisma migrate deploy --schema prisma/schema.prisma
pnpm -r build
```

## 3. Run Local Services
```bash
pnpm dev:api   # NestJS API on http://127.0.0.1:4000
pnpm dev:web   # Next.js Web UI on http://127.0.0.1:3000
```

## 4. Verification & Regression Suite
```bash
pnpm test:contracts
pnpm test:compiler
pnpm --filter @gwc/mpc-participant test
pnpm stage2:e2e
pnpm stage3:e2e
```
