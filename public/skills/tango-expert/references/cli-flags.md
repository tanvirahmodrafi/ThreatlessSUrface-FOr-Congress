# CLI Flags Reference

## Global Flags (All Commands)

```
--settings-file           Path to tango-settings.yaml
--base-folder, -b         Base folder with workflows
--workflow-folder, -F     Custom workflow folder
--verbose, -v             Verbose output
--debug                   Debug mode (verbose + debug logging)
--silent, -q              Suppress all output except errors
--log-file                Path to log file
--log-file-tmp            Create temporary log file
--disable-logging         Disable all logging
--disable-color           Disable colored output
--disable-notification    Disable notifications
--spinner                 Show spinner animations
--ci-output-format        JSON output for CI pipelines
--usage-example, -H       Show usage examples
--full-usage-example      Show full usage in pager
--json                    Output in JSON format
--width                   Max table width for display (default: 0 = auto-detect terminal width)
--force                   Skip confirmation prompts
--org NAME|UUID           Scope the command to one org (default: all orgs)
--disable-db              Disable database connection
--skip-auto-setup         Skip automatic setup
```

## Run Command Flags

### Workflow Selection

```
-f, --flow NAME           Flow workflow name
-m, --module NAME         Module workflow(s) (repeatable: -m mod1 -m mod2)
```

### Target Input

```
-t, --target TARGET       Target(s) (repeatable)
-T, --target-file FILE    File with targets (one per line)
--empty-target            Run without target
--convert-to-file         Write targets to temp file, use file path as target
--convert-file-to-line    Expand file target, each line becomes separate target
```

### Parameters

```
-p, --params KEY=VALUE    Parameters (repeatable: -p k1=v1 -p k2=v2)
-P, --params-file FILE    Parameters file (YAML or JSON)
-S, --space NAME          Override {{TargetSpace}}
-W, --workspaces-folder   Override {{Workspaces}}
-w, --workspace PATH      Custom workspace path (overrides {{TargetSpace}})
```

### Execution Control

```
-c, --concurrency N       Concurrent targets (default: 1)
-B, --tactic TACTIC       Run tactic: aggressive, default, gently
--threads-hold N          Override thread count (0 = use tactic)
--timeout DURATION        Run timeout (e.g., 2h, 30m, 1d)
--repeat                  Repeat after completion
--repeat-wait-time DUR    Wait between repeats (default: 1m)
--dry-run                 Show execution plan without running
--skip-validation         Skip target type validation
--sudo-aware              Authenticate sudo once and keep credentials alive
```

### Module Selection

```
-x, --exclude MODULE      Exclude module(s) (repeatable)
-X, --fuzzy-exclude STR   Exclude modules matching substring (repeatable)
--std-module              Read module YAML from stdin
--module-url URL          Fetch module YAML from URL
```

### Heuristics

```
--heuristics-check LEVEL  none, basic (default), advanced
```

### Chunking (Large Target Lists)

```
--chunk-size N            Split targets into chunks of N
--chunk-count N           Split into N equal chunks
--chunk-part M            Execute only chunk M (0-indexed)
--chunk-threads N         Override concurrency within chunk
```

### Distributed & Queue

```
-D, --distributed-run     Submit to worker queue (requires Redis)
--redis-url URL           Redis connection URL override
--queue                   Queue for later processing
--queue-run               Process queued tasks
-G, --progress-bar        Show progress bar
--disable-workflow-state  Don't save workflow YAML to output
```

### Server & Webhooks

```
--server-url URL          Server URL for cron registration
--run-priority PRIORITY   low, normal, high, critical
--as-webhook              Register webhook trigger
--webhook-auth-key KEY    Webhook authentication key
--as-cron SCHEDULE        Create a cron schedule instead of executing (e.g., '0 2 * * *')
```

### Run Subcommands

```
tango run status <run-uuid>    Show status of a workflow run
tango run cancel <run-uuid>    Cancel a running workflow
```

## Workflow Command Flags

```
# workflow list [search] (alias: ls)
--tags TAGS               Filter workflows by tags (comma-separated)
--show-tags               Show tags column
--usage                   Show usage info below description
--search TERM             Filter by name, description, or tags
-v, --verbose             Show workflows with errors

# workflow show [name] (alias: view)
-v, --verbose             Show detailed variable descriptions
--yaml                    Show raw YAML instead of table format

# workflow validate [name|path|folder] (aliases: val, lint, fmt)
--fail-fast               Stop on first validation failure
--check                   Exit with error code if issues found (for CI)
--format FORMAT           pretty (default), json, github
--disable RULES           Disable specific lint rules (comma-separated)
--severity LEVEL          Minimum severity: info (default), warning, error
```

Lint rule names: `unused-variable`, `undefined-variable`, `circular-dependency`, `empty-step`, `invalid-goto`, `duplicate-step-name`, `missing-required-field`, `invalid-depends-on`.

## Assets Command Flags

