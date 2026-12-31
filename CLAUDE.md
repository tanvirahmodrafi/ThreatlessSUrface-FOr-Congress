# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository

- **Remote**: `origin` → https://github.com/tanvirahmodrafi/ThreatlessSUrface-FOr-Congress.git (private)
- **Default branch**: `main`
- History starts fresh at the "first commit" import; there is no upstream history from the original Tango repo.

## Build and Test Commands

```bash
# Build
make build              # Build to build/bin/tango and install to $GOBIN (or $GOPATH/bin)
make build-all          # Cross-platform builds (linux, darwin, windows)

# Test
make test               # All tests with race detection
make test-all           # Unit + integration tests
make test-unit          # Fast unit tests (no external dependencies)
make test-integration   # Integration tests (requires Docker)
make test-workflow-integration  # Workflow integration tests (test/integration/)
make test-e2e           # E2E CLI tests (requires binary build)
make test-e2e-ssh       # SSH E2E tests (module & step level SSH runner)
make test-e2e-api       # API E2E tests (all endpoints with Redis + seeded DB)
make test-e2e-cloud     # Cloud E2E tests (cloud CLI commands)
make test-e2e-cloud-setup  # Cloud setup E2E tests (starts test SSH container)
make test-e2e-nix       # Nix mode E2E tests (requires Docker)
make test-e2e-install   # Install E2E tests (workflow/base from zip/URL/git)
make test-sudo          # Sudo-aware E2E tests (requires interactive sudo prompt)
make test-cloud         # Cloud integration tests (internal cloud package)
make test-distributed   # Distributed run e2e tests (requires Docker for Redis)
make test-docker        # Docker runner tests
make test-ssh           # SSH runner unit tests (starts test SSH container)
make test-canary-all    # Canary tests: real scans in Docker (60-120min)
make test-canary-repo   # Canary: SAST scan on juice-shop (~25min)
make test-canary-domain # Canary: domain recon on hackerone.com (~20min)
make test-canary-ip     # Canary: CIDR scan on IP list (~25min)
make test-canary-general # Canary: domain-list-recon on hackerone.com subdomains (~40min)
go test -v ./internal/functions/...  # Run tests for specific package
go test -v -run TestName ./...       # Run single test by name

# Development
make setup              # Activate pre-commit hooks (fmt + lint)
make fmt                # Format code
make lint               # Run golangci-lint
make tidy               # go mod tidy
make run                # Build and run
make run-server         # Build and start the server
make run-server-debug   # Build and start the server in debug mode (no auth)
make clean              # Remove build artifacts and coverage/test reports
make db-seed            # Seed database with sample data (also: db-clean, db-migrate)

# Installation
make install            # Install to $GOBIN (or $GOPATH/bin)
make swagger            # Generate Swagger documentation

# Docker Toolbox
make docker-toolbox       # Build toolbox image (all tools pre-installed)
make docker-toolbox-run   # Start toolbox container
make docker-toolbox-shell # Enter toolbox container shell

# Docker Canary (real-world scan testing)
make canary-up            # Build & start canary container
make canary-down          # Stop & cleanup canary container

# UI
cd Frontend && pnpm build   # Build the web UI (deployed as its own service)

# Platform sub-projects
make sync-platform                        # Publish platform/* OUT to standalone repos
make sync-platform PLATFORM=tango-registry   # Just one
make sync-platform PLATFORM_COMMIT=1      # Also commit and push

# Agent Skills
make sync-skills                                # Push public/skills/ out to ../tango-skills
make sync-skills SKILLS_DEST=/path/to/checkout  # Push to a checkout elsewhere

# Release
make bump-version       # Bump the patch in constants.go (v5.1.0 -> v5.1.1)
make bump-version PART=minor      # v5.1.0 -> v5.2.0 (also: major|pre|release)
make bump-version SET=v5.1.0-rc.1 # Set an explicit version
make bump-version DRY_RUN=1       # Preview without writing
make snapshot-release   # Build local snapshot release (GoReleaser, no publish)
make github-release     # Build and publish GitHub release (GoReleaser)
make npm-binaries       # Cross-compile the 4 npm target platforms
make npm-build          # Stage @threatlesshq/tango packages into build/dist-npm/
make npm-pack           # npm-build + inspectable .tgz tarballs
make npm-publish        # Publish to npm (needs NPM_TOKEN); DRY_RUN=1 to preview
```

## Architecture Overview

Tango is a workflow engine for security automation. It executes YAML-defined workflows with support for multiple execution environments.

### Layered Architecture

```
CLI/API (pkg/cli, pkg/server)
         ↓
Executor (internal/executor) - coordinates workflow execution
         ↓
StepDispatcher - routes to: BashExecutor, FunctionExecutor, ForeachExecutor, ParallelExecutor, RemoteBashExecutor, HTTPExecutor, LLMExecutor, AgentExecutor, ACPExecutor, SDKExecutor
         ↓
Runner (internal/runner) - executes commands via: HostRunner, DockerRunner, SSHRunner
```

### Core Packages

| Package | Purpose |
|---------|---------|
| `internal/core` | Type definitions: Workflow, Step, Trigger, RunnerConfig, ExecutionContext |
| `internal/parser` | YAML parsing, validation, and caching (Loader) |
| `internal/executor` | Workflow execution engine with step dispatching |
| `internal/runner` | Execution environments implementing Runner interface |
| `internal/template` | `{{Variable}}` interpolation engine |
| `internal/functions` | Utility functions via JavaScript script engine |
| `internal/scheduler` | Cron, event, and file-watch triggers (fsnotify-based) |
| `internal/database` | SQLite/PostgreSQL via Bun ORM |
| `internal/crypto` | AES-256-GCM encryption for auth profiles |
| `pkg/cli` | Cobra CLI commands |
| `pkg/server` | Fiber REST API (includes SSE pub/sub for run progress) |
| `internal/snapshot` | Workspace export/import as compressed ZIP archives |
| `internal/installer` | Binary installation (direct-fetch and Nix modes) |
| `internal/state` | Run state export for debugging and sharing |
| `internal/updater` | Self-update functionality via GitHub releases |
| `internal/cloud` | Cloud infrastructure provisioning (DigitalOcean, AWS, GCP, Linode, Azure, Hetzner) |
| `pkg/product` | SaaS product layer: multi-user auth, RBAC, triage, audit logging, plans, API keys |
| `public` | Embedded assets: presets, base example, and coding-agent skills |
| `platform` | Vendored sub-projects: registry, workflow, data, profiles (not Go code) |
| `Frontend` | The web UI (Vite + React); deployed as its own service, never embedded in the binary |

### Product Layer (pkg/product)

Multi-user SaaS layer on top of the engine. Models: User, APIKey, AuditLog, PlanConfig, Report.

**Roles** (hierarchical): `super_admin` (4) > `admin` (3) > `analyst` (2) > `viewer` (1)

**Auth flow**: `POST /tango/api/product/login` with email+password returns JWT with ProductClaims (UserUUID, Email, Role, OrgUUID). Also supports API key auth via `X-API-Key` header (prefix lookup + bcrypt verify).

**Key files**:
- `pkg/product/models.go` - Bun ORM models and constants
- `pkg/product/migrate.go` - Idempotent migrations (product tables + triage columns on assets/vulnerabilities)
- `pkg/product/auth.go` - Login, password hashing (bcrypt cost 12), JWT generation
- `pkg/product/middleware.go` - RequireAuth, RequireRole, RequireMinRole middleware
- `pkg/product/continuum.go` - REST API client for Continuum scanner (singleton via InitContinuumClient/GetContinuumClient)
- `internal/functions/pack_continuum.go` - Workflow bridge functions: continuum_scan, continuum_status, continuum_export
- `pkg/server/handlers/product_handlers.go` - User, plan, API key management handlers
- `pkg/server/handlers/triage_handlers.go` - Asset/vulnerability triage handlers

**Bootstrap**: `tango user seed-admin <email> --password <pass>` creates the first super_admin.

**Migrations** run automatically at server startup via `product.MigrateProduct()` called in `server.go`.

### Key Types

