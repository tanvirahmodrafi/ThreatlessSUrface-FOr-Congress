# Local stack

Tango's whole product on one machine (Kiri, Docker Desktop or OrbStack),
built from the same Dockerfiles as the Dokploy deploy:

| Service | What | Reach it at |
|---|---|---|
| `postgres` | Its own PostgreSQL 17 with pgvector (volume `pgdata`) | inside the stack |
| `tango` | API, `build/docker/Dockerfile` with the recon toolchain | http://localhost:18002 |
| `frontend` | Web UI, `Frontend/Dockerfile` (nginx, proxies the API) | http://localhost:8088 |
| `surveillance-mcp` | Threat-intel service (`surveillance_mcp/`) | http://localhost:18010/mcp |

```bash
cd build/deploy/local
./setup.sh                      # once: .env with random secrets
docker compose up -d --build    # first build installs every recon tool: slow
docker compose logs -f tango
```

Sign in with `SUPERADMIN_USERNAME` / `SUPERADMIN_PASSWORD` from `.env`.

- The stack never touches a deployed database: it has its own PostgreSQL. The
  intel service treats it as "Tango's database" exactly as on Dokploy, and
  reads its feed and LLM keys from `surveillance_mcp/.env`.
- Notifications work end to end: the intel service posts with
  `NOTIFY_SERVICE_KEY`, and alerts appear in the UI's bell.
- Ports bind to `127.0.0.1` only.
- The intel service was renamed from `surveilence-mcp`. A stack started before
  the rename keeps that old container running next to the new one: bring it
  up once with `docker compose up -d --build --remove-orphans`.
- Stop: `docker compose down`. Wipe data too: `docker compose down -v`.
- The backend reads no settings file: some engines (Kiri) cannot bind-mount
  a single file, so the few values `../dokploy/tango-settings.yaml` changes
  are passed as `TANGO_*` environment overrides in `docker-compose.yaml`.
- The first backend build needs ~40 GB free on the host: the builder cache
  alone reaches ~30 GB. `docker buildx prune` frees it afterwards (the next
  build is then slow again).
- The backend build compiles Go inside the VM (`GOGC=50`, one package at a
  time). If it is killed for memory, give the VM more RAM (4 GB+ free).
