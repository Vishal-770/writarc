FROM node:22-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@10.6.1 --activate
WORKDIR /app

COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/policy-ir/package.json packages/policy-ir/
COPY packages/compiler/package.json packages/compiler/
COPY packages/bloxchain-adapter/package.json packages/bloxchain-adapter/
COPY packages/database/package.json packages/database/
COPY packages/runtime/package.json packages/runtime/
COPY packages/signers/package.json packages/signers/
COPY packages/mpc-participant/package.json packages/mpc-participant/
COPY apps/api/package.json apps/api/

RUN pnpm install --frozen-lockfile --filter @writarc/api... --filter @writarc/database

COPY packages/policy-ir packages/policy-ir
COPY packages/compiler packages/compiler
COPY packages/bloxchain-adapter packages/bloxchain-adapter
COPY packages/database packages/database
COPY packages/runtime packages/runtime
COPY packages/signers packages/signers
COPY packages/mpc-participant packages/mpc-participant
COPY apps/api apps/api
COPY contracts/out contracts/out

RUN pnpm --filter @writarc/database exec prisma generate --schema prisma/schema.prisma
RUN pnpm --filter @writarc/api... build

RUN chmod +x /app/apps/api/dist/main.js || true
COPY deploy/docker/api-entrypoint.sh /usr/local/bin/api-entrypoint.sh
RUN chmod +x /usr/local/bin/api-entrypoint.sh

ENV NODE_ENV=production
ENV API_HOST=0.0.0.0
ENV API_PORT=4000
EXPOSE 4000

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/v1/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/local/bin/api-entrypoint.sh"]