```go
WorkflowKind: "module" | "flow"  // module = single unit, flow = orchestrates modules
StepType: "bash" | "function" | "parallel-steps" | "foreach" | "remote-bash" | "http" | "llm" | "agent" | "agent-acp" | "agent-sdk"
RunnerType: "host" | "docker" | "ssh"
TriggerType: "cron" | "event" | "watch" | "manual"
RunStatus: "pending" | "running" | "completed" | "failed" | "cancelled" | "skipped" | "paused" | "awaiting_input"
ScanMode: "autopilot" | "guided"
ScanPhase: "discovery" | "scoping" | "easm" | "triage" | "deep_scan" | "reporting" | "complete"
ScanStatus: "pending" | "running" | "awaiting_input" | "completed" | "failed" | "cancelled"
```

### Decision Routing

Steps support conditional branching via `decision` field with switch/case syntax:
```yaml
decision:
  switch: "{{variable}}"
  cases:
    "value1": { goto: step-a }
    "value2": { goto: step-b }
  default: { goto: fallback }
```
Use `goto: _end` to terminate workflow.

### Workflow Execution Flow

1. CLI parses args ▷ loads config from `~/tango-core/config.yaml`
2. Parser loads YAML workflow, validates, caches in Loader
3. Executor initializes context with built-in variables (`{{Target}}`, `{{Output}}`, etc.)
4. StepDispatcher routes each step to appropriate executor
5. Runner executes commands, captures output
6. Exports propagate to subsequent steps

### Template System

- `{{Variable}}` - standard template variables (Target, Output, threads, etc.)
- `[[variable]]` - foreach loop variables (to avoid conflicts)
- Functions evaluated via script engine: `file_exists()`, `file_length()`, `trim()`, `exec_python()`, `exec_ts()`, `detect_language()`, `extract_to()`, `db_import_sarif()`, `nmap_to_jsonl()`, `tmux_run()`, `ssh_exec()`, `skip()`, `continuum_scan()`, `continuum_export()`, etc.

### Platform Variables

Built-in variables for environment detection:
- `{{PlatformOS}}` - Operating system (linux, darwin, windows)
- `{{PlatformArch}}` - CPU architecture (amd64, arm64)
- `{{PlatformInDocker}}` - "true" if running in Docker container
- `{{PlatformInKubernetes}}` - "true" if running in Kubernetes pod
- `{{PlatformCloudProvider}}` - Cloud provider (aws, gcp, azure, digitalocean, linode, vultr, hetzner, oracle; `on-prem` if none detected, `unknown` if DMI is unreadable)

### Agent Step Type

The `agent` step type provides an agentic LLM execution loop with tool calling, sub-agent orchestration, and memory management.

Key YAML fields:
- `query` / `queries` - Task prompt (single or multi-goal)
- `agent_tools` - List of preset or custom tools available to the agent
- `max_iterations` - Maximum tool-calling loop iterations (required, > 0)
- `system_prompt` - System prompt for the agent
- `sub_agents` - Inline sub-agents spawnable via `spawn_agent` tool call
- `memory` - Sliding window config (`max_messages`, `summarize_on_truncate`, `persist_path`, `resume_path`)
- `models` - Preferred models tried in order before falling back to default
- `output_schema` - JSON schema enforced on final output
- `plan_prompt` - Optional planning stage prompt run before the main loop
- `stop_condition` - JS expression evaluated after each iteration
- `on_tool_start` / `on_tool_end` - JS hook expressions for tool call tracing
- `parallel_tool_calls` - Enable/disable parallel tool execution (default: true)

Preset tools: `bash`, `read_file`, `read_lines`, `file_exists`, `file_length`, `append_file`, `save_content`, `glob`, `grep_string`, `grep_regex`, `http_get`, `http_request`, `jq`, `exec_python`, `exec_python_file`, `exec_ts`, `exec_ts_file`, `run_module`, `run_flow`

Available exports: `agent_content`, `agent_history`, `agent_iterations`, `agent_total_tokens`, `agent_prompt_tokens`, `agent_completion_tokens`, `agent_tool_results`, `agent_plan`, `agent_goal_results`

```yaml
steps:
  - name: analyze-target
    type: agent
    query: "Enumerate subdomains of {{Target}} and summarize findings."
    system_prompt: "You are a security reconnaissance agent."
    max_iterations: 10
    agent_tools:
      - preset: bash
      - preset: read_file
      - preset: save_content
    memory:
      max_messages: 30
      persist_path: "{{Output}}/agent/conversation.json"
    exports:
      findings: "{{agent_content}}"
```

### Agent-ACP Step Type

The `agent-acp` step type spawns an external AI coding agent as a subprocess and communicates via the Agent Communication Protocol (ACP). Unlike the `agent` step type (which uses the internal LLM loop), `agent-acp` delegates to real agent binaries.

Built-in agents (defined in `internal/executor/acp_executor.go`):
- `claude-code` — `npx -y @zed-industries/claude-code-acp@latest`
- `codex` — `npx -y @zed-industries/codex-acp`
- `opencode` — `opencode acp`
- `gemini` — `gemini --experimental-acp`

Key YAML fields:
- `agent` - Built-in agent name (required unless `acp_config.command` is set)
- `messages` - Conversation messages (role + content) used as the prompt
- `cwd` - Working directory for the ACP session
- `allowed_paths` - Restrict file reads to these directories
- `acp_config.command` - Custom agent command (overrides built-in registry)
- `acp_config.args` - Custom agent command arguments
- `acp_config.env` - Environment variables for the agent process
- `acp_config.write_enabled` - Allow file writes (default: false)

Available exports: `acp_output`, `acp_stderr`, `acp_agent`

```yaml
steps:
  - name: acp-agent
    type: agent-acp
    agent: claude-code
    cwd: "{{Output}}"
    allowed_paths:
      - "{{Output}}"
    acp_config:
      env:
        CUSTOM_VAR: "hello"
      write_enabled: true
    messages:
      - role: system
        content: "You are a security analyst."
      - role: user
        content: "Analyze the scan results in {{Output}} and create a summary."
    exports:
      analysis: "{{acp_output}}"
```

### Agent-SDK Step Type

The `agent-sdk` step type (`internal/executor/sdk_executor.go`) runs a coding agent through its SDK instead of ACP. Supported agents: `claude-code` (default), `codex`, `opencode`.

Key YAML fields:
- `agent` - Agent name (defaults to `claude-code`)
- `messages` - Conversation messages used as the prompt (at least one required)
- `sdk_config.model` - Model name (agent-specific)
- `sdk_config.env` - Environment variables for the agent process
- `sdk_config.max_turns` / `sdk_config.permission_mode` / `sdk_config.session_resume` - claude-code only
- `sdk_config.sandbox` - Sandbox mode (codex only)
- `sdk_config.agents` + `sdk_config.strategy` - Run several agents with strategy `first` or `all`

Available exports: `sdk_output`, `sdk_agent`, `sdk_session_id`

### Agent CLI Command

Run an ACP agent interactively from the terminal:
```bash
tango agent "your message here"              # Run with claude-code (default)
tango agent --agent codex "your message"     # Use a specific agent
tango agent --list                            # List available agents
tango agent --cwd /path/to/project "msg"     # Set working directory
tango agent --timeout 1h "msg"               # Custom timeout (default: 30m)
echo "message" | tango agent --stdin          # Read from stdin
```

### Org (Tenant) Layer

Orgs group multiple workspaces so assets, findings and runs can be queried across
all of them at once — a company with many root domains gets one org spanning every
workspace.

- **Model**: `Org` in `internal/database/models.go` (UUID pk, unique name). `org_uuid`
  is a denormalized column on `workspaces`, `assets`, `vulnerabilities` and `runs`
  (`orgScopedTables` in `internal/database/database.go`), so cross-workspace queries
  need no join.
- **Default org**: `DefaultOrgUUID` = `00000000-0000-0000-0000-000000000001`, seeded
  on migrate. Cannot be deleted or renamed.
- **Two different empty semantics** — this is the backward-compatibility contract:
  - *Read*: empty org means **no filter**, so queries span every org exactly as they
    did before orgs existed.
  - *Write*: empty org is coerced to the default org, never stored blank.
