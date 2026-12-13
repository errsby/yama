#!/usr/bin/env bash
set -euo pipefail

# Sync FMSort app + SQLite databases (fmsort.db, catalog.db, curator-media) to a VPS.
# Usage: ./deploy/sync-to-vps.sh root@YOUR_VPS_IP [/opt/fmsort]

TARGET="${1:-}"
REMOTE_DIR="${2:-/opt/fmsort}"

if [ -z "$TARGET" ]; then
  echo "Usage: $0 <user@vps_ip> [remote_dir=/opt/fmsort]"
  exit 1
fi

echo "[1/4] Building production client & curator bundles..."
npm run build

echo "[2/4] Checkpointing SQLite WAL files cleanly before transfer..."
sqlite3 data/fmsort.db "PRAGMA wal_checkpoint(TRUNCATE);" || true
sqlite3 data/catalog.db "PRAGMA wal_checkpoint(TRUNCATE);" || true

echo "[3/4] Syncing project code & databases to $TARGET:$REMOTE_DIR..."
ssh "$TARGET" "mkdir -p $REMOTE_DIR/data/curator-media $REMOTE_DIR/data/dumps"

rsync -avz --progress \
  --exclude node_modules \
  --exclude .git \
  --exclude 'data/dumps/*.part' \
  --exclude 'data/*.db-wal' \
  --exclude 'data/*.db-shm' \
  ./ "$TARGET:$REMOTE_DIR/"

echo "[4/4] Installing dependencies on VPS..."
ssh "$TARGET" "cd $REMOTE_DIR && ~/.bun/bin/bun install --production || bun install --production"

echo ""
echo "Transfer complete! Next on your VPS:"
echo "  ssh $TARGET"
echo "  cd $REMOTE_DIR && cp -n .env.example .env"
echo "  # Start directly: bun run server/index.ts"
echo "  # Or install systemd services:"
echo "  cp deploy/fmsort.service /etc/systemd/system/ && systemctl enable --now fmsort"
echo "  cp deploy/fmsort-harvester.service /etc/systemd/system/ && systemctl enable --now fmsort-harvester"
