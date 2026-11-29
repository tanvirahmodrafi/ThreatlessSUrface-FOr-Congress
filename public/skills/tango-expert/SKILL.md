---
name: tango-expert
description: "Expert guide for the Tango security automation workflow engine. Use when: (1) writing or editing YAML workflows (modules and flows), (2) running tango CLI commands (scan, workflow management, installation, server), (3) configuring steps, runners, triggers, or template variables, (4) debugging workflow execution issues, (5) building security scanning pipelines, (6) working with agent/LLM step types, or (7) any question about tango features, architecture, or best practices."
---

# Tango Expert

Expert knowledge for writing YAML workflows and operating the Tango security automation engine.

## Quick Orientation

Tango executes YAML-defined workflows with two kinds:
- **module** - Single execution unit containing steps (the building block)
- **flow** - Orchestrates multiple modules with dependency ordering

Template variables use `{{Variable}}` syntax. Foreach loop variables use `[[variable]]` to avoid conflicts.

## Running Tango

### Essential Commands

```bash
# Run a flow against a target
tango run -f <flow-name> -t <target>

# Run a module
tango run -m <module-name> -t <target>

# Run multiple modules in sequence
tango run -m mod1 -m mod2 -t <target>

# Multiple targets from file with concurrency
tango run -m <module> -T targets.txt -c 5

# With parameters
tango run -m <module> -t <target> -p threads=20 -p depth=2
tango run -m <module> -t <target> -P params.yaml

# With timeout and repeat
tango run -m <module> -t <target> --timeout 2h
tango run -m <module> -t <target> --repeat --repeat-wait-time 30m

# Dry run (show what would execute)
tango run -m <module> -t <target> --dry-run

# Chunked processing for large target lists
tango run -m <module> -T targets.txt --chunk-size 100 --chunk-part 0

# Distributed execution
tango run -m <module> -t <target> --distributed-run
```

### Workflow Management

```bash
tango workflow list                # List available workflows
tango workflow show <name>         # Show workflow details
tango workflow validate <name|path|folder>  # Validate/lint workflow YAML (aliases: val, lint, fmt)
tango workflow validate <path> --check --format github  # CI mode: non-zero exit on issues
```

### Installation & Setup

```bash
tango install base --preset              # Install base from preset repo
tango install base --preset --keep-setting  # Install base, keep settings
tango install workflow --preset          # Install workflows from preset
tango install binary --all               # Install all tool binaries
tango install binary --name <name>       # Install specific binary
tango install binary --all --check       # Check binary status
tango install env                        # Add binaries to PATH
tango install validate --preset          # Validate installation
```

### Server & Workers

```bash
tango server                       # Start REST API server
tango server --master              # Start as distributed master
tango worker join                  # Join as distributed worker
tango worker join --get-public-ip  # Join with public IP detection
tango worker status                # Show registered workers
tango worker eval -e '<expr>'     # Evaluate function with distributed hooks
tango worker set <id> <field> <value>  # Update worker metadata
tango worker queue list            # List queued tasks
tango worker queue new -f <flow> -t <target>  # Queue task
tango worker queue run --concurrency 5        # Process queued tasks
```

### Cloud

```bash
tango cloud config set <key> <value>   # Configure cloud provider
tango cloud config list                # List cloud config
tango cloud create --instances N       # Provision infrastructure
tango cloud list                       # List active infrastructure
tango cloud run -f <flow> -t <target> --instances N  # Run distributed
tango cloud destroy <id>               # Destroy infrastructure
tango cloud setup 1.2.3.4 5.6.7.8     # Setup existing machines
tango cloud setup 1.2.3.4 --ansible   # Use Ansible playbook
```

### Other Commands

