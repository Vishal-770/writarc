# Writarc Deployment Readiness (Pre-Deploy Checklist)

- **Target Topology:**
  - **Frontend (`@writarc/web`):** Vercel (`apps/web/vercel.json`), configured with `API_INTERNAL_ORIGIN` (server-side proxy) and `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID`.
  - **Backend + V3 Worker (`@writarc/api`):** GCP container runtime (`deploy/docker/api.Dockerfile`), `TRUST_PROXY=true`, `CORS_ORIGINS` set to Vercel origin, secrets injected via GCP Secret Manager.
  - **PostgreSQL 18+:** Managed PostgreSQL; run `pnpm db:deploy` (`prisma migrate deploy`) as an explicit pre-traffic step.
  - **MPC Participants (`@writarc/mpc-participant`):** Party 0 stays on the user's local machine/connector boundary; Party 1 runs in an isolated co-signer boundary (`deploy/docker/mpc-participant.Dockerfile`) with independent `MPC_SHARE_SECRET` and encrypted volume.
- **Verified Blockchain Scope:** Base Sepolia (`84532`) only (`CHAIN_ID=84532` enforced at startup). `chain.governedCall` (`WorkflowCallGate`) remains disabled (`implemented: false`) until deployed and proven on Base Sepolia.
- **Docker Verification Note:** Host Docker daemon is not active in the current local environment (`docker.service` not running), so container image builds/runs were not executed on this machine; all TypeScript builds, Prisma client generation, and runtime/MPC tests passed natively on Node v24 / PostgreSQL 18.6.
