# surveillance_mcp: Build Plan

The threat-intel service for Tango. It matches each asset's services and versions
to known CVEs (Layer 1), warns about vulnerabilities the world is talking about
before a CVE exists (Layer 2), and serves both to Tango and to AI agents as an MCP
server. A knowledge graph for exploring vulnerabilities comes last.

Full design (data model, scoring, alert levels, lifecycle):
https://claude.ai/artifact/GMfHHAD8a81arCxm7hi5kN

The work runs in four phases, in order. Each phase ends with a "Done when" check;
do not start the next phase until it passes.

| Phase | What | Result |
|---|---|---|
| 0 | Folder, Python environment, env file | `uv run` works and every key loads |
| 1 | Project structure | Empty modules, DB migrations, a running MCP server with a health tool |
| 2 | Implementation | CVE matching, early warning, notifications to Tango |
| 3 | Knowledge graph (GraphRAG) | Users can ask "what does this CVE do, how bad is it" |

---

## Phase 0: Folder, environment and keys

### 0.1 Create the folder

At the repo root, next to `CLAUDE.md`:

```bash
mkdir surveillance_mcp && cd surveillance_mcp
```

It is a Python project inside a Go repo, so keep it self-contained: nothing in it
imports Go code, and the Go build ignores it. Add `surveillance_mcp/` to
`.dockerignore` so it never enters the Tango image's build context.

### 0.2 Python environment (uv)

Use `uv`, which is already installed. It pins Python, creates the venv and locks
dependencies in one tool. The machine's default Python is 3.10; the project pins
3.12, which uv downloads on its own.

```bash
uv init --package --name surveillance-mcp --python 3.12
uv venv                       # creates .venv/
uv add "mcp[cli]" httpx pydantic pydantic-settings asyncpg apscheduler \
       packaging tenacity structlog
uv add --dev pytest pytest-asyncio respx ruff
```

| Package | Why |
|---|---|
| `mcp[cli]` | Official MCP Python SDK (FastMCP) for the server and tools |
| `httpx` | Every outside API: NVD, CVE List, EPSS, KEV, GitHub, OSV, Exa, Tavily, OpenRouter |
| `pydantic`, `pydantic-settings` | Typed config from env; fixed schemas for LLM extraction |
| `asyncpg` | PostgreSQL |
| `apscheduler` | Hourly and daily jobs inside the service (no separate cron) |
| `packaging` | Version comparison for range matching |
| `tenacity` | Retries with backoff on rate limits (429/503) |
| `structlog` | JSON logs Dokploy can show |
| dev: `pytest`, `respx`, `ruff` | Tests with mocked HTTP, lint and format |

LLM calls go to OpenRouter's HTTP API with `httpx`, so no provider SDK is needed.

### 0.3 Env and git hygiene

Create these files in `surveillance_mcp/`:

- **`.env.example`** (committed): the THREAT INTEL section of
  `build/deploy/dokploy/.env.example`, plus the service's own settings:
  ```
  DATABASE_URL=postgres://...          # same Postgres as Tango, see 1.3
  TANGO_API_URL=http://tango-backend:8002
  TANGO_API_KEY=                       # for reading assets and posting notifications
  MCP_TRANSPORT=streamable-http        # or stdio for local agent use
  MCP_PORT=8010
  EARLY_WARNING_INTERVAL_MIN=60
  LOG_LEVEL=info
  ```
- **`.env`** (never committed): copy the real keys over from
  `build/deploy/dokploy/.env`. The repo's root `.gitignore` already ignores `.env`
  and keeps `.env.example`.
- **`.gitignore`**: `.venv/`, `__pycache__/`, `.pytest_cache/`, `.ruff_cache/`.
- **`.python-version`**: `3.12` (uv writes it).

**Done when:** `uv run python -c "from surveillance_mcp.config import settings; print(settings.model_dump().keys())"`
prints every setting name, and `git status` shows no `.env` and no `.venv`.

---

## Phase 1: Structure

Build the skeleton before any real logic: every module exists with its public
functions stubbed, the database tables exist, and the MCP server starts.

### 1.1 Layout

