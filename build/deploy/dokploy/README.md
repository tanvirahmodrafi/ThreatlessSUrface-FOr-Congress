# Deploying Tango on Dokploy

Two services plus a database, all in one Dokploy project:

```
browser ──https──> frontend (nginx, port 80)  ──dokploy-network──> tango (API, port 8002) ──> PostgreSQL
                   serves the UI, proxies                          http://tango-backend:8002
                   /tango /ws /health /server-info
```

The browser only ever talks to the frontend's domain. nginx forwards the API
paths to the tango service over Dokploy's internal network, so there is no CORS
setup and no API URL baked into the UI build.

## 1. Database

**Create Service → Database → PostgreSQL**. Deploy it and copy its
**Internal Connection URL**. Any reachable PostgreSQL 13+ also works. Tango
creates its tables on first start.

## 2. Backend (tango)

**Create Service → Compose**:

| Setting | Value |
|---------|-------|
| Source | this Git repository and branch |
| Compose Path | `./build/deploy/dokploy/docker-compose.backend.yaml` |

**Environment** tab — the BACKEND section of [`.env.example`](.env.example):

```bash
DATABASE_URL=postgres://tango:<password>@<internal-host>:5432/tango?sslmode=disable
SUPERADMIN_USERNAME=<login username>
SUPERADMIN_PASSWORD=<login password>
JWT_SECRET=<openssl rand -hex 32>
WORKSPACE_PREFIX_KEY=<openssl rand -hex 8>
```

`JWT_SECRET` also encrypts stored auth profiles; never change it once in use.
Percent-encode `@ : /` in the database password (`%40 %3A %2F`).

No domain is needed: the frontend reaches it internally as `tango-backend`.
Add one (service `tango`, port `8002`) only if you want direct API access.

Deploy. The first build installs the full recon toolchain, so it takes a while.

> **Small VPS?** The backend compiles the Go binary with `-tags cloud` (Pulumi +
> cloud SDKs), which needs **~4 GB+ RAM** to link — on a 2 GB box the build is
> OOM-killed (`signal: killed` / exit 137). Either add swap
> (`fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile &&
> swapon /swapfile`, then persist it in `/etc/fstab`), or — better — build the
> image in CI instead of on the VPS: run the **`deploy-images`** GitHub Actions
> workflow (`.github/workflows/deploy-images.yml`), make the GHCR package
> pullable, then switch this service to the `image:` line in the compose file
> and redeploy. The VPS then only pulls, never compiles.

## 3. Frontend

**Create Service → Compose** again:

| Setting | Value |
|---------|-------|
| Source | the same repository and branch |
| Compose Path | `./build/deploy/dokploy/docker-compose.frontend.yaml` |

**Environment** tab — the FRONTEND section, usually just the default:

```bash
TANGO_BACKEND_URL=http://tango-backend:8002
```

**Domains → Add Domain**: service `frontend`, port `80`, HTTPS on. Deploy.

### Create the login account (required — do this once)

The web UI login (`POST /tango/api/product/login`) authenticates against the
product **users** table, **not** the `SUPERADMIN_*` env vars (those only feed a
legacy engine endpoint the UI never calls). A fresh deploy has no user row yet,
so login returns `401 Invalid credentials` until you seed one. After the backend
is up, open its **Terminal/Exec** in Dokploy (into the running `tango` container)
and run:

```bash
tango user seed-admin <your-email> --password '<strong-password>'
```

That creates the first `super_admin`; log in at your domain with that email and
password. Add teammates later with their own scoped accounts instead of sharing
one login: `tango user create <email> --password '<pass>' --role admin`
(roles: `super_admin` > `admin` > `analyst` > `viewer`).

To open raw artifact files from the UI, enter `WORKSPACE_PREFIX_KEY` under
Settings (or set `VITE_WORKSPACE_PREFIX_KEY` before the frontend build, which
makes it visible in the public JS).

## Notes

- **Application services instead of Compose.** Nothing maps the short names
  above, so set the variables tango reads directly:
  `TANGO_DATABASE_URL`, `TANGO_SUPERADMIN_USERNAME`, `TANGO_SUPERADMIN_PASSWORD`,
  `TANGO_SERVER_JWT_SECRET_SIGNING_KEY`, `TANGO_SERVER_WORKSPACE_PREFIX_KEY`,
  plus Run Command `tango serve`.

- **Order doesn't matter.** nginx resolves the backend per request, so the
  frontend starts even while the backend is still building; API calls return
  502 until it is up, then recover on their own.
- **Different networks or servers?** Point `TANGO_BACKEND_URL` at the backend's
  public URL instead (e.g. `https://api.example.com`), and give the backend a
  domain.
- **Storage.** Runs, workspaces, assets, vulnerabilities and step results live in
  PostgreSQL; scan output files and snapshots in the backend's `workspaces` and
  `data` volumes. Back up all three.
- **The backend serves no web UI.** `tango serve` is API-only (`/` returns
  404); the UI is the separate frontend service. Expose only the frontend
  domain publicly.

## Running it locally

```bash
cd build/deploy/dokploy
cp .env.example .env                    # fill in the values
docker network create dokploy-network   # Dokploy normally provides it
docker compose -f docker-compose.backend.yaml up -d --build
docker compose -f docker-compose.frontend.yaml up -d --build
```

The frontend has no published port in the compose file; for a quick local look
add `ports: ["8080:80"]` to it.
