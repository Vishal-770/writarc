# Writarc Configuration Architecture

## 1. Boundary Ownership

- **`@writarc/api` (`apps/api/src/env.ts`):** Validated at startup via Zod (`getEnv()`). Services (`NotificationsService`, `AccountsController`, `ChainService`, `AuthService`) consume `getEnv()` rather than reading `process.env` directly.
- **`@writarc/web` (`apps/web/.env.example`):** Only `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` is exposed to the browser (evaluated at Next.js build time). `API_INTERNAL_ORIGIN` is server-side only inside `/api/v1/[...path]`.
- **`@writarc/mpc-participant` (`packages/mpc-participant/src/cli.ts`):** Configurable via CLI flags or `MPC_PARTY_ID`, `MPC_HOST`, `MPC_PORT`, `MPC_STORAGE_DIR`, `MPC_SHARE_SECRET`, `MPC_HMAC_SECRET`. In `NODE_ENV=production`, `dev-*` fallback secrets fail closed.
- **`@writarc/agent-connector` (`packages/agent-connector/src/config.ts`):** Stores encrypted local EOA keystores under `$XDG_CONFIG_HOME/writarc-connector` (never in PostgreSQL or API env).

## 2. Environment Files

| File | Scope |
| :--- | :--- |
| [`.env.example`](../.env.example) | Combined local development template |
| [`apps/api/.env.example`](../apps/api/.env.example) | Backend API + V3 worker |
| [`apps/web/.env.example`](../apps/web/.env.example) | Next.js frontend (Vercel) |
| [`packages/agent-connector/.env.example`](../packages/agent-connector/.env.example) | Local BYOA agent runner |
| [`packages/mpc-participant/.env.example`](../packages/mpc-participant/.env.example) | Isolated MPC participant server |

## 3. Intentionally Retained Legacy Identifiers

For cryptographic, session, and persisted-data compatibility, the following pre-rename identifiers are intentionally preserved:

- **`gwc_session`, `gwc_csrf`:** HTTP session and CSRF cookie names (`apps/api/src/auth/guards.ts`, `auth.controller.ts`, `apps/web/src/lib/api.ts`).
- **`gwc-local-email-pepper`:** Default dev fallback for `GMAIL_CODE_PEPPER` (rejected in `NODE_ENV=production` when `GMAIL_ENABLED=true`).
- **`gwc-connector:<profile>:v1`:** AES-256-GCM AAD for encrypted local connector keystores (`packages/agent-connector/src/config.ts`).
- **`WorkflowVault`, `Bloxchain`, `GovernedAgentConnector`:** EIP-712 domain names and deployed Solidity contract identifiers.
