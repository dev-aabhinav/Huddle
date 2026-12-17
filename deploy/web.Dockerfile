# syntax=docker/dockerfile:1
# The web app served by Nginx, which also load-balances /api and /socket.io across the API
# instances (deploy/nginx.conf). Used by deploy/docker-compose.scale.yml. Build from the repo root:
#   docker build -f deploy/web.Dockerfile -t huddle-web .

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
# Optional "extra_ca" secret for TLS-inspecting networks; see server/Dockerfile.
RUN --mount=type=secret,id=extra_ca,required=false \
    NODE_EXTRA_CA_CERTS=$([ -f /run/secrets/extra_ca ] && echo /run/secrets/extra_ca) \
    npm ci --workspace client --include-workspace-root=false
COPY client/ client/
# Same origin as the API (Nginx serves both), so no VITE_SOCKET_URL: the socket uses this origin.
RUN npm run build --workspace client

FROM nginx:1.28-alpine
# Each proxied WebSocket holds TWO connections (browser -> Nginx, Nginx -> API). The default 1,024
# per worker refused connections in the load test at about 2,000 sockets (bench/results/). The
# grep makes the build fail if the base image ever changes that line.
RUN sed -i 's/worker_connections *1024;/worker_connections 10240;/' /etc/nginx/nginx.conf \
 && grep -q 'worker_connections 10240;' /etc/nginx/nginx.conf
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/client/dist /usr/share/nginx/html
