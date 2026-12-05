# Local Setup Guide (Fedora + PostgreSQL 18.6)

## Prerequisites
- Node.js 22+ and `pnpm`
- Foundry (`forge`)
- PostgreSQL 18.6 running locally on `127.0.0.1:5432`

## 1. Environment Configuration
Configure `.env` at the repository root:
- `DATABASE_URL="postgresql://governance_dev:<password>@127.0.0.1:5432/governance_dev"`
- `CHAIN_ID=84532`
- `ALCHEMY_RPC_URL` with a Base Sepolia RPC endpoint. Stage scripts may also use `BASE_SEPOLIA_RPC_URL`.
- `SESSION_TOKEN_PEPPER` with at least 32 characters and `PAYLOAD_ENCRYPTION_KEY` with 64 hexadecimal characters. Generate each secret independently.
- `APP_ORIGIN=http://localhost:3000` for local wallet sign-in. Set it to your web app origin if you use another host or port.
- For live settlement and stage scripts, configure the signer credentials used by those flows. The API accepts `BROADCASTER_KEY_FILE` or `BROADCASTER_PRIVATE_KEY`. Stage scripts can also use `OWNER_PRIVATE_KEY`, `PROPOSER_PRIVATE_KEY`, `RISK_PRIVATE_KEY`, and `APPROVER_PRIVATE_KEY`.
- Optional Gmail SMTP (`GMAIL_ENABLED=true`, `GMAIL_AUTH_MODE=app_password` or `oauth2`, `GMAIL_USER`, `GMAIL_APP_PASSWORD` or OAuth2 vars)

## 2. Database Migrations & Build
```bash
set -a && source .env && set +a
pnpm --filter @writarc/database exec prisma migrate deploy --schema prisma/schema.prisma
pnpm -r build
```

## 3. Run Local Services

Start the API in the terminal where you exported the environment. Open a second terminal for the web app.

```bash
pnpm dev:api   # NestJS API on http://127.0.0.1:4000
pnpm dev:web   # Next.js Web UI on http://127.0.0.1:3000
```

## 4. Verification & Regression Suite
```bash
pnpm test:contracts
pnpm test:compiler
pnpm --filter @writarc/mpc-participant test
pnpm stage2:e2e
pnpm stage3:e2e
```
