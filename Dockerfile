# syntax=docker/dockerfile:1

# ---- Stage 1: install production dependencies (with native build tools) ----
FROM node:25-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# ---- Stage 2: minimal runtime image (no compilers) ----
FROM node:25-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app

COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node . .

ENV PORT=10000
EXPOSE 10000

# Liveness probe using Node's built-in fetch (no curl/wget dependency).
HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 10000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

USER node
CMD ["node", "src/index.js"]