```bash
tango func list                    # List utility functions
tango func e 'log_info("test")'   # Evaluate a function
tango snapshot export <workspace>  # Export workspace as ZIP
tango snapshot import <source>     # Import workspace
tango snapshot list                # List snapshots
tango update                       # Self-update
tango update --check               # Check for updates
tango assets                       # List discovered assets
tango assets -w <workspace>        # Filter by workspace
tango assets --source httpx --type web  # Filter by source/type
tango assets --stats               # Show asset statistics
tango assets --columns url,title,status_code  # Custom columns
tango assets --json                # JSON output
tango query vulns                  # Query vulnerabilities
tango query vulns --severity high -w example.com  # Filter vulns
tango query runs --status running  # Query workflow runs
tango query steps --run <run-uuid> # Query steps for a run
tango run status <run-uuid>        # Show status of a workflow run
tango run cancel <run-uuid>        # Cancel a running workflow
tango vulns                        # List discovered vulnerabilities (aliases: vuln, findings)
tango vulns --min-severity high -w <workspace>  # Findings at or above a severity
tango vulns --stats                # Severity/template breakdown
tango vulns --id <id>              # One finding in full (description, PoC, HTTP messages)
tango org                          # List orgs (aliases: orgs, tenant)
tango org create acme -d "ACME Corp"            # Create an org
tango org assign acme -w acme.com -w acme.io    # Group existing workspaces into an org
tango org use acme                 # Set the active org (org use --clear to unset)
tango assets --org acme            # --org is global: scope a query to one org (name or UUID)
tango run -m <module> -t <target> --org acme    # Attribute a scan to an org
tango agent "your prompt"          # Run an ACP agent (default: claude-code)
tango agent --list                 # List available ACP agents
tango skills                       # List bundled coding-agent skills (alias: skill)
tango skills install               # Install default skill into ./.claude/skills/
tango skills install --agent codex --scope global  # Into ~/.agents/skills/
tango health                       # Check/fix environment (alias for 'install validate')
tango db list                      # List database tables and row counts
tango db migrate                   # Run database migrations
tango uninstall                    # Uninstall tango
tango uninstall --clean            # Also remove workspaces data
```

For complete CLI flags, see [references/cli-flags.md](references/cli-flags.md).

## Writing Workflows

### Module Structure (Minimal)

```yaml
name: my-module
kind: module

params:
  - name: threads
    default: "10"

steps:
  - name: scan-target
    type: bash
    command: echo "Scanning {{Target}}"
    exports:
      result: "output.txt"
```

### Flow Structure (Minimal)

```yaml
name: my-flow
kind: flow

modules:
  - name: enumeration
    steps:
      - name: find-subdomains
        type: bash
        command: subfinder -d {{Target}} -o {{Output}}/subs.txt
        exports:
          subdomains: "{{Output}}/subs.txt"

  - name: scanning
    depends_on: [enumeration]
    condition: "file_length(subdomains) > 0"   # JS expression; {{ }} is rendered first, bare variable names also work
    steps:
      - name: port-scan
        type: bash
        command: naabu -l {{subdomains}} -o {{Output}}/ports.txt
```

### Step Types

| Type | Purpose | Key Fields |
|------|---------|------------|
| `bash` | Shell commands | `command`, `commands`, `parallel_commands` |
| `function` | JS utility functions | `function`, `functions`, `parallel_functions` |
| `parallel-steps` | Run steps concurrently | `parallel_steps: [Step list]` |
| `foreach` | Iterate over items | `input`, `variable`, `threads`, `step` |
| `remote-bash` | Execute on docker/ssh runner | Same as bash + `step_runner_config` |
| `http` | HTTP requests | `url`, `method`, `headers`, `request_body` |
| `llm` | LLM API calls | `messages`, `tools`, `llm_config` |
| `agent` | Agentic LLM with tool loop | `query`, `agent_tools`, `max_iterations` |
| `agent-acp` | Delegate to external ACP agent | `agent`, `messages`, `acp_config` |
| `agent-sdk` | Delegate to external agent via SDK | `agent`, `messages`, `sdk_config` |

For complete field reference per step type, see [references/step-types.md](references/step-types.md).

### Common Step Fields (All Types)

```yaml
- name: step-name            # Required, unique identifier
  type: bash                 # Required
  pre_condition: "expr"      # JS expression, skip if false
  log: "Custom message"      # Log message (supports templates)
  timeout: 60                # Max seconds (or "1h", "30m")
  exports:                   # Variables for subsequent steps
    var_name: "value"
  on_success: [{action: log, message: "done"}]
  on_error: [{action: continue}]   # Must be a list of actions; the scalar `on_error: continue` is a parse error
  decision:                  # Conditional routing
    switch: "{{var}}"
    cases:
      "val1": {goto: step-a}
    default: {goto: _end}    # _end terminates workflow
  depends_on: [other-step]   # DAG dependencies
```

### Template Variables

**Built-in:** `{{Target}}`, `{{Output}}`, `{{TargetSpace}}`, `{{Workspaces}}`, `{{RunUUID}}`, `{{ModuleName}}`, `{{FlowName}}`

**Platform:** `{{PlatformOS}}`, `{{PlatformArch}}`, `{{PlatformInDocker}}`, `{{PlatformInKubernetes}}`, `{{PlatformCloudProvider}}`

**Custom params** defined in `params:` are accessed as `{{param_name}}`.

**Foreach variables** use double brackets: `[[variable]]`.

