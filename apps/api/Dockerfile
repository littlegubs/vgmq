# docker build -f apps/api/Dockerfile --build-arg PORT=3000 -t vgmq-api .
ARG NODE_IMAGE=node:26-slim
ARG FFMPEG_IMAGE=mwader/static-ffmpeg:9.0@sha256:b90574a4e2ae62b763c39c384526689e7eb435da6398f4fb3f6c3f1c6a14ce33
ARG PORT=3000

FROM ${FFMPEG_IMAGE} AS ffmpeg

FROM ${NODE_IMAGE} AS pruner
ENV CI=true
RUN npm install -g pnpm@12.21.0 turbo@2.11.13
WORKDIR /app
COPY . .
RUN turbo prune vgmq-api --docker

FROM ${NODE_IMAGE} AS builder
ENV CI=true
RUN npm install -g pnpm@12.21.0 turbo@2.11.13
WORKDIR /app
COPY --from=pruner /app/out/json/ .
RUN pnpm install --frozen-lockfile
COPY --from=pruner /app/out/full/ .
RUN turbo run build --filter=vgmq-api

# Separate prod-only install (hoisted linker) so @vgmq/db's @nestjs/common peer
# dependency resolves once devDependencies are excluded.
FROM ${NODE_IMAGE} AS prod-deps
ENV CI=true
RUN npm install -g pnpm@12.21.0
WORKDIR /app
COPY --from=pruner /app/out/json/ .
RUN pnpm install --frozen-lockfile --prod --config.node-linker=hoisted

FROM ${NODE_IMAGE} AS runner
ARG PORT
ENV NODE_ENV=production
ENV PORT=${PORT}
# Static Alpine-built ffmpeg checks /etc/ssl/cert.pem; Debian slim installs ca-certificates here.
ENV SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
WORKDIR /app/apps/api

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Kept at /usr/bin so FFMPEG_PATH=/usr/bin/ffmpeg in infra/prod/cloud-run.tf resolves.
COPY --from=ffmpeg /ffmpeg /usr/bin/ffmpeg

RUN groupadd --system --gid 1001 nodejs && useradd --system --uid 1001 --gid nodejs nestjs
COPY --from=prod-deps --chown=nestjs:nodejs /app /app
COPY --from=builder --chown=nestjs:nodejs /app/apps/api/dist ./dist
COPY --from=builder --chown=nestjs:nodejs /app/packages/db/dist /app/packages/db/dist
COPY --from=builder --chown=nestjs:nodejs /app/packages/db/src/migrations /app/packages/db/src/migrations
USER nestjs

EXPOSE ${PORT}
CMD ["node", "dist/src/main.js"]
