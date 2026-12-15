# surveillance_mcp

Tango's threat-intel service. It matches each asset's services and versions to
known CVEs, warns about vulnerabilities before a CVE exists, and serves both to
Tango and to AI agents as an MCP server. Build plan: `../SURVEILLANCE_MCP_PLAN.md`.

It is a self-contained Python project inside the Go repo: nothing here imports
Go code, and the Tango image's build context excludes this folder.

## Run locally

```bash
cp .env.example .env          # then fill in the keys
uv sync
uv run python -m surveillance_mcp
```

On start it applies pending migrations, starts the background jobs, and serves
MCP over streamable HTTP at `http://127.0.0.1:8010/mcp`. For a local agent over
stdio instead, set `MCP_TRANSPORT=stdio`.

Browse the tools with the MCP inspector (needs Node):

```bash
uv run mcp dev src/surveillance_mcp/server.py
```

## Feeds, matching and the CLI

| Job (scheduler) | Every | What |
|---|---|---|
| `cvelist_delta` | 1 h | CVE List delta releases (CNA ranges, CISA Vulnrichment) |
| `nvd_changes` | 2 h | NVD changes; first run backfills everything if `NVD_BACKFILL=true` |
| `kev` / `epss` | 6 h / 24 h | Full replace |
| `github_advisories` | 1 h | Reviewed advisories with package ranges (first run: all of them) |
| `tango_services` | 1 h | Tango assets -> `asset_services` (httpx technologies, Nmap ports) -> matches |
| `rematch_changed` | 30 min | Re-match services whose product's CVEs changed |
| `rematch_all` | 24 h | Re-match everything |

With `NVD_BACKFILL=false`, a product's CVEs are fetched from NVD (and OSV
for libraries) the first time a service runs it (`ONDEMAND_LOADING`).

Run any job once by hand:

```bash
uv run python -m surveillance_mcp sync kev        # also: nvd cvelist cvelist-baseline epss github tango rematch
uv run python -m surveillance_mcp load-cve CVE-2024-4577
```

Matching confidence follows the design doc: **certain** (identified product,
version in range), **firm** (distro build that may carry a backport, or a
range that only applies on an OS the host is not known to run), **tentative**
(version unknown and the CVE affects every version; hidden from
`query_exposure` unless `min_confidence="tentative"`). A service with a known
version never matches an unbounded NVD range: those are old entries with no
range recorded. Product names map to NVD through `matching/cpe.py`; every
alias there was checked against NVD's CPE dictionary.

## Early warning and alerts