- **Migration**: `addOrgUUIDColumns` adds `org_uuid TEXT NOT NULL DEFAULT '<default>'`,
  so every pre-existing row is attributed to the default org automatically.
  `backfillOrgUUID` then reclaims rows holding an explicit empty string (Bun writes
  the Go zero value, bypassing the column DEFAULT).
- **Attribution is automatic**: `BeforeAppendModel` hooks in `internal/database/org_hooks.go`
  resolve an unset `org_uuid` from the row's workspace on insert *and* update, so
  importers need no org awareness and a re-scan never evicts a row from its org.
  Writes that deliberately set `org_uuid` use raw SQL without a model, so the hooks
  do not fire on them.
- **Resolution order** (`pkg/cli/org_resolve.go`): `--org` flag → `$TANGO_ORG_UUID`
  → `$TANGO_ORG` → `{{base_folder}}/.active-org` → unset (no filter).
  `--org` accepts a name or a UUID.
- **CLI**: `pkg/cli/org.go`. **API**: `pkg/server/handlers/orgs.go`, plus `?org=` on
  the assets, vulnerabilities, runs and workspaces endpoints.

Re-scanning a workspace without `--org` deliberately leaves its org alone;
only an explicit `--org` moves it (`EnsureWorkspaceRuntimeWithOrg`).

### Platform Sub-Projects

`platform/` holds the non-Go sub-projects that ship alongside the engine, vendored
into this repo so they version together with the code they talk to.

| Directory | Standalone repo | Purpose |
|-----------|-----------------|---------|
| `platform/tango-registry` | `tango/tango-registry` | Binary registry metadata and install scripts |
| `platform/tango-workflow` | `tango/tango-workflow` | Workflow collection (Osmedeus set) |
| `platform/tango-data` | `tango/tango-data` | Wordlists, resolvers, dork patterns (installed at runtime, not embedded) |

- **This repo is the source of truth.** Edit under `platform/`, then
  `make sync-platform` publishes to the standalone repos. It writes files only —
  review and commit there yourself unless you pass `PLATFORM_COMMIT=1`.
- **No nested `.git`.** The sub-projects are plain directories here; their
  history lives in the standalone repos.
- **Build outputs are gitignored** (`node_modules/`, `.next/`, `build/`, `out/`).
  `.dockerignore` excludes `platform/` wholesale so an installed `node_modules`
  never enters the Docker build context.
- `.agents/` is un-ignored under `platform/` (`!platform/*/.agents/`) so a
  sub-project that tracks agent skills upstream does not lose them to
  `sync-platform --delete`.
- **The web UI is `Frontend/`, not a `platform/` sub-project.** It is deployed
  only as its own service (`Frontend/Dockerfile`, nginx). The Go binary embeds
  and serves **no UI** — `tango serve` is API-only; `/` returns 404. Do not
  reintroduce `go:embed` UI or `server.ui_path` serving: a second, unmaintained
  UI on the API port is an attack surface. Vite emits chunks under `static/`
  because `/assets/*` is a client route.

Targets that consume `platform/` rather than a sibling checkout:

| Target / file | Reads from |
|---------------|-----------|
| `make snapshot-release` | `$(REGISTRY_DIR)` = `platform/tango-registry` for `registry-metadata-direct-fetch.json` and `install.sh` |
| `build/docker/docker-compose.canary.yaml` | `platform/tango-workflow` mounted as the canary's workflows |

Adding a new consumer? Point it at `platform/<name>/`, never `../<name>/` — the
sibling checkout may not exist on a fresh clone.

Note `make sync-skills` is separate and stays that way: skills live in
`public/skills/` because they are `go:embed`ed, so they are not a `platform/`
sub-project. Both sync targets default to publishing into the directory that
holds this repo.

### Workflows (Osmedeus set)

`platform/tango-workflow/` holds the Osmedeus community workflow collection and
nothing else: 12 flows, 11 `common/` modules, 11 `fragments/` and 3 `events/`.
The former Tango-only flows (`ctem*`, `universal`, `common/tango-*`) were removed
on purpose; do not reintroduce them. `tango serve` and `tango run` read the
installed copy in `~/tango-core/workflows/`, so after editing here re-sync it
(`rsync -a --delete platform/tango-workflow/ ~/tango-core/workflows/`) and
re-index (`tango db index workflow`).

| Flow | Target | Purpose |
|------|--------|---------|
| `general` | domain | Full pipeline: subdomains, DNS, HTTP fp, screenshots, spider, archive, IP space, vuln, ports, content |
| `domain-lite` / `fast` | domain | Subdomains + DNS + HTTP fingerprinting only (no active scanning) |
| `domain-standard` / `domain-extensive` | domain | Standard / extended (`extends: domain-standard`) recon + scanning |
| `domain-list-recon` | file | Same pipeline as `general` minus enumeration, over a list of hosts |
| `url` (alias `web-analysis`) | url, domain | Single target: HTTP fp, nuclei, thorough Vigolium scan |
| `cidr` / `cidr-extensive` | cidr, ip, file | Port probe, spider, vuln, content; extensive = all 65535 ports |
| `sast` (alias `repo`) | repo URL | Repository SAST (needs `trivy`) |

Local fixes applied on top of upstream Osmedeus (keep them if you re-import):
`url.yaml` is named `url` (upstream ships it as a duplicate `web-analysis`);
`cidr-extensive` extends `cidr` (upstream points at a non-existent `cidr-standard`);
`db_import_vigolium` is replaced by `db_import_continuum` (same JSONL format, the
former does not exist in Tango); User-Agents and `usage:` text say Tango.

#### UI flow mapping (REQUIRED)

The UI picks flows by name in `Frontend/src/lib/live/engine.ts` (`FLOWS`); the
server's deepen endpoint uses `deepScanFlow` in `pkg/server/handlers/runs.go`.
Renaming or deleting any of these flows breaks the matching UI action.

| UI action | Flow | Input |
|-----------|------|-------|
| Autopilot scan | `general` | root domain |
| Guided step 1 (discovery) | `domain-lite` | root domain |
| Guided step 2 (assessment) | `domain-list-recon` | uploaded host-list file, sent as `target` with `space_name` |
| Deep scan / `POST /runs/:id/deepen` | `url` | the host itself (not a file) |

Authenticated deep scans pass the auth profile's header file to nuclei as
`extraNuclei=-H '<path>'`. The Osmedeus flows ignore the four capability flags
below, so profiles mostly change thread counts and limits for them.

Validate after any edit: `tango workflow validate -F platform/tango-workflow <flow>`
and a `--dry-run` of each flow in the table above.

### Scan Profiles

Built-in profiles in `platform/tango-profiles/` control scan behavior. The `--profile <name>` flag (default: `full`) controls all scan tuning. Both CLI and API default to the `full` profile when no profile is specified.

**Source files:** `platform/tango-profiles/*.yaml` (7 files, installed to `~/tango-core/profiles/`)

**CLI integration:** `pkg/cli/run.go` (`loadProfile()` function, `--profile` flag on both `run` and `scan` commands)

**Executor integration:** `internal/executor/executor.go` checks `params["threads"]` from profile, falling back to 10 if unset.

**API integration:** `pkg/server/handlers/runs.go` loads profile via `internal/profiles.LoadProfile()`, defaults to `full`. Profile params are base, user params override.

**Shared profile loader:** `internal/profiles/profiles.go` is used by both CLI and API.

| Profile | Threads | flowConcurrency | fullCapabilities | reducedScope | deltaMode | evasiveMode |
|---------|---------|----------------|-----------------|-------------|-----------|-------------|
| `blast-max` | 50 | 0 (unlimited) | true | false | false | false |
| `blast` | 40 | 0 (unlimited) | true | false | false | false |
| `full` | 10 | 3 | true | false | false | false |
| `stealth` | 5 | 1 | true | false | false | false |
| `stealth-max` | 3 | 1 | false | false | false | true |
| `continuous` | 5 | 2 | false | true | true | false |
| `quick` | 10 | 3 | false | true | false | false |

**Four capability flags** control which modules/steps run. Modules check these in `pre_condition` expressions:

