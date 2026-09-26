# ---- build stage ----
FROM node:22-slim AS build
WORKDIR /repo
RUN corepack enable

# Manifests, lockfile and .npmrc first, for layer caching.
#
# The lockfile and .npmrc are NOT optional here, and leaving them out was silent:
#   * With no lockfile, `pnpm install` resolved fresh from the registry, so the
#     image shipped a different dependency tree than CI tested. Measured on the
#     previous Dockerfile: 149 packages differed, including @aws-sdk/client-s3
#     3.1069.0 -> 3.1138.0 — the client that signs KYC document URLs.
#   * With no .npmrc, pnpm fell back to its default *isolated* linker while CI
#     and every developer machine use `node-linker=hoisted`. Production resolved
#     modules differently from everywhere the code was ever run.
#
# --frozen-lockfile validates the lockfile against EVERY workspace importer, so
# all seven manifests must be present even though only two are installed. Adding
# a workspace package without listing it here fails the build loudly — which is
# the intended behaviour, not an inconvenience.
COPY pnpm-workspace.yaml pnpm-lock.yaml .npmrc package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY api/package.json api/
COPY admin/package.json admin/
COPY site/package.json site/
COPY mobile/packages/mobile-core/package.json mobile/packages/mobile-core/
COPY mobile/apps/teacher/package.json mobile/apps/teacher/
COPY mobile/apps/parent/package.json mobile/apps/parent/

# `<pkg>...` selects the package *and its dependencies*, so @sua/shared comes in
# with @sua/api. The clients are not installed — this image only runs the API.
RUN pnpm install --frozen-lockfile --filter "@sua/api..." --filter "@sua/shared..."

# Source + build (shared first, then api). The root .dockerignore keeps the
# host's node_modules out, so this no longer overwrites the install above.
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
# as a separate release step in environments that prefer that — render.yaml
# does exactly that via preDeployCommand, so it runs once per release rather
# than once per replica.)
CMD ["sh", "-c", "node api/dist/database/migrate.cli.js && node api/dist/main.js"]
