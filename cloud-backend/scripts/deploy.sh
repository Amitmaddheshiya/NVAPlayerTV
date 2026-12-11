#!/usr/bin/env bash
# Safe production deploy for the cloud backend.
# Builds first, then swaps PM2 processes — removes BOTH the legacy
# (nvaplayer-backend) and current (nvaplayer-signage-backend) names so a
# rename can never leave a stale process holding port 3000.
#
# Usage (on the EC2 host, inside cloud-backend/):
#   bash scripts/deploy.sh
set -euo pipefail

cd "$(dirname "$0")/.."

echo "[deploy] installing deps + building"
npm ci
npm run build

echo "[deploy] stopping old PM2 processes (any name)"
pm2 delete nvaplayer-backend nvaplayer-signage-backend 2>/dev/null || true

echo "[deploy] starting backend"
pm2 start ecosystem.config.js --only nvaplayer-signage-backend
pm2 save

echo "[deploy] done — verify: pm2 logs nvaplayer-signage-backend --lines 20"