```
surveillance_mcp/
├── pyproject.toml
├── uv.lock
├── .env.example
├── .python-version
├── README.md                  # how to run locally and on Dokploy
├── Dockerfile
├── docker-compose.yaml        # Dokploy service (own space, on dokploy-network)
├── migrations/
│   ├── 001_intel_core.sql     # intel_cve, intel_cve_affected, intel_epss, intel_kev, intel_sync_state
│   ├── 002_intel_graph.sql    # intel_cwe, intel_capec, intel_attack_technique, intel_edge, intel_reference
│   ├── 003_org_scoped.sql     # asset_services, intel_match
│   └── 004_early_warning.sql  # intel_source, intel_signal, intel_issue, intel_issue_signal,
│                              # intel_issue_exposure, intel_alert
├── src/surveillance_mcp/
│   ├── __init__.py
│   ├── __main__.py            # `python -m surveillance_mcp` -> starts scheduler + MCP server
│   ├── config.py              # pydantic-settings: every env var, typed, validated at startup
│   ├── db.py                  # asyncpg pool, migration runner, small query helpers
│   ├── http.py                # shared httpx client, per-host rate limiters, retry policy
│   ├── scheduler.py           # APScheduler job table (see 2.6)
│   ├── server.py              # FastMCP app and tool registrations only
│   ├── sources/               # one file per feed, each: fetch -> normalize -> upsert
│   │   ├── nvd.py
│   │   ├── cvelist.py
│   │   ├── epss.py
│   │   ├── kev.py
│   │   ├── github.py          # advisories + PoC repo search
│   │   └── osv.py             # Packagist / npm libraries
│   ├── matching/
│   │   ├── cpe.py             # Nmap CPE 2.2 -> 2.3, product aliases
│   │   ├── versions.py        # version parsing and range checks
│   │   ├── matcher.py         # service -> CVEs, with confidence
│   │   └── scoring.py         # priority from CVSS, EPSS, KEV, exposure
│   ├── tango/
│   │   ├── client.py          # read assets/services from Tango's API
│   │   └── notify.py          # post notifications to Tango
│   ├── early_warning/
│   │   ├── search.py          # Exa (primary) and Tavily (follow-up, fallback)
│   │   ├── extract.py         # LLM: page text -> fixed signal schema, no tools
│   │   ├── cluster.py         # signals -> issues
│   │   ├── score.py           # signal score 0-100, alert level
│   │   └── lifecycle.py       # Confirmed / Not affected / Expired / Debunked
│   ├── llm/
│   │   └── openrouter.py      # one call() with tier = fast | default | deep
│   └── graph/                 # Phase 3, empty until then
└── tests/
    ├── fixtures/              # saved real API responses (NVD, Nmap output, search hits)
    ├── test_cpe.py
    ├── test_versions.py
    ├── test_matcher.py
    └── test_score.py
```

Rules that keep it clean:

- `server.py` only registers tools; each tool is a few lines calling into
  `matching/`, `early_warning/` or `graph/`.
- Every outside call goes through `http.py`, so rate limits and retries live in one
  place.
- Every LLM call goes through `llm/openrouter.py`, so the model tier, token
  counting and the spending log live in one place.
- Sources never touch matching, and matching never calls the network.

### 1.2 Database migrations

Plain numbered `.sql` files, applied in order by `db.py` at startup and recorded
in an `intel_schema_version` table. Table definitions follow the design doc's Data
model section. All `intel_*` tables live in a separate PostgreSQL schema
(`intel`) so they never collide with Tango's tables.

### 1.3 Connection to Tango (decide before Phase 2)

Proposed default, to confirm:

- **Database:** same PostgreSQL server as Tango, own schema `intel`, own DB user
  that can write `intel.*` and cannot touch Tango's tables.
- **Assets in:** the service reads assets and services from Tango's API with an
  API key (`tango/client.py`). Tango can also push them through the
  `ingest_services` tool after each scan finishes, for faster matching.
- **Alerts out:** the service posts to a Tango notification endpoint
  (`tango/notify.py`). That endpoint and the notification bar are built on the
  Tango side (`pkg/product` + `Frontend/`), tracked separately in 2.7.

### 1.4 Stub MCP server

`server.py` starts with one working tool, `health`, returning DB status and the
last sync time per source, and the other tools registered with stub bodies:
`match_service`, `get_cve`, `explain_cve`, `assets_affected_by`, `asset_exposure`,
`query_exposure`, `list_emerging_issues`, `get_emerging_issue`, `ingest_services`.

### 1.5 Container

`Dockerfile`: `python:3.12-slim`, `uv sync --frozen --no-dev`, run as a non-root
user, `CMD ["python", "-m", "surveillance_mcp"]`. `docker-compose.yaml` joins the
external `dokploy-network` so it reaches `tango-backend` and Postgres by name.

**Done when:** `uv run python -m surveillance_mcp` applies the migrations, the MCP
inspector (`uv run mcp dev src/surveillance_mcp/server.py`) lists all ten tools,
`health` answers, and `docker compose up` does the same.

---

## Phase 2: Implementation

In order. Each step is usable on its own before the next starts.

### 2.1 Feeds (sources/) — done Dec 4, 2026