For parameter generators and all variables, see [references/template-variables.md](references/template-variables.md).

### Workflow Inheritance

```yaml
extends: parent-workflow-name
override:
  params:
    threads: "5"
  steps:
    mode: merge     # append (default) | prepend | replace | merge
    steps: [{name: extra, type: bash, command: "..."}]   # steps to add
    remove: [step-to-remove]                             # merge mode only
```

For the complete inheritance system, see [references/workflow-advanced.md](references/workflow-advanced.md).

## Workflow Patterns

### Pattern: Parallel Tool Execution

```yaml
- name: parallel-enum
  type: parallel-steps
  parallel_steps:
    - name: subfinder
      type: bash
      command: subfinder -d {{Target}} -o {{Output}}/subfinder.txt
      timeout: 600
    - name: amass
      type: bash
      command: amass enum -passive -d {{Target}} -o {{Output}}/amass.txt
      timeout: 900
```

### Pattern: Foreach with Concurrency

```yaml
- name: scan-each-host
  type: foreach
  input: "{{hosts_file}}"
  variable: host
  threads: "{{threads}}"
  step:
    name: scan-host
    type: bash
    command: nmap -sV [[host]] -oX {{Output}}/nmap/[[host]].xml
    timeout: 120
    on_error: [{action: continue}]
```

### Pattern: Conditional Branching (Switch/Case)

```yaml
- name: check-depth
  type: bash
  command: echo "{{scan_depth}}"
  decision:
    switch: "{{scan_depth}}"
    cases:
      "quick": {goto: fast-scan}
      "deep": {goto: full-scan}
    default: {goto: standard-scan}
```

### Pattern: Conditional Branching (Conditions)

```yaml
- name: route-by-conditions
  type: bash
  command: echo "Evaluating conditions"
  decision:
    conditions:
      - if: "file_length('{{inputFile}}') > 100"
        goto: deep-analysis
      - if: "file_length('{{inputFile}}') > 0"
        function: "log_info('file has content')"
      - if: "{{enableNmap}}"
        commands:
          - "nmap -sV {{Target}}"
```

### Pattern: Agent-Powered Analysis

```yaml
- name: analyze-findings
  type: agent
  query: "Analyze vulnerabilities in {{Output}}/vulns.json and prioritize by severity"
  system_prompt: "You are a security analyst."
  max_iterations: 10
  agent_tools:
    - preset: bash
    - preset: read_file
    - preset: grep_regex
    - preset: save_content
  memory:
    max_messages: 30
    persist_path: "{{Output}}/agent/conversation.json"
  exports:
    analysis: "{{agent_content}}"
```

### Pattern: Flow with Module Dependencies

```yaml
modules:
  - name: recon
    steps: [...]

  - name: scanning
    depends_on: [recon]
    condition: "file_length(subdomains) > 0"   # JS expression; {{ }} is rendered first, bare variable names also work
    steps: [...]

  - name: reporting
    depends_on: [scanning]
    steps: [...]
```

## Reference Files

- **[references/cli-flags.md](references/cli-flags.md)** - All CLI flags for every command
- **[references/step-types.md](references/step-types.md)** - Complete field reference for each step type
- **[references/template-variables.md](references/template-variables.md)** - All template variables, generators, and utility functions
- **[references/workflow-advanced.md](references/workflow-advanced.md)** - Triggers, inheritance, runners, action handlers, reports
- **[references/examples.md](references/examples.md)** - Full annotated workflow examples (module, flow, agent, triggers)

## Debugging Tips

1. **Validate YAML** before running: `tango workflow validate <workflow-path>`
2. **Dry run** to see execution plan: `tango run -m <module> -t test --dry-run`
3. **Verbose output**: `tango run -m <module> -t <target> -v`
4. **Check exports**: each step's exports propagate to subsequent steps only
5. **Foreach uses `[[var]]`** not `{{var}}` - this is the most common mistake
6. **pre_condition** uses JS expressions: `file_length('path') > 0`, `is_empty('{{var}}')`
7. **`on_error: [{action: continue}]`** prevents a failing step from stopping the workflow (`on_error` is a list of actions, not a scalar)
8. **Flow module `condition`** is a JS expression; `{{ }}` templates are rendered first, like a step `pre_condition`. Quote rendered strings: `file_length('{{subdomains}}') > 0` or `"{{mode}}" == "full"`; an unquoted `{{mode}} == "full"` renders to a bare identifier and fails with a ReferenceError
9. **Function steps** take `function` / `functions` / `parallel_functions` only - there is no `script` field
