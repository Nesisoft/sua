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

# Assemble exactly what the API runs from, under /prod, at the same paths.
#
# With node-linker=hoisted, `--filter` does not narrow the install above: it holds
# every workspace's dependencies, Expo and React Native included, and shipping it
# made the image 1.51 GB of which the API loads about a sixth. The two shortcuts
# both re-introduce drift (see api/scripts/prod-closure.cjs), so instead this
# copies the API's production dependency closure OUT of the lockfile-exact tree —
# same files, same versions, same hoisted paths CI ran against, just fewer of them.
#
# Then only what the API reads at runtime: its build output and migrations,
# api/certs (the database provider's root CA, which DATABASE_URL names with
# sslrootcert= to verify the server), @sua/shared's build output, and docs/
# (sua_engine_init.sql IS migration 0001; docs/legal/ backs the published policy
# pages and their archived versions). The lockfile and manifests ride along so
# the image records what it was built from.
RUN node api/scripts/prod-closure.cjs /repo /prod api packages/shared \
 && mkdir -p /prod/api /prod/packages/shared \
 && cp -r api/dist api/db api/certs api/package.json /prod/api/ \
 && cp -r packages/shared/dist packages/shared/package.json /prod/packages/shared/ \
 && cp -r docs /prod/docs \
 && cp package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc /prod/

# ---- runtime stage ----
# Plain node: the runtime never runs pnpm (the CLIs are called as
# `node api/dist/...cli.js`), so it carries no package manager and no source.
FROM node:22-slim AS runtime
WORKDIR /repo
ENV NODE_ENV=production

COPY --from=build /prod ./

EXPOSE 3000
# Apply migrations then start. (Run `node api/dist/database/migrate.cli.js`
# as a separate release step in environments that prefer that — render.yaml
# does exactly that via preDeployCommand, so it runs once per release rather
# than once per replica.)
CMD ["sh", "-c", "node api/dist/database/migrate.cli.js && node api/dist/main.js"]
