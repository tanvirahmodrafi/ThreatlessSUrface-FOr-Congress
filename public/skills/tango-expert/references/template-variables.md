# Template Variables & Functions

## Built-in Variables

### Execution Context

| Variable | Description |
|----------|-------------|
| `{{Target}}` | Target being scanned |
| `{{TargetFile}}` | Target file path when one was supplied |
| `{{Output}}` | Workspace output directory (`{{Workspaces}}/{{TargetSpace}}`) |
| `{{TargetSpace}}` | Sanitized workspace name derived from the target (override with `-S`) |
| `{{Workspace}}` | Same value as `{{TargetSpace}}` (workspace name for `db_*` functions) |
| `{{Workspaces}}` | Root workspaces folder |
| `{{RunUUID}}` | Unique run identifier |
| `{{ModuleName}}` | Executing module/workflow name |
| `{{FlowName}}` | Parent flow name (empty for a standalone module) |
| `{{Binaries}}` | Path to installed tool binaries |
| `{{Data}}` | Path to data directory (wordlists, etc.) |
| `{{BaseFolder}}` | Base folder path |
| `{{Workflows}}` | Workflows folder path |
| `{{ExternalConfigs}}` | External configs folder path |
| `{{ExternalScripts}}` | External scripts folder path |
| `{{Version}}` | Tango version |
| `{{threads}}` / `{{baseThreads}}` | Thread counts from the run tactic (`-B`) or `--threads-hold` |
| `{{TempDir}}` / `{{TempFile}}` | Per-run temp directory and temp file path |
| `{{Today}}` / `{{TaskDate}}` | Run date (`2006-01-02`) |
| `{{CurrentTime}}` | Run start time (`2006-01-02T15:04:05`) |
| `{{TimeStamp}}` | Run start Unix timestamp |
| `{{RandomString}}` | Random 6-character string |

### Target Heuristics

Set when the heuristics check is not `none` (default level is `basic`), depending on the detected target type:

| Variable | Set for |
|----------|---------|
| `{{TargetType}}` | All detected targets |
| `{{TargetRootDomain}}`, `{{TargetTLD}}`, `{{TargetSLD}}`, `{{Org}}` | URL and domain targets |
| `{{TargetBaseURL}}`, `{{TargetRootURL}}`, `{{TargetHostname}}`, `{{TargetHost}}`, `{{TargetPort}}`, `{{TargetPath}}`, `{{TargetScheme}}` | URL targets |
| `{{TargetIsWildcard}}`, `{{TargetResolvedIP}}` | Domain targets |

### Platform Detection

| Variable | Values |
|----------|--------|
| `{{PlatformOS}}` | `linux`, `darwin`, `windows` |
| `{{PlatformArch}}` | `amd64`, `arm64` |
| `{{PlatformInDocker}}` | `"true"` if in Docker |
| `{{PlatformInKubernetes}}` | `"true"` if in Kubernetes |
| `{{PlatformCloudProvider}}` | `aws`, `gcp`, `azure`, `local` |

## Custom Parameters

Define in `params:` section, access as `{{param_name}}`:

```yaml
params:
  - name: threads
    default: "10"
  - name: wordlist
    default: "{{Data}}/wordlist.txt"
    required: false

steps:
  - name: scan
    type: bash
    command: "tool -t {{threads}} -w {{wordlist}} {{Target}}"
```

## Parameter Types

```yaml
params:
  - name: param_name
    type: "string"      # string (default), bool, int
    default: "value"    # Default value (templates such as {{Output}} are rendered)
    required: true      # Fail if not provided
    generator: uuid()   # Auto-generate value
```

The key is `default`, not `value` - an unknown key is silently ignored, leaving the param unset. Resolution order: value passed with `-p` / `-P`, then `generator`, then `default`.

## Parameter Generators

Generators must be written as a call with parentheses, even with no arguments (`currentDate()`, not `currentDate`).

| Generator | Output |
|-----------|--------|
| `uuid()` | UUID v4 |
| `currentDate()` | Current date (2006-01-02) |
| `currentDate("2006-01-02T15:04:05")` | Custom date format |
| `currentTimestamp()` | Unix timestamp |
| `getEnvVar("KEY")` | Environment variable |
| `getEnvVar("KEY", "default")` | Env var with default |
| `concat("a", "b", "c")` | String concatenation |
| `randomInt()` | Random 0-100 |
| `randomInt(1, 10)` | Random in range |
| `randomString()` | Random 16-char string |
| `randomString(32)` | Random N-char string |
| `execCmd("ls -la")` | Command output |
| `toLower("TEXT")` | Lowercase |
| `toUpper("text")` | Uppercase |
| `trim("  text  ")` | Trim whitespace |
| `replace("text", "old", "new")` | String replacement (input first) |
| `split("a,b,c", ",", 0)` | Split and get index |
| `join(",", "a", "b")` | Join with delimiter |

## Foreach Loop Variables

Use `[[variable]]` (double brackets) inside foreach steps to avoid conflicts with `{{template}}` syntax:

