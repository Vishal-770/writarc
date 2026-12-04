#!/usr/bin/env bash
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Usage: $0 <backup.sql.gz>"
  exit 1
fi

gunzip -c "$1" | docker compose -f deploy/docker/docker-compose.yml exec -T postgres \
  psql -U "${POSTGRES_USER:-governance_dev}" "${POSTGRES_DB:-governance_dev}"

echo "Restored from: $1"
