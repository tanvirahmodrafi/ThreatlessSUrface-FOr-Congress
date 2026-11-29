# Single-tenant deployment

Every customer gets their own Tango container, reachable at `<customer>.<domain>`.
All instances run the same image. Each one has its own database, workspaces,
secrets and run cap. A shared Caddy proxy terminates HTTPS and routes each
subdomain to its container.

```
               ┌──────────────── one host ────────────────┐
 acme.x.io ──▶ │ Caddy ──▶ tango-acme   (/data, workspaces) │
 globex.x.io ─▶│   │   ──▶ tango-globex (/data, workspaces) │
               │   └─ network: tango-edge                  │
               └──────────────────────────────────────────┘
```

## Layout

| Path | Purpose |
|------|---------|
| `instance/docker-compose.yaml` | The single-customer stack (one `server` service) |
| `instance/tango-settings.yaml` | Shared, secret-free settings, mounted as `config.yaml` |
| `proxy/` | Caddy edge; `proxy/sites/<customer>.caddy` is one route per customer |
| `customers/<customer>/.env` | That customer's secrets and sizing (gitignored, mode 600) |
| `new-customer.sh` | Provision an instance and its route |
| `upgrade.sh` | Move one, several or all customers to a new image, with rollback |
| `remove-customer.sh` | Stop an instance (keeping data), or `--purge` it |
| `customer.sh` | Any `docker compose` command against one instance |

## One-time host setup

```bash
# Build and push the image from the repo root (API-only; the web UI is the
# separate Frontend/ service)
docker build -f build/docker/Dockerfile -t ghcr.io/<org>/tango:v5.2.0 .
docker push ghcr.io/<org>/tango:v5.2.0

# On the host, with this directory copied over
docker network create tango-edge
ACME_EMAIL=ops@example.com docker compose -p tango-proxy -f proxy/docker-compose.yaml up -d
```

DNS: point `*.<domain>` (or each customer's record) at the host. Caddy gets a
certificate for each subdomain automatically, so ports 80 and 443 must be open.

## Customers

```bash
DOMAIN=threadless.io TANGO_IMAGE=ghcr.io/<org>/tango:v5.2.0 ./new-customer.sh acme
# Sizing per plan:
MAX_RUNS=4 CPU_LIMIT=4 MEM_LIMIT=8g DOMAIN=... TANGO_IMAGE=... ./new-customer.sh bigco

./customer.sh --list
./customer.sh acme logs -f
./upgrade.sh ghcr.io/<org>/tango:v5.3.0 acme      # canary one customer
./upgrade.sh ghcr.io/<org>/tango:v5.3.0 --all     # then everyone
./remove-customer.sh acme                         # offline, data kept
```

To change a customer's sizing, edit their `.env` and run `./customer.sh <name> up -d`.

## How overload is prevented

There are two layers per instance:

1. **`TANGO_SERVER_MAX_CONCURRENT_RUNS`** (`server.max_concurrent_runs`). The
   server runs at most this many workflows at once. That covers every server
   entry point: the runs API, schedules, webhooks, event/cron/watch triggers and
   the queue poller. Extra runs wait as `pending` and start as slots free up (not strictly first-in, first-out). Cancelling
   a waiting run stops it from ever starting. `0` means unlimited, which is the
   default outside this deployment.
2. **Container limits** (`CPU_LIMIT`, `MEM_LIMIT`, `PIDS_LIMIT`). These are a hard
   ceiling so a single heavy scan can't take over the host.

Set `MAX_RUNS` and the container limits together, based on what a real scan of
your heaviest profile uses (`docker stats` during a canary run).

## Things to know

- **Persistence.** Only `/data` (SQLite DB, snapshots) and `/root/workspaces-tango`
  (scan output plus each workspace's `scan.db`) are volumes. Workflows, tools and
  wordlists come from the image, so upgrading the image updates them. Back up
  both volumes and `customers/`.
- **Never rotate `TANGO_SERVER_JWT_SECRET_SIGNING_KEY` on a live instance.** It
  also derives the key that encrypts stored auth profiles.
- **All instances on a host share its public IP** for outbound scanning. Rate
  limits or blocks caused by one customer affect the others on that host. Move a
  noisy customer by copying their two volumes and `.env` to another host.
- **Moving a customer:** `./customer.sh acme down`, copy the volumes
  (`tango-acme_data`, `tango-acme_workspaces`) and `customers/acme/`, run
  `./customer.sh acme up -d` on the new host, add the route, then repoint DNS.
