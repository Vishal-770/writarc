#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="${1:-./backups}"
mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="$BACKUP_DIR/governance_${STAMP}.sql.gz"

docker compose -f deploy/docker/docker-compose.yml exec -T postgres \
  pg_dump -U "${POSTGRES_USER:-governance_dev}" "${POSTGRES_DB:-governance_dev}" | gzip > "$OUT_FILE"

echo "Backup written: $OUT_FILE"
