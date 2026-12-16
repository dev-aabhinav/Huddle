# Deployment files

This folder will hold the deployment configuration:

- `Dockerfile` for the API (M8),
- `docker-compose.scale.yml`: two or more API instances behind an Nginx load balancer with the
  Socket.IO Redis adapter (M7),
- `nginx.conf` for that load balancer (M7).

See [`docs/adr/0019-hosting.md`](../docs/adr/0019-hosting.md) for where each part runs.
