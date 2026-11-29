# Hacking on Tango

This document describes the technical architecture and development practices for Tango. It's intended for developers who want to understand, modify, or extend the codebase.

## Table of Contents

- [Project Structure](#project-structure)
- [Architecture Overview](#architecture-overview)
- [Core Components](#core-components)
- [Workflow Engine](#workflow-engine)
- [Agent Step Type](#agent-step-type)
- [Agent-ACP Step Type](#agent-acp-step-type)
- [Execution Pipeline](#execution-pipeline)
- [Runner System](#runner-system)
- [Authentication Middleware](#authentication-middleware)
- [Template Engine](#template-engine)
- [Function Registry](#function-registry)
- [Scheduler System](#scheduler-system)
- [Workflow Linter](#workflow-linter)
- [Database Layer](#database-layer)
- [SARIF Integration](#sarif-integration)
- [Workflow Hooks](#workflow-hooks)
- [Queue System](#queue-system)
- [Nmap Integration](#nmap-integration)
- [Tmux Session Management](#tmux-session-management)
- [SSH & Distributed Sync](#ssh--distributed-sync)
- [Webhook Triggers](#webhook-triggers)
- [Testing](#testing)
- [Canary Testing](#canary-testing)
- [Adding New Features](#adding-new-features)
- [CLI Shortcuts and Tips](#cli-shortcuts-and-tips)
  - [Query Commands](#query-commands)
  - [Cloud Setup Commands](#cloud-setup-commands)

## Project Structure

```
tango/
├── cmd/tango/           # Application entry point
├── internal/               # Private packages
│   ├── broker/             # Redis event pub/sub for distributed mode
│   ├── client/             # Remote API client
│   ├── config/             # Configuration management
│   ├── console/            # Console output capture
│   ├── core/               # Core types (Workflow, Step, Trigger, etc.)
│   ├── database/           # SQLite/PostgreSQL via Bun ORM
│   ├── cloud/              # Cloud infrastructure provisioning (DO, AWS, GCP, Linode, Azure)
│   ├── distributed/        # Distributed execution (master/worker, worker ID: wtango-<uuid8>)
│   ├── executor/           # Workflow execution engine
│   ├── fileio/             # High-performance file I/O (mmap)
│   ├── functions/          # Utility functions (script engine)
│   ├── heuristics/         # Target type detection
│   ├── installer/          # Binary installation (direct/Nix)
│   ├── json/               # Drop-in encoding/json replacement (json-iterator)
│   ├── linter/             # Workflow linting and validation
│   ├── logger/             # Structured logging (Zap)
│   ├── metrics/            # Prometheus metrics
│   ├── notify/             # Event delivery, webhooks, Telegram notifications
│   ├── parser/             # YAML parsing and caching
│   ├── retry/              # Retry and circuit breaker helpers
│   ├── runner/             # Execution environments (host/docker/ssh)
│   ├── scheduler/          # Trigger scheduling (cron/event/watch)
│   ├── snapshot/           # Workspace export/import
│   ├── state/              # Run state export
│   ├── storage/            # Cloud storage upload/download
│   ├── template/           # {{Variable}} interpolation engine
│   ├── terminal/           # Terminal UI (colors, tables, spinners)
│   ├── updater/            # Self-update via GitHub releases
│   ├── utils/              # Buffer pool and path helpers
│   └── workspace/          # Workspace management
├── lib/                    # Go SDK for programmatic workflow execution (see lib/README.md)
├── pkg/                    # Public packages
│   ├── cli/                # Cobra CLI commands
│   └── server/             # Fiber REST API server
│       ├── handlers/       # Request handlers
│       └── middleware/     # Auth middleware (JWT, API Key)
├── public/                 # Embedded assets (examples, presets, coding-agent skills)
├── platform/               # Vendored sub-projects (tango-registry, tango-workflow, tango-data; not Go code)
├── Frontend/               # Web UI (Vite + React), deployed as its own service
├── test/                   # Test suites
│   ├── e2e/                # E2E CLI tests
│   ├── integration/        # Integration tests
│   └── testdata/           # Test workflow fixtures
├── docs/                   # API documentation
└── build/                  # Docker files, release scripts, npm packaging (build/npm)
```

`platform/` is the source of truth for the registry and public workflow collection; `make sync-platform` publishes them to their standalone repos. `Frontend/` is the web UI (deployed separately; the binary serves no UI), and `public/skills/` holds the agent skill bundles embedded via `//go:embed all:skills` in `public/embed.go`.

## Architecture Overview

Tango follows a layered architecture:

```
┌─────────────────────────────────────────────────────────────┐
│                         CLI / API                            │
│              (pkg/cli, pkg/server)                          │
├─────────────────────────────────────────────────────────────┤
│                      Executor Layer                          │
│  ┌─────────────┐ ┌──────────────┐ ┌────────────────────┐   │
│  │  Executor   │ │  Dispatcher  │ │  Step Executors    │   │
│  │             │ │              │ │  (bash, function,  │   │
│  │             │ │              │ │   foreach, etc.)   │   │
│  └─────────────┘ └──────────────┘ └────────────────────┘   │
├─────────────────────────────────────────────────────────────┤
│                      Runner Layer                            │
│  ┌──────────────┐ ┌───────────────┐ ┌─────────────────┐    │
│  │ Host Runner  │ │ Docker Runner │ │   SSH Runner    │    │
│  └──────────────┘ └───────────────┘ └─────────────────┘    │
├─────────────────────────────────────────────────────────────┤
│                     Support Systems                          │
│  ┌──────────────┐ ┌───────────────┐ ┌─────────────────┐    │
│  │   Template   │ │   Functions   │ │   Scheduler     │    │
│  │   Engine     │ │   Registry    │ │   (triggers)    │    │
│  └──────────────┘ └───────────────┘ └─────────────────┘    │
├─────────────────────────────────────────────────────────────┤
│                      Data Layer                              │
│  ┌──────────────┐ ┌───────────────┐ ┌─────────────────┐    │
│  │   Parser/    │ │   Database    │ │   Workspace     │    │
│  │   Loader     │ │   (SQLite/PG) │ │   Manager       │    │
│  └──────────────┘ └───────────────┘ └─────────────────┘    │
└─────────────────────────────────────────────────────────────┘
```

## Core Components

### Workflow Types

```go
// internal/core/workflow.go

type Workflow struct {
    Kind         WorkflowKind  // "module" or "flow"
    Name         string
    Description  string
    Tags         TagList
    Params       []Param
    Triggers     []Trigger
    Dependencies *Dependencies
    Reports      []Report
    Preferences  *Preferences     // Execution preferences (overridable by CLI flags)
    Hooks        *WorkflowHooks   // Pre/post scan steps
    Runner       RunnerType       // Module-kind only
    RunnerConfig *RunnerConfig
    Steps        []Step           // For modules
    Modules      []ModuleRef      // For flows
    Extends      string           // Inheritance: parent workflow name
    Override     *WorkflowOverride
}
```

**Module**: Single execution unit with sequential steps
**Flow**: Orchestrates multiple modules with dependency management

### Step Types

```go
// internal/core/step.go

type Step struct {
    Name             string
    Type             StepType      // bash, function, foreach, parallel-steps, remote-bash, http, llm, agent, agent-acp, agent-sdk
    DependsOn        []string      // Step dependencies for DAG execution
    PreCondition     string        // Skip condition
    Timeout          StepTimeout   // Per-step timeout
    Command          string        // For bash/remote-bash
    Commands         []string      // Multiple commands
    Function         string        // For function type
    Input            string        // For foreach
    Variable         string        // Foreach variable name
    Threads          StepThreads   // Foreach parallelism
    Step             *Step         // Nested step for foreach
    ParallelSteps    []Step        // For parallel-steps type
    StepRunner       RunnerType    // For remote-bash: docker or ssh
    StepRunnerConfig *StepRunnerConfig // Runner config for remote-bash

    // Agent step fields
    Query             string             // Task prompt for the agent
    Queries           []string           // Multiple queries (multi-goal mode)
    SystemPrompt      string             // System prompt for the agent
    AgentTools        []AgentToolDef     // Preset or custom tools
    ParallelToolCalls *bool              // Parallel tool execution (default: true)
    MaxIterations     int                // Max tool-calling loop iterations
    Models            []string           // Preferred models (tried in order)
    SubAgents         []SubAgentDef      // Inline sub-agents spawnable via spawn_agent
    MaxAgentDepth     int                // Max nesting depth for sub-agents (default: 3)
    Memory            *AgentMemoryConfig // Sliding window, summarization, persistence
    OutputSchema      string             // JSON schema for structured output
    StopCondition     string             // JS expression evaluated after each iteration
    PlanPrompt        string             // Planning stage prompt
    OnToolStart       string             // JS hook before each tool call
    OnToolEnd         string             // JS hook after each tool call

    // Agent-ACP step fields
    Agent            string             // Built-in ACP agent name (claude-code, codex, etc.)
    Cwd              string             // Working directory for ACP session
    AllowedPaths     []string           // Restrict file access to these directories
    ACPConfig        *ACPStepConfig     // Custom agent command, env, write permissions

    // Agent-SDK step fields
    SDKConfig        *SDKStepConfig     // Model, env, max_turns, permission_mode, sandbox, strategy, agents

    Exports          map[string]string
    OnSuccess        []Action
    OnError          []Action
    Decision         *DecisionConfig   // Conditional branching (switch/case)
}
```

#### remote-bash Step Type

The `remote-bash` step type allows per-step Docker or SSH execution, independent of the module-level runner:

```yaml
steps:
  - name: docker-scan
    type: remote-bash
    step_runner: docker
    step_runner_config:
      image: alpine:latest
      volumes:
        - /data:/data
    command: nmap -sV {{target}}

  - name: ssh-scan
    type: remote-bash
    step_runner: ssh
    step_runner_config:
      host: "{{ssh_host}}"
      port: 22
      user: "{{ssh_user}}"
      key_file: ~/.ssh/id_rsa
    command: whoami && hostname
```

#### Decision Routing (Conditional Branching)

Steps can include decision routing to jump to different steps based on switch/case matching:

```yaml
steps:
  - name: detect-type
    type: bash
    command: echo "{{target_type}}"
    exports:
      detected_type: "output"
    decision:
      switch: "{{detected_type}}"
      cases:
        "domain":
          goto: subdomain-enum
        "ip":
          goto: port-scan
        "cidr":
          goto: network-scan
      default:
        goto: generic-recon

  - name: subdomain-enum
    type: bash
    command: subfinder -d {{target}}
    decision:
      switch: "always"
      cases:
        "always":
          goto: _end  # Special value to end workflow
```

The `_end` special value terminates workflow execution from the current step.

## Agent Step Type

The `agent` step type implements an agentic LLM execution loop. It sends a query to the LLM with available tools, executes tool calls returned by the LLM, feeds results back, and repeats until the LLM responds without tool calls or `max_iterations` is reached.

### Execution Flow

```
1. Planning stage (optional)     ──▶  LLM generates a plan from plan_prompt
2. Initialize conversation       ──▶  system_prompt + query + plan (if any)
3. Main agent loop:
   a. Send conversation to LLM (with tools)
   b. If no tool_calls → done
   c. Execute tool calls (parallel or sequential)
   d. Append tool results to conversation
   e. Evaluate stop_condition (if defined)
   f. Apply memory window (if configured)
   g. Repeat until max_iterations
4. Structured output (optional)  ──▶  Final LLM call with output_schema
5. Persist conversation (if memory.persist_path set)
```

### YAML Structure

```yaml
steps:
  - name: my-agent
    type: agent
    query: "Analyze {{Target}} and report findings."
    system_prompt: "You are a security analyst."
    max_iterations: 10
    agent_tools:
      - preset: bash
      - preset: read_file
      - preset: http_get
      - name: custom_tool
        description: "My custom tool"
        parameters:
          type: object
          properties:
            input:
              type: string
          required: [input]
        handler: 'process(args.input)'
    models:
      - gpt-4o
      - claude-sonnet-4-20250514
    memory:
      max_messages: 30
      summarize_on_truncate: true
      persist_path: "{{Output}}/agent/conversation.json"
      resume_path: "{{Output}}/agent/conversation.json"
    stop_condition: 'contains(agent_content, "DONE")'
    output_schema: '{"type":"object","properties":{"summary":{"type":"string"}}}'
    plan_prompt: "Create a plan for analyzing the target."
    on_tool_start: 'log_info("Tool: " + tool_name)'
    on_tool_end: 'log_info("Result: " + result)'
    parallel_tool_calls: true
    exports:
      findings: "{{agent_content}}"
```

### Preset Tools

All preset tools are defined in `PresetToolRegistry` (`internal/core/agent_tool_presets.go`):

| Preset | Description | Parameters |
|--------|-------------|------------|
| `bash` | Execute a shell command | `command` |
| `read_file` | Read file contents | `path` |
| `read_lines` | Read file as array of lines | `path` |
| `file_exists` | Check if a file exists | `path` |
| `file_length` | Count non-empty lines in a file | `path` |
| `append_file` | Append content from source to dest | `dest`, `content` |
| `save_content` | Write string content to a file | `content`, `path` |
| `glob` | Find files matching a glob pattern | `pattern` |
| `grep_string` | Search file for lines containing a string | `source`, `str` |
| `grep_regex` | Search file for lines matching a regex | `source`, `pattern` |
| `http_get` | Make an HTTP GET request | `url` |
| `http_request` | Make an HTTP request with method/headers/body | `url`, `method`, `body`?, `headers`? |
| `jq` | Query JSON data using jq syntax | `json_data`, `expression` |
| `exec_python` | Run inline Python code | `code` |
| `exec_python_file` | Run a Python file | `path` |
| `exec_ts` | Run inline TypeScript code | `code` |
| `exec_ts_file` | Run a TypeScript file | `path` |
| `run_module` | Run an tango module | `module`, `target`, `params`? |
| `run_flow` | Run an tango flow | `flow`, `target`, `params`? |

### Custom Tool Definition

Custom tools use a JS handler expression. The parsed arguments are available as the `args` object:

```yaml
agent_tools:
  - name: check_domain
    description: "Validate if a string is a valid domain"
    parameters:
      type: object
      properties:
        domain:
          type: string
      required: [domain]
    handler: 'contains(args.domain, ".")'
```

### Sub-Agent Orchestration

Agents can delegate to sub-agents via the `spawn_agent` tool (automatically added when `sub_agents` is defined):

```yaml
steps:
  - name: orchestrator
    type: agent
    query: "Analyze {{Target}} by coordinating specialists"
    system_prompt: "You are an orchestrator. Delegate tasks to sub-agents."
    max_iterations: 10
    max_agent_depth: 3
    agent_tools:
      - preset: bash
    sub_agents:
      - name: recon_agent
        description: "Specialized agent for reconnaissance"
        system_prompt: "You are a recon specialist"
        max_iterations: 5
        agent_tools:
          - preset: bash
          - preset: http_get
      - name: vuln_scanner
        description: "Specialized agent for vulnerability scanning"
        max_iterations: 5
        agent_tools:
          - preset: bash
          - preset: read_file
```

Sub-agents are implemented via `SubAgentToolExecutor` in `internal/executor/tool_executor.go`. Child token counts are merged into the parent via `agentState.MergeTokens()`.

### Memory Management

- **Sliding window**: `max_messages` limits conversation history (system message always kept)
- **Summarization**: `summarize_on_truncate: true` uses LLM to summarize dropped messages
- **Persistence**: `persist_path` saves conversation JSON after completion
- **Resume**: `resume_path` loads a prior conversation on start

### Available Exports

| Export | Description |
|--------|-------------|
| `agent_content` | Final text output from the agent |
| `agent_history` | Full conversation history as JSON |
| `agent_iterations` | Number of iterations completed |
| `agent_total_tokens` | Total tokens used (including sub-agents) |
| `agent_prompt_tokens` | Prompt tokens used |
| `agent_completion_tokens` | Completion tokens used |
| `agent_tool_results` | All tool call results as JSON |
| `agent_plan` | Plan generated by planning stage (if used) |
| `agent_goal_results` | Results per query in multi-goal mode (JSON) |

### Tool Hooks

Hook expressions receive these variables:
- `tool_name` - Name of the tool being called
- `tool_args` - JSON string of tool arguments
- `result` - Tool result (empty in `on_tool_start`)
- `duration` - Execution time in ms (0 in `on_tool_start`)
- `iteration` - Current agent iteration number
- `error` - Error string (empty if no error)

## Agent-ACP Step Type

The `agent-acp` step type spawns an external AI coding agent as a subprocess and communicates via the Agent Communication Protocol (ACP). Unlike the `agent` step type (which uses the internal LLM loop), `agent-acp` delegates to real agent binaries.

### Built-in Agents

| Agent Name | Command | Args |
|------------|---------|------|
| `claude-code` | `npx` | `-y @zed-industries/claude-code-acp@latest` |
| `codex` | `npx` | `-y @zed-industries/codex-acp` |
| `opencode` | `opencode` | `acp` |
| `gemini` | `gemini` | `--experimental-acp` |

Defined in `builtinACPAgents` map in `internal/executor/acp_executor.go`.

### Architecture

```
┌───────────────────────────────────────────────────────────────┐
│  ACPExecutor.Execute()                                         │
│    1. Resolve agent name → command + args                      │
│    2. Build prompt from step.Messages                          │
│    3. Call RunAgentACP() standalone function                   │
│       a. Spawn subprocess with stdin/stdout pipes              │
│       b. Create ACP client (acpClient) for callbacks           │
│       c. ACP Initialize → NewSession → Prompt                 │
│       d. Collect agent output via SessionUpdate callbacks      │
│    4. Return output as StepResult with exports                 │
└───────────────────────────────────────────────────────────────┘
```

### YAML Structure

```yaml
steps:
  - name: acp-agent
    type: agent-acp
    agent: claude-code          # Built-in agent name
    cwd: "{{Output}}"          # Working directory
    allowed_paths:
      - "{{Output}}"
    acp_config:
      env:
        CUSTOM_VAR: "value"
      write_enabled: true       # Allow file writes (default: false)
    messages:
      - role: system
        content: "You are a security analyst."
      - role: user
        content: "Analyze the scan results."
    exports:
      analysis: "{{acp_output}}"
```

### ACP Client Callbacks

The `acpClient` (`internal/executor/acp_client.go`) implements the `acp.Client` interface:

| Method | Behavior |
|--------|----------|
| `SessionUpdate` | Accumulates agent text output, logs tool calls and thoughts |
| `RequestPermission` | Auto-approves by selecting `allow_once` → `allow_always` → first option |
| `ReadTextFile` | Reads files scoped to `allowedPaths` |
| `WriteTextFile` | Writes files if `writeEnabled` is true |
| `CreateTerminal` / `KillTerminalCommand` / etc. | No-op stubs |

### Available Exports

| Export | Description |
|--------|-------------|
| `acp_output` | Collected agent text output |
| `acp_stderr` | Agent process stderr |
| `acp_agent` | Agent name used |

### Standalone Function

`RunAgentACP(ctx, prompt, agentName, cfg)` can be called independently from workflow execution (used by the CLI `agent` command and the API endpoint):

```go
output, stderr, err := executor.RunAgentACP(ctx, "your prompt", "claude-code", &executor.RunAgentACPConfig{
    Cwd:          "/workspace",
    AllowedPaths: []string{"/workspace"},
    WriteEnabled: false,
})
```

### Agent CLI Command

```bash
tango agent "your message"                    # Default agent (claude-code)
tango agent --agent codex "your message"     # Specific agent
tango agent --list                            # List available agents
tango agent --cwd /path "message"            # Set working directory
tango agent --timeout 1h "message"           # Custom timeout
echo "message" | tango agent --stdin          # Read from stdin
```

### API Endpoint

`POST /tango/api/agent/chat/completions` provides an OpenAI-compatible interface:

```bash
curl -X POST http://localhost:8000/tango/api/agent/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"claude-code","messages":[{"role":"user","content":"Hello"}]}'
```

The `model` field maps to a built-in agent name. Only one ACP agent can run at a time (returns `409 Conflict` if busy).

### Agent-SDK Step Type

A third agent step type, `agent-sdk` (`SDKExecutor` in `internal/executor/sdk_executor.go`), runs a coding agent through the go-agent-agnostic library instead of ACP. It reuses `agent` and `messages` for the agent name and prompt, supports `claude-code`, `codex` and `opencode` (`supportedSDKAgents`), is configured via `sdk_config` (`SDKStepConfig` in `internal/core`), and exports `sdk_output`, `sdk_agent` and `sdk_session_id`.

### Execution Context



```go
// internal/core/context.go

type ExecutionContext struct {
    WorkflowName  string
    WorkflowKind  WorkflowKind
    RunUUID       string
    Target        string
    WorkspacePath string
    BaseFolder    string
    Params        map[string]interface{} // Input parameters (immutable after init)
    Exports       map[string]interface{} // Variables exported by steps
    Variables     map[string]interface{} // Params + Exports, used for template rendering
    Logger        *zap.Logger
    StepIndex     int
    WorkspaceName string                 // Workspace identifier for database operations
    OrgUUID       string                 // Org the run was explicitly scoped to (empty = none named)
}
```

The context is passed through the execution pipeline and accumulates state:
- Variables are set by the executor (built-in variables)
- Params are user-provided
- Exports are step outputs that propagate to subsequent steps

## Workflow Engine

### Parser

The parser (`internal/parser/parser.go`) handles YAML parsing:

```go
type Parser struct{}

func (p *Parser) Parse(path string) (*core.Workflow, error)
func (p *Parser) Validate(workflow *core.Workflow) error
```

### Loader

The loader (`internal/parser/loader.go`) provides caching and lookup:

```go
type Loader struct {
    workflowsDir string
    modulesDir   string
    parser       *Parser
    cache        map[string]*CacheEntry  // Workflow + file path + mtime
}

func (l *Loader) LoadWorkflow(name string) (*core.Workflow, error)
func (l *Loader) ListFlows() ([]string, error)
func (l *Loader) ListModules() ([]string, error)
```

Lookup order (`LoadWorkflow`):
1. If the name looks like a path (contains a separator or ends in `.yaml`/`.yml`), load it by path
2. Check cache (entry is reused only while the file's mtime is unchanged)
3. Scan the workflows directory recursively for an exact match: `<name>.yaml` / `<name>.yml`
4. Otherwise match `<name>-flow` or `<name>-module`

## Execution Pipeline

### Flow

```
┌──────────────┐     ┌──────────────┐     ┌──────────────┐
│   CLI/API    │────▶│   Executor   │────▶│  Dispatcher  │
└──────────────┘     └──────────────┘     └──────────────┘
                                                 │
                    ┌────────────────────────────┼────────────────────────────┐
                    │                            │                            │
                    ▼                            ▼                            ▼
             ┌──────────────┐            ┌──────────────┐            ┌──────────────┐
             │ BashExecutor │            │FunctionExec  │            │ForeachExec   │
             └──────────────┘            └──────────────┘            └──────────────┘
             ┌──────────────┐            ┌──────────────┐            ┌──────────────┐
             │ HTTPExecutor │            │ LLMExecutor  │            │AgentExecutor │
             └──────────────┘            └──────────────┘            └──────────────┘
             ┌──────────────┐            ┌──────────────┐
             │ ACPExecutor  │            │ SDKExecutor  │
             └──────────────┘            └──────────────┘
                    │                            │                            │
                    └────────────────────────────┼────────────────────────────┘
                                                 ▼
                                          ┌──────────────┐
                                          │    Runner    │
                                          └──────────────┘
```

### Executor

```go
// internal/executor/executor.go

type Executor struct {
    templateEngine   *template.Engine
    functionRegistry *functions.Registry
    stepDispatcher   *StepDispatcher
}

func (e *Executor) ExecuteModule(ctx context.Context, module *core.Workflow,
                                  params map[string]string, cfg *config.Config) (*core.WorkflowResult, error)
func (e *Executor) ExecuteFlow(ctx context.Context, flow *core.Workflow,
                                params map[string]string, cfg *config.Config) (*core.WorkflowResult, error)
```

Key responsibilities:
1. Initialize execution context with built-in variables
2. Create and setup the appropriate runner
3. Iterate through steps, dispatching to appropriate handler
4. Handle pre-conditions, exports, and decision routing
5. Process on_success/on_error actions

### Step Dispatcher

The dispatcher uses a plugin registry pattern for extensible step type handling:

```go
// internal/executor/dispatcher.go

type StepDispatcher struct {
    registry         *PluginRegistry     // Extensible executor registry
    templateEngine   template.TemplateEngine
    functionRegistry *functions.Registry
    runner           runner.Runner
    bashExecutor     *BashExecutor       // Registered as plugin
    llmExecutor      *LLMExecutor        // Registered as plugin
    agentExecutor    *AgentExecutor      // Registered as plugin
}

// internal/executor/plugin.go

// PluginRegistry manages step type executors
type PluginRegistry struct {
    plugins map[core.StepType]StepExecutorPlugin
}

// StepExecutorPlugin is the interface for all step type handlers
type StepExecutorPlugin interface {
    Name() string
    StepTypes() []core.StepType
    Execute(ctx context.Context, step *core.Step, execCtx *core.ExecutionContext) (*core.StepResult, error)
}

func (d *StepDispatcher) Dispatch(ctx context.Context, step *core.Step,
                                   execCtx *core.ExecutionContext) (*core.StepResult, error)
```

Built-in executors registered at startup:
- `BashExecutor` - handles `bash` steps
- `FunctionExecutor` - handles `function` steps
- `ForeachExecutor` - handles `foreach` steps
- `ParallelExecutor` - handles `parallel-steps` steps
- `RemoteBashExecutor` - handles `remote-bash` steps
- `HTTPExecutor` - handles `http` steps
- `LLMExecutor` - handles `llm` steps
- `AgentExecutor` - handles `agent` steps (agentic LLM loop with tool calling)
- `ACPExecutor` - handles `agent-acp` steps (ACP subprocess agents)
- `SDKExecutor` - handles `agent-sdk` steps (go-agent-agnostic SDK agents)

Additional executors can be added at runtime with `StepDispatcher.RegisterPlugin()`.

## Run Control Plane

The run control plane tracks active workflow executions for cancellation support:

```go
// internal/executor/run_control_plane.go

type RunControlPlane struct {
    mu   sync.RWMutex
    runs map[string]*ActiveRun
}

type ActiveRun struct {
    RunUUID      string
    Ctx          context.Context  // Cancellable context bound to this run
    Cancel       context.CancelFunc
    PIDs         *sync.Map  // Currently running process IDs
    TmuxSessions *sync.Map  // tmux sessions spawned by tmux_run
    StartedAt    time.Time
}

// Key operations
func (r *RunControlPlane) Register(runUUID string, cancel context.CancelFunc) *ActiveRun
func (r *RunControlPlane) Cancel(runUUID string) ([]int, []string, error)  // Returns killed PIDs and tmux sessions
func (r *RunControlPlane) AddPID(runUUID string, pid int)
func (r *RunControlPlane) RemovePID(runUUID string, pid int)
```

The control plane is accessed via `GetRunControlPlane()` singleton. When a run is cancelled:
1. Context is cancelled to stop new operations
2. Tracked tmux sessions are killed (they outlive the parent process by design)
3. All tracked PIDs are killed via SIGKILL (including process groups)

## Runner System

### Interface

```go
// internal/runner/runner.go

type Runner interface {
    Execute(ctx context.Context, command string) (*CommandResult, error)
    Setup(ctx context.Context) error
    Cleanup(ctx context.Context) error
    Type() core.RunnerType
    IsRemote() bool
    CopyFromRemote(ctx context.Context, remotePath, localPath string) error  // docker cp / rsync
    SetPIDCallbacks(onStart, onEnd PIDCallback)  // Process tracking for cancellation
}

type CommandResult struct {
    Output   string
    ExitCode int
    Error    error
}
```

### Host Runner

Simple local execution using `os/exec`:

```go
func (r *HostRunner) Execute(ctx context.Context, command string) (*CommandResult, error) {
    cmd := exec.Command("sh", "-c", command)
    cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}  // Own process group, killed as a unit
    // ... execute and capture output
}
```

### Docker Runner

Supports both ephemeral (`docker run --rm`) and persistent (`docker exec`) modes:

```go
type DockerRunner struct {
    config      *core.RunnerConfig
    containerID string  // For persistent mode
}

func (r *DockerRunner) Execute(ctx context.Context, command string) (*CommandResult, error) {
    if r.config.Persistent && r.containerID != "" {
        return r.execInContainer(ctx, command)
    }
    return r.runEphemeral(ctx, command)
}
```

### SSH Runner

Uses `golang.org/x/crypto/ssh` for remote execution:

```go
type SSHRunner struct {
    config *core.RunnerConfig
    client *ssh.Client
}

func (r *SSHRunner) Setup(ctx context.Context) error {
    // Build auth methods (key or password)
    // Establish SSH connection
    // Optionally copy binary to remote
}
```

## Authentication Middleware

### Auth Types

The server supports two authentication methods:

| Method | Header | Description |
|--------|--------|-------------|
| API Key | `x-tango-api-key` | Simple token-based auth |
| JWT | `Authorization: Bearer <token>` | Token from `/tango/api/login` |

### Priority Logic

```go
// pkg/server/server.go - setupRoutes()

if !s.options.NoAuth {
    if s.config.Server.EnabledAuthAPI {
        api.Use(middleware.CombinedAuth(s.config))  // API key or JWT
    } else {
        api.Use(middleware.JWTAuth(s.config))
    }
}
```

Priority order:
1. **No Auth** - If NoAuth option is true, no auth middleware is installed
2. **Combined Auth** - If `EnabledAuthAPI` is true, `CombinedAuth` accepts either a valid API key or a JWT
3. **JWT Auth** - If API key auth is disabled

### APIKeyAuth Implementation

```go
// pkg/server/middleware/auth.go

func APIKeyAuth(cfg *config.Config) fiber.Handler {
    return func(c *fiber.Ctx) error {
        apiKey := c.Get("x-tango-api-key")
        if !isValidAPIKey(apiKey, cfg.Server.AuthAPIKey) {
            return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
                "error":   true,
                "message": "Invalid or missing API key",
            })
        }
        return c.Next()
    }
}
```

Security features:
- Case-sensitive exact matching
- Rejects empty/whitespace-only keys
- Rejects placeholder values ("null", "undefined", "nil")

## Template Engine

### Variable Resolution

The template engine (`internal/template/engine.go`) handles `{{variable}}` interpolation:

```go
// Engine wraps the pongo2 template engine
type Engine struct {
    generators    map[string]GeneratorFunc
    templateCache *lru.Cache[string, *pongo2.Template]  // Parsed templates
    varRefCache   *VarRefCache
}

func (e *Engine) Render(template string, ctx map[string]any) (string, error)
```

Rendering:
1. Strings without `{{` are returned unchanged
2. The template is parsed by pongo2 (parsed templates are LRU-cached) and executed against the context variables
3. Booleans render as lowercase `true`/`false`; undefined variables render as empty

### Built-in Variable Injection

```go
// internal/executor/executor.go

func (e *Executor) injectBuiltinVariables(cfg *config.Config, params map[string]string,
                                           execCtx *core.ExecutionContext) {
    execCtx.SetVariable("BaseFolder", cfg.BaseFolder)
    execCtx.SetVariable("Target", params["target"])
    execCtx.SetVariable("Output", filepath.Join(workspacesPath, targetSpace))
    execCtx.SetVariable("threads", threads)
    execCtx.SetVariable("RunUUID", execCtx.RunUUID)
    // ... more variables
}
```

### Foreach Variable Syntax

Foreach uses `[[variable]]` syntax (double brackets) to avoid conflicts with template variables:

```yaml
- name: process-items
  type: foreach
  input: "/path/to/items.txt"
  variable: item
  step:
    command: echo [[item]]  # Replaced during foreach iteration
```

## Function Registry

### Script Engine

Functions are implemented in Go and exposed to a JavaScript VM with pooling for performance:

```go
// internal/functions/script_engine.go

type ScriptEngine struct {
    pool *VMPool    // Pool of configured VMs
    mu   sync.Mutex // Only used for custom function registration
}

func NewScriptEngine() *ScriptEngine {
    r := &ScriptEngine{}
    r.pool = NewVMPool(r.registerFunctionsOnVM)  // Registers built-ins on each new VM
    return r
}

// internal/functions/script_pool.go

// VMPool provides goroutine-safe VM reuse backed by sync.Pool
type VMPool struct {
    pool       sync.Pool
    registerFn VMRegistrationFunc
}
```

### Adding New Functions

1. Add the Go implementation in the appropriate file:

```go
// internal/functions/file_functions.go

func (vf *vmFunc) myNewFunction(call goja.FunctionCall) goja.Value {
    arg := call.Argument(0).String()
    // ... implementation
    return vf.vm.ToValue(output)
}
```

2. Add constant in `constants.go`:

```go
const FnMyNewFunction = "my_new_function"
```

3. Register in `registerFunctionsOnVM()` in `script_engine.go`:

```go
_ = vm.Set(FnMyNewFunction, vf.myNewFunction)
```

Notable utility functions include `exec_python(code)` and `exec_python_file(path)` for running Python code, `exec_ts(code)` and `exec_ts_file(path)` for running TypeScript via `bun`, and `run_module(module, target, params)` / `run_flow(flow, target, params)` for launching tango workflows as subprocesses.

The `skip(message?)` function aborts remaining steps in the current module. In a flow, execution continues to the next module. It raises a `SkipModuleError` wrapping the `ErrSkipModule` sentinel (both defined in `internal/functions/constants.go`).

### Output and Control Functions

These functions provide output and execution control within workflows:

```go
// internal/functions/util_functions.go

// printf prints a message to stdout
func (vf *vmFunc) printf(call goja.FunctionCall) goja.Value

// catFile prints file content to stdout
func (vf *vmFunc) catFile(call goja.FunctionCall) goja.Value

// exit exits the scan with given code (0=success, non-zero=error)
func (vf *vmFunc) exit(call goja.FunctionCall) goja.Value
```

Usage in workflows:
```yaml
steps:
  - name: print-status
    type: function
    function: printf("Scan completed for {{Target}}")

  - name: show-results
    type: function
    function: cat_file("{{Output}}/results.txt")
```

### Event Functions

These functions enable event-driven workflows by generating and emitting events:

```go
// internal/functions/event_functions.go

// generate_event emits a single structured event
// Usage: generate_event(workspace, topic, source, data_type, data)
func (vf *vmFunc) generateEvent(call goja.FunctionCall) goja.Value

// generate_event_from_file emits an event for each line in a file
// Usage: generate_event_from_file(workspace, topic, source, data_type, filePath)
func (vf *vmFunc) generateEventFromFile(call goja.FunctionCall) goja.Value
```

Usage in workflows:
```yaml
steps:
  - name: emit-single-event
    type: function
    function: |
      generate_event("{{Workspace}}", "assets.new", "scanner", "subdomain", "api.example.com")

  - name: emit-from-file
    type: function
    function: |
      generate_event_from_file("{{Workspace}}", "assets.new", "recon", "subdomain", "{{Output}}/subdomains.txt")
```

Event delivery uses a fallback chain (`SendEventWithFallback` in `internal/notify/server_event.go`):
1. **Redis Pub/Sub** - Tried first when Redis is configured (distributed mode)
2. **Server API** - POST to `/tango/api/events/emit` if server configured
3. **Database Queue** - Store in `event_logs` table with `processed=false` when the server is unreachable or not configured
4. **Webhooks** - Always also sent to configured webhook endpoints

### SARIF Functions

Functions for parsing SARIF (Static Analysis Results Interchange Format) output from SAST tools:

```go
// internal/functions/sarif_functions.go

// db_import_sarif imports vulnerabilities from a SARIF file into the database
// Supports output from: Semgrep, Trivy, Kingfisher, Bearer
// Usage: db_import_sarif(workspace, file_path) -> {new, updated, unchanged, errors, total}
func (vf *vmFunc) dbImportSARIF(call goja.FunctionCall) goja.Value

// convert_sarif_to_markdown converts a SARIF file to a markdown table
// Usage: convert_sarif_to_markdown(input_path, output_path) -> bool
func (vf *vmFunc) convertSARIFToMarkdown(call goja.FunctionCall) goja.Value
```

Usage in workflows:
```yaml
steps:
  - name: import-sarif
    type: function
    function: |
      db_import_sarif("{{Workspace}}", "{{Output}}/semgrep.sarif")

  - name: sarif-report
    type: function
    function: |
      convert_sarif_to_markdown("{{Output}}/trivy.sarif", "{{Output}}/trivy-report.md")
```

SARIF severity mapping: `error` → high, `warning` → medium, `note` → low, `none` → info.

### Type Detection and Archive Functions

```go
// internal/functions/type_functions.go

// detect_language detects the dominant programming language in a directory
// Supports 26+ languages via file extension and shebang analysis
// Skips non-source dirs: node_modules, vendor, .git, __pycache__, etc.
// Usage: detect_language(path) -> string ("golang", "python", "javascript", etc.)
func (vf *vmFunc) detectLanguage(call goja.FunctionCall) goja.Value
```

```go
// internal/functions/file_functions.go

// extract_to auto-detects archive format and extracts to destination
// Supports: .zip, .tar.gz, .tgz, .tar.bz2, .tar.xz
// Removes destination directory first (idempotent)
// Usage: extract_to(source, dest) -> bool
func (vf *vmFunc) extractTo(call goja.FunctionCall) goja.Value
```

Usage in workflows:
```yaml
steps:
  - name: detect-lang
    type: function
    function: |
      detect_language("{{Output}}/repo")
    exports:
      lang: "output"

  - name: extract-repo
    type: function
    function: |
      extract_to("/tmp/repo.tar.gz", "{{Output}}/repo")
```

### Function Execution

```go
// internal/functions/registry.go

func (r *Registry) Execute(expr string, ctx map[string]interface{}) (interface{}, error) {
    return r.runtime.Execute(expr, ctx)
}

func (r *Registry) EvaluateCondition(condition string, ctx map[string]interface{}) (bool, error) {
    return r.runtime.EvaluateCondition(condition, ctx)
}
```

## Scheduler System

### Trigger Types

```go
// internal/core/trigger.go

type TriggerType string

const (
    TriggerManual TriggerType = "manual"
    TriggerCron   TriggerType = "cron"
    TriggerEvent  TriggerType = "event"
    TriggerWatch  TriggerType = "watch"
)
```

### Scheduler

The scheduler manages workflow triggers using gocron for cron jobs and fsnotify for file watching:

```go
// internal/scheduler/scheduler.go

type Scheduler struct {
    scheduler  gocron.Scheduler
    triggers   map[string]*RegisteredTrigger
    handlers   map[string]TriggerHandler
    events     chan *core.Event

    // File watcher (fsnotify-based)
    watcher    *fsnotify.Watcher
    watchPaths map[string][]*RegisteredTrigger  // path → triggers mapping
}

func (s *Scheduler) RegisterTrigger(workflow *core.Workflow, trigger *core.Trigger) error
func (s *Scheduler) EmitEvent(event *core.Event) error
func (s *Scheduler) Start() error   // Starts cron scheduler, file watcher, and event listener
func (s *Scheduler) Stop() error    // Stops all and closes watcher
```

File watching uses fsnotify for instant inotify-based notifications (sub-millisecond latency) instead of polling.

### Event Trigger Input Syntax

Event triggers support two syntaxes for extracting variables from events:

**New exports-style syntax (recommended for multiple variables):**
```yaml
triggers:
  - name: on-new-asset
    on: event
    event:
      topic: assets.new
      filters:
        - "event.data_type == 'subdomain'"
      filter_functions:
        - "contains(event.data.url, '/api/')"  # Utility functions available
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

The `filter_functions` field allows using utility functions (like `contains()`, `starts_with()`, etc.) in filters, while `filters` uses plain JavaScript expressions.

### Event Envelope

The full event context is available in triggered workflows via the `event` object:
- `event.topic` - Event topic
- `event.source` - Event source
- `event.data_type` - Data type
- `event.data.*` - Event data fields (use this form in `filters` / `filter_functions`)
- `event_data.*` - Shorthand for the parsed event data, available in trigger `input` expressions

### Event Filtering

Events are matched using JavaScript expressions evaluated on pooled VMs:

```go
func (s *Scheduler) evaluateFilters(filters []string, event *core.Event) bool {
    vmCtx := s.vmPool.Get()
    defer s.vmPool.Put(vmCtx)

    // eventObj: topic, id, name, source, data_type, data (parsed event data)
    vmCtx.SetVariables(map[string]interface{}{"event": eventObj})

    for _, filter := range filters {
        rendered := s.renderFilterFunctionTemplates(filter, event)  // {{event.data.field}} templates
        result, err := vmCtx.Run(rendered)
        if err != nil || !result.ToBoolean() {
            return false
        }
    }
    return true
}
```

`filter_functions` are evaluated the same way by `evaluateFilterFunctions`, on a second pool whose VMs also have the utility functions registered.

## Workflow Linter

The workflow linter (`internal/linter/`) provides static analysis of workflow YAML files to catch common issues before execution. On the CLI, `lint` is an alias of `tango workflow validate` (other aliases: `val`, `fmt`).

### Usage

```bash
# Lint a single workflow
tango workflow lint my-workflow.yaml

# Lint by workflow name (searches in workflows path)
tango workflow lint my-workflow

# Lint all workflows in a directory
tango workflow lint /path/to/workflows/

# Output formats
tango workflow lint my-workflow.yaml --format pretty   # Default, colored output
tango workflow lint my-workflow.yaml --format json     # Machine-readable JSON
tango workflow lint my-workflow.yaml --format github   # GitHub Actions annotations

# Filter by severity
tango workflow lint my-workflow.yaml --severity warning  # Show warnings and above
tango workflow lint my-workflow.yaml --severity error    # Show only errors

# Disable specific rules
tango workflow lint my-workflow.yaml --disable unused-variable,empty-step

# CI mode (exit with error code if issues found)
tango workflow lint my-workflow.yaml --check
```

### Severity Levels

| Severity | Description | Exit Code |
|----------|-------------|-----------|
| **info** | Best practice suggestions (e.g., unused exports) | 0 |
| **warning** | Potential issues that may cause problems | 0 |
| **error** | Critical issues that will likely cause failures | 1 (with --check) |

### Built-in Rules

| Rule | Severity | Description |
|------|----------|-------------|
| `missing-required-field` | warning | Detects missing required fields (name, kind, type) |
| `duplicate-step-name` | warning | Detects multiple steps with the same name |
| `empty-step` | warning | Detects steps with no executable content |
| `undefined-variable` | warning | Detects variables referenced but not defined |
| `unused-variable` | info | Detects exports that are never referenced |
| `invalid-goto` | warning | Detects decision goto references to non-existent steps |
| `invalid-depends-on` | warning | Detects depends_on references to non-existent steps |
| `circular-dependency` | warning | Detects circular references in step dependencies |

**Note**: The `undefined-variable` rule can produce false positives for dynamically-injected variables; silence it with `--disable undefined-variable` if needed.

### Built-in Variables

The linter recognizes all runtime-injected variables to avoid false positives. These include:

**Path Variables**: `BaseFolder`, `Binaries`, `Data`, `ExternalData`, `ExternalConfigs`, `Workflows`, `Workspaces`, etc.

**Target Variables**: `Target`, `target`, `TargetFile`, `TargetSpace`

**Output Variables**: `Output`, `output`, `Workspace`, `workspace`

**Metadata Variables**: `Version`, `RunUUID`, `TaskDate`, `TimeStamp`, `Today`, `RandomString`

**Heuristic Variables**: `TargetType`, `TargetRootDomain`, `TargetTLD`, `Org`, `TargetHost`, `TargetPort`, etc.

**Chunk Variables**: `ChunkIndex`, `ChunkSize`, `TotalChunks`, `ChunkStart`, `ChunkEnd`

### Linter Architecture

```go
// internal/linter/linter.go

type Linter struct {
    rules   []LinterRule
    options LinterOptions
}

// internal/linter/types.go

// LinterRule interface for all lint rules
type LinterRule interface {
    Name() string
    Description() string
    Severity() Severity
    Check(ast *WorkflowAST) []LintIssue
}

func (l *Linter) Lint(path string) (*LintResult, error)
func (l *Linter) LintContent(content []byte, filename string) (*LintResult, error)
```

### Adding a New Lint Rule

1. Create the rule in `internal/linter/rules.go`:

```go
type MyNewRule struct{}

func (r *MyNewRule) Name() string        { return "my-new-rule" }
func (r *MyNewRule) Description() string { return "Detects my issue" }
func (r *MyNewRule) Severity() Severity  { return SeverityWarning }

func (r *MyNewRule) Check(wast *WorkflowAST) []LintIssue {
    var issues []LintIssue
    // ... implementation
    return issues
}
```

2. Register in `GetDefaultRules()`:

```go
func GetDefaultRules() []LinterRule {
    return []LinterRule{
        // ... existing rules
        &MyNewRule{},
    }
}
```

## Write Coordinator

The write coordinator batches database operations to reduce I/O by ~70%:

```go
// internal/database/write_coordinator.go

type WriteCoordinator struct {
    runID          int64
    stepResults    []*StepResult      // Buffered step results
    progressDelta  int                // Accumulated progress updates
    artifacts      []*Artifact        // Buffered artifacts
    flushThreshold int                // Flush after N step results (default: 10)
    flushInterval  time.Duration      // Flush every interval (default: 5s)
}

// Usage
wc := NewWriteCoordinator(runID, runUUID, nil)  // nil uses defaults
defer wc.FlushAll(ctx)  // Final flush, then stops the coordinator (Stop() stops without flushing)

wc.AddStepResult(stepName, stepType, status, command, output, ...)
wc.IncrementProgress(1)
wc.AddArtifact(artifact)  // *Artifact
```

## Platform Detection

Platform detection functions for environment-aware workflows:

```go
// internal/executor/platform.go

func DetectDocker() bool       // Checks /.dockerenv and /proc/1/cgroup
func DetectKubernetes() bool   // Checks service account directory
func DetectCloudProvider() string  // Returns: aws, gcp, azure, digitalocean, linode, vultr, hetzner, oracle, on-prem, or unknown
```

These are exposed as template variables:
- `{{PlatformOS}}` - runtime.GOOS
- `{{PlatformArch}}` - runtime.GOARCH
- `{{PlatformInDocker}}` - "true" or "false"
- `{{PlatformInKubernetes}}` - "true" or "false"
- `{{PlatformCloudProvider}}` - provider name from DMI data (aws, gcp, azure, digitalocean, ...), `on-prem` when none is detected, `unknown` when DMI cannot be read

## Database Layer

### Multi-Engine Support

```go
// internal/database/database.go

func Connect(cfg *config.Config) (*bun.DB, error) {
    switch {
    case cfg.IsPostgres():
        return connectPostgres(cfg)
    case cfg.IsSQLite():
        return connectSQLite(cfg)
    default:
        return nil, fmt.Errorf("unsupported database engine")
    }
}
```

### Models

```go
// internal/database/models.go

type Run struct {
    ID             int64
    RunUUID        string
    WorkflowName   string
    WorkflowKind   string    // "flow" or "module"
    Target         string
    Params         map[string]interface{}
    Status         string    // "pending", "running", "completed", "failed", "cancelled"
    Workspace      string    // Logical workspace name (same as TargetSpace)
    OrgUUID        string    // Owning org (denormalized from the workspace)
    StartedAt      *time.Time
    CompletedAt    *time.Time
    ErrorMessage   string
    ScheduleID     string
    TriggerType    string    // "manual", "cron", "event", "api"
    TriggerName    string
    RunGroupID     string    // Shared by multiple targets from the same request
    TotalSteps     int
    CompletedSteps int
    CurrentPID     int       // Running process ID, for cancellation
    RunPriority    string    // "low", "normal", "high", "critical"
    RunMode        string    // "local", "distributed", "cloud"
    HooksEnabled   bool      // true if workflow has hooks
    IsQueued       bool      // true if queued for delayed execution
    InputIsFile    bool
    InputFilePath  string
    WebhookUUID    string    // UUID for webhook trigger
    WebhookAuthKey string    // Optional auth key for webhook
    CreatedAt      time.Time
    UpdatedAt      time.Time
}

type Asset struct {
    ID            int64
    Workspace     string
    OrgUUID       string
    AssetValue    string    // Primary identifier (hostname)
    URL           string
    Input         string
    Scheme        string    // "http", "https"
    Method        string
    Path          string
    StatusCode    int
    ContentType   string
    ContentLength int64
    Title         string
    Words         int
    Lines         int
    HostIP        string
    DnsRecords    []string  // DNS records (JSON)
    TLS           string
    OpenPorts     []string  // "port/protocol|version", e.g. "80/tcp"
    AssetType     string
    Technologies  []string  // Technologies (JSON)
    ResponseTime  string
    Remarks       []string  // Labels
    Source        string    // Discovery source
    IsCDN         bool      // Behind CDN (from httpx cdn/cdn_name fields)
    IsCloud       bool      // CDN name matches cloud provider
    IsWAF         bool      // cdn_type == "waf" in httpx data
    Language      string    // Repository/file assets: also Size, LOC, ExternalURL, BlobContent
    CreatedAt     time.Time
    UpdatedAt     time.Time
    LastSeenAt    time.Time
    // Also: PortJsonData, RawJsonData, RawResponse, ScreenshotBase64Data
}

type Org struct {
    UUID        string    // Primary key
    Name        string    // Unique
    Description string
    Tags        []string
    CreatedAt   time.Time
    UpdatedAt   time.Time
}

type Workspace struct {
    ID              int64
    Name            string
    OrgUUID         string
    LocalPath       string
    DataSource      string
    TotalAssets     int
    TotalSubdomains int
    TotalURLs       int
    TotalVulns      int
    TotalIPs        int
    TotalLinks      int
    TotalContent    int
    TotalArchive    int
    VulnCritical    int
    VulnHigh        int
    VulnMedium      int
    VulnLow         int
    VulnPotential   int
    RiskScore       float64
    Tags            []string  // JSON array
    LastRun         *time.Time
    RunWorkflow     string
    CreatedAt       time.Time
    UpdatedAt       time.Time
    // Also: StateExecutionLog, StateCompletedFile, StateWorkflowFile, StateWorkflowFolder
}

type Vulnerability struct {
    ID                 int64
    Workspace          string
    OrgUUID            string
    VulnInfo           string    // Detection template/module id
    VulnTitle          string
    VulnDesc           string
    VulnPOC            string
    Severity           string
    Confidence         string
    FindingHash        string
    AssetType          string
    AssetValue         string
    Tags               []string
    DetailHTTPRequest  string
    DetailHTTPResponse string
    RawVulnJSON        string
    CreatedAt          time.Time
    UpdatedAt          time.Time
    LastSeenAt         time.Time
}

type EventLog struct {
    ID           int64
    Topic        string    // "run.started", "run.completed", "asset.discovered", etc.
    EventID      string
    Name         string
    SourceType   string
    Source       string    // "executor", "scheduler", "api"
    DataType     string
    Data         string    // JSON payload
    Workspace    string
    RunID        string
    WorkflowName string
    Processed    bool
    ProcessedAt  *time.Time
    Error        string
    CreatedAt    time.Time
}

type Schedule struct {
    ID           string
    Name         string
    WorkflowName string
    WorkflowKind string
    Target       string    // Default target for scheduled runs
    Workspace    string    // Default workspace
    Params       map[string]interface{}  // Additional parameters (JSON)
    TriggerName  string
    TriggerType  string    // "cron", "event", "watch"
    Schedule     string    // Cron expression
    EventTopic   string
    WatchPath    string
    IsEnabled    bool
    LastRun      *time.Time
    NextRun      *time.Time
    RunCount     int
    CreatedAt    time.Time
    UpdatedAt    time.Time
}
```

### Org (Tenant) Layer

Orgs group workspaces so assets, findings and runs can be queried across all of them at once.

- `org_uuid` is a denormalized column on `workspaces`, `assets`, `vulnerabilities` and `runs` (`orgScopedTables` in `internal/database/database.go`), so cross-workspace queries need no join.
- The default org (`DefaultOrgUUID`) is seeded on migrate; `addOrgUUIDColumns` adds the column with that default so pre-existing rows are attributed to it.
- Reads treat an empty org as **no filter**; writes coerce an empty org to the default org.
- Never set `org_uuid` by hand in an import path: the `BeforeAppendModel` hooks in `internal/database/org_hooks.go` resolve it from the row's workspace on insert and update. A new org-scoped table must be added to `orgScopedTables` and given such a hook.
- CLI: `pkg/cli/org.go`, with resolution order (`--org` flag, `$TANGO_ORG_UUID`, `$TANGO_ORG`, `{{base_folder}}/.active-org`) in `pkg/cli/org_resolve.go`. API: `pkg/server/handlers/orgs.go` plus `?org=` on the assets, vulnerabilities, runs and workspaces endpoints.

### Repository Pattern

```go
// internal/database/repository/asset_repo.go

type AssetRepository struct {
    db *bun.DB
}

func (r *AssetRepository) Create(ctx context.Context, asset *database.Asset) error
func (r *AssetRepository) Search(ctx context.Context, query AssetQuery) ([]*database.Asset, int, error)
func (r *AssetRepository) Upsert(ctx context.Context, asset *database.Asset) error
```

### Schedule Operations

```go
// internal/database/seed.go

func ListSchedules(ctx context.Context, offset, limit int) (*ScheduleResult, error)
func GetScheduleByID(ctx context.Context, id string) (*Schedule, error)
func CreateSchedule(ctx context.Context, input CreateScheduleInput) (*Schedule, error)
func UpdateSchedule(ctx context.Context, id string, input UpdateScheduleInput) (*Schedule, error)
func DeleteSchedule(ctx context.Context, id string) error
func UpdateScheduleLastRun(ctx context.Context, id string) error
```

### JSONL Import

```go
// internal/database/jsonl.go

type JSONLImporter struct {
    db        *bun.DB
    batchSize int
}

func (i *JSONLImporter) ImportAssets(ctx context.Context, filePath, workspace, source string) (*ImportResult, error)
```

### Event Log Management

The `db_reset_event_logs` utility function enables event reprocessing:

```go
// internal/functions/db_functions.go

// db_reset_event_logs(workspace?, topic_pattern?) -> {reset: int, total: int}
// Resets processed event logs back to unprocessed state

// Examples:
db_reset_event_logs()                          // Reset all processed events
db_reset_event_logs("example.com")             // Reset events for workspace
db_reset_event_logs("", "db.*")                // Reset events matching topic pattern (glob)
db_reset_event_logs("example.com", "assets.*") // Both filters
```

Topic patterns use glob syntax (`*` matches any characters, `?` matches single character).

## SARIF Integration

Tango supports importing and analyzing results from SAST (Static Application Security Testing) tools that produce SARIF output.

### Supported Tools

| Tool | Type | SARIF Output |
|------|------|--------------|
| Semgrep | Code analysis | `semgrep --sarif -o results.sarif` |
| Trivy | Container/FS scanning | `trivy fs --format sarif -o results.sarif` |
| Kingfisher | Dependency checks | Native SARIF output |
| Bearer | API key detection | Native SARIF output |

### Import Pipeline

```
SARIF File → Parse runs/results/rules → Map severity → Upsert into database
                                                          ↓
                                               {new, updated, unchanged, errors, total}
```

The import function:
1. Parses the SARIF JSON structure (runs → results → rules/locations)
2. Maps SARIF severity levels to tango severity (error→high, warning→medium, note→low)
3. Upserts findings into the database with deduplication
4. Marks assets with `asset_type='repo'` for code-level analysis
5. Returns stats: `{new, updated, unchanged, errors, total}`

### Markdown Reporting

`convert_sarif_to_markdown()` generates severity-sorted tables with:
- Severity counts summary
- Location (file:line)
- Rule ID, title, and description

## Workflow Hooks

Workflows support pre/post execution hooks that run before and after the main steps:

```yaml
hooks:
  pre_scan_steps:
    - name: setup-env
      type: bash
      command: mkdir -p {{Output}}/results
  post_scan_steps:
    - name: notify
      type: function
      function: |
        generate_event("{{Workspace}}", "scan.completed", "workflow", "status", "done")
```

### Hook Types

```go
// internal/core/workflow.go

type WorkflowHooks struct {
    PreScanSteps  []Step `yaml:"pre_scan_steps,omitempty"`
    PostScanSteps []Step `yaml:"post_scan_steps,omitempty"`
}
```

Pre-scan steps execute before the main workflow steps. Post-scan steps execute after all main steps complete. Both use the same `Step` type as regular workflow steps and support all step types (bash, function, etc.).

The `Hooks` field is tracked on Run records via `HooksEnabled` for metadata purposes.

## Queue System

The queue system enables delayed task execution with dual-source polling from database and Redis:

### Architecture

```
1. Queue task: tango worker queue new -f <flow> -t <target>
   └── Creates Run record with is_queued=true, status="queued"
   └── Optionally pushes to Redis queue

2. Poll & Execute: tango worker queue run
   ├── DB poller: Checks every 5s for is_queued=true runs
   ├── Redis poller: BRPOP on task queue (optional)
   ├── Dedup: Track seen runUUIDs to avoid duplicates
   ├── Executor: Run workflow, update status
   └── Concurrency: Configurable parallel workers
```

### Implementation

```go
// pkg/cli/worker_queue.go

type QueuePoller struct {
    cfg       *config.Config
    pollerCfg QueuePollerConfig  // Concurrency, RedisURL, DBPollInterval, RedisBRPOPTimeout
    cancel    context.CancelFunc
    running   bool
}

type QueuedTask struct {
    Source        string // "redis" or "db"
    RunUUID       string
    RunID         int64
    WorkflowName  string
    WorkflowKind  string
    Target        string
    Params        map[string]interface{}
    InputIsFile   bool
    InputFilePath string
}
```

Deduplication is a mutex-guarded `seen` map of runUUIDs local to `QueuePoller.Start()`.

### CLI Commands

```bash
tango worker queue list                          # List queued tasks
tango worker queue new -f <flow> -t <target>    # Queue task for later
tango worker queue new -m <module> -T targets.txt -p key=value
tango worker queue run --concurrency 5           # Process queued tasks
```

### Distributed Task Claim Protocol

Distributed workers (`tango worker join`) do not use `BRPOP`. They claim tasks with `BLMOVE` from `tango:tasks:pending` onto a per-worker `tango:tasks:processing:{worker_id}` list (`Client.ClaimTask` in `internal/distributed/client.go`), so a task is never lost if the worker dies between receiving it and recording it. `Client.PopTask` (`BRPOP`) is retained only for the queue poller above.

| Stage | Lives in | Recovered by |
|-------|----------|--------------|
| Submitted | `tasks:pending` | - |
| Claimed, not yet running | `tasks:processing:{worker}` | `RecoverProcessingTasks` |
| Running | `tasks:running` hash | `reassignWorkerTasks` |

- `AckTask` clears the claim once `SetTaskRunning` succeeds; if `SetTaskRunning` fails the worker calls `RequeueTask` instead of executing untracked.
- Workers drain their own processing list on startup; the master drains dead workers' lists in `reassignWorkerTasks`, and `recoverOrphanedTasks` sweeps lists of workers that are no longer registered.
- Requires Redis 6.2+ (`BLMOVE`).

## Nmap Integration

Functions for nmap port scanning and result processing:

```go
// internal/functions/nmap_functions.go

// nmap_to_jsonl converts nmap XML or gnmap output to JSONL format
// Supports .xml, .gnmap, .nmap (auto-detects format)
// Output: {asset_value, host_ip, asset_type, open_ports, ports}
func (vf *vmFunc) nmapToJSONL(call goja.FunctionCall) goja.Value

// run_nmap executes nmap and auto-converts results to JSONL
// Default flags: "-sV -T4"
func (vf *vmFunc) runNmap(call goja.FunctionCall) goja.Value
```

Usage in workflows:
```yaml
steps:
  - name: port-scan
    type: function
    function: |
      run_nmap("{{Target}}", "-sV -T4 --top-ports 1000", "{{Output}}/nmap-scan")

  - name: import-ports
    type: function
    function: |
      db_import_port_assets("{{Workspace}}", "{{Output}}/nmap-scan.jsonl")
```

The `db_import_port_assets(workspace, file_path, source?)` function imports JSONL output from `nmap_to_jsonl` into the database with `asset_type=ip`.

## Tmux Session Management

Functions for managing long-running background processes via tmux:

```go
// internal/functions/tmux_functions.go

tmux_run(command, session_name?)  // Create detached session (auto-name: btango-<random8>)
tmux_capture(session_name)        // Capture pane output ("all" for all sessions)
tmux_send(session_name, command)  // Send keystrokes + Enter
tmux_kill(session_name)           // Destroy session
tmux_list()                       // List active session names
```

Usage in workflows:
```yaml
steps:
  - name: start-background-scan
    type: function
    function: |
      tmux_run("nmap -sV {{Target}}", "scan-session")

  - name: check-output
    type: function
    function: |
      tmux_capture("scan-session")
```

## SSH & Distributed Sync

Functions for remote execution and file synchronization across distributed workers:

```go
// internal/functions/ssh_functions.go

ssh_exec(host, command, user?, key_path?, password?, port?)    // Remote command (pooled connection)
ssh_rsync(host, src, dest, user?, key_path?, password?, port?) // Copy via rsync+SSH
sync_from_master(src, dest)                                     // Pull from master (local cp fallback)
sync_from_worker(identifier, ip, src, dest)                    // Pull from specific worker
rsync_to_worker(identifier, ip, src, dest)                     // Push to specific worker
```

### Execute Hooks Pattern

Distributed coordination uses a hooks pattern to avoid circular imports:

```go
// internal/functions/execute_hooks.go

type ExecuteHooks struct {
    SendExecuteRequest func(ctx, action, expr, ...) error
    ShouldUseRedis     func() bool
    ResolveWorkerSSH   func(ctx, identifier) (*WorkerSSHInfo, error)
}

RegisterExecuteHooks(hooks *ExecuteHooks)    // Register at startup
UnregisterExecuteHooks()                     // Cleanup
```

The distributed package registers hooks at startup, allowing SSH/sync functions to coordinate across workers without importing the distributed package directly.

## Webhook Triggers

API endpoints for triggering workflow runs via webhooks:

```go
// pkg/server/handlers/webhook_runs.go

GET  /tango/api/webhook-runs/list               // List webhook-enabled runs (authenticated)
GET  /tango/api/webhook-runs/{uuid}/trigger     // Trigger via GET (unauthenticated)
POST /tango/api/webhook-runs/{uuid}/trigger     // Trigger with overrides (unauthenticated)
```

Runs with `webhook_uuid` set serve as templates. The trigger routes are only registered when `server.enable_trigger_via_webhook` is true (default: false). The trigger endpoint is unauthenticated by default, with optional `?key=<auth_key>` protection. POST body can override `target`, `flow`, or `module`.

New database fields on Run model:
- `webhook_uuid` - UUID v4 identifier for webhook
- `webhook_auth_key` - Optional authentication key

## Testing

### Test Structure

```
internal/functions/registry_test.go      # Function unit tests
internal/parser/loader_test.go           # Parser/loader unit tests
internal/runner/runner_test.go           # Runner unit tests
internal/executor/executor_test.go       # Executor unit tests
internal/scheduler/scheduler_test.go     # Scheduler unit tests
pkg/server/handlers/handlers_test.go     # API handler unit tests
test/integration/workflow_test.go        # Workflow integration tests
test/e2e/                                # E2E CLI tests
├── e2e_test.go                          # Common test helpers
├── version_test.go                      # Version command tests
├── health_test.go                       # Health command tests
├── workflow_test.go                     # Workflow command tests
├── function_test.go                     # Function command tests
├── run_test.go                          # Run command tests
├── server_test.go                       # Server command tests
├── worker_test.go                       # Worker command tests
├── distributed_test.go                  # Distributed scan e2e tests
├── ssh_test.go                          # SSH runner e2e tests (module & step level)
├── api_test.go                          # API endpoint e2e tests (all routes)
├── agent_test.go                        # Agent step e2e tests
├── agent_acp_test.go                    # Agent-ACP step e2e tests
├── canary_test.go                       # Canary tests (real-world scans in Docker)
├── cloud_test.go                        # Cloud CLI e2e tests
├── cloud_setup_test.go                  # Cloud setup e2e tests (SSH, Ansible, post-commands)
├── db_clean_test.go                     # Database cleanup e2e tests
├── hooks_test.go                        # Workflow hooks e2e tests
├── install_test.go                      # Install command e2e tests
├── nix_test.go                          # Nix install e2e tests
├── sudo_test.go                         # Sudo-aware e2e tests
└── ...                                  # Plus feature tests (decision, extends, foreach, event triggers, etc.)
```

### Running Tests

```bash
# All unit tests (fast, no external dependencies)
make test-unit

# Integration tests (requires Docker)
make test-integration

# E2E CLI tests (requires binary build)
make test-e2e

# SSH E2E tests - full workflow tests with SSH runner
# Tests both module-level (runner: ssh) and step-level (step_runner: ssh)
# Uses linuxserver/openssh-server Docker container
make test-e2e-ssh

# API E2E tests - tests all API endpoints
# Starts Redis, seeds database, starts server, tests all routes
make test-e2e-api

# Distributed scan e2e tests (requires Docker for Redis)
make test-distributed

# Docker runner tests
make test-docker

# SSH runner unit tests (using linuxserver/openssh-server)
make test-ssh

# Other targeted suites
make test-workflow-integration  # test/integration/ workflow tests
make test-e2e-cloud             # Cloud CLI e2e tests
make test-e2e-cloud-setup       # Cloud setup e2e tests (starts the SSH test server)
make test-e2e-install           # Install e2e tests (workflow/base from zip, URL, git)
make test-e2e-nix               # Nix e2e tests (Nix test container)
make test-sudo                  # Sudo-aware e2e tests (may prompt for password)
make test-cloud                 # Cloud integration tests

# Canary tests (real-world scans in Docker, 20-60 min each)
make test-canary-all      # All canary scenarios (60-120min)
make test-canary-repo     # SAST on juice-shop (~25min)
make test-canary-domain   # Domain recon on hackerone.com (~20min)
make test-canary-ip       # CIDR scanning (~25min)
make test-canary-general  # Domain-list-recon on hackerone.com subdomains (~40min)
make canary-up            # Build & start canary container (shared setup)
make canary-down          # Teardown canary container

# All tests with coverage
make test-coverage
```

### Writing Tests

Use testify for assertions:

```go
func TestMyFeature(t *testing.T) {
    // Arrange
    tmpDir := t.TempDir()

    // Act
    result, err := myFunction(tmpDir)

    // Assert
    require.NoError(t, err)
    assert.Equal(t, expected, result)
}
```

Guard slow or Docker-dependent tests with `testing.Short()` so `make test-unit` (which passes `-short`) skips them; `make test-integration` selects tests by name with `-run Integration`:

```go
func TestDockerRunner_Integration(t *testing.T) {
    if testing.Short() {
        t.Skip("skipping integration test")
    }
    // ...
}
```

## Canary Testing

Canary tests are real-world integration tests that run actual security scans inside a Docker container. They verify the full pipeline from workflow execution through database persistence and API reporting.

### Architecture

```
1. Build canary Docker image (`build/docker/Dockerfile.canary`, multi-stage: Go 1.26 builder → Ubuntu 24.04 runtime)
2. Compile tango from current source (not released binaries)
3. Runtime stage mirrors the toolbox image and installs the base preset plus scan tools (Trivy, Semgrep, Kingfisher, Bearer, dnsx, httpx, puredns, massdns, ffuf)
4. Start API server in background on :8002
5. Run scan workflows against real targets
6. Verify: filesystem artifacts + API responses + database records
```

### Test Scenarios

| Test | Target | Duration | What It Tests |
|------|--------|----------|---------------|
| `TestCanary_Repo` | juice-shop | ~25min | SAST scanning, SARIF import, vulnerability DB |
| `TestCanary_Domain` | hackerone.com | ~20min | DNS enumeration, subdomain discovery |
| `TestCanary_CIDR` | Public IPs | ~25min | Network range scanning |
| `TestCanary_General` | hackerone.com subdomains | ~40min | Domain-list-recon (probing, fingerprinting, scanning) |
| `TestCanary_FullSuite` | All above | 60-120min | Complete lifecycle with container management |

### Running Canary Tests

```bash
# Full suite (builds container → runs all 4 → cleans up)
make test-canary-all

# Individual scenarios (each handles container lifecycle)
make test-canary-repo
make test-canary-domain
make test-canary-ip
make test-canary-general

# Manual container management for development
make canary-up            # Build & start container
make canary-down          # Stop & cleanup
```

### Verification Layers

Canary tests assert across three layers:
1. **Filesystem**: SARIF files, markdown reports, text outputs exist
2. **API**: Runs, assets, vulnerabilities accessible via REST endpoints
3. **Database**: Workspace records, total counts, vulnerability severity breakdown

## Preset Installation

Tango supports installing base folders and workflows from curated preset repositories for reproducible deployments.

### CLI Commands

```bash
# Install base folder from preset repository
tango install base --preset

# Install base and restore previous tango-settings.yaml (API keys, Redis config, etc.)
tango install base --preset --keep-setting

# Install workflows from preset repository
tango install workflow --preset

# Validate and install ready-to-use base
tango install validate --preset
```

### Settings Backup

When `install base` runs, the entire base folder (including `tango-settings.yaml`) is deleted and replaced. To prevent losing custom settings:

- **Automatic backup**: `tango-settings.yaml` is always backed up to `~/tango-core/backup-tango-settings.yaml` before removal
- **`--keep-setting` flag**: Restores the previous `tango-settings.yaml` over the newly installed one after installation

This is handled by the `Installer.KeepSetting` field in `internal/installer/installer.go`.

### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `TANGO_PRESET_URL` | Default base repo | Override base preset source |
| `TANGO_WORKFLOW_URL` | Default workflow repo | Override workflow preset source |
| `TANGO_IGNORE_REGISTRY` | (unset) | Skip auto binary installation and binary health check |

### Settings Environment Overrides

Any `tango-settings.yaml` value can be overridden by an environment variable, so secrets need not live in the file. The mapping is derived from the YAML field names by reflection (`ApplyEnvOverrides` in `internal/config/envoverride.go`): join the YAML path with `_`, upper-case it, prefix `TANGO_`.

```
database.username                -> TANGO_DATABASE_USERNAME
server.jwt.secret_signing_key    -> TANGO_SERVER_JWT_SECRET_SIGNING_KEY
```

Overrides are applied in `config.Load()`, the hot-reload loader (`internal/config/hotreload.go`) and the `--settings-file` branch of `pkg/cli/root.go`.

### Go Install Fallback

When installing binaries via `go-getter`, if a cloned Go repository lacks a `go.mod` file, the installer falls back to `go install <package>` with `GOBIN` set to the target binaries folder. This provides resilience for packages that don't support local builds.

Preset installation is useful for Docker images and CI/CD pipelines where reproducible, stable deployments from tested configurations are preferred over manual source specification.

## Adding New Features

### Adding a New Step Type

1. Define the type in `internal/core/types.go`:

```go
const StepTypeMyNew StepType = "mynew"
```

2. Create executor in `internal/executor/mynew_executor.go`, implementing `StepExecutorPlugin`:

```go
type MyNewExecutor struct {
    templateEngine template.TemplateEngine
}

func (e *MyNewExecutor) Name() string { return "mynew" }

func (e *MyNewExecutor) StepTypes() []core.StepType {
    return []core.StepType{core.StepTypeMyNew}
}

func (e *MyNewExecutor) Execute(ctx context.Context, step *core.Step,
                                  execCtx *core.ExecutionContext) (*core.StepResult, error) {
    // Implementation
}
```

3. Register it with the plugin registry in `NewStepDispatcherWithConfig()` (`internal/executor/dispatcher.go`):

```go
d.registry.Register(NewMyNewExecutor(engine))
```

Also add validation for the new type's fields in `validateStep()` (`internal/parser/parser.go`) if it has required fields.

### Adding a New Runner

1. Create runner in `internal/runner/myrunner.go`:

```go
type MyRunner struct {
    config *core.RunnerConfig
}

func (r *MyRunner) Execute(ctx context.Context, command string) (*CommandResult, error)
func (r *MyRunner) Setup(ctx context.Context) error
func (r *MyRunner) Cleanup(ctx context.Context) error
func (r *MyRunner) Type() core.RunnerType
func (r *MyRunner) IsRemote() bool
func (r *MyRunner) CopyFromRemote(ctx context.Context, remotePath, localPath string) error
func (r *MyRunner) SetPIDCallbacks(onStart, onEnd PIDCallback)
```

2. Add type in `internal/core/types.go`:

```go
const RunnerTypeMy RunnerType = "myrunner"
```

3. Register in factory (`internal/runner/runner.go`):

```go
func NewRunnerFromType(runnerType core.RunnerType, ...) (Runner, error) {
    switch runnerType {
    case core.RunnerTypeMy:
        return NewMyRunner(config, binaryPath)
    }
}
```

### Adding a New Installer Mode

1. Create installer in `internal/installer/mymode.go`:

```go
func InstallBinaryViaMyMode(name, pkg, binariesFolder string) error {
    // Implementation
}
```

2. Add flag in `pkg/cli/install.go`:

```go
installBinaryCmd.Flags().BoolVar(&myModeInstall, "my-mode-install", false, "use MyMode to install")
```

3. Register in `runInstallBinary()` switch statement.

See `internal/installer/nix.go` for a complete example.

### Adding a New API Endpoint

1. Add handler in `pkg/server/handlers/` (one file per resource, e.g. `assets.go`, `orgs.go`):

```go
func MyHandler(cfg *config.Config) fiber.Handler {
    return func(c *fiber.Ctx) error {
        // Implementation
        return c.JSON(fiber.Map{"data": result})
    }
}
```

2. Register route in `pkg/server/server.go`:

```go
func (s *Server) setupRoutes() {
    // ...
    api.Get("/my-endpoint", handlers.MyHandler(s.config))
}
```

3. Document the endpoint in `docs/api/`.

### Adding a New Bundled Skill

Add a directory containing a `SKILL.md` (YAML frontmatter: `name`, `description`) under `public/skills/`, optionally with `references/*.md`. Discovery is filesystem-driven (`pkg/cli/skills.go`), so no Go change is needed. `make sync-skills` then mirrors the bundles out to the standalone skills repo.

### Adding a New CLI Command

1. Create command file in `pkg/cli/mycommand.go`:

```go
var myCmd = &cobra.Command{
    Use:   "mycommand",
    Short: "Description",
    RunE: func(cmd *cobra.Command, args []string) error {
        // Implementation
    },
}

func init() {
    myCmd.Flags().StringVarP(&myFlag, "flag", "f", "", "description")
}
```

2. Register in `pkg/cli/root.go`:

```go
func init() {
    rootCmd.AddCommand(myCmd)
}
```

## CLI Shortcuts and Tips

### Command Aliases

- `tango func` - alias for `tango function`
- `tango func e` - alias for `tango function eval`
- `tango db ls` - alias for `tango db list`
- `tango eval` - top-level shorthand for `tango function eval`
- `tango scan` - backward-compatible alias for `tango run`
- `tango server` - alias for `tango serve`
- `tango workflow lint` / `val` / `fmt` - aliases for `tango workflow validate`
- `tango vuln` / `vulnerabilities` / `findings` - aliases for `tango vulns`
- `tango orgs` / `tenant` - aliases for `tango org`
- `tango skill` - alias for `tango skills`

### Database CLI Commands

Query and manage database tables directly from the CLI:

```bash
# List all tables with row counts
tango db list

# Query specific table (default columns shown)
tango db list --table event_logs

# List available columns for a table
tango db list --table event_logs --list-columns

# Filter by specific columns
tango db list --table event_logs --columns topic,source,data_type,data

# Show all columns including hidden ones (id, timestamps)
tango db list --table event_logs --all

# Filter by field value
tango db list --table event_logs --where topic=assets.new
tango db list --table event_logs --where processed=false

# Search across all columns
tango db list --table event_logs --search "nuclei"

# Output as JSON for scripting
tango db list --table event_logs --json

# Pagination
tango db list --table event_logs --offset 50 --limit 100
```

Default columns per table:
- `runs`: run_uuid, workflow_name, target, workspace, trigger_type, status, completed_steps, total_steps
- `step_results`: step_name, step_type, status, duration_ms, command
- `artifacts`: name, path, type, size_bytes, line_count
- `event_logs`: topic, source, processed, data_type, workspace, data
- `assets`: asset_value, status_code, title, tech, host_ip, source, asset_type
- `schedules`: name, workflow_name, workflow_kind, target, trigger_type, schedule, is_enabled, run_count
- `workspaces`: name, data_source, total_assets, total_ips, total_vulns, risk_score
- `vulnerabilities`: vuln_title, severity, confidence, asset_value, last_seen_at, workspace

### Function Evaluation CLI

Evaluate utility functions from the command line with bulk processing support:

```bash
# Single expression evaluation
tango func eval 'log_info("hello")'
tango func eval -e 'file_length("/path/to/file.txt")'

# With target variable
tango func eval -e 'http_get("https://" + target)' -t example.com

# Bulk processing from file (target variable available in script)
tango func eval -e 'log_info("Processing: " + target)' -T targets.txt

# Bulk processing with concurrency
tango func eval -e 'http_get("https://" + target)' -T targets.txt -c 10

# Using function files for reusable logic
tango func eval --function-file check-host.js -T targets.txt -c 5

# Additional parameters
tango func eval -e 'log_info(target + " in " + ws)' -T targets.txt --params ws=production

# Function name with arguments
tango func eval log_info "hello world"
tango func eval -f http_get "https://example.com"

# Read script from stdin
echo 'log_info("hello")' | tango func eval --stdin

# List available functions
tango func list
tango func list event  # Filter by name, description, or category (same as -s/--search)
```

### New Scan Flags

- `-c, --concurrency` - Number of targets to scan concurrently
- `--timeout` - Scan timeout (e.g., `2h`, `3h`, `1d`)
- `--repeat` - Repeat scan after completion
- `--repeat-wait-time` - Wait time between repeats (e.g., `30m`, `1h`, `1d`; default `1m`)
- `-m` can be specified multiple times to run modules in sequence
- `-x, --exclude <module>` - Exclude module(s) from flow execution (exact match, repeatable)
- `-X, --fuzzy-exclude <substr>` - Exclude modules whose name contains substring (repeatable)
- `--org <name|uuid>` - Attribute the scan to an org (global flag; also scopes query commands such as `assets`)

### Worker Management Commands

```bash
# Worker status and management
tango worker status                              # Show registered workers
tango worker status --columns id,alias,ip,status # Custom columns
tango worker status -s "query"                   # Search/filter workers
tango worker eval -e '<expr>'                    # Evaluate with distributed hooks
tango worker set <id-or-alias> <field> <value>   # Update worker metadata

# Queue system for delayed execution
tango worker queue list                          # List queued tasks
tango worker queue new -f <flow> -t <target>    # Queue a task
tango worker queue new -m <module> -T targets.txt -p key=value
tango worker queue run --concurrency 5           # Process queued tasks
```

### Query Commands

Agent-friendly database queries for vulnerabilities, runs, and steps:

```bash
# Query vulnerabilities
tango query vulns
tango query vulns --severity high --workspace example.com
tango query vulns --confidence certain --asset "api.example.com"

# Query workflow runs
tango query runs
tango query runs --status running --workflow general
tango query runs --target example.com --workspace example.com

# Query execution steps for a specific run
tango query steps --run <run-uuid>

# Common flags (all subcommands)
--json                  # JSON output
--limit 100 --offset 50 # Pagination
--where key=value       # Field filter
--search "keyword"      # Full-text search
```

### Vulnerability and Org Commands

`tango vulns` (`pkg/cli/vulns.go`) is the dedicated findings view, mirroring `tango assets`:

```bash
tango vulns                                   # List findings (paginated table)
tango vulns -w example.com --severity critical,high
tango vulns --min-severity medium             # At or above a severity
tango vulns --template <id> --type http       # Filter by template/module id or asset_type
tango vulns --stats                           # Severity breakdown, templates, confidences
tango vulns --id 42                           # One finding in full (description, PoC, HTTP messages)
```

Orgs group workspaces under a tenant (`pkg/cli/org.go`):

```bash
tango org                                     # List orgs
tango org create acme -d "ACME Corp"
tango org assign acme -w acme.com -w acme.io  # Group existing workspaces into an org
tango org use acme                            # Set the active org (tango org use --clear to unset)
tango org show acme                           # Details, counts and workspaces
tango org rename acme acme-corp
tango org delete acme                         # Data moves to the default org (--purge deletes it)
```

### Skills Commands

Coding-agent skill bundles are embedded in the binary and managed by `pkg/cli/skills.go`:

```bash
tango skills                                  # List bundled skills
tango skills get <name> --full                # Print SKILL.md plus reference files
tango skills install                          # Install into ./.claude/skills/
tango skills install --agent codex --scope global   # .agents/skills/ under the home dir
tango skills install --all --dir <path>       # Every bundle, explicit destination
tango install skills                          # Alias for 'tango skills install'
```

### Cloud Setup Commands

Configure existing remote machines without provisioning:

```bash
# Setup one or more existing machines via SSH
tango cloud setup 1.2.3.4
tango cloud setup 1.2.3.4 5.6.7.8 9.10.11.12

# With Ansible playbooks instead of SSH commands
tango cloud setup 1.2.3.4 --ansible

# Verbose output for debugging
tango cloud setup 1.2.3.4 --verbose-setup
```

Uses SSH credentials from `cloud-settings.yaml`. Runs `setup.commands` and `setup.post_commands` with template variable expansion (`{{public_ip}}`, `{{worker_name}}`, etc.). Checks SSH port availability before starting setup.

### Asset Query Commands

```bash
# List assets (paginated table output)
tango assets
tango assets -w example.com                   # Filter by workspace
tango assets --source httpx                   # Filter by source
tango assets --type web                       # Filter by asset type
tango assets "api.example"                    # Search by keyword

# Customize output columns
tango assets --columns url,title,status_code
tango assets --exclude-columns raw_json_data,raw_response
tango assets --all                            # Show all columns including hidden ones

# Pagination
tango assets --limit 100 --offset 50

# Asset statistics (unique technologies, sources, remarks, types)
tango assets --stats
tango assets --stats -w example.com           # Stats for specific workspace

# Across every workspace in an org
tango assets --org acme

# JSON output (for scripting)
tango assets --json
tango assets --stats --json
```

### Debugging Tips

- Use `tango --usage-example` to see comprehensive examples for all commands
- Use `--verbose` or `--debug` for detailed logging
- Use `--dry-run` to preview scan execution without running commands
- Use `--log-file-tmp` to create timestamped log files for debugging

## Code Style

- Use `go fmt` and `golangci-lint`
- Follow Go naming conventions
- Use structured logging with zap
- Return errors, don't panic
- Use context for cancellation
- Write tests for new features

## Useful Commands

```bash
# Build
make build

# Test
make test-unit

# Format
make fmt

# Lint
make lint

# Tidy dependencies
make tidy

# Generate (if needed)
make generate

# Generate Swagger docs
make swagger

# Publish platform/* and public/skills/ out to their standalone repos
make sync-platform
make sync-skills

# Release: bump VERSION in internal/core/constants.go, then npm distribution (build/npm)
make bump-version            # PART=minor|major|pre|release, SET=<version>, DRY_RUN=1
make npm-binaries            # Cross-compile the npm target platforms
make npm-build               # Stage @threatlesshq/tango packages into build/dist-npm/
make npm-publish             # Publish to npm (DRY_RUN=1 to preview)

# Install to $GOBIN
make install

# Docker Toolbox (all tools pre-installed)
make docker-toolbox          # Build toolbox image
make docker-toolbox-run      # Start toolbox container
make docker-toolbox-shell    # Enter container shell

# Canary tests (real-world scans in Docker)
make test-canary-all         # All scenarios (60-120min)
make canary-up               # Start canary container
make canary-down             # Cleanup canary container
```
