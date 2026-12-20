# ==============================================================================
# Stage 1: Build (TypeScript derleme)
# ==============================================================================
FROM --platform=$BUILDPLATFORM node:20-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# ==============================================================================
# Stage 2: Production Runtime (Minimal, non-root)
# ==============================================================================
FROM node:20-alpine AS runtime

# Git ve Docker CLI / Compose v2 araçlarını kur (host Docker daemon ile konuşmak için)
RUN apk add --no-cache git docker-cli docker-cli-compose ca-certificates tzdata

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=4090
ENV STATE_DIR=/app/data

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY apps.json ./apps.json

# Non-root kullanıcı ve veri dizini oluştur
RUN addgroup -S upgrader && adduser -S -G upgrader upgrader \
  && mkdir -p /app/data /workspace \
  && chown -R upgrader:upgrader /app /workspace

USER upgrader

EXPOSE 4090

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4090) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/index.js"]
