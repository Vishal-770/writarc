FROM node:22-bookworm-slim AS builder
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@12.14.0 --activate
WORKDIR /app

COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/policy-ir/package.json packages/policy-ir/
COPY packages/mpc-participant/package.json packages/mpc-participant/

RUN pnpm install --frozen-lockfile --ignore-scripts --filter @writarc/mpc-participant...

COPY packages/policy-ir packages/policy-ir
COPY packages/mpc-participant packages/mpc-participant

RUN pnpm --filter @writarc/mpc-participant... build

FROM node:22-bookworm-slim AS runner
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app

COPY --from=builder /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/policy-ir/package.json ./packages/policy-ir/
COPY --from=builder /app/packages/policy-ir/dist ./packages/policy-ir/dist
COPY --from=builder /app/packages/policy-ir/node_modules ./packages/policy-ir/node_modules
COPY --from=builder /app/packages/mpc-participant/package.json ./packages/mpc-participant/
COPY --from=builder /app/packages/mpc-participant/NOTICE ./packages/mpc-participant/NOTICE
COPY --from=builder /app/packages/mpc-participant/dist ./packages/mpc-participant/dist
COPY --from=builder /app/packages/mpc-participant/node_modules ./packages/mpc-participant/node_modules

RUN mkdir -p /var/lib/writarc-mpc && chown -R node:node /app /var/lib/writarc-mpc

USER node

ENV NODE_ENV=production
ENV MPC_HOST=0.0.0.0
ENV MPC_PORT=4210
ENV MPC_STORAGE_DIR=/var/lib/writarc-mpc
EXPOSE 4210

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.MPC_PORT || '4210') + '/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "packages/mpc-participant/dist/cli.js", "serve"]
