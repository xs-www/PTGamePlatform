ARG NODE_IMAGE=node:22-bookworm-slim
ARG CADDY_IMAGE=caddy:2-alpine
FROM ${NODE_IMAGE} AS workspace
ARG NPM_REGISTRY=https://registry.npmjs.org/
WORKDIR /app
RUN apt-get -o Acquire::Retries=3 update && apt-get -o Acquire::Retries=3 install -y --no-install-recommends ca-certificates openssl && rm -rf /var/lib/apt/lists/* \
    && npm install --global pnpm@11.7.0 --registry="$NPM_REGISTRY" --fetch-timeout=900000 --fetch-retries=3
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/core/package.json apps/core/package.json
COPY apps/deploy-controller/package.json apps/deploy-controller/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/sdk/package.json packages/sdk/package.json
COPY packages/cocos-adapter/package.json packages/cocos-adapter/package.json
# A frozen install becomes mandatory after the first verified lockfile is generated.
RUN if [ -f pnpm-lock.yaml ]; then pnpm install --frozen-lockfile --registry="$NPM_REGISTRY"; else pnpm install --no-frozen-lockfile --registry="$NPM_REGISTRY"; fi
COPY . .

FROM workspace AS core-build
RUN pnpm --filter @gameplatform/sdk build \
    && pnpm --filter @gameplatform/cocos-adapter build \
    && pnpm --filter @gameplatform/core db:generate \
    && pnpm --filter @gameplatform/core build

FROM core-build AS core
ENV NODE_ENV=production CORE_PORT=3001
RUN mkdir -p /app/game-data && chown node:node /app/game-data
USER node
EXPOSE 3001
CMD ["node", "apps/core/dist/main.js"]

FROM core-build AS migrate
USER node
CMD ["node", "apps/core/node_modules/prisma/build/index.js", "migrate", "deploy", "--schema", "apps/core/prisma/schema.prisma"]

FROM workspace AS controller-build
RUN pnpm --filter @gameplatform/deploy-controller build

FROM controller-build AS deploy-controller
ENV NODE_ENV=production
WORKDIR /app
CMD ["node", "apps/deploy-controller/dist/main.js"]

FROM workspace AS web-build
RUN pnpm --filter @gameplatform/web build

FROM ${CADDY_IMAGE} AS web
COPY infra/Caddyfile /etc/caddy/Caddyfile
COPY --from=web-build /app/apps/web/dist /srv
EXPOSE 28600
