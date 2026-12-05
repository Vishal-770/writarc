#!/bin/sh
set -eu

echo "[migrate] Running Prisma migrations..."
exec pnpm --filter @writarc/database exec prisma migrate deploy --schema prisma/schema.prisma