| Source | Endpoint | First load | Then | Limits |
|---|---|---|---|---|
| NVD API 2.0 | `services.nvd.nist.gov/rest/json/cves/2.0`, header `apiKey` | Full pull, 2,000 per page via `startIndex` | `lastModStartDate`/`lastModEndDate` every 2 h (range ≤ 120 days) | 50 req / 30 s |
| CVE List | `CVEProject/cvelistV5` releases; single record `cveawg.mitre.org/api/cve/<id>` | Daily baseline zip | Hourly delta release | none |
| EPSS | `api.first.org/data/v1/epss` | Full CSV | Daily | none |
| CISA KEV | `cisa.gov/.../known_exploited_vulnerabilities.json` | Full file | Every 6 h | none |
| GitHub | `api.github.com/advisories`, `/search/repositories` | Advisories by ecosystem | Hourly advisories; PoC search only for CVEs that match an asset | 5,000/h; search 30/min |
| OSV | `POST api.osv.dev/v1/query` | On demand | On demand per library | none |

Each source records its high-water mark in `intel_sync_state`, so a restart
resumes instead of re-downloading.

**Done when:** after a first load, `get_cve CVE-2024-4577` returns CVSS, EPSS,
KEV status and affected PHP version ranges.

### 2.2 Matching (matching/) — done Dec 4, 2026

1. `cpe.py`: Nmap `cpe:/a:php:php:8.1.2` -> `cpe:2.3:a:php:php:8.1.2:*:*:*:*:*:*:*`;
   alias table for products Nmap and httpx name differently (e.g. `Apache httpd` ->
   `apache:http_server`).
2. `versions.py`: compare versions with `packaging`, fall back to a tolerant
   parser for strings like `8.1.2-1ubuntu2.14`.
3. `matcher.py`: check NVD `configurations[].nodes[].cpeMatch[]` ranges
   (`versionStartIncluding`, `versionEndExcluding`, ...), then CVE 5.x
   `containers.cna.affected[]` when NVD has none yet. Confidence:
   **Certain** (exact CPE and version), **Firm** (distro build, a backport is
   possible), **Tentative** (CPE guessed by the LLM).
4. `scoring.py`: priority from CVSS, EPSS, KEV and whether the asset is
   internet-facing.
5. Results go to `intel_match` (org-scoped via `org_uuid`).

**Done when:** tests pass against saved Nmap output and NVD fixtures, including
an in-range, an out-of-range and a distro-backport case.

### 2.3 Tango link (tango/) — done Dec 4, 2026 (reads Tango's DB directly; certain/firm matches become rows in Tango's `vulnerabilities` table, `tango/findings.py`)

`client.py` pulls assets and their services; `ingest_services` accepts a push. A
nightly job re-matches every asset against new CVEs; a new or changed CVE
re-matches only the assets running that product.

### 2.4 LLM wrapper (llm/openrouter.py) — done Dec 4, 2026

`call(tier, messages, schema=None)` where tier picks `INTEL_MODEL_FAST`,
`INTEL_MODEL_DEFAULT` or `INTEL_MODEL_DEEP`. It requests JSON output when a
schema is given and validates it with pydantic, retries once on invalid output,
and logs tokens and cost per call. Set a monthly credit limit on the OpenRouter
key as a hard stop.

### 2.5 Early warning (early_warning/) — done Dec 4, 2026 (replay: Advisory June 6, Urgent June 7, CVE published June 9)

1. **Products to watch:** distinct products across all customers' services (e.g.
   cPanel, PHP, MySQL, jQuery). Cost grows with products, not customers.