```yaml
- name: scan-each
  type: foreach
  input: "{{Output}}/targets.txt"
  variable: host
  step:
    name: scan
    type: bash
    command: "nmap [[host]] -o {{Output}}/nmap/[[host]].xml"
    #              ^^^^^^^^                    ^^^^^^^^
    #           loop variable              loop variable
    #     {{Output}} is a template variable (resolved once)
```

## Utility Functions (Script Engine)

Available in `function` steps (`function` / `functions` / `parallel_functions`), `pre_condition`, flow module `condition`, `exports` values, and decision `if` / inline functions. Run `tango func list` for the full registry with signatures.

`pre_condition`, `exports` and a flow module `condition` render `{{ }}` templates before the JS runs. Quote a rendered string when comparing it (`"{{mode}}" == "full"`); bare variable names (`file_length(subdomains) > 0`) also work.

### File Operations
- `file_exists(path)` - Check if file exists
- `file_length(path)` - Count non-empty lines
- `read_file(path)` - Read file contents
- `is_empty(value)` - Check if a string or array value is empty (it does not inspect files; use `file_length(path) == 0` for that)

### Logging
- `log_info(msg)` - Info level log
- `log_warn(msg)` - Warning log
- `log_error(msg)` - Error log

### Data Processing
- `trim(str)` - Trim whitespace
- `contains(str, substr)` - Check if string contains substring
- `replace(str, old, new)` - Replace all occurrences
- `exec_python(code)` - Run Python code
- `detect_language(path)` - Detect programming language
- `extract_to(source, dest)` - Extract archive

### Database
- `db_import_sarif(workspace, path)` - Import SARIF vulnerabilities
- `convert_sarif_to_markdown(in, out)` - SARIF to markdown
- `db_import_port_assets(workspace, file_path, source?)` - Import nmap JSONL into database (default source: "portscan")

### Nmap Integration
- `nmap_to_jsonl(input_path, output_path)` - Convert nmap XML/gnmap to JSONL
- `run_nmap(target, flags?, output?)` - Execute nmap and auto-convert to JSONL (default flags: "-sV -T4")

### Tmux Session Management
- `tmux_run(command, session_name?)` - Create detached tmux session (auto-generates `btango-<random8>` name)
- `tmux_capture(session_name)` - Capture pane output (pass `"all"` for all sessions)
- `tmux_send(session_name, command)` - Send keystrokes to session
- `tmux_kill(session_name)` - Kill a tmux session
- `tmux_list()` - List all tmux session names

### SSH & Distributed Sync
- `ssh_exec(host, command, user?, key_path?, password?, port?)` - Execute command via SSH (default user: "root", port: 22)
- `ssh_rsync(host, src, dest, user?, key_path?, password?, port?)` - Copy files via rsync+SSH
- `sync_from_master(src, dest)` - Pull files from master node (falls back to local cp)
- `sync_from_worker(identifier, ip, src, dest)` - Pull files from a specific worker
- `rsync_to_worker(identifier, ip, src, dest)` - Push files to a specific worker

### TypeScript Execution
- `exec_ts(code)` - Run inline TypeScript code via `bun -e`
- `exec_ts_file(path)` - Run a TypeScript file via `bun run`

### String & File Processing
- `cut_to_file(input_file, delim, field, output_file)` - Split lines by delimiter, extract field (1-indexed) to output file
- `cut_space(input, field)` - Split string by whitespace, return field (1-indexed)
- `jsonl_rename_key(source, dest, mappings)` - Rename keys in JSONL file (mappings: `"old1:new1,old2:new2"`)
- `parse_url_file(input, format, output)` - Parse URLs with format directives (`%s` scheme, `%d` domain, `%p` path, etc.)

### Sudo Authentication
- `sudo_auth(password?, keepalive?)` - Authenticate sudo; prompts via TTY if no password given; keepalive refreshes every 4min

### Module Control
- `skip(message?)` - Abort remaining steps in current module; flow continues to next module

### Step Exports

Variables a step sets automatically, usable in that step's `exports` and in later steps. `<step>` is the step name with hyphens replaced by underscores.

- `<step>_http_resp` - HTTP step response object (`status_code`, `response_body`, `response_headers`, `content_length`, `response_time_ms`, `error`, `message`); use it bare in export expressions, e.g. `<step>_http_resp.status_code == 200`
- `{{<step>_content}}` - LLM step response content
- `<step>_llm_resp` - LLM step response object (`content`, `usage`, `model`, `embeddings`, ...)
- `{{agent_content}}` - Agent step final response (see step-types.md for the other `agent_*` exports)
- `{{acp_output}}`, `{{acp_stderr}}`, `{{acp_agent}}` - Agent-ACP step
- `{{sdk_output}}`, `{{sdk_agent}}`, `{{sdk_session_id}}` - Agent-SDK step

Function steps have no automatic result variable. Capture a computed value with an export expression, e.g. `count: "file_length('{{Output}}/results.txt')"`.
