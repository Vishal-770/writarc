FROM node:22-bookworm-slim AS builder
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@12.14.0 --activate
WORKDIR /app

COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/policy-ir/package.json packages/policy-ir/
COPY packages/compiler/package.json packages/compiler/
COPY packages/bloxchain-adapter/package.json packages/bloxchain-adapter/
COPY packages/database/package.json packages/database/
COPY packages/runtime/package.json packages/runtime/
COPY packages/mpc-participant/package.json packages/mpc-participant/
COPY apps/api/package.json apps/api/

RUN pnpm install --frozen-lockfile --ignore-scripts --filter @writarc/api... --filter @writarc/database

COPY packages/policy-ir packages/policy-ir
COPY packages/compiler packages/compiler
COPY packages/bloxchain-adapter packages/bloxchain-adapter
COPY packages/database packages/database
COPY packages/runtime packages/runtime
COPY packages/mpc-participant packages/mpc-participant
COPY apps/api apps/api
COPY contracts/out contracts/out

RUN pnpm --filter @writarc/database exec prisma generate --schema prisma/schema.prisma
RUN pnpm --filter @writarc/api... build

FROM node:22-bookworm-slim AS runner
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@12.14.0 --activate
WORKDIR /app

COPY --from=builder /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/policy-ir/package.json ./packages/policy-ir/
COPY --from=builder /app/packages/policy-ir/dist ./packages/policy-ir/dist
COPY --from=builder /app/packages/policy-ir/node_modules ./packages/policy-ir/node_modules
COPY --from=builder /app/packages/compiler/package.json ./packages/compiler/
COPY --from=builder /app/packages/compiler/dist ./packages/compiler/dist
COPY --from=builder /app/packages/compiler/node_modules ./packages/compiler/node_modules
COPY --from=builder /app/packages/bloxchain-adapter/package.json ./packages/bloxchain-adapter/
COPY --from=builder /app/packages/bloxchain-adapter/dist ./packages/bloxchain-adapter/dist
COPY --from=builder /app/packages/bloxchain-adapter/node_modules ./packages/bloxchain-adapter/node_modules
COPY --from=builder /app/packages/database/package.json ./packages/database/
COPY --from=builder /app/packages/database/dist ./packages/database/dist
COPY --from=builder /app/packages/database/prisma ./packages/database/prisma
COPY --from=builder /app/packages/database/node_modules ./packages/database/node_modules
COPY --from=builder /app/packages/runtime/package.json ./packages/runtime/
COPY --from=builder /app/packages/runtime/dist ./packages/runtime/dist
COPY --from=builder /app/packages/runtime/node_modules ./packages/runtime/node_modules
COPY --from=builder /app/packages/mpc-participant/package.json ./packages/mpc-participant/
COPY --from=builder /app/packages/mpc-participant/dist ./packages/mpc-participant/dist
COPY --from=builder /app/packages/mpc-participant/node_modules ./packages/mpc-participant/node_modules
COPY --from=builder /app/apps/api/package.json ./apps/api/
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=builder /app/contracts/out ./contracts/out
COPY deploy/docker/api-entrypoint.sh /usr/local/bin/api-entrypoint.sh

RUN chmod +x /usr/local/bin/api-entrypoint.sh && chown -R node:node /app

USER node

ENV NODE_ENV=production
ENV API_HOST=0.0.0.0
ENV API_PORT=4000
EXPOSE 4000

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/v1/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/api/dist/main.js"]
