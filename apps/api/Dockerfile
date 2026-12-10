# Debian slim (glibc) is required for Cloudflare's workerd runtime (Alpine/musl is unsupported).
# ca-certificates is required so workerd can initialize TLS for outbound HTTPS calls.
FROM node:22-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install only the @rugrush/api workspace dependencies using the root lockfile.
COPY package.json package-lock.json ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/mobile/package.json ./apps/mobile/package.json
RUN npm ci --workspace=@rugrush/api --include-workspace-root=false

# Copy API configuration, migrations, source, and entrypoint.
COPY apps/api/wrangler.toml apps/api/tsconfig.json ./apps/api/
COPY apps/api/migrations ./apps/api/migrations
COPY apps/api/src ./apps/api/src
COPY apps/api/docker-entrypoint.sh ./apps/api/docker-entrypoint.sh
RUN chmod +x /app/apps/api/docker-entrypoint.sh && mkdir -p /data/wrangler

WORKDIR /app/apps/api

ENV PORT=8787 \
    WRANGLER_PERSIST_DIR=/data/wrangler \
    WRANGLER_SEND_METRICS=false \
    XDG_CONFIG_HOME=/tmp/.config \
    CI=true

EXPOSE 8787

ENTRYPOINT ["/app/apps/api/docker-entrypoint.sh"]
