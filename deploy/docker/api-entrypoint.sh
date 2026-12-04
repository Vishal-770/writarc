#!/bin/sh
set -eu

echo "[entrypoint] Running Prisma migrations..."
pnpm --filter @gwc/database exec prisma migrate deploy --schema prisma/schema.prisma

echo "[entrypoint] Starting NestJS API + embedded runtime worker..."
exec node apps/api/dist/main.js
