# syntax=docker/dockerfile:1.7
# One Dockerfile, three targets (node apps, migrate/seed reuses the worker image, web).
# `turbo prune` gives each image only the workspace packages it depends on, so a change in
# apps/web never invalidates the api/worker install layers and vice versa.

FROM node:24-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=1
RUN corepack enable
WORKDIR /repo

# ── prune: package.json/lockfile slice (json/) + sources (full/) for one workspace ─────────
FROM base AS pruner
ARG APP
COPY . .
RUN pnpm dlx turbo@2.11.13 prune @lomi/${APP} --docker

# ── node apps (api, worker): no build step, Node runs the TypeScript directly ──────────────
FROM base AS node-deps
COPY --from=pruner /repo/out/json/ .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --prod

FROM base AS node
ARG APP
ENV NODE_ENV=production
COPY --from=node-deps /repo/ .
COPY --from=pruner /repo/out/full/ .
# The seed (worker image) reads the sample documents.
COPY fixtures ./fixtures
ENV FIXTURES_DIR=/repo/fixtures
WORKDIR /repo/apps/${APP}
USER node
CMD ["node", "src/index.ts"]

# ── web: Vite build, served by nginx (which also proxies /api) ───────────────────────────────
FROM base AS web-build
COPY --from=pruner /repo/out/json/ .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY --from=pruner /repo/out/full/ .
RUN pnpm turbo run build --filter=@lomi/web

FROM nginx:1.27-alpine AS web
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=web-build /repo/apps/web/dist /usr/share/nginx/html