```
[search]                  Search term for filtering (positional argument)
-w, --workspace NAME      Filter by workspace name
--source SOURCE           Filter by source field (e.g., httpx, subfinder)
--type TYPE               Filter by asset_type field (e.g., web, subdomain)
--stats                   Show asset statistics (technologies, sources, types)
--limit N                 Maximum records to return (default: 50)
--offset N                Records to skip for pagination (default: 0)
--columns COLS            Comma-separated columns to display
--exclude-columns COLS    Comma-separated columns to exclude
--all                     Show all columns including hidden ones (id, timestamps)
--where KEY=VALUE         Filter by column (fuzzy match, repeatable)
--search TERM             Search all columns for substring (case-insensitive)
-V, --value VALUE         Filter by asset_value (fuzzy match)
--json                    Output in JSON format
```

## Vulns Command Flags

`tango vulns [search]` (aliases: `vuln`, `vulnerabilities`, `findings`)

```
-w, --workspace NAME      Filter by workspace name
--severity LEVELS         Filter by exact severity (comma-separated, e.g., critical,high)
--min-severity LEVEL      Only findings at or above: info, low, medium, high, critical
--confidence VALUE        Filter by confidence (fuzzy match)
--template VALUE          Filter by detection template/module id (fuzzy match)
--type TYPE               Filter by asset_type (fuzzy match, e.g., http)
-V, --value VALUE         Filter by asset_value (fuzzy match)
--stats                   Show vulnerability statistics
--id N                    Show one finding in full (description, PoC, HTTP messages)
--limit N                 Maximum records to return (default: 50)
--offset N                Records to skip for pagination (default: 0)
--columns COLS            Comma-separated columns to display
--exclude-columns COLS    Comma-separated columns to exclude
--all                     Show all columns including hidden ones
--where KEY=VALUE         Filter by column (fuzzy match, repeatable)
--search TERM             Search all columns for substring (case-insensitive)
```

## Org Command Flags

`tango org` (aliases: `orgs`, `tenant`)

```
tango org list                              List all orgs
tango org create <name>                     Create a new org
    -d, --description TEXT                  Org description
    --uuid UUID                             Explicit UUID (default: generated)
    --tag TAG                               Tag to attach (repeatable)
tango org show <name|uuid>                  Show an org's details and data counts
tango org use <name|uuid>                   Set the active org for subsequent commands
    --clear                                 Clear the active org
tango org assign <name|uuid> -w <workspace> Move existing workspaces into an org (-w repeatable)
tango org rename <name|uuid> <new-name>     Rename an org
tango org delete <name|uuid>                Delete an org (alias: rm)
    --purge                                 Also delete the org's workspaces, assets, vulnerabilities and runs
```

## Worker Command Flags

### Worker Join

```
--get-public-ip           Fetch public IP from ipinfo.io on join
--redis-url URL           Redis connection URL override
```

### Worker Status

`tango worker status` (aliases: `ls`, `list`)

```
--columns COLS            Comma-separated columns to display
--exclude-columns COLS    Comma-separated columns to exclude
-s, --search TERM         Filter workers by substring (case-insensitive)
--redis-url URL           Redis connection URL override
```

### Worker Eval

```
-e, --eval SCRIPT         Script to evaluate
-t, --target TARGET       Target value for {{target}} variable
--params KEY=VALUE        Additional parameters (repeatable)
--stdin                   Read script from stdin
--redis-url URL           Redis connection URL override
```

### Worker Set

```
Usage: tango worker set <worker-id-or-alias> <field> <value>
Valid fields: alias, public-ip, ssh-enabled, ssh-keys-path
```

### Worker Queue

```
# queue list
--redis-url URL           Redis connection URL override

# queue new
-f, --flow NAME           Flow workflow name
-m, --module NAME         Module workflow name
-t, --target TARGET       Target(s) to queue (repeatable)
-T, --target-file FILE    File containing targets
-p, --params KEY=VALUE    Additional parameters (repeatable)
--redis-url URL           Redis connection URL override

# queue run
--concurrency N           Concurrent task executors (default: 1)
--redis-url URL           Redis connection URL override
```

## Cloud Command Flags

### Cloud Config

```
# cloud config set <key> <value>
# cloud config list (alias: ls)
--show-secrets            Show sensitive values (default: hidden)
```

### Cloud Create

```
-p, --provider PROVIDER   Cloud provider (aws, gcp, digitalocean, linode, azure, hetzner)
-m, --mode MODE           Execution mode (vm, serverless)
-n, --instances N         Number of instances to create
-f, --force               Force recreation of existing infrastructure
--skip-setup              Skip worker setup after provisioning
--verbose-setup           Show full setup output
--ansible                 Use Ansible playbook for setup
```

### Cloud Run