| Flag | When `"true"` | Used by profiles | Condition pattern in modules |
|------|--------------|-----------------|------------------------------|
| `fullCapabilities` | Enables advanced techniques: SSRF, HTTP smuggling, commix, gRPC, LLM probe, cache poisoning, trufflehog | blast-max, blast, full, stealth | `"{{fullCapabilities}}" == "true"` |
| `reducedScope` | Skips heavy/slow modules (spider, archive, recursive, injection, thorough vuln, XSS, etc.) | continuous, quick | `"{{reducedScope}}" == "true"` triggers skip() |
| `deltaMode` | Skips baseline modules, runs delta detection only (nuclei delta, new subdomain check) | continuous | `"{{deltaMode}}" == "true"` triggers skip() |
| `evasiveMode` | Uses WAF-evasive nuclei profiles, evasive injection, targets direct hosts | stealth-max | `"{{evasiveMode}}" == "true"` |

**Param precedence:** explicit `-p` flags > `-P` params file > `--profile` values > flow YAML defaults

**Profile resolver** (`profiles.LoadProfile()` in `internal/profiles/profiles.go`):
1. If name contains `/` or ends in `.yaml`/`.yml`, treat as direct path
2. Check `~/tango-core/profiles/<name>.yaml`
3. Check workflow directory sibling `profiles/<name>.yaml`
4. Error with search paths listed

**How profiles interact with the executor:**
- Profile sets `threads` directly as a param. Executor checks `params["threads"]` first, falls back to 10 if unset.
- Profile sets `concurrency` and `timeout`. These are applied in `pkg/cli/run.go` before execution starts, only when the user hasn't explicitly set `-c` or `--timeout`.
- All other profile params (limits, toggles, flags) flow through `initializeParams()` and override module-level YAML defaults.
- Module thread multipliers (e.g., `naabu: threads*400`, `massdns: threads*50`) reference `{{threads}}` which is set by the executor from the profile value.

**Adding a new profile:** Create a YAML file in `platform/tango-profiles/` with the same structure as `full.yaml`. Set the 4 capability flags and all limit/rate/toggle values. No code changes needed.

**Adding a new capability flag:** Define it in the profile YAMLs, add a default in the flow YAML params section of each flow that should honour it, and use it in module pre_conditions. No Go code changes needed.

Tool-specific configs (amass, nuclei templates, resolvers, wordlists) are separate from profiles and configured via `tango-settings.yaml` or environment variables.

### Bundled Agent Skills

Skill bundles that teach an AI coding agent how to write tango workflows and
drive the CLI are embedded in the binary and installed via `tango skills install`.
Because they ship inside the binary, an installed skill always matches the running version.

- **Content**: `public/skills/<bundle>/` — `SKILL.md` (YAML frontmatter: `name`, `description`) plus optional `references/*.md`
- **Embed**: `//go:embed all:skills` in `public/embed.go`, read from `public.EmbedFS` under `skills/`
- **Implementation**: `pkg/cli/skills.go` — `list`, `get`, `install` subcommands
- **Discovery is filesystem-driven**: any directory under `public/skills/` containing a `SKILL.md` is a bundle, so adding one needs no code change
- **Install destinations**: `--agent claude` → `.claude/skills/`, `--agent codex|agents` → `.agents/skills/`; `--scope project` (cwd) or `global` (home)
- **`tango install skills`** is a thin alias sharing `RunSkillsInstall`, mirroring the `workflow install` / `RunInstallWorkflow` pattern (a cobra command has one parent)

`public/skills/` is **authored in-tree** — it is the source of truth, so a skill
change ships in the same commit as the code it documents. The standalone repo
https://github.com/tango/tango-skills is a published mirror (it lets agents
install a skill without tango); `make sync-skills` pushes this directory out to
a local checkout of it, writing bundle directories only — never the destination's
`README.md`, which is its own public landing page.

Installing into a project's `.claude/skills/` also benefits `tango agent`, which
spawns claude-code/codex via ACP in that directory.

### npm Distribution

`npm install -g @threatlesshq/tango` ships the Go binary through npm. Everything
lives under `build/npm/` and is driven by the `npm-*` make targets.

- **One npm name, version-suffixed platform builds** (codex-style): the launcher
  publishes as `@threatlesshq/tango@<version>`, each platform build as
  `@threatlesshq/tango@<version>-<tag>` for the four tags `linux-x64`,
  `linux-arm64`, `darwin-x64`, `darwin-arm64`. The launcher pulls its own build
  in as an **aliased optionalDependency**
  (`"@threatlesshq/tango-linux-x64": "npm:@threatlesshq/tango@<version>-linux-x64"`),
  so an install downloads exactly one binary.
- **The binary ships gzipped** (`vendor/<tag>/tango.gz`, ~50MB vs ~240MB raw)
  because the UI, presets and skills are embedded. `bin/tango.js`
  decompresses it on first run into `~/.tango/npm-bin/<version>/<tag>/`
  (override with `$TANGO_NPM_HOME`) — version-scoped, so an upgrade can never
  exec a stale binary — then `spawn`s it, forwarding args, stdio, signals and
  the exit status.
- **Publish order matters**: platform packages first, then the launcher, else its
  optionalDependencies do not resolve. `npm-publish` does this, then pins and
  verifies the `latest` dist-tag (retrying through registry cache lag).
- **Version source** is `VERSION` in `internal/core/constants.go`, minus the `v`
  — bump it with `make bump-version` (`build/scripts/bump-version.sh`), which is
  the only thing that should rewrite that constant. npm versions are immutable,
  so `build.mjs` refuses to pack unless the `.build-version` stamp
  `make npm-binaries` writes matches the version being published. Never verify a
  build by grepping the binary for a version string — the embedded
  docs/presets/UI mention other versions and it false-matches.
- **Files**: `build/npm/build.mjs` (staging), `build/npm/bin/tango.js`
  (launcher — kept out of the `bin/` gitignore rule by a `!build/npm/bin/`
  negation), output in `build/dist-npm-bin/` (binaries) and `build/dist-npm/`
  (staged packages), both gitignored.

## CLI Commands

