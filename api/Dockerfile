# ---- build stage ----
FROM node:22-slim AS build
WORKDIR /repo
RUN corepack enable

# Manifests first for better layer caching
COPY pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY api/package.json api/
RUN pnpm install

# Source + build (shared first, then api)
COPY . .
RUN pnpm --filter @sua/shared build && pnpm --filter @sua/api build

# ---- runtime stage ----
FROM node:22-slim AS runtime
WORKDIR /repo
RUN corepack enable
ENV NODE_ENV=production

COPY --from=build /repo ./

EXPOSE 3000
# Apply migrations then start. (Run `node api/dist/database/migrate.cli.js`
# as a separate release step in environments that prefer that.)
CMD ["sh", "-c", "node api/dist/database/migrate.cli.js && node api/dist/main.js"]