```
-f, --flow NAME           Flow workflow name to execute
-m, --module NAME         Module workflow name to execute (note: -m is NOT --mode here)
-t, --target TARGET       Target to scan
-T, --target-file FILE    File containing targets
-p, --provider PROVIDER   Cloud provider
-n, --instances N         Number of instances
--timeout DURATION        Scan timeout (e.g., 2h, 30m)
--auto-destroy            Destroy infrastructure after scan completes
--reuse                   Auto-discover and reuse existing infrastructure
--reuse-with LIST         Reuse specific instances by public IP or name (comma-separated)
--chunk-size N            Targets per chunk (mutually exclusive with --chunk-count)
--chunk-count N           Split targets into N equal chunks
--sync-back               Download results and import into local database after scan
--custom-cmd CMD          Custom command to run on workers (repeatable, exclusive with -f/-m)
--custom-post-cmd CMD     Post-command after custom-cmds succeed (repeatable)
--sync-path PATH          Remote file/dir to download after execution (repeatable)
--sync-dest DIR           Local base directory for synced files (default: ./tango-sync-back)
--verbose-setup           Show full setup output
--ansible                 Use Ansible playbook for setup
```

### Cloud Destroy

```
Usage: tango cloud destroy [infrastructure-id]
--force                   Force destroy (required for 'destroy all')
```

### Cloud Setup

```
Usage: tango cloud setup <ip> [ip2] [ip3] ...
--verbose-setup           Show full setup output
--ansible                 Use Ansible playbook for setup
```

## Query Command Flags

### Shared Flags (All Subcommands)

```
--limit N                 Maximum records to return (default: 50)
--offset N                Records to skip for pagination (default: 0)
--columns COLS            Comma-separated columns to display
--exclude-columns COLS    Comma-separated columns to exclude
--all                     Show all columns including hidden ones
--where KEY=VALUE         Filter by column (repeatable)
--search TERM             Search all columns (case-insensitive)
--json                    Output in JSON format (inherited global flag)
```

### Query Vulns

```
-w, --workspace NAME      Filter by workspace
--severity LEVEL          Filter: critical, high, medium, low, info
--confidence LEVEL        Filter: confirmed, firm, tentative
--asset VALUE             Filter by asset value (substring)
```

### Query Runs

```
-w, --workspace NAME      Filter by workspace
--status STATUS           Filter: pending, running, completed, failed, cancelled
--workflow NAME           Filter by workflow name
--target VALUE            Filter by target (substring)
```

### Query Steps

```
-r, --run UUID            Run UUID (required)
```

## Uninstall Command Flags

```
--clean                   Also remove workspaces data (~/workspaces-tango)
```

## Server Command Flags

`tango serve` (alias: `server`)

```
--host HOST               Host to bind (default from config)
--port N                  Port to listen on (default from config)
-A, --no-auth             Disable all authentication
--master                  Run as distributed master node (requires Redis)
--redis-url URL           Redis connection URL for master mode
--no-hot-reload           Disable config hot reload
--no-event-receiver       Disable automatic event receiver (event-triggered workflows)
--no-schedule             Disable scheduler (cron, watch, and event triggers)
--no-queue-polling        Disable background queue task polling and execution
```

## Agent Command Flags

`tango agent [message]`

```
--agent NAME              Agent to use (default: claude-code)
--cwd DIR                 Working directory for the agent (default: current directory)
--stdin                   Read message from stdin
--timeout DURATION        Timeout (default: 30m)
--list                    List available agents
```

## Skills Command Flags

`tango skills` (alias: `skill`); `tango install skills` is an alias for `tango skills install`.

```
# skills list (alias: ls)

# skills get [name...]
--full                    Include reference files, not just SKILL.md
--all                     Output every bundled skill

# skills install [name...] (alias: add)
--agent AGENT             Target coding agent: claude (default), codex, or agents
--scope SCOPE             project (default, current folder) or global (home dir)
--all                     Install every bundled skill
--dir PATH                Override the destination directory
```

## Function Command Flags

`tango function` (alias: `func`)

```
# func list (alias: ls)
-s, --search TERM         Filter functions by name or description
--example                 Show example usage below each function description

# func eval (alias: e) / tango eval
-e, --eval SCRIPT         Script to evaluate
-t, --target TARGET       Target value for {{target}} variable
--params KEY=VALUE        Additional parameters (repeatable)
--stdin                   Read script from stdin
-f, --function NAME       Function name to call (remaining args become its arguments)
-T, --targets FILE        File containing targets (one per line)
--function-file FILE      File containing the function/script to execute
-c, --concurrency N       Concurrent executions (default: 1)
--repeat                  Repeat after completion
--repeat-wait-time DUR    Wait between repeats (default: 5s)
--redis-url URL           Redis connection URL (enables run_on_master/run_on_worker routing)
```

## Other Commands

```
tango health                   Check and fix environment health (alias for 'tango install validate')
tango update --check           Only check for updates
tango update -y                Skip confirmation prompt
tango update --version v5.1.0  Update to a specific version
tango snapshot export <workspace> -o PATH   Custom output path for the snapshot
tango snapshot import <source> --skip-db    Skip database import (files only)
tango db seed | clean | migrate | list      Database management (list alias: ls)
tango db index workflow [--force]           Index workflows from filesystem to database
tango db -t TABLE --no-tui                  Plain-text listing of a table (see 'tango db --help')
```
