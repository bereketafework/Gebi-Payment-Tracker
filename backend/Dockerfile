# syntax=docker/dockerfile:1.7
# Gebi backend (API, worker and migrations share this image; APP_ROLE selects the role).
# Build context is the REPOSITORY ROOT (the rule bundle in rules/ is baked in):
#   docker build -f backend/Dockerfile -t gebi-api .

ARG NODE_IMAGE=node:26-bookworm-slim

# ---- dependencies --------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS deps
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY backend/package.json backend/package-lock.json backend/.npmrc ./
RUN --mount=type=cache,target=/root/.npm npm ci

# ---- build ---------------------------------------------------------------------------------------
FROM deps AS build
COPY backend/tsconfig.json backend/tsconfig.build.json backend/nest-cli.json backend/prisma.config.ts ./
COPY backend/prisma ./prisma
COPY backend/src ./src
RUN npx prisma generate && npx nest build && npm prune --omit=dev

# ---- runtime -------------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates tini \
  && rm -rf /var/lib/apt/lists/*
LABEL org.opencontainers.image.title="gebi-api" \
      org.opencontainers.image.description="Gebi API/worker: payment SMS ingestion, bank verification, multi-channel delivery"
ENV NODE_ENV=production \
    RULES_BUNDLE_PATH=/app/rules/bundle/bundle.json \
    RULES_FIXTURES_DIR=/app/rules/fixtures \
    NODE_OPTIONS=--enable-source-maps
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/package.json /app/prisma.config.ts ./
COPY --from=build --chown=node:node /app/prisma ./prisma
COPY --chown=node:node rules/bundle ./rules/bundle
COPY --chown=node:node rules/fixtures ./rules/fixtures
USER node
EXPOSE 3000 9464
# Probes the role's own port: API on PORT (3000), worker on METRICS_PORT (9464).
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "const w=process.env.APP_ROLE==='worker';fetch('http://127.0.0.1:'+(w?(process.env.METRICS_PORT||9464):(process.env.PORT||3000))+'/health/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/main.js"]