```bash
tango run -f <flow> -t <target>              # Run flow workflow
tango run -m <module> -t <target>            # Run module workflow
tango run -m <m1> -m <m2> -t <target>        # Run multiple modules in sequence
tango run -m <module> -t <target> --timeout 2h   # With timeout
tango run -m <module> -t <target> --repeat       # Repeat continuously
tango run -m <module> -T targets.txt -c 5    # Concurrent target scanning
tango run -m <module> -t <target> -P params.yaml  # With params file
tango run -f <flow> -t <target> --dry-run    # Show what would be executed
tango run status <run-uuid>                  # Show status of a workflow run
tango run cancel <run-uuid>                  # Cancel a running workflow
tango scan -f <flow> -t <target>             # Alias for 'run' (also: execute)
tango workflow list                           # List available workflows
tango workflow show <name>                    # Show workflow details
tango workflow validate <name>                # Validate workflow YAML (alias: val, lint, fmt)
tango func list                               # List utility functions
tango func e 'log_info("{{target}}")'         # Evaluate function
tango eval 'log_info("{{target}}")'           # Top-level shorthand for 'func eval'
tango --usage-example                         # Show all usage examples
tango serve                                   # Start REST API (alias: server; see docs/api/ for endpoints)
tango serve --master                          # Start as distributed master
tango worker join                             # Join as distributed worker (ID: wtango-<uuid8>)
tango worker join --get-public-ip             # Join with public IP detection (alias: wtango-<ip>)
tango install binary --name <name>            # Install specific binary
tango install binary --all                    # Install all binaries
tango install binary --name <name> --check    # Check if binary is installed
tango install binary --all --check            # Check all binaries status
tango install binary --nix-build-install      # Install binaries via Nix
tango install binary --nix-installation       # Install Nix package manager
tango install binary --list-registry-nix-build      # List Nix binaries
tango install binary --list-registry-direct-fetch   # List direct-fetch binaries
tango install base --preset                   # Install base from preset repository
tango install base --preset --keep-setting    # Install base, restore previous tango-settings.yaml
tango install workflow --preset               # Install workflows from preset repository
tango install data --preset                   # Install data files (wordlists, resolvers) from default repo
tango install data --repo <url>               # Install data from a specific git repo
tango install validate --preset               # Validate/install ready-to-use base
tango install env                             # Add binaries to PATH (auto-detects shell)
tango install env --all                       # Add to all shell configs
tango skills                                  # List bundled coding-agent skills (alias: skill)
tango skills list --json                      # List skills as JSON
tango skills get <name>                       # Print a skill's SKILL.md to stdout
tango skills get <name> --full                # Include reference files
tango skills get --all                        # Print every bundled skill
tango skills install                          # Install default skill into ./.claude/skills/
tango skills install --scope global           # Install into ~/.claude/skills/
tango skills install --agent codex            # Install into .agents/skills/ instead
tango skills install --all --force            # Install every bundle, overwriting
tango skills install --dir <path>             # Install to an explicit directory
tango install skills                          # Alias for 'tango skills install'
tango update                                  # Self-update to latest version
tango update --check                          # Check for updates without installing
tango snapshot export <workspace>             # Export workspace as ZIP
tango snapshot import <source>                # Import from file or URL
tango snapshot list                           # List available snapshots
tango run -m <module> -t <target> -G          # Run with progress bar (shorthand)
tango run -f <flow> -t <target> -x <module>   # Exclude module(s) from flow
tango run -f <flow> -t <target> -X <substr>   # Fuzzy-exclude modules by substring
tango worker status                           # Show registered workers
tango worker eval -e '<expr>'                 # Evaluate function with distributed hooks
tango worker set <id> <field> <value>         # Update worker metadata
tango worker queue list                       # List queued tasks
tango worker queue new -f <flow> -t <target>  # Queue task for delayed execution
tango worker queue run --concurrency 5        # Process queued tasks
tango worker webhooks                         # List webhook trigger URLs
tango assets                                  # List discovered assets
tango assets -w <workspace>                   # Filter assets by workspace
tango assets --source httpx --type web        # Filter by source and type
tango assets --stats                          # Show asset statistics
tango assets --stats -w <workspace>           # Stats filtered by workspace
tango assets --columns url,title,status_code  # Custom columns
tango assets --limit 100 --offset 50          # Pagination
tango assets --json                           # JSON output
tango assets --org acme                       # Assets across every workspace in an org
tango vulns                                   # List discovered vulnerabilities (alias: vuln, vulnerabilities, findings)
tango vulns -w <workspace> --severity high    # Filter by workspace and severity
tango vulns --min-severity medium             # Findings at or above a severity
tango vulns --template <id> --confidence <c>  # Filter by template and confidence
tango vulns --stats                           # Show vulnerability statistics
tango vulns --id <id>                         # Show one finding in full (description, PoC, HTTP messages)
tango query vulns --severity high -w <workspace>  # Query vulnerabilities (agent-friendly)
tango query runs --status running             # Query workflow runs
tango query steps --run <run-uuid>            # Query steps for a specific run
tango db list                                 # List database tables and row counts
tango db list --table runs                    # List records of a table
tango db list --table vulnerabilities --include-heavy  # Include large fields skipped by default
tango db seed                                 # Seed database with sample data
tango db migrate                              # Run database migrations
tango db clean --force                        # Remove all data from database
tango db index workflow                       # Index workflows from filesystem to database
tango config set <key> <value>                # Set a configuration value
tango config view <key>                       # View a configuration value
tango config list                             # List configuration values
tango config clean                            # Reset configuration to defaults
tango health                                  # Check and fix environment health (alias for 'install validate')
tango client fetch -t <table>                 # Fetch data from a remote tango server
tango client run -f <flow> -T <target>        # Create a run on a remote server (--cancel <id> to cancel)
tango client exec '<script>'                  # Execute a function on a remote server
tango uninstall                               # Remove Tango installation (--clean also removes workspaces)
tango version                                 # Print version information
tango org                                     # List orgs (alias: orgs, tenant)
tango org create acme -d "ACME Corp"          # Create an org
tango org show acme                           # Org details, counts and workspaces
tango org assign acme -w acme.com -w acme.io  # Group existing workspaces into an org
tango org use acme                            # Set the active org (eval $(...) to export)
tango org use --clear                         # Clear the active org
tango org rename acme acme-corp               # Rename an org
tango org delete acme                         # Delete org, data moves to default org
tango org delete acme --purge                 # Delete org and all its data
tango run -m <module> -t <target> --org acme  # Attribute a scan to an org
tango user seed-admin admin@co.io --password s3cret  # Bootstrap first super_admin
tango user create dev@co.io --password p@ss --role analyst  # Create user
tango user list                               # List all users
tango user list --json                        # JSON output
tango user disable dev@co.io                  # Disable a user
tango user enable dev@co.io                   # Re-enable a user
tango user reset-password dev@co.io --password new  # Reset password
tango agent "your prompt"                     # Run ACP agent (default: claude-code)
tango agent --agent codex "your prompt"       # Use a specific agent
tango agent --list                            # List available agents
tango agent --cwd /path/to/project "prompt"   # Set working directory
tango agent --timeout 1h "prompt"             # Custom timeout (default: 30m)
echo "prompt" | tango agent --stdin           # Read from stdin
```

### Event Trigger Input Syntax

Event triggers support two syntaxes for extracting variables:

**New exports-style syntax (multiple variables):**
```yaml
triggers:
  - name: on-new-asset
    on: event
    event:
      topic: assets.new
    input:
      target: event_data.url
      description: trim(event_data.desc)
      source: event.source
```

**Legacy syntax (single input):**
```yaml
input:
  type: event_data
  field: url
  name: target
```

## API Documentation

REST API documentation with curl examples is in `docs/api/` (`.mdx` files). Key endpoint categories:
- **Runs**: Create, list, cancel (with PID termination), get steps/artifacts
- **Workflows**: List, get details, refresh index
- **Schedules**: Full CRUD + enable/disable/trigger
- **Assets/Workspaces**: Query discovered data
- **Orgs**: Group workspaces under a tenant; full CRUD + workspace assignment. `?org=` filters assets, vulnerabilities, runs and workspaces
- **Event Logs**: Query execution events
- **Functions**: Execute utility functions via API
- **Snapshots**: Export/import workspace archives
- **LLM**: OpenAI-compatible chat completions and embeddings
- **Agent ACP**: OpenAI-compatible endpoint that spawns local ACP agent subprocesses (`POST /tango/api/agent/chat/completions`)
- **Install**: Binary registry and installation management

### CTEM API Endpoints

CTEM (Continuous Threat Exposure Management) endpoints for scan lifecycle, auth profile management, run control, and scored asset queries:

- **Scans** (`/tango/api/scans`): POST create, GET list, GET /:id, PUT /:id/phase, POST /:id/scope, POST /:id/triage, POST /:id/link-run, DELETE /:id
- **Auth Profiles** (`/tango/api/auth-profiles`): GET list, POST create, GET /:id, PUT /:id, DELETE /:id, POST /:id/test
- **Run Control**: POST `/tango/api/runs/:id/pause`, POST `/tango/api/runs/:id/resume`, GET `/tango/api/runs/:id/stream` (SSE)
- **Assets**: GET `/tango/api/assets/scored` (filters: min_score, workspace, org; sorted by score descending)

Key models: `Scan` (scan_uuid, target, mode/status/phase, run linkage, scoped subdomains, settings), `AuthProfile` (name, org_uuid, auth_type, encrypted credentials, target domains, auto_approved).

Handlers: `pkg/server/handlers/scans.go`, `pkg/server/handlers/auth_profiles.go`, `pkg/server/handlers/pubsub.go`, `pkg/server/handlers/assets.go`.

### Docs Page (`/docs`)

A public pitch deck + technical documentation page, published by admins inside a
visibility window. Content is one JSON document versioned in `docs_revisions`
(one `draft` row at most, plus numbered `published` rows); visibility is the
single-row `docs_settings` table, seeded on first read with June 10–14 UTC.

- **Backend**: `pkg/product/docs.go` (models, validation, availability),
  `pkg/product/docs_default.json` (starter document),
  `pkg/server/handlers/docs.go`. `GET /tango/api/docs` and `/docs/live` are
  registered *before* the auth middleware and gate themselves; `/docs/admin/*` is admin+.