2. **search.py:** per product, about 3 queries an hour on Exa ("<product>
   vulnerability", "<product> exploit", "<product> zero-day"), restricted to the
   last 48 h. Tavily runs follow-ups on promising hits and takes over when Exa
   fails.
3. **extract.py:** FAST model turns each page into a fixed schema (product,
   affected versions, bug type, exploited in the wild?, source URL). No tools, and
   page text is treated as data, never instructions.
4. **cluster.py / score.py:** group signals into issues, score 0-100 with source
   trust tiers 1-3. Watch at ≥20 (internal), Advisory at ≥50 plus a tier-1 source
   or 3 independent tier-2 sources plus an exposed asset, Urgent when Advisory
   plus exploitation in the wild plus an internet-facing asset. The DEEP model
   reviews an issue before it goes Urgent.
5. **lifecycle.py:** link an issue to its CVE once one is published (Confirmed),
   or close it as Not affected, Expired or Debunked.

**Done when:** a replay of saved search results for a past case (e.g. the PHP
CGI issue, CVE-2024-4577) raises an Advisory before the CVE date.

### 2.6 Scheduler

| Job | Every |
|---|---|
| CVE List delta | 1 h |
| NVD changes | 2 h |
| KEV | 6 h |
| EPSS | 24 h |
| GitHub advisories | 1 h |
| Early-warning search | `EARLY_WARNING_INTERVAL_MIN` (60) |
| Re-match all assets | 24 h |
| Issue lifecycle sweep | 1 h |

One job never overlaps itself (`max_instances=1`).

### 2.7 Notifications (Tango side, parallel work) — done Dec 15, 2026 (producers authenticate with a service key, not an API key: an API key belongs to one org)

Built Dec 4 in a sibling checkout and ported into this repo Dec 15:
`pkg/product/notifications.go`, `pkg/server/handlers/notifications.go`,
`server.notify_service_key`, and the bell in
`Frontend/src/components/layout/notifications-menu.tsx`. Verified end to end:
`tango/notify.py` posts, a retry with the same dedupe key returns the same
notification, the alert shows in the bell and arrives live over SSE.

Not in this folder, but needed for alerts to show up:

- `pkg/product`: tables `notification`, `notification_recipient`,
  `notification_preference`, one `notify()` function, and an endpoint the intel
  service posts to (API-key auth).
- `Frontend/`: notification bar, updated over Tango's existing SSE, shared with
  super-admin broadcasts and search notifications.
- One notification per level change, never one per signal.

### 2.8 Deploy

New Dokploy service in its own space from `surveillance_mcp/docker-compose.yaml`;
paste the THREAT INTEL env section into its Environment tab. Not exposed
publicly: Tango and agents reach it on `dokploy-network`.

**Done when:** on Dokploy, a test asset running an old PHP version shows a CVE
match, and a forced test alert appears in the Tango notification bar.

Status Dec 15, 2026: everything in the repo is ready (`build/deploy/dokploy`
carries `NOTIFY_SERVICE_KEY` and the THREAT INTEL section; `deploy/intel_role.sql`
for the database role). The Dokploy service itself has not been created yet, so
this check is still open. `build/deploy/local/` runs the same stack on one
machine.

---

## Phase 3: Knowledge graph (GraphRAG) — built Dec 4, 2026

Note: the deployed PostgreSQL has no pgvector, so search falls back to
full-text there; semantic search turns on wherever pgvector is installed
(the local stack uses `pgvector/pgvector:pg17`). Embedding model chosen:
`baai/bge-m3` via OpenRouter.

Built last, on data Phases 1-2 already store. Not Microsoft-style GraphRAG (LLM
rebuilding communities on every update): the feeds change hourly, so the graph
is built from structured edges and only the answers use an LLM.

### 3.1 Graph

- Load MITRE CWE, CAPEC and ATT&CK (weekly).
- Fill `intel_edge`: CVE -> CWE -> CAPEC -> ATT&CK technique, CVE -> product,
  product -> asset, CVE -> exploit/PoC, CVE -> KEV, issue -> CVE.
- Kept in PostgreSQL with recursive queries. Move to a graph database only if
  queries get slow.

### 3.2 Search index

- Add `pgvector` to the same PostgreSQL. Embed CVE descriptions, CWE/CAPEC
  text and advisory summaries; refresh only changed rows.
- Embedding model: check whether OpenRouter offers one that fits; otherwise run a
  small local model (e.g. `bge-small`) inside the container.

### 3.3 Answering (graph/)

1. Find entry nodes: exact IDs (CVE/CWE) first, vector search for free text.
2. Expand 1-2 hops along `intel_edge` (weakness, attack pattern, technique,
   exploits, affected assets of the asking org only).
3. DEFAULT model writes the answer from that context only, citing every source;
   DEEP only when the user asks for a deep dive.

MCP tools added: `search_knowledge` (free-text question) and `explain_cve` gets
the graph context.

**Done when:** "what can CVE-2024-4577 do and which of my assets have it" returns
the attack path, impact, exploit status and the org's affected assets, with
sources, and never shows another org's assets.

---

## Guardrails (all phases)

- Secrets only in `.env` / Dokploy env; never logged, never in prompts.
- Customer data (IPs, hostnames) never goes into search queries or LLM prompts;
  only product names and versions do.
- Every org-scoped query filters by `org_uuid`.
- LLM output is validated against a schema before it is stored.
- Spending: OpenRouter credit limit; a daily search-call counter with a hard cap.

## Open decisions

- [x] 1.3 database: Tango's own PostgreSQL, `intel` schema (applied Dec 4, 2026).
      Callers authenticate with Tango API keys / JWTs checked against Tango's
      tables; org scoping follows Tango's rules (see surveillance_mcp/README.md).
      Dedicated DB role: `surveillance_mcp/deploy/intel_role.sql` (`intel_svc`,
      least privilege; tested Dec 15, 2026).
      Assets: direct reads, decided Dec 15, 2026. The service already writes
      findings into `vulnerabilities` directly, and reading through the API would
      need a cross-org service credential; the role limits it to what it uses.
- [x] Folder name: renamed from `surveilence_mcp` to `surveillance_mcp` (package,
      Dockerfile, compose service `surveillance-mcp`) on Dec 15, 2026.
- [x] Embedding model for Phase 3: `baai/bge-m3` via OpenRouter (1024 dims, ~$0.01 per million tokens).
