# syntax=docker/dockerfile:1
# The API as a container image. Build from the REPOSITORY ROOT (the npm workspace lockfile is there):
#   docker build -f server/Dockerfile -t huddle-api .
#
# Two stages: "build" has the compiler and dev tools; the final image gets only the compiled
# JavaScript and production dependencies, so it is smaller and has less to attack.

FROM node:22-bookworm-slim AS build
WORKDIR /app
# Copy the package manifests first: Docker caches this layer, so `npm ci` only runs again when
# dependencies change, not on every code change.
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
# The optional "extra_ca" secret is for networks that inspect TLS (a company proxy): pass
# `--secret id=extra_ca,src=<ca.pem>` and npm trusts that CA for this step only. It is never
# stored in an image layer. Without it, nothing changes.
RUN --mount=type=secret,id=extra_ca,required=false \
    NODE_EXTRA_CA_CERTS=$([ -f /run/secrets/extra_ca ] && echo /run/secrets/extra_ca) \
    npm ci --workspace server --include-workspace-root=false
COPY server/ server/
RUN npm run build --workspace server

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
# Production dependencies only (no TypeScript, Vitest, ESLint...). argon2 ships prebuilt binaries.
RUN --mount=type=secret,id=extra_ca,required=false \
    NODE_EXTRA_CA_CERTS=$([ -f /run/secrets/extra_ca ] && echo /run/secrets/extra_ca) \
    npm ci --workspace server --include-workspace-root=false --omit=dev && npm cache clean --force
COPY --from=build /app/server/dist server/dist
WORKDIR /app/server
# Don't run as root inside the container: the official image has a "node" user for this.
USER node
EXPOSE 4000
# The platform (or Compose) asks this every few seconds; unhealthy instances get no traffic.
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://localhost:'+(process.env.PORT||4000)+'/api/health/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/server.js"]
