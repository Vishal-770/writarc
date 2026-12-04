# Project Verification Status

## Stage 0 — Sponsor Proof (Bloxchain Base Sepolia)
Command: `pnpm test:contracts` (5/5 `GuardedProbeTest`) and `pnpm sponsor:probe --execute` (`T1–T7`)
Evidence: [proof.md](file:///home/vishal/Projects/Agentic%20Markets/docs/sponsor/proof.md)

- `N01–N07`: **PASS**

## Stage 1 — Compiler & WorkflowVault
Commands: `pnpm test:compiler` (7/7 PASS), `pnpm test:contracts` (15/15 PASS), `pnpm stage1:e2e --execute` (PASS)
Evidence: [compiler-parity.md](file:///home/vishal/Projects/Agentic%20Markets/docs/security/compiler-parity.md), [vault-tests.md](file:///home/vishal/Projects/Agentic%20Markets/docs/security/vault-tests.md)

- `C01–C09`: **PASS**
- `V01–V15`: **PASS**
- Sequential vs. Independent `WorkflowVault` + `revoke`/`refund` on Base Sepolia: **PASS**

## Stage 2 — Local Runnable App (PostgreSQL 18.6 + NestJS + Next.js + Agent SDK/MCP + Base Sepolia)
Commands:
- `pnpm --filter @gwc/database exec prisma migrate deploy` (`0001_init` applied on PostgreSQL 18.6): **PASS**
- `pnpm --filter @gwc/api build`: **PASS**
- `pnpm --filter @gwc/web build` (12 Next.js App Router routes): **PASS**
- `pnpm stage2:e2e`: **PASS**
  - `BasicAccount`: `0x5680e7CbC907671d80461b6d804f0429EEA155fA`
  - `WorkflowVault`: `0x1adf1fb094b85f686a71b1c15f9d12902e9918c3` ([0x854c8e5d...](https://sepolia.basescan.org/tx/0x854c8e5d763370b5fe210ebaa9351c6e429c6ff2d4796bc8adcfbde3abdf5955))
  - Action `A` settled via API + Worker + `P`/`R`/`H`/`B`: [0x5b937ef6...](https://sepolia.basescan.org/tx/0x5b937ef69fbd44cc51b8b50074d27cddb7985184da658218eaf6125c55f5ec70)
  - Action `B` unlocked & settled: [0x0dfbb9a4...](https://sepolia.basescan.org/tx/0x0dfbb9a44b7e5509ea32c56bd4371783d337e8fac606d6ee30912a95b9ff9790)

## Stage 3 — 2-of-2 Threshold ECDSA (MPC)
- **NOT RUN** (Ready to start)

## Stage 4 — Local Completion & Gmail
- **NOT RUN**

## Stage 5 — Deployment
- **NOT RUN**

## Stage 4 — Local Product Completion (Agent Hub, MPC UX, Policy Studio, Account Manager, Gmail Outbox, MCP)

- **Database Migration `0003_stage4_email` (`email_recipients`, `outbox`)**: **PASS** (deployed to local PostgreSQL 18.6 `governance_dev` and `@gwc/database` built).
- **MPC Hardening (`packages/mpc-participant`)**: **PASS** (`pnpm --filter @gwc/mpc-participant test` — 4/4 tests passing: DKG, 2-of-2 signing, single-share rejection, digest mismatch, typed-intent mismatch `TYPED_INTENT_DIGEST_MISMATCH`, completed session replay `409 SESSION_REPLAYED`, and expired session TTL `410 SESSION_EXPIRED`).
- **DKLs23 License Review (`docs/mpc/license-review.md`)**: **PASS** (verified `@silencelaboratories/dkls-wasm-ll-node@1.2.0` uses Silence Laboratories Non-Commercial Use License `SLL`).
- **API & Web Build (`@gwc/api`, `@gwc/web`)**: **PASS** (`tsc` + `next build` 15 routes including `/agents/[id]`, `/accounts/[id]`, `/settings/email`, `/deployments/[id]` fund/revoke/refund, `/studio/[id]` sequential/independent templates).
- **Stage 4 Integration & MCP Stdio Verification (`scripts/stage4-verify.ts`)**: **PASS** (SIWE auth, email recipient verification + outbox persistence, `@gwc/agent-connector` pairing/redeem, MCP stdio `initialize` + `tools/list` + `tools/call(list_workflows)`, agent detail, connectivity test, token rotation, installation revocation).
- **Regression Suite**: **PASS** (`pnpm test:contracts` 15/15 including 256 fuzz runs; `pnpm test:compiler` 7/7; `pnpm --filter @gwc/mpc-participant test` 4/4).
- **Live Gmail SMTP Delivery**: **NOT RUN** (`GMAIL_ENABLED=false`; no Gmail app password or OAuth2 credentials configured in `.env`; outbox persistence and code verification flow verified locally).
- **External Provider CLI E2E (`codex`, `claude`)**: **NOT RUN** (`codex` not installed; `claude` CLI not invoked interactively; `@gwc/agent-connector` MCP stdio server verified directly).

### Final Local Product Verification (Pre-Stage 5)

- **Browser UI Rendering & Tailwind v4 (`http://localhost:3000`)**: **PASS** (added [postcss.config.mjs](file:///home/vishal/Projects/Agentic%20Markets/apps/web/postcss.config.mjs) and `@source "../";` in [globals.css](file:///home/vishal/Projects/Agentic%20Markets/apps/web/src/app/globals.css); verified dark `bg-zinc-950` layout, header, nav links, and disabled unauthenticated buttons in live browser across `/`, `/accounts`, `/agents`, `/approvals`, `/settings/email`, and `/login`).
- **Browser Wallet SIWE -> Settlement Journey**: **NOT RUN** in headless browser (requires an injected browser wallet extension such as MetaMask/Rabby on Base Sepolia; full on-chain E2E settlement is verified via `pnpm stage2:e2e` and `pnpm stage3:e2e`).
- **MPC Co-Signer Independent Authorization**: **PASS** (`cli.ts serve` now defaults `requireTypedIntent: true`, rejects raw digests without `typedIntent`, and enforces optional `--max-amount` / `--allowed-recipients` before signing).
- **Final Regression Suite**: **PASS** (`pnpm test:contracts` 15/15, `pnpm test:compiler` 7/7, `pnpm --filter @gwc/mpc-participant test` 4/4, `npx tsx scripts/stage4-verify.ts`).

## Stage 5 — Containerization & Cloud Deployment Preparation (IN PROGRESS)

- **Dockerfiles, Compose, Caddy & Backups**: **PASS (Config Validated)** — `deploy/docker/api.Dockerfile`, `deploy/docker/api-entrypoint.sh`, `deploy/docker/docker-compose.yml` (`postgres:18` + `api` + `caddy:2-alpine`), `deploy/docker/Caddyfile`, `deploy/docker/backup-postgres.sh`, `deploy/docker/restore-postgres.sh`, `.dockerignore` created; `docker compose config` passed (`COMPOSE_CONFIG_OK`).
- **GCP Compute Engine, Secret Manager & Vercel Config**: **PASS (Prepared)** — `deploy/gcp/deploy.sh`, `apps/web/vercel.json`, and `docs/deployment/stage5-runbook.md` created.
- **CLI Key Hardening (`@gwc/agent-connector`)**: **PASS** — Removed `--private-key` CLI argument requirement in `packages/agent-connector/src/cli.ts`; replaced with hidden interactive prompt, `--key-file`, or `CONNECTOR_PRIVATE_KEY` env var.
- **Production SIWE / Cookie / CORS / Proxy Check**: **PASS** — `auth.controller.ts` sets `httpOnly`, `sameSite: 'lax'`, `secure: NODE_ENV === 'production' && APP_ORIGIN.startsWith('https://')`; `auth.service.ts` binds SIWE `domain`/`URI`/`origin` to `APP_ORIGIN`; `apps/web/src/app/api/v1/[...path]/route.ts` forwards cookies and `x-csrf-token`.
- **Containerized Stack & Regression Against Containers**: **NOT RUN** (Docker daemon inactive on host: neither Docker Desktop socket nor `docker.service` is running).
- **Deployed GCP + Vercel End-to-End Verification**: **NOT RUN** (cloud resources not yet provisioned; Stage 5 remains **IN PROGRESS** until deployed E2E is verified).
- **Post-Preparation Regression Suite**: **PASS** (`pnpm test:contracts` 15/15, `pnpm test:compiler` 7/7, `pnpm --filter @gwc/mpc-participant test` 4/4, `npx tsx scripts/stage4-verify.ts`).

### Comprehensive Spec Audit & Fixes

- **Audit Report**: [docs/audit/spec-compliance.md](docs/audit/spec-compliance.md)
- **Fixed Defects**: Removed duplicate `@Get('agents/:id')`, enforced `VERIFIED` `SignerProfile` in `PoliciesController.publish()`, enforced `approval.deadline` expiration (`409 APPROVAL_EXPIRED`), added `report_task_failure` MCP tool, added `GET /v1/signing-sessions/:id`, wired React Flow `onConnect` in Policy Studio.
- **Post-Audit Regression Suite**: **PASS** (`pnpm test:contracts` 15/15, `pnpm test:compiler` 7/7, `pnpm --filter @gwc/mpc-participant test` 4/4, `npx tsx scripts/stage4-verify.ts`).
