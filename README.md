# Tango

<p align="center">
  <strong>Workflow Orchestration Engine for Offensive Security</strong>
  <br>
  Automate reconnaissance, vulnerability scanning, and attack surface management with declarative YAML workflows.
</p>

<p align="center">
  <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/license-MIT-blue?style=for-the-badge&labelColor=black"></a>
  <a href="https://go.dev/"><img src="https://img.shields.io/badge/Go-1.26+-00ADD8?style=for-the-badge&labelColor=black&logo=go&logoColor=00ADD8"></a>
</p>

---

## Table of Contents

- [Overview](#overview)
- [Features](#features)
  - [CTEM](#ctem-continuous-threat-exposure-management)
  - [CTEM Operations Guide](#ctem-operations-guide)
- [Installation](#installation)
- [Quick Start](#quick-start)
- [Workflows](#workflows)
- [CLI Reference](#cli-reference)
- [REST API](#rest-api)
- [Plugin System](#plugin-system)
- [Agent System](#agent-system)
- [Cloud Execution](#cloud-execution)
- [Configuration](#configuration)
- [Architecture](#architecture)
- [Docker](#docker)
- [Responsible Use](#responsible-use)
- [Contributing](#contributing)
- [License](#license)

---

## Overview

Tango is a security-focused workflow orchestration engine built in Go. It transforms complex offensive security operations into composable, repeatable YAML workflows that run across local machines, Docker containers, SSH hosts, and cloud infrastructure.

Whether you are running a single subdomain enumeration or orchestrating a full-scope attack surface assessment across hundreds of targets, Tango handles the execution pipeline: parsing, scheduling, parallel dispatch, artifact collection, and reporting.

### Design Principles

- **Declarative over imperative.** Define what to run, not how to run it. Tango handles execution order, error recovery, and resource management.
- **Composable modules.** Small, focused workflow modules combine into larger flows. Reuse them across engagements without rewriting.
- **Multi-environment execution.** Run steps on the host, inside Docker containers, or over SSH to remote machines, all from the same workflow definition.
- **Extensible by contract.** A plugin system with typed interfaces lets you add custom step executors, runners, storage backends, and notification channels without modifying the core engine.

---

## Features

### Workflow Engine

- Declarative YAML workflows with two composable types: **modules** (single units) and **flows** (orchestrate multiple modules)
- Conditional branching via **decision routing** with switch/case syntax and goto directives
- **Parallel steps** and **foreach loops** with configurable concurrency and thread pools
- Pre-scan and post-scan hooks for setup and teardown
- Module exclusion (exact match and fuzzy substring) for skipping steps at runtime
- Dry-run mode for previewing execution plans without running commands
- Template engine with `{{Variable}}` interpolation and `[[loop_var]]` syntax for foreach contexts
- Workflow validation and linting via `tango workflow validate`

### 226+ Utility Functions

A built-in function library organized into 14 modular packs covering the full offensive security toolkit:

| Category | Examples |
|----------|---------|
| **Reconnaissance** | Subdomain context generation, CDN/WAF classification, cloud provider detection |
| **Scanning** | Nmap XML/gnmap to JSONL conversion, SARIF import (Semgrep, Trivy, Bearer, Kingfisher), port asset ingestion |
| **Data Processing** | JSONL aggregation, Markdown report rendering, structured artifact registration |
| **Remote Execution** | SSH command execution with connection pooling, rsync file sync, distributed worker coordination |
| **System** | Tmux session management, TypeScript/Python script execution, HTTP requests, LLM API calls |
| **Notification** | Telegram, Slack, Discord, SMTP, and custom webhook delivery |
| **Database** | Asset and vulnerability import, workspace queries, cross-table aggregation |

### Distributed Architecture

- Redis-based master-worker pattern with `BLMOVE` task claiming (at-least-once delivery, requires Redis 6.2+)
- Delayed task queues with database and Redis dual-source polling
- Worker identity management with auto-detection of public and local IPs
- File synchronization between master and workers via rsync over SSH
- Webhook trigger endpoints for external CI/CD integration

### Multi-Tenant Organizations

- Group workspaces under organizations for cross-workspace asset and vulnerability queries
- Automatic org attribution via database hooks on insert and update
- CLI, API, and environment variable resolution for org context
- Default org ensures backward compatibility with single-tenant deployments

### Cloud Infrastructure

- Provision and manage infrastructure across six providers: DigitalOcean, AWS, GCP, Linode, Azure, and Hetzner
- Automatic machine setup, scan distribution, result collection, and teardown
- Spot instance support with cost estimation
- Infrastructure reuse across multiple scan jobs
- Build-tag isolation keeps cloud dependencies out of standard builds

### AI Agent System

Three agent step types for different integration patterns:

- **`agent`** : Internal LLM execution loop with tool calling, sub-agent orchestration, sliding-window memory, and structured output schemas
- **`agent-acp`** : Spawn external coding agents (Claude Code, Codex, OpenCode, Gemini) via the Agent Communication Protocol
- **`agent-sdk`** : Drive coding agents through their native SDKs with model selection, multi-agent strategies, and session resumption
- Interactive `tango agent` CLI command for ad-hoc agent sessions

### REST API and Dashboard

- [CVE alerts and read-only MCP](docs/cve-intelligence-summary.md) with a worked example of graph retrieval and email digests. See the [setup guide](docs/cve-intelligence.md).
- Full REST API built on Fiber with JWT authentication
- Endpoints for runs, workflows, schedules, assets, vulnerabilities, orgs, functions, snapshots, and event logs
- OpenAI-compatible chat completions endpoint for agent interactions
- Webhook trigger URLs for unauthenticated external invocation
- Embedded web dashboard for run monitoring and asset visualization

### Event-Driven Scheduling

- Cron, file-watch (fsnotify), event, and manual trigger types
- Event triggers with topic subscription and variable extraction
- Schedule management via CLI and API with enable, disable, and trigger controls

### Workspace and Data Management

- Per-target workspace isolation with structured output directories
- Snapshot export and import as compressed ZIP archives
- Artifact registration and retrieval across workflow steps
- Write coordinator for batched database I/O (reduces write overhead by ~70%)
- Asset classification with CDN, WAF, and cloud provider detection from httpx data

### CTEM (Continuous Threat Exposure Management)

Built-in support for structured attack surface management through a six-phase scan lifecycle:

- **Two scan modes:** Autopilot (fully automated, no human checkpoints) and Guided (pauses at scoping and triage for human decisions)
- **Six phases:** Discovery, Scoping, EASM, Triage, Deep Scan, Reporting
- **Weighted attack surface scoring** (0-100) across five factors: business criticality, exposure, accessibility, freshness, and technology risk
- **Auth profile management** with AES-256-GCM encrypted credential storage, five auth types (cookie, bearer, basic, OAuth, custom headers), and domain-scoped matching
- **Pause/resume execution** with checkpoint barriers that block between modules and accept user data on resume
- **SSE real-time streaming** for run progress, module lifecycle events, and checkpoint notifications
- **Scan tracking** with mode, phase, and status state machine, run linkage, and scoped subdomain management

CTEM workflow files:

| Workflow | Modules | Purpose |
|----------|---------|---------|
| `ctem` | 45 | Complete CTEM pipeline: accepts domain (autopilot) or target file (guided), all phases |
| `ctem-discovery` | 9 | Discovery-only for guided mode step 1: passive/active enumeration, HTTP fingerprinting |

### CTEM Operations Guide

Tango supports two scan modes for CTEM. Both produce the same output formats and store results in the same workspace structure.

#### Mode 1: Autopilot (End-to-End)

One command. Runs the CTEM flow (45 modules across 9 phases): discovery, EASM, vulnerability scanning, and reporting with no human stops. Best for automated or scheduled scanning.

```bash
# Full autopilot scan against an authorized target (uses "full" profile by default)
tango run -f ctem -t example.com

# With scan profiles
tango run -f ctem -t example.com --profile stealth
tango run -f ctem -t example.com --profile blast

# Multiple targets from a file (runs sequentially per target)
tango run -f ctem -T authorized-targets.txt
```

Results land in `~/tango-core/workspaces/example.com/`. Key output directories:

| Directory | Contents |
|-----------|----------|
| `enumeration/` | Discovered subdomains, DNS records, ASN/CIDR data |
| `probing/` | Alive hosts, HTTP responses, resolved IPs |
| `portscan/` | Open ports per host (TCP, UDP, passive) |
| `fingerprint/` | Technology stacks, CMS detection, security headers |
| `screenshot/` | Visual captures of web pages |
| `url-intel/` | Discovered URLs, parameters, endpoints, JS analysis |
| `vulnscan/` | Nuclei findings, injection tests, access bypass results |
| `context/` | Per-subdomain JSON context files (the Continuum bridge) |

#### Mode 2: Guided (Two-Step with Human Review)

Two commands with a review point between them. Best for security teams that want to scope targets, triage findings, and control what gets scanned.

**Step 1: Discovery** (input: domain)

```bash
tango run -f ctem-discovery -t example.com
```

Runs 9 modules: passive enumeration (CT logs, WHOIS, ASN/CIDR), active discovery (DNS brute, extended sources), HTTP fingerprinting, and screenshots. Review the results:

```bash
# List discovered assets
tango assets -w example.com

# Check discovered subdomains (alive HTTP hosts)
cat ~/tango-core/workspaces/example.com/probing/http-example.com.txt

# View screenshots
ls ~/tango-core/workspaces/example.com/screenshot/
```

Create a curated subdomain list from the results. Remove out-of-scope targets, add any manually known subdomains:

```bash
# Start from alive HTTP hosts
cp ~/tango-core/workspaces/example.com/probing/http-example.com.txt scoped-targets.txt

# Edit: remove out-of-scope hosts, add missing ones
# Each line should be a URL like https://sub.example.com
```

**Step 2: Full EASM + Vulnerability Scanning** (input: file of scoped subdomains)

```bash
tango run -f ctem -t scoped-targets.txt

# With a stealth profile for slower, gentler scanning
tango run -f ctem -t scoped-targets.txt --profile stealth
```

The `ctem` flow detects a file input, skips discovery (already done in step 1), normalizes the target list, and runs the full pipeline: port scanning, tech detection, CMS fingerprinting, spider/crawl, JS analysis, API discovery, content scanning, nuclei vulnerability assessment, injection testing, SSL/TLS analysis, and reporting. All 45 modules, minus the 7 discovery modules that were already completed. Review the findings:

```bash
# High severity findings
tango vulns -w example.com --severity high

# All findings with stats
tango vulns -w example.com --stats

# Check attack surface scores (via API)
# Start server first: tango serve
curl http://localhost:8002/tango/api/assets/scored?workspace=example.com&min_score=50

# Detailed view of a specific finding
tango vulns --id <finding-id>
```

#### Scan Profiles

One flag controls everything: `--profile <name>`. It sets thread counts, rate limits, module selection, concurrency, timeouts, and all scan behavior from a single YAML file. No need to remember separate `--tactic`, `-p assessmentMode=`, or `-c` flags.

```bash
tango run -f ctem -t example.com                      # uses "full" (default)
tango run -f ctem -t example.com --profile stealth     # full quality, low speed
tango run -f ctem -t example.com --profile blast       # full quality, high speed
tango run -f ctem -t targets.txt --profile continuous  # delta monitoring
```

**7 built-in profiles:**

| Profile | Threads | Parallel Modules | Rate Limit | Capabilities | Purpose |
|---------|---------|-----------------|------------|-------------|---------|
| `blast-max` | 50 | Unlimited | None | Full + SYN scan, max limits | Lab/whitelisted targets only |
| `blast` | 40 | Unlimited | None | Full, elevated limits | Authorized, speed priority |
| `full` | 10 | 3 | 150 req/s | Full, balanced | **Default** for engagements |
| `stealth` | 5 | 1 (sequential) | 50 req/s | Full, rate limited | Avoid detection, miss nothing |
| `stealth-max` | 3 | 1 (sequential) | 30 req/s | Evasive, external perspective | External attacker simulation |
| `continuous` | 5 | 2 | 50 req/s | Delta detection only | Ongoing monitoring |
| `quick` | 10 | 3 | 100 req/s | High-priority only | Time-boxed assessment |

**Key design principle:** The first four profiles (`blast-max`, `blast`, `full`, `stealth`) run every module with every capability at the same quality. Only speed differs. `stealth` does not reduce scan quality or skip any checks. It runs the exact same pipeline as `full`, just slower and rate-limited.

`stealth-max` reduces capabilities only where an external attacker realistically cannot use them: DNS brute force (too noisy on the wire), SSRF with callback servers (detectable), and uses evasive nuclei scanning profiles.

`continuous` and `quick` genuinely reduce scope because their purpose is different: delta monitoring and time-boxed assessment, respectively.

**Overriding profile values:**

```bash
# Use stealth but override thread count
tango run -f ctem -t example.com --profile stealth -p threads=20

# Use blast but lower the rate limit
tango run -f ctem -t example.com --profile blast -p nucleiRateLimit=50

# Use full but change spider depth
tango run -f ctem -t example.com -p spiderDepth=5
```

Precedence: explicit `-p` flags > `-P` params file > `--profile` values > flow YAML defaults.

**Custom profiles:**

Profile YAMLs live in `~/tango-core/profiles/`. Create a custom profile by copying a built-in one:

```bash
cp ~/tango-core/profiles/full.yaml ~/tango-core/profiles/client-pentest.yaml
# Edit thread counts, rate limits, timeouts, etc.
tango run -f ctem -t example.com --profile client-pentest
```

You can also pass a direct file path: `--profile /path/to/custom.yaml`

**What profiles control (11 categories):**

| Category | Examples | Effect |
|----------|----------|--------|
| Thread count | `threads: "10"` | Base thread count (modules multiply: naabu uses threads*400, massdns uses threads*50) |
| Module selection | `fullCapabilities`, `reducedScope`, `deltaMode`, `evasiveMode` | Which modules/steps run via pre_conditions |
| DAG parallelism | `flowConcurrency: "3"` | How many modules run simultaneously |
| Target concurrency | `concurrency: "1"` | How many targets scan in parallel (with `-T`) |
| Feature toggles | `enableDnsBruteFocing`, `enablePermutation`, `enableSYNScan` | Enable/disable specific techniques |
| Per-module limits | `spiderLimit`, `xssMaxUrls`, `injectionMaxUrls`, etc. | Max URLs/hosts processed per module |
| Rate limits | `nucleiRateLimit: "150"` | Requests per second for scanning tools |
| Port ranges | `commonHttpPorts` | Which ports to probe |
| Severity filter | `nucleiSeverity: "critical,high,medium,low,info"` | Which severity levels nuclei reports |
| Timeouts | `timeout: "8h"` | Maximum scan duration |
| Storage | `enableStoreHTTPResponse: "true"` | Whether to save full HTTP responses |

Profiles are separate from tool-specific configs (amass config, nuclei templates, resolvers, wordlists). Those are configured via `tango-settings.yaml` or environment variables.

#### API-Driven Scanning

Both modes are also available through the REST API for integration with the Threatless product layer:

```bash
# Start the API server
tango serve

# Create an autopilot scan
curl -X POST http://localhost:8002/tango/api/scans \
  -H "Content-Type: application/json" \
  -d '{"target": "example.com", "mode": "autopilot"}'

# Create a guided scan
curl -X POST http://localhost:8002/tango/api/scans \
  -H "Content-Type: application/json" \
  -d '{"target": "example.com", "mode": "guided"}'

# Stream scan progress via SSE
curl -N http://localhost:8002/tango/api/runs/{run_id}/stream

# Pause a running scan
curl -X POST http://localhost:8002/tango/api/runs/{run_id}/pause

# Resume with data (e.g., scoped subdomain list)
curl -X POST http://localhost:8002/tango/api/runs/{run_id}/resume \
  -H "Content-Type: application/json" \
  -d '{"data": {"target_file": "scoped-targets.txt"}}'

# Get scored assets after scanning
curl http://localhost:8002/tango/api/assets/scored?workspace=example.com&min_score=50
```

---

## Installation

### From Source

Requires Go 1.26+ and Make.

```bash
git clone https://github.com/ThreatlessHQ/tango.git
cd tango
make build
```

The binary is built to `build/bin/tango` and installed to your `$GOBIN` directory.

### Post-Install Setup

```bash
# Activate pre-commit hooks for formatting and lint checks
make setup

# Install the base environment (config, wordlists, report templates)
tango install base --preset

# Install the workflow collection
tango install workflow --preset

# Install tool binaries (subfinder, httpx, nuclei, etc.)
tango install binary --all

# Validate everything
tango health
```

---

## Quick Start

```bash
# Run a reconnaissance module against a target
tango run -m tango-enum-subdomain -t example.com

# Run a full scan flow
tango run -f general -t example.com

# CTEM Autopilot: full end-to-end scan (45 modules, no human stops)
tango run -f ctem -t example.com

# CTEM Guided: discovery first, then full scan on scoped targets
tango run -f ctem-discovery -t example.com
tango run -f ctem -t scoped-targets.txt

# Scan multiple targets with concurrency
tango run -f general -T targets.txt -c 5

# Preview execution without running anything
tango run -f general -t example.com --dry-run

# List discovered assets for a workspace
tango assets -w example.com

# Query high-severity findings
tango vulns --severity high -w example.com

# Start the API server with embedded dashboard
tango serve

# List all available workflows
tango workflow list

# Evaluate a utility function
tango func eval 'log_info("hello from tango")'

# Run an AI agent session
tango agent "analyze the scan results in ./output"
```

---

## Workflows

Tango workflows are YAML definitions with two kinds:

- **Modules** define a single unit of work (subdomain enumeration, port scanning, vulnerability scanning, etc.)
- **Flows** orchestrate multiple modules in sequence, with the ability to exclude or swap modules at runtime

### Module Example

```yaml
name: tango-enum-subdomain
kind: module
description: Enumerate subdomains using multiple sources and DNS resolution

params:
  - name: subfinderThreads
    default: "{{threads * 6}}"
  - name: resolvers
    default: "{{Data}}/mics/resolvers.txt"

steps:
  - name: run-subfinder
    type: bash
    command: >
      subfinder -d {{Target}} -t {{subfinderThreads}}
      -o {{Output}}/subdomains/subfinder-{{TargetSpace}}.txt

  - name: resolve-dns
    type: bash
    command: >
      dnsx -l {{Output}}/subdomains/all-{{TargetSpace}}.txt
      -resp -a -aaaa -cname
      -o {{Output}}/dns/resolved-{{TargetSpace}}.txt

  - name: import-to-db
    type: function
    functions:
      - db_import_lines("{{Workspace}}", "{{Output}}/subdomains/all-{{TargetSpace}}.txt", "subdomain", "subfinder")
```

### Flow Example

```yaml
name: general
kind: flow
description: Full reconnaissance and vulnerability assessment pipeline

modules:
  - name: enum-subdomain
    path: common/tango-enum-subdomain.yaml
  - name: probe-dns
    path: common/tango-probe-dns.yaml
    depends_on:
      - enum-subdomain
  - name: recon-http-fp
    path: common/tango-recon-http-fp.yaml
    depends_on:
      - probe-dns
  - name: scan-vuln
    path: common/tango-scan-vuln.yaml
    depends_on:
      - recon-http-fp
  - name: aggregate-report
    path: common/tango-aggregate-report.yaml
    depends_on:
      - scan-vuln
```

### Decision Routing

Steps support conditional branching for dynamic execution paths:

```yaml
steps:
  - name: check-target-type
    type: function
    functions:
      - detect_target_type("{{Target}}")
    exports:
      target_type: "{{output}}"

  - name: route-by-type
    decision:
      switch: "{{target_type}}"
      cases:
        "domain": { goto: enum-subdomains }
        "cidr": { goto: scan-network }
        "url": { goto: probe-http }
      default: { goto: _end }
```

### Foreach Loops

Process lists of items with configurable parallelism:

```yaml
steps:
  - name: probe-each-subdomain
    type: foreach
    input: "{{Output}}/subdomains/all-{{TargetSpace}}.txt"
    variable: line
    threads: 10
    step:
      name: httpx-probe
      type: bash
      command: httpx -u [[line]] -json -o {{Output}}/http/[[_id_]].json
```

### Template Variables

| Variable | Description |
|----------|-------------|
| `{{Target}}` | Current scan target |
| `{{Output}}` | Workspace output directory |
| `{{Workspace}}` | Workspace name |
| `{{TargetSpace}}` | Sanitized target name for filenames |
| `{{Data}}` | External data directory (wordlists, resolvers) |
| `{{Configs}}` | External config directory |
| `{{Reports}}` | Report template directory |
| `{{Binaries}}` | Binary tools directory |
| `{{threads}}` | Configured thread count |
| `{{PlatformOS}}` | Operating system (linux, darwin, windows) |
| `{{PlatformArch}}` | CPU architecture (amd64, arm64) |
| `{{PlatformInDocker}}` | `true` if running inside Docker |
| `{{PlatformCloudProvider}}` | Detected cloud provider or `on-prem` |

---

## CLI Reference

### Running Workflows

```bash
tango run -m <module> -t <target>              # Run a module
tango run -f <flow> -t <target>                # Run a flow
tango run -m <m1> -m <m2> -t <target>          # Chain modules
tango run -f <flow> -T targets.txt -c 5        # Multi-target with concurrency
tango run -f <flow> -t <target> --dry-run      # Preview execution
tango run -f <flow> -t <target> -x <module>    # Exclude module (exact)
tango run -f <flow> -t <target> -X <substr>    # Exclude module (fuzzy)
tango run -f <flow> -t <target> --timeout 2h   # With timeout
tango run -f <flow> -t <target> --repeat       # Continuous repeat
tango run status <run-uuid>                    # Check run status
tango run cancel <run-uuid>                    # Cancel active run
```

### Querying Data

```bash
tango assets -w <workspace>                    # List assets
tango assets --stats                           # Asset statistics
tango assets --source httpx --type web --json  # Filtered JSON output
tango assets --org acme                        # Cross-workspace query

tango vulns -w <workspace> --severity high     # Filter by severity
tango vulns --min-severity medium              # Severity threshold
tango vulns --stats                            # Vulnerability statistics
tango vulns --id <id>                          # Full finding details

tango db list                                  # Table row counts
tango db list --table runs                     # Query a table
```

### Workflows and Functions

```bash
tango workflow list                            # List workflows
tango workflow show <name>                     # Show details
tango workflow validate <name>                 # Validate YAML

tango func list                                # List 226+ functions
tango func eval '<expression>'                 # Evaluate inline
tango eval '<expression>'                      # Shorthand
```

### Installation and Setup

```bash
tango install base --preset                    # Base environment
tango install base --preset --keep-setting     # Preserve existing config
tango install workflow --preset                # Workflow collection
tango install workflow --repo <url>            # From custom repository
tango install binary --all                     # All tool binaries
tango install binary --name <tool>             # Specific tool
tango install binary --all --check             # Check availability
tango install env                              # Add binaries to PATH
tango health                                   # Validate environment
```

### Distributed Execution

```bash
tango serve                                    # Start API server
tango serve --master                           # Start as master node
tango worker join                              # Join as worker
tango worker status                            # List workers
tango worker queue new -f <flow> -t <target>   # Queue a task
tango worker queue run --concurrency 5         # Process queue
tango worker webhooks                          # List webhook URLs
```

### Organizations

```bash
tango org create acme -d "ACME Corp"           # Create org
tango org show acme                            # Org details
tango org assign acme -w example.com           # Assign workspaces
tango org use acme                             # Set active org
tango org rename acme acme-corp                # Rename
tango org delete acme                          # Delete (data to default)
tango org delete acme --purge                  # Delete with all data
tango run -m <module> -t <target> --org acme   # Scan under org
```

### Agents and Cloud

```bash
tango agent "analyze scan results"             # Agent session
tango agent --agent codex "review findings"    # Specific agent
tango agent --list                             # Available agents

tango cloud create --instances 3               # Provision machines
tango cloud setup 1.2.3.4 5.6.7.8             # Setup existing machines
tango cloud run -f <flow> -t <target> --instances 3
tango cloud list                               # List infrastructure
tango cloud destroy <id>                       # Teardown
```

### Skills, Snapshots, and Maintenance

```bash
tango skills list                              # Bundled agent skills
tango skills install                           # Install to project
tango skills install --scope global            # Install globally
tango skills install --agent codex             # Install for Codex

tango snapshot export <workspace>              # Export as ZIP
tango snapshot import <source>                 # Import from file or URL

tango config set <key> <value>                 # Set config value
tango config view <key>                        # View config value
tango config list                              # List all config
tango update                                   # Self-update
tango version                                  # Show version info
```

---

## REST API

Start the server with `tango serve`. Default port is 8002.

### Endpoint Summary

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/tango/api/runs` | Create a workflow run |
| `GET` | `/tango/api/runs` | List runs with filtering |
| `DELETE` | `/tango/api/runs/{id}` | Cancel a running workflow |
| `GET` | `/tango/api/runs/{id}/steps` | Get steps for a run |
| `GET` | `/tango/api/workflows` | List available workflows |
| `GET` | `/tango/api/workflows/{name}` | Get workflow details |
| `POST` | `/tango/api/workflows/refresh` | Re-index workflows from disk |
| `GET` | `/tango/api/assets` | Query discovered assets |
| `GET` | `/tango/api/vulnerabilities` | Query findings |
| `GET` | `/tango/api/workspaces` | List workspaces |
| `CRUD` | `/tango/api/schedules` | Schedule management |
| `CRUD` | `/tango/api/orgs` | Organization management |
| `POST` | `/tango/api/functions/eval` | Evaluate utility functions |
| `POST` | `/tango/api/agent/chat/completions` | OpenAI-compatible agent endpoint |
| `GET/POST` | `/tango/api/webhook-runs/{uuid}/trigger` | Webhook triggers |
| `POST` | `/tango/api/snapshots/export` | Export workspace snapshot |
| `POST` | `/tango/api/snapshots/import` | Import workspace snapshot |
| | | |
| | **CTEM Scans** | |
| `POST` | `/tango/api/scans` | Create a CTEM scan (autopilot or guided) |
| `GET` | `/tango/api/scans` | List scans with filtering |
| `GET` | `/tango/api/scans/{id}` | Get scan details |
| `PUT` | `/tango/api/scans/{id}/phase` | Advance scan phase |
| `POST` | `/tango/api/scans/{id}/scope` | Set scoped and excluded subdomains |
| `POST` | `/tango/api/scans/{id}/triage` | Set deep scan targets |
| `POST` | `/tango/api/scans/{id}/link-run` | Link a workflow run to a scan phase |
| `DELETE` | `/tango/api/scans/{id}` | Cancel a scan |
| | | |
| | **Auth Profiles** | |
| `GET` | `/tango/api/auth-profiles` | List auth profiles (credentials redacted) |
| `POST` | `/tango/api/auth-profiles` | Create auth profile with encrypted credentials |
| `GET` | `/tango/api/auth-profiles/{id}` | Get auth profile details |
| `PUT` | `/tango/api/auth-profiles/{id}` | Update auth profile |
| `DELETE` | `/tango/api/auth-profiles/{id}` | Delete auth profile |
| `POST` | `/tango/api/auth-profiles/{id}/test` | Validate auth against target |
| | | |
| | **Run Control** | |
| `POST` | `/tango/api/runs/{id}/pause` | Pause a running workflow |
| `POST` | `/tango/api/runs/{id}/resume` | Resume with user-provided data |
| `GET` | `/tango/api/runs/{id}/stream` | SSE stream of run progress events |
| | | |
| | **Scored Assets** | |
| `GET` | `/tango/api/assets/scored` | Query assets by attack surface score |

All list endpoints accept `?org=<name>` for multi-tenant filtering. Full API documentation with curl examples is in [`docs/api/`](docs/api/).

---

## Plugin System

Tango uses a contract-based plugin architecture defined in `pkg/contract/`. External plugins implement typed Go interfaces and register with the global plugin registry in `pkg/plugin/`.

### Contracts

| Contract | Purpose |
|----------|---------|
| `StepExecutorPlugin` | Add custom step types to the workflow engine |
| `FunctionPack` | Bundle utility functions into loadable packs |
| `Runner` | Add execution environments beyond host, Docker, and SSH |
| `StorageBackend` | Integrate cloud storage (S3, GCS, Azure Blob, etc.) |
| `NotificationChannel` | Add notification delivery channels |
| `EventBroker` | Custom event pub/sub implementations |
| `CloudProvider` | Add cloud infrastructure providers |

### Example: Custom Step Executor

```go
package myplugin

import (
    "context"
    "github.com/ThreatlessHQ/tango/v5/pkg/contract"
    "github.com/ThreatlessHQ/tango/v5/pkg/plugin"
)

type MyExecutor struct{}

func (e *MyExecutor) Name() string                    { return "my-executor" }
func (e *MyExecutor) StepTypes() []contract.StepType   { return []contract.StepType{"custom-scan"} }

func (e *MyExecutor) Execute(
    ctx context.Context,
    step contract.StepData,
    execCtx contract.ExecutionContext,
) (*contract.StepResult, error) {
    target := execCtx.Target()
    // Your custom logic here
    return &contract.StepResult{
        Status: "done",
        Output: "scanned " + target,
    }, nil
}

func init() {
    plugin.RegisterStepExecutor(&MyExecutor{})
}
```

Then use it in a workflow:

```yaml
steps:
  - name: run-custom-scan
    type: custom-scan
    command: "{{Target}}"
```

The registry is thread-safe and supports concurrent registration from multiple packages.

---

## Agent System

Tango supports three patterns for integrating AI agents into security workflows.

### Internal Agent Loop

The `agent` step type runs an LLM tool-calling loop inside the engine with full control over tools, memory, and output.

```yaml
steps:
  - name: analyze-findings
    type: agent
    query: "Analyze the scan results and prioritize findings by exploitability."
    system_prompt: "You are a senior penetration tester reviewing automated scan output."
    max_iterations: 10
    agent_tools:
      - preset: read_file
      - preset: bash
      - preset: save_content
    memory:
      max_messages: 30
      persist_path: "{{Output}}/agent/conversation.json"
    exports:
      analysis: "{{agent_content}}"
```

Available preset tools: `bash`, `read_file`, `read_lines`, `file_exists`, `file_length`, `append_file`, `save_content`, `glob`, `grep_string`, `grep_regex`, `http_get`, `http_request`, `jq`, `exec_python`, `exec_ts`, `run_module`, `run_flow`, and more.

### External Agent via ACP

The `agent-acp` step spawns external coding agents as subprocesses using the Agent Communication Protocol.

Built-in agents: `claude-code`, `codex`, `opencode`, `gemini`

```yaml
steps:
  - name: code-review
    type: agent-acp
    agent: claude-code
    cwd: "{{Output}}"
    messages:
      - role: user
        content: "Review the scan output and generate a remediation report."
    acp_config:
      write_enabled: true
    exports:
      report: "{{acp_output}}"
```

### Agent SDK Integration

The `agent-sdk` step drives agents through their native SDKs for tighter integration, multi-agent strategies, and session management.

```yaml
steps:
  - name: multi-perspective-analysis
    type: agent-sdk
    agent: claude-code
    sdk_config:
      max_turns: 20
      agents:
        - name: recon-analyst
        - name: vuln-analyst
      strategy: all
    messages:
      - role: user
        content: "Analyze findings in {{Output}} from both recon and vuln perspectives."
```

### Interactive CLI

```bash
tango agent "enumerate subdomains and summarize"
tango agent --agent codex "explain this codebase"
tango agent --cwd /path/to/project "review the security posture"
echo "analyze this" | tango agent --stdin
```

---

## Cloud Execution

Tango provisions and manages cloud infrastructure for distributed scanning.

### Supported Providers

DigitalOcean, AWS (EC2), Google Cloud (GCE), Linode, Azure, and Hetzner.

### Usage

```bash
# Configure provider credentials
tango cloud config set provider digitalocean
tango cloud config set token <your-token>

# Provision and run a distributed scan
tango cloud run -f general -t example.com --instances 5

# Or manage infrastructure separately
tango cloud create --instances 3
tango cloud list
tango cloud run -f general -t example.com --reuse <infra-id>
tango cloud destroy <infra-id>

# Setup Tango on existing machines (no provisioning)
tango cloud setup 1.2.3.4 5.6.7.8
```

Features include spot instance support, cost estimation, automatic target distribution across instances, and configurable auto-destroy on completion. See [`public/presets/cloud-settings.example.yaml`](public/presets/cloud-settings.example.yaml) for the full configuration reference.

---

## Configuration

Tango stores its configuration at `~/tango-core/config.yaml`.

```bash
tango config set home /path/to/tango-home     # Set home directory
tango config view home                         # View a setting
tango config list                              # List all settings
tango config clean                             # Reset to defaults
```

### Key Settings

| Setting | Default | Description |
|---------|---------|-------------|
| `home` | `~/tango-core` | Root directory for workflows, data, and workspaces |
| `database.db_engine` | `sqlite` | Database backend (`sqlite` or `postgresql`) |
| `server.port` | `8002` | API server port |
| `server.jwt.secret_signing_key` | (generated) | JWT authentication key |

### Environment Variable Overrides

Any configuration value can be overridden via environment variables. The mapping follows the YAML path, uppercased with underscores and prefixed with `TANGO_`:

```bash
export TANGO_DATABASE_USERNAME=admin
export TANGO_SERVER_JWT_SECRET_SIGNING_KEY=your-secret
```

Server login is a single superadmin, read only from the environment:

```bash
export TANGO_SUPERADMIN_USERNAME=admin
export TANGO_SUPERADMIN_PASSWORD='a-strong-password'
tango serve
```

Overrides are applied at load time and never persisted to disk, making them safe for secrets in CI/CD and container deployments.

---

## Architecture

```
                         ┌─────────────────────────────────────────────┐
                         │              Entry Points                    │
                         │  CLI  /  REST API  /  Scheduler  /  Worker  │
                         └──────────────────┬──────────────────────────┘
                                            │
                         ┌──────────────────▼──────────────────────────┐
                         │           Config + Parser                    │
                         │  YAML loading, validation, template caching  │
                         └──────────────────┬──────────────────────────┘
                                            │
                         ┌──────────────────▼──────────────────────────┐
                         │              Executor                        │
                         │  Workflow lifecycle, context, variables       │
                         └──────────────────┬──────────────────────────┘
                                            │
                         ┌──────────────────▼──────────────────────────┐
                         │          Step Dispatcher                     │
                         │  Routes each step to its registered executor │
                         ├─────────────────────────────────────────────┤
                         │  bash / function / parallel / foreach        │
                         │  remote-bash / http / llm                    │
                         │  agent / agent-acp / agent-sdk               │
                         └──────────────────┬──────────────────────────┘
                                            │
                         ┌──────────────────▼──────────────────────────┐
                         │            Runner Layer                      │
                         │  HostRunner / DockerRunner / SSHRunner        │
                         └──────────────────┬──────────────────────────┘
                                            │
                         ┌──────────────────▼──────────────────────────┐
                         │          Plugin Registry                     │
                         │  StepExecutor / Runner / Storage             │
                         │  Notification / EventBroker / Cloud          │
                         └─────────────────────────────────────────────┘
```

### Package Layout

| Package | Purpose |
|---------|---------|
| `cmd/tango` | Binary entry point |
| `internal/core` | Type definitions: Workflow, Step, ExecutionContext, RunnerConfig |
| `internal/parser` | YAML parsing, validation, and caching |
| `internal/executor` | Workflow execution engine with step dispatching |
| `internal/runner` | Execution environments (host, Docker, SSH) with factory registration |
| `internal/template` | `{{Variable}}` interpolation with parallel sharded rendering |
| `internal/functions` | 226+ utility functions organized into 14 modular packs |
| `internal/scheduler` | Cron, event, and file-watch triggers via fsnotify |
| `internal/database` | SQLite and PostgreSQL support via Bun ORM |
| `internal/cloud` | Cloud infrastructure provisioning across six providers |
| `internal/distributed` | Redis-based master-worker coordination |
| `internal/snapshot` | Workspace export and import as ZIP archives |
| `pkg/cli` | Cobra CLI commands |
| `pkg/server` | Fiber REST API with JWT auth and embedded dashboard |
| `pkg/contract` | Plugin interface contracts |
| `pkg/plugin` | Thread-safe global plugin registry |
| `public` | Embedded assets: UI, presets, workflows, and agent skills |
| `platform` | Sub-projects: dashboard, tool registry, workflow collection |

### Performance

- Compiled JavaScript caching for loop conditions (60-80% faster evaluation)
- Parallel shard rendering for template interpolation (20-40% faster startup)
- Memory-mapped I/O for large file operations (40-60% faster line counting)
- Write coordinator batches database writes, reducing I/O overhead by ~70%

---

## Docker

```bash
# Show help
docker run --rm threatlesshq/tango:latest --help

# Run a scan with output volume
docker run --rm -v $(pwd)/output:/root/workspaces-tango \
    threatlesshq/tango:latest run -f general -t example.com
```

### Toolbox Image

A pre-built image with all tool dependencies (subfinder, httpx, nuclei, nmap, etc.) pre-installed:

```bash
make docker-toolbox        # Build the toolbox image
make docker-toolbox-run    # Start a container
make docker-toolbox-shell  # Enter the shell
```

---

## Responsible Use

Tango executes arbitrary commands from user-supplied YAML workflows. This power requires responsibility.

**Before you run:**

- Review workflow YAML files before execution, especially from third-party sources.
- Only scan targets you own or have explicit written authorization to test.
- Understand that workflows can install software, modify files, and make network connections.
- Use `--dry-run` to preview execution before committing to a full scan.

You are responsible for what you run and where you point it.

---

## Contributing

Contributions are welcome. After cloning:

```bash
make setup    # Activate pre-commit hooks (auto-format + lint checks)
```

Before submitting:

1. Run `make fmt` and `make lint` to ensure code style compliance.
2. Add tests for new functionality and run `make test-unit` to verify.
3. Use focused, imperative commit messages (e.g., `Add rate limiting to HTTP probe module`).
4. Include screenshots for UI changes and update affected documentation.

See [HACKING.md](HACKING.md) for development setup and architecture documentation.

---

## License

Tango is developed by [@0xAb1d](https://github.com/0xAb1d) at [ThreatlessHQ](https://github.com/ThreatlessHQ) and is released under the [MIT License](LICENSE).