- **Live data** comes from the routing table, `core` step/runner types and
  `database.GetSystemStats` (cached 30s). Platform counts are public only when
  `show_live_stats` is on. The route list (`api_groups`) is admin-preview only;
  the public page gets just `api_total`. Keep it that way.
- **Starter content** (`docs_default.json`) is deliberately product-level: no
  protocol names, config keys, hosting stack or crypto parameters, and no
  "open-source" claims (the repo is private).
- **Frontend**: `Frontend/src/pages/docs.tsx` (public, outside `AppLayout`;
  `isOpenPath` in `auth-provider.tsx` and the 401 handler in `http.ts` exempt it
  from the sign-in redirect), `Frontend/src/pages/admin/docs.tsx` (editor),
  `Frontend/src/components/docs/`. A new section kind is a `SECTION_KINDS` entry
  in `section-blocks.tsx`; the backend stores unknown kinds unchanged.

### Product API Endpoints

Multi-user SaaS endpoints under `/tango/api/product/` (all require ProductClaims JWT or API key):

- **Auth**: POST `/product/login` (email+password, returns JWT), GET `/product/me`, POST `/product/change-password`
- **Users** (admin+): GET/POST `/product/users`, GET/PUT `/product/users/:uuid`, DELETE (super_admin only)
- **Audit Logs** (admin+): GET `/product/audit-logs` (filters: action, user_uuid, limit, offset)
- **Plan Config**: GET `/product/plan` (any), PUT `/product/plan` (super_admin)
- **API Keys**: GET `/product/api-keys` (analyst+), POST (admin+), DELETE (admin+)
- **Triage** (analyst+): PUT `/product/assets/:id/triage`, PUT `/product/vulnerabilities/:id/triage`, POST `/product/assets/bulk-triage`, POST `/product/vulnerabilities/bulk-triage`
- **Notifications** (any signed-in user, own org + every-org; super_admin sees all): GET `/product/notifications`, GET `/product/notifications/unread-count`, GET `/product/notifications/stream` (SSE), POST `/product/notifications/:uuid/read|dismiss`, POST `/product/notifications/read-all|dismiss-all`, GET/PUT `/product/notification-preferences`; POST `/product/notifications/broadcast` (super_admin). Internal producers (threat intel) use POST `/notifications/ingest` with `X-Service-Key` = `server.notify_service_key`, registered only when that key is set. Every producer goes through `product.Notify` (`pkg/product/notifications.go`). The UI bell (`Frontend/src/components/layout/notifications-menu.tsx`) shows these above the scan/finding items it derives itself; server items keep read state on the server, derived ones in localStorage. See `docs/api/notifications.mdx`.

Handlers: `pkg/server/handlers/product_handlers.go`, `pkg/server/handlers/triage_handlers.go`, `pkg/server/handlers/notifications.go`.

Any new SSE handler must call `keepStreamWritable(conn)` before each write (`handlers/runs.go`): fasthttp applies the 90s WriteTimeout once to the whole response, so a stream without it dies silently after 90 seconds. `sse_timeout_test.go` covers the run log and notification streams.

## Threat-Intel Service (`surveillance_mcp/`)

A self-contained Python service (uv, Python 3.12) next to the Go code: CVE matching
of asset services, early warning before a CVE exists, a CVE knowledge graph, all
served as an MCP server. Plan: `SURVEILLANCE_MCP_PLAN.MD`; usage: `surveillance_mcp/README.md`.

- Shares Tango's PostgreSQL in its own `intel` schema. It reads Tango's `orgs`,
  `assets`, `users`, `api_keys` directly and writes CVE matches into
  `vulnerabilities` as findings. Production should connect as the least-privilege
  role from `surveillance_mcp/deploy/intel_role.sql`.
- Alerts reach the bell through `POST /tango/api/notifications/ingest`
  (`TANGO_NOTIFY_KEY` there = `server.notify_service_key` here).
- Excluded from the Tango image by `.dockerignore`; deployed as its own Dokploy
  service. `build/deploy/local/` runs the whole product (Postgres, API, UI, intel).
- Tests: `cd surveillance_mcp && uv run pytest`. DB tests skip unless
  `TEST_DATABASE_URL` points at a throwaway PostgreSQL.

## Cloud Documentation

Cloud infrastructure enables distributed security scanning across multiple providers (DigitalOcean, AWS, GCP, Linode, Azure, Hetzner):

- **Usage Examples**: `docs/cloud/cloud-usage-examples.md` - Comprehensive examples with copy-paste commands for all cloud operations
- **Quick Reference**: `docs/cloud/cloud-quick-reference.md` - Fast lookup for common commands and configurations
- **Cheatsheet**: `docs/cloud/cloud-cheatsheet.md` - Single-page printable reference card
- **Architecture**: `docs/cloud/cloud-usage-guide.md` - Cloud feature architecture and design
- **Provider Guides**: `docs/cloud/cloud-provider-aws.md`, `docs/cloud/cloud-provider-gcp.md`, `docs/cloud/cloud-provider-hetzner.md` - Per-provider setup
- **Test Documentation**: `test/e2e/CLOUD_TESTS_README.md` - Cloud test coverage and patterns
- **Config Template**: `public/presets/cloud-settings.example.yaml` - Full configuration example

Key cloud commands:
```bash
tango cloud config set <key> <value>     # Configure cloud provider
tango cloud create --instances N          # Provision infrastructure
tango cloud setup <ip> [ip2] ...          # Setup tango on existing machines (no provisioning)
tango cloud list                          # List active infrastructure
tango cloud run -f <flow> -t <target> --instances N  # Run distributed workflow
tango cloud destroy <id>                  # Destroy infrastructure
```

## Workflow Hooks

Workflows support pre/post execution hooks via the `hooks` field:
```yaml
hooks:
  pre_scan_steps:
    - name: setup
      type: bash
      command: echo "Starting scan"
  post_scan_steps:
    - name: cleanup
      type: bash
      command: echo "Scan complete"
```
Hooks are defined using `WorkflowHooks` in `internal/core/workflow.go`. Pre-scan steps run before the main steps, post-scan steps run after completion.

## Config Environment Overrides

Any settings-file value can be overridden by an environment variable, so secrets
need not live in `tango-settings.yaml`. The mapping is derived from the YAML field
names by reflection (`internal/config/envoverride.go`), so a new setting is
overridable with no extra code: join the YAML path with `_`, upper-case it, prefix
`TANGO_`.

```
database.username                -> TANGO_DATABASE_USERNAME
server.jwt.secret_signing_key    -> TANGO_SERVER_JWT_SECRET_SIGNING_KEY
server.max_concurrent_runs       -> TANGO_SERVER_MAX_CONCURRENT_RUNS
```

**Server login** is one superadmin read straight from `TANGO_SUPERADMIN_USERNAME`
/ `TANGO_SUPERADMIN_PASSWORD` (`config.SuperadminCredentials`), never from the
settings file. `server.simple_user_map_key` is legacy: the CLI `config` commands
still read and write it, but the login handler ignores it. Either unset = every
login refused.

- Applied in `config.Load()`, `hotreload.loadConfig()`, and the `--settings-file`
  branch of `pkg/cli/root.go` — **not** in `ParseConfig`/`LoadFromFile`, because
  `tango config set` round-trips the file through `LoadFromFile` and writes it
  back, so overriding there would persist env secrets to disk. `config view`
  therefore reports the file value, not the effective one.
- Runs before `ResolvePaths()`, so overriding `base_folder` or `environments.*`
  feeds path resolution.
- Only YAML-tagged fields are overridable; `yaml:"-"` and untagged fields are
  skipped (they are derived, not configured). Lists are comma-separated;
  `map[string]string` entries are addressed by suffixing the key.
- Environment path defaults come from `defaultEnvironments()` in
  `internal/config/config.go` — the single source for both `DefaultConfig()` and
  the partial-settings-file backfill in `ResolvePaths()`.

## PostgreSQL Mode

The CLI defaults to SQLite; a deployment selects PostgreSQL by supplying a
connection URL — `database.url`, normally via `TANGO_DATABASE_URL`. A URL wins
over `db_engine` and the discrete host/port/credential fields
(`Config.IsPostgres`, `Config.GetDSN` in `internal/config/config.go`).
Bare `DATABASE_URL` is deliberately *not* read globally: it would silently repoint
a developer's local CLI at another project's database. Deploy configs map it
onto `TANGO_DATABASE_URL` instead.

