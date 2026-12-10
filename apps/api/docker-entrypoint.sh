#!/bin/sh
set -eu

PERSIST_DIR="${WRANGLER_PERSIST_DIR:-/data/wrangler}"
PORT="${PORT:-8787}"

mkdir -p "$PERSIST_DIR"

if [ ! -f /app/apps/api/.dev.vars ]; then
  echo "[api] Warning: /app/apps/api/.dev.vars not found. Copy apps/api/.dev.vars.example to apps/api/.dev.vars." >&2
fi

echo "[api] Applying local D1 migrations (persisted at $PERSIST_DIR)..."
npx wrangler d1 migrations apply rugrush-db --local --persist-to "$PERSIST_DIR" --force

echo "[api] Starting Wrangler dev server on 0.0.0.0:$PORT..."
exec npx wrangler dev \
  --local \
  --ip 0.0.0.0 \
  --port "$PORT" \
  --persist-to "$PERSIST_DIR" \
  --test-scheduled \
  --show-interactive-dev-session=false
