#!/bin/sh
set -eu

echo "[entrypoint] Running Prisma migrations..."
pnpm --filter @writarc/database exec prisma migrate deploy --schema prisma/schema.prisma

echo "[entrypoint] Starting NestJS API + embedded runtime worker..."
exec node apps/api/dist/main.js
