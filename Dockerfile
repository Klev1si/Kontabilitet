# Kontabilist: imazhet e API-së dhe të web-it nga i njëjti Dockerfile.
#   docker build --target api -t kontabilist-api .
#   docker build --target web -t kontabilist-web .
# (deploy/docker-compose.yml i ndërton vetë.)

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

# Varësitë: vetëm manifestet, që shtresa të ripërdoret kur ndryshon vetëm kodi
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
# Web-i i dërgon /api/* te API-ja brenda rrjetit të Docker; adresa ngulitet gjatë ndërtimit.
ARG API_URL=http://api:4000
ENV API_URL=$API_URL NEXT_OUTPUT=standalone NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @kontabilist/api build && pnpm --filter @kontabilist/web build
# API-ja me varësitë e prodhimit vetëm
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm --filter @kontabilist/api deploy --prod --legacy /out/api \
 && rm -rf /out/api/src /out/api/test \
 && cp -r apps/api/dist apps/api/drizzle /out/api/

# ---------- API ----------
FROM node:22-bookworm-slim AS api
ENV NODE_ENV=production PORT=4000 ATTACHMENTS_DIR=/data/attachments
RUN mkdir -p /data/attachments && chown -R node:node /data
WORKDIR /app
COPY --from=build --chown=node:node /out/api ./
USER node
EXPOSE 4000
# Migrimet bëhen nga shërbimi "migrate" (me lidhjen e pronarit të bazës); API-ja lidhet vetëm si kontabilist_app.
CMD ["node", "dist/main.js"]

# ---------- Web ----------
FROM node:22-bookworm-slim AS web
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
