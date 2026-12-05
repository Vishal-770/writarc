# Writarc Containerization & Service Lifecycle

## 1. Container Build Units

- **API + V3 Worker ([`deploy/docker/api.Dockerfile`](../deploy/docker/api.Dockerfile)):**
  - Base: `node:22-bookworm-slim` (required for `@silencelaboratories/dkls-wasm-ll-node` WASM & Prisma OpenSSL).
  - Package manager: `pnpm@12.14.0` with `--frozen-lockfile`.
  - Runs as non-root `node` user.
  - Exposes `4000`, binds `API_HOST=0.0.0.0`, healthcheck against `GET /v1/health/live`.
- **MPC Participant ([`deploy/docker/mpc-participant.Dockerfile`](../deploy/docker/mpc-participant.Dockerfile)):**
  - Base: `node:22-bookworm-slim` with `pnpm@12.14.0`.
  - Runs as non-root `node` user with writable `/var/lib/writarc-mpc`.
  - Healthcheck against `GET /health/live`.
  - Deploy Party 0 and Party 1 in **separate containers/hosts** with separate `MPC_SHARE_SECRET` values and separate persistent volumes.

## 2. Lifecycle & Health Endpoints

- **NestJS API (`apps/api/src/main.ts`):**
  - `app.enableShutdownHooks()` + `SIGTERM`/`SIGINT` handlers call `app.close()` cleanly.
  - `GET /v1/health/live` (process liveness) and `GET /v1/health/ready` (database + readiness).
  - Production `ApiErrorFilter` logs full stack traces server-side with `requestId` and returns generic `Internal server error` to clients.
- **Local Integration Compose (`deploy/docker/docker-compose.yml`):** Optional `postgres:18` + `api` + `caddy:2-alpine` stack for local container testing without altering native PostgreSQL dev workflows.