- **Shared scan DB**: on PostgreSQL there are no per-workspace `scan.db` files.
  `NewSharedDatabaseManager` makes `Scan(ws)` return the index DB itself, so
  every workspace's assets/vulns/step results live in one database, told apart
  by their `workspace` column. Scan tables are migrated once, lazily.
- **Fan-out**: `FanOutAllWorkspaces` enumerates workspaces from the scan tables
  instead of the filesystem, and calls the callback once per workspace *against
  the same DB*. A callback that does not filter by its `workspace` argument would
  return every row N times — filter it, or branch on `ScanDBShared()` and query once.
- **Portable SQL**: scan queries now run on PostgreSQL too. Cast integer columns
  before `LIKE` (`CAST(id AS TEXT) LIKE ?`); note `LIKE` is case-sensitive there.
- **Dokploy**: `build/deploy/dokploy/` deploys two services —
  `docker-compose.backend.yaml` (tango, alias `tango-backend` on the external
  `dokploy-network`) and `docker-compose.frontend.yaml` (`Frontend/Dockerfile`:
  nginx serving the Vite build and proxying `/tango /ws /health /server-info` to
  `$TANGO_BACKEND_URL`, resolved per request). Same-origin, so no CORS. If the
  frontend gains a new backend path prefix, add it to
  `Frontend/nginx/default.conf.template`. `build/docker/docker-compose.production.yaml`
  also runs on its bundled Postgres.

## Single-Tenant Deployment

`build/deploy/` runs one container per customer at `<customer>.<domain>` behind a
shared Caddy proxy (see its README). All instances use the same image from
`build/docker/Dockerfile` (API-only, `-tags cloud`, plus the full recon
toolchain). The web UI is not in that image; it is the `Frontend/` service.

- **Run cap**: `server.max_concurrent_runs` (`internal/runlimit`) bounds how many
  workflows `tango serve` executes at once across every entry point (runs API,
  schedules, webhooks, triggers, queue poller). Waiting runs show `pending`;
  `CancelRun` wakes them so they never start. `0` = unlimited, and the CLI never
  sets it, so `tango run` is unaffected. A new server-side execution path must
  call `runlimit.Acquire` before `ExecuteFlow`/`ExecuteModule`.
- **Settings mount as `config.yaml`**: `EnsureConfigExists` always creates
  `config.yaml` when missing, so a file mounted only as `tango-settings.yaml`
  is ignored.
- Per-customer secrets come from `TANGO_*` env overrides in
  `customers/<name>/.env`; only `/data` and the workspaces dir are persisted.

## Distributed Task Claim Protocol

