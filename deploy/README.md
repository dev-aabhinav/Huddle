# Deployment files

| File                                                   | What it is                                                                       |
| ------------------------------------------------------ | -------------------------------------------------------------------------------- |
| [`../server/Dockerfile`](../server/Dockerfile)         | The API image: compiled JavaScript + production dependencies, runs as `node`     |
| [`web.Dockerfile`](web.Dockerfile)                     | The built React app served by Nginx, which also balances `/api` and `/socket.io` |
| [`nginx.conf`](nginx.conf)                             | That Nginx: static files, SPA fallback, load balancing, WebSocket upgrade        |
| [`docker-compose.scale.yml`](docker-compose.scale.yml) | Two API instances + Nginx + MongoDB + Redis on one machine (ADR 0031)            |

See [`docs/adr/0019-hosting.md`](../docs/adr/0019-hosting.md) for where each part runs in production
(M8). The two-instance stack is a **local demonstration and load-test target**. Production starts
with one instance on a free tier.

## Run two API instances locally

From the repository root:

```bash
docker compose -f deploy/docker-compose.scale.yml up -d --build --wait
```

Then open http://localhost:8080. Sign-up codes appear in the API logs: this stack uses the console
email sender.

```bash
docker compose -f deploy/docker-compose.scale.yml logs -f api1 api2
```

Check that both dependencies are up, through Nginx:

```bash
curl http://localhost:8080/api/health/ready
```

The expected answer is `{"status":"ready","checks":{"mongo":"up","redis":"up"}}`.

Stop the stack. Add `-v` to also delete its database volume.

```bash
docker compose -f deploy/docker-compose.scale.yml down
```

The stack uses its own project name, network, database and ports:

- web: 8080;
- MongoDB: 27018;
- Redis: 6380.

So it runs next to the development stack without touching it.

### Behind a proxy that inspects TLS

Some company networks inspect TLS, and so do some cloud sandboxes. There, `npm ci` inside the build
fails, because the container does not trust the proxy's certificate. Build the two images with that
CA as a build secret. It is used only during `npm ci` and is never stored in an image layer. Then
start the stack without `--build`:

```bash
docker build --network host --secret id=extra_ca,src=/path/to/ca.pem -f server/Dockerfile -t huddle-scale-api .
```

```bash
docker build --network host --secret id=extra_ca,src=/path/to/ca.pem -f deploy/web.Dockerfile -t huddle-scale-web .
```

```bash
docker compose -f deploy/docker-compose.scale.yml up -d --wait
```

After rebuilding only the API image, restart `web` too. Nginx looks up `api1` and `api2` once, at
startup, and recreated containers can get new addresses.

## How traffic is spread

Nginx picks the instance by hashing a key:

- **Socket.IO long-polling requests** (`?transport=polling&sid=...`) hash by client IP. Every request
  of one polling session must reach the instance that holds it.
- **WebSocket connections** hash by a per-request id, so each new socket can land on either
  instance. A WebSocket is one long TCP connection, so it needs no stickiness.

Messages between users on different instances travel through the Redis adapter.

## Load test

See [`bench/socket-load.mts`](../bench/socket-load.mts) and its results in
[`bench/results/`](../bench/results/).
