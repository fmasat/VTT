# VTT — imagen para servidor (red local o internet detrás de un proxy con HTTPS; ver DEPLOY.md)
FROM node:22-bookworm-slim AS deps
WORKDIR /app
# por si better-sqlite3 no encuentra binario precompilado para la plataforma
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY packages/core/package.json packages/core/
COPY packages/lancer/package.json packages/lancer/
COPY packages/schemas/package.json packages/schemas/
COPY packages/adapter-sqlite/package.json packages/adapter-sqlite/
RUN npm ci

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0 VTT_DB=/data/vtt.sqlite VTT_BACKUP_DIR=/data/backups
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN mkdir -p /data && chown -R node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npm", "start"]