Each cycle (`EARLY_WARNING_INTERVAL_MIN`) searches the watched products (every
product some org runs) with Exa, falling back to Tavily, within a share of
`SEARCH_DAILY_CAP`. New pages go through the FAST model into a fixed schema
(no tools; page text is fenced as untrusted data), are clustered into issues
by CVE id or product + bug class, and scored by source tier (`early_warning/
trust.py`). Advisory and Urgent alerts are per org, one per level; Urgent
needs the DEEP model's agreement. Alerts are posted to Tango's notification
bar with `TANGO_NOTIFY_KEY` (= the backend's `NOTIFY_SERVICE_KEY`); until that
is set they stay queued and are retried. Every LLM call is logged with its cost
in `intel.intel_llm_call`, capped by `LLM_DAILY_BUDGET_USD`.

The replay test (`tests/test_early_warning.py`) feeds real June 2024 search
results for PHP-CGI (CVE-2024-4577, published June 9) through the pipeline:
an exposed Windows host gets an Advisory on June 6 and Urgent on June 7.

## Findings in Tango

Certain and firm CVE matches (`FINDINGS_MIN_CONFIDENCE`) are mirrored into
Tango's `vulnerabilities` table, so they appear in Findings and can be
triaged there. Rows this service owns have a `finding_hash` starting with
`intel:`. When a match goes away, its finding is deleted unless someone has
triaged it; a triaged finding is kept and tagged `no-longer-matched`. Matches
that are KEV-listed or CVSS 9+ also notify the org (urgent when KEV-listed on
an internet-facing host), once per match.

## Knowledge graph (Phase 3)

- **Graph:** MITRE CWE, CAPEC and ATT&CK load weekly (`sync mitre`), with
  edges CWE -> CAPEC -> ATT&CK in `intel_edge`. CVE -> CWE comes from the
  feeds; CVE -> product, asset, exploit and KEV are read from their own tables.
- **Search:** exact ids first (CVE, CWE, CAPEC, T-numbers), then PostgreSQL
  full-text search everywhere, plus semantic search (OpenRouter embeddings,
  `INTEL_EMBEDDING_MODEL`, default `baai/bge-m3`) where pgvector is installed.
  Without pgvector, migration 008 skips the vector table and search stays
  keyword-based; nothing fails.
- **Answers:** `explain_cve` and `search_knowledge` give the DEFAULT model
  (DEEP with `deep=true`) the graph context as JSON and require [n] citations.
  The model sees counts and product/versions of your exposure, never
  hostnames; the host list is returned alongside, org-filtered. If the model
  call fails, the attack path, exploit status, assets and sources still come
  back.

## Tests and lint

```bash
uv run pytest                 # database tests are skipped; tests never use the network
TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/intel_test uv run pytest
uv run ruff check . && uv run ruff format --check .
```

`TEST_DATABASE_URL` must point at a **throwaway** database: the tests drop and
recreate its `intel` schema. Tests never use the `DATABASE_URL` from `.env`.

## Callers and org scoping

Callers use the credentials Tango already issues, verified against Tango's own
tables (`api_keys`, `users`, `orgs`) in the shared database:

- a Tango API key: `X-API-Key: tng_...` (or `Authorization: Bearer tng_...`);
- a Tango login token: `Authorization: Bearer <jwt>`, which needs
  `TANGO_JWT_SECRET` set to the backend's JWT signing key.

Every HTTP request without a valid credential gets `401`. Over stdio, the
session acts as the owner of `MCP_STDIO_API_KEY`.

Org rules follow Tango's: below super_admin, every tool is limited to the
caller's own org, and naming another org is an error. A super_admin may pass
`org` (name or UUID) or omit it to see every org. Emerging issues appear only
when they touch the caller's assets, and Watch-level issues are super_admin
only. `ingest_services` needs analyst or higher, and takes the asset's org from
Tango's `assets` row, never from the caller.

Stricter than Tango: an API key stops working when its creator is disabled,
callers in a non-`active` org are refused, and role and org for a JWT are read
from `users`, not from the token. Tango keeps logout revocation in memory, so a
logged-out token stays valid here until it expires.

## Database

Every table lives in the `intel` schema, beside Tango's tables in `public`.
Migrations are numbered files in `migrations/`, applied in order at startup and
recorded in `intel.intel_schema_version` with a checksum. Never edit an applied
migration; add a new one. An edited migration stops the service at startup.

In production, connect as a dedicated least-privilege role instead of Tango's
own user. `deploy/intel_role.sql` creates `intel_svc`, which owns the `intel`
schema, reads only `orgs`, `assets` and the needed columns of `users` and
`api_keys` (never `password_hash`), and reads and writes `vulnerabilities` for
findings. Run it once as the database owner, after Tango has started once:

```bash
psql "$TANGO_DATABASE_URL" -v intel_password="$(openssl rand -hex 24)" \
     -f surveillance_mcp/deploy/intel_role.sql
```

Then set `DATABASE_URL=postgresql://intel_svc:<password>@<host>:<port>/<tango-db>`.
The script is safe to re-run and takes over an `intel` schema the service
already created under Tango's user. It also creates pgvector in the `intel`
schema where available (that needs the owner's privileges).

## Layout

| Path | Role |
|---|---|
| `__main__.py` | Entry point: migrate, start scheduler, serve MCP |
| `config.py` | Every env var, typed, validated at startup |
| `db.py` | asyncpg pool, migration runner, health |
| `http.py` | Shared HTTP client, per-host rate limits, retries |
| `scheduler.py` | Job table. Jobs still marked `@stub` are skipped |
| `server.py` | MCP tool registrations only |
| `sources/` | One module per feed: fetch, normalize, upsert |
| `matching/` | Service to CVE matching, no network calls |
| `tango/` | Read assets from Tango, post notifications |
| `early_warning/` | Search, extraction, clustering, scoring, lifecycle |
| `llm/openrouter.py` | The only place that calls an LLM |
| `graph/` | Knowledge graph, Phase 3 |

Unbuilt functions carry `@stub` (see `_stub.py`): they keep their signature,
raise `NotImplementedError`, and are skipped by the scheduler. Implementing one
means deleting its `@stub` line.

## Deploy on Dokploy

Create a Compose service from this repository with Compose Path
`./surveillance_mcp/docker-compose.yaml`, and paste `.env.example` (filled in)
into its Environment tab. It joins `dokploy-network` and is not exposed
publicly; Tango and agents reach it at `http://surveillance-mcp:8010/mcp`.

To run the container locally, create the network first:

```bash
docker network create dokploy-network
docker compose up --build
```