Workers claim tasks with `BLMOVE` from `tango:tasks:pending` onto a per-worker
`tango:tasks:processing:{worker_id}` list (`Client.ClaimTask`), **not** `BRPOP`.
BRPOP is at-most-once: if the worker is canceled or loses its connection between
Redis handing over the element and the worker recording it, the task is gone and
no recovery path can see it (the master's sweep only reads `tango:tasks:running`).

Task lifecycle and who protects it at each stage:

| Stage | Lives in | Recovered by |
|-------|----------|--------------|
| Submitted | `tasks:pending` | — |
| Claimed, not yet running | `tasks:processing:{worker}` | `RecoverProcessingTasks` |
| Running | `tasks:running` hash | `reassignWorkerTasks` |

- `AckTask` clears the claim as soon as `SetTaskRunning` succeeds — that is the
  handoff point between the two recovery mechanisms.
- If `SetTaskRunning` fails the worker calls `RequeueTask` instead of executing
  untracked; a failure there still leaves the task on the processing list.
- Workers drain their own processing list on startup; the master drains dead
  workers' lists in `reassignWorkerTasks`, and `recoverOrphanedTasks` sweeps lists
  belonging to workers that are no longer registered at all.
- Requires Redis 6.2+ (`BLMOVE`).

## Queue System

Delayed task execution via database and Redis queues:
- `tango worker queue new -f <flow> -t <target>` - Queue a task (creates Run with `is_queued=true`)
- `tango worker queue run --concurrency N` - Process queued tasks with configurable parallelism
- Dual-source polling: database (every 5s) + Redis BRPOP (optional)
- Deduplication via runUUID tracking
- Implementation in `pkg/cli/worker_queue.go`

## Nmap Integration

Utility functions for nmap port scanning and result processing:
- `nmap_to_jsonl(input_path, output_path)` - Convert nmap XML/gnmap to JSONL format
- `run_nmap(target, flags?, output?)` - Execute nmap and auto-convert results to JSONL
- `db_import_port_assets(workspace, file_path, source?)` - Import port scan JSONL into database

## Tmux Session Management

Functions for managing long-running background processes:
- `tmux_run(command, session_name?)` - Create detached tmux session (auto-generates `btango-<random8>` name)
- `tmux_capture(session_name)` - Capture pane output (pass `"all"` for all sessions)
- `tmux_send(session_name, command)` - Send keystrokes to session
- `tmux_kill(session_name)` / `tmux_list()` - Kill session / list all sessions

## SSH & Distributed Sync Functions

Functions for remote execution and file synchronization:
- `ssh_exec(host, command, user?, key_path?, password?, port?)` - Execute command via SSH (pooled connections)
- `ssh_rsync(host, src, dest, user?, key_path?, password?, port?)` - Copy files via rsync+SSH
- `sync_from_master(src, dest)` - Pull files from master node (falls back to local cp)
- `sync_from_worker(identifier, ip, src, dest)` / `rsync_to_worker(...)` - Sync with specific workers

## TypeScript Execution

- `exec_ts(code)` - Run inline TypeScript code via `bun -e`
- `exec_ts_file(path)` - Run a TypeScript file via `bun run`

## Skip Module Control

- `skip(message?)` - Abort remaining steps in current module; flow continues to next module
- Raises `ErrSkipModule` / `SkipModuleError` (defined in `internal/functions/constants.go`)

## Continuum REST API Bridge

Workflow functions that interact with Continuum scanner via REST API instead of CLI commands:
- `continuum_scan(target, scan_type, output_path, options?)` - Start scan, wait for completion, write findings to JSONL. Returns `{scan_uuid, status, findings_count, duration_seconds}`.
- `continuum_status(scan_uuid)` - Check scan status without waiting. Returns `{scan_uuid, status, progress, findings_count}`.
- `continuum_export(scan_uuid, output_path, filter?)` - Export findings from completed scan to JSONL file. Returns record count.

Requires `continuum.enabled`, `continuum.base_url`, and `continuum.api_key` in config (or env: `TANGO_CONTINUUM_BASE_URL`, `TANGO_CONTINUUM_API_KEY`).

Workflows using these: `do-scan-vuln-thorough.yaml`, `do-scan-content.yaml`, `do-recon-spider.yaml`.

## Module Exclusion

- `-x, --exclude <module>` - Exclude module(s) from flow execution (exact match, repeatable)
- `-X, --fuzzy-exclude <substr>` - Exclude modules whose name contains substring (repeatable)

## Webhook Triggers

API endpoints for triggering runs via webhooks:
- `GET /tango/api/webhook-runs/list` - List webhook-enabled runs (authenticated)
- `GET|POST /tango/api/webhook-runs/{uuid}/trigger` - Trigger run via webhook UUID (unauthenticated; only registered when `server.enable_trigger_via_webhook` is true)
- Runs store `webhook_uuid` and optional `webhook_auth_key` for authentication

## CDN/WAF Asset Classification

Assets now include CDN/WAF classification fields derived from httpx JSON data:
- `is_cdn` - Asset is behind a CDN (`cdn=true` or `cdn_name` non-empty in httpx)
- `is_cloud` - CDN name matches a cloud provider (AWS, GCP, Azure, etc.)
- `is_waf` - `cdn_type` equals "waf" in httpx data

## Adding New Features

**New Step Type**: Add constant in `core/types.go`, create executor implementing `StepExecutor` interface in `internal/executor/`, register in `PluginRegistry` via `dispatcher.go`

**New Runner**: Implement Runner interface in `internal/runner/`, add type constant, register in runner factory

**New CLI Command**: Create in `pkg/cli/`, add to `rootCmd` in `init()`

**New API Endpoint**: Add handler in `pkg/server/handlers/`, register route in `server.go`, document in `docs/api/`

**New Utility Function**: Add Go implementation in `internal/functions/`, register in `script_engine.go`, add constant in `constants.go`

**New Agent Preset Tool**: Add to `PresetToolRegistry` in `internal/core/agent_tool_presets.go`, add case in `buildPresetCallExpr()` in `internal/executor/agent_executor.go`

**New Bundled Skill**: Add a directory with a `SKILL.md` under `public/skills/`, then run `make sync-skills` to mirror it out to the skills repo. No Go changes needed — discovery finds any such directory.

## Architecture Notes

- **Executor**: Fresh instances created per target/request - no global singleton
- **Step Dispatcher**: Uses plugin registry pattern for extensible step type handling
- **Scheduler**: File watching uses fsnotify for instant inotify-based notifications
- **Decision Routing**: Uses switch/case syntax for conditional workflow branching
- **Run Registry**: Tracks active runs with PID management for cancellation support
- **Write Coordinator**: Batches database writes (step results, progress, artifacts) reducing I/O by ~70%
- **Install Base Backup**: `InstallBase()` automatically backs up `tango-settings.yaml` to `backup-tango-settings.yaml`; `--keep-setting` flag restores the previous settings after installation
- **Worker Identity**: Worker IDs use `wtango-<uuid8>` format; default alias is `wtango-<public-ip>` or `wtango-<local-ip>` when no `--alias` is provided
- **Execute Hooks**: Distributed coordination via `RegisterExecuteHooks()` in `internal/functions/execute_hooks.go` - avoids circular imports between functions and distributed packages
- **Queue System**: Dual-source polling (DB + Redis) with deduplication and configurable concurrency in `pkg/cli/worker_queue.go`
- **Command Fallback**: `internal/executor/cmd_fallback.go` handles timeout prefix stripping and custom binary path prepending
- **Bundled Skills**: `public/skills/` is the source of truth, embedded via `//go:embed all:skills`; edit in place, then `make sync-skills` pushes the bundles out to the standalone tango-skills repo (a published mirror) for review and commit there
- **npm Distribution**: run `make bump-version` before `make npm-publish` — npm versions are immutable, so a version can only be superseded, never re-published. `make npm-binaries` restamps `build/dist-npm-bin/.build-version`; the guard in `build.mjs` fails closed if it does not match
- **Stored Output Files**: every file a run writes under its workspace folder is copied into `workspace_files` + `workspace_file_chunks` (4 MB chunks, scan-scoped) by `database.SyncWorkspaceFiles`, deferred at the end of `ExecuteModule`/`ExecuteFlow`, on snapshot import, at `tango serve` start, and via `tango db sync-files`. Incremental by size + mtime; rows are never deleted when disk copies go. The UI reads files and screenshots only from these tables (`/workspaces/:name/files`, `/files/content`, `/files/summary`, `/screenshots`); content is served with a sandbox CSP
- **Org Attribution**: never set `org_uuid` manually in a new import path — the `BeforeAppendModel` hooks derive it from the row's workspace. If you add an org-scoped table, add it to `orgScopedTables` and give it a `BeforeAppendModel` hook, or its rows will be invisible to every org query
- **Pre-commit Hook**: `.githooks/pre-commit` auto-formats staged Go files with gofmt and runs golangci-lint on changed packages. Activate with `make setup` or `git config core.hooksPath .githooks`
- **CTEM Checkpoint/Resume**: Modules with `checkpoint: true` in a flow pause the run after completion, update status to `awaiting_input`, and block until `POST /runs/:id/resume` is called with resume data. SSE events fire at each lifecycle point (run.started, module.started/completed/failed, checkpoint.reached/resumed)
- **Attack Surface Scoring**: Weighted 0-100 score per subdomain (business criticality 30%, exposure 30%, accessibility 20%, freshness 10%, tech risk 10%) in `internal/functions/subdomain_context.go`. Batch computation via `compute_attack_surface_scores(workspace, context_dir)`
- **Auth Profile Encryption**: AES-256-GCM via `internal/crypto/crypto.go`. Credentials encrypted at rest, decrypted only when injected into workflow execution via `get_auth_context(profile_name)`

## SARIF Integration

Utility functions for parsing SARIF (Static Analysis Results Interchange Format) output from SAST tools:
- `db_import_sarif(workspace, file_path)` - Import vulnerabilities from SARIF into database (supports Semgrep, Trivy, Kingfisher, Bearer)
- `convert_sarif_to_markdown(input_path, output_path)` - Convert SARIF to readable markdown tables
- `detect_language(path)` - Detect dominant programming language of a source folder (26+ languages)
- `extract_to(source, dest)` - Auto-detect archive format (.zip, .tar.gz, .tar.bz2, .tar.xz, .tgz) and extract
- `nmap_to_jsonl(input, output)` - Convert nmap XML/gnmap to JSONL
- `db_import_port_assets(workspace, file_path, source?)` - Import nmap JSONL into database as IP assets

## Performance Optimizations

- **Compiled JS caching**: Loop conditions compiled once and cached (60-80% faster)
- **Parallel shard rendering**: Template rendering uses parallel shards (20-40% faster startup)
- **Memory-mapped I/O**: Large files (>1MB) use mmap for 40-60% faster line counting
- **Efficient output buffering**: Runners use optimized buffer combining

## Compute Budget (Claude sessions)

This machine is a laptop (8 cores, 16 GB RAM, often under 10 GB free disk), and
the expensive things here are scans, Docker images and first-run installs, not
Go compiles. Lessons from past sessions:

- **Throwaway servers skip the toolchain install.** `tango serve` with a fresh
  `HOME`/`TANGO_BASE_FOLDER` runs first-time setup and installs the whole recon
  toolchain from the registry (~3.5 min and several GB in one session, before
  `/health` answered). For API/UI checks pass `--skip-auto-setup` (or set
  `TANGO_IGNORE_REGISTRY=true`); only scans need the tools, and the real
  `~/tango-core` already has them.
- **Smallest scan that proves the change.** UI/plumbing checks (live log,
  cancel, pause, progress) don't need a full assessment: use Guided discovery
  (`domain-lite`, 26 steps, a few minutes) with `"profile": "quick"`
  (`reducedScope` skips the Chrome-driven spider and thorough vuln modules). The
  default `full` profile runs 3 modules in parallel, and Autopilot (`general`,
  70 steps) took 30 min. Vigolium drives a real Chrome and nuclei runs under an
  8h timeout; after cancelling, check `pgrep -fl 'vigolium|nuclei|katana'` is
  empty. Only scan targets the user has approved.
- **Wait in the background, not in a sleep loop.** Past sessions spent ~20 min
  in foreground `for i in $(seq 1 80); do ...; sleep 5; done` loops (one ran
  412 s, a 40-min wait timed out on a stuck run). Start long waits with
  `run_in_background` and get notified, and poll the run's status from the DB
  or `/runs/:id` rather than tailing its SSE stream.
- **One test Postgres, reused.** `eval "$(build/scripts/test-pg.sh)"` starts or
  reuses a pgvector container and exports `TANGO_TEST_PG_URL` (Go) and
  `TEST_DATABASE_URL` (`surveillance_mcp`); `build/scripts/test-pg.sh stop` when
  done. Don't `docker run`/`docker rm` a fresh one per test run (12-30 s each).
- **Test the package you touched.** `make test` is `-race ./...` over the whole
  module; during iteration run `go test ./pkg/x/ -run TestName` and `go vet`
  on the touched packages, and `golangci-lint run ./pkg/x/...` rather than
  the whole tree. Build the binary once to a scratch path and reuse it.
- **Check disk before Docker.** A from-scratch backend image needs ~30-40 GB
  (Go `-tags cloud` compile plus the recon toolchain). Run `df -h /` first; if
  space is short, say so instead of starting the build.
- **Stop what you start.** Kill dev servers (`pnpm dev`, `tango serve`),
  test containers and scans you launched before ending the session, by PID or
  name, and confirm with `pgrep`.
