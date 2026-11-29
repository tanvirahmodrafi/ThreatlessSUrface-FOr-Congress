# Functions

## Execute Utility Function

Execute a utility function script with template rendering and JavaScript execution.

```bash
curl -X POST http://localhost:8002/tango/api/functions/eval \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "script": "trim(\"  hello  \")"
  }'
```

**With target variable:**
```bash
curl -X POST http://localhost:8002/tango/api/functions/eval \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "script": "file_exists(\"{{target}}\")",
    "target": "/tmp/test.txt"
  }'
```

**With custom parameters:**
```bash
curl -X POST http://localhost:8002/tango/api/functions/eval \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "script": "log_info(\"{{host}}:{{port}}\")",
    "params": {
      "host": "localhost",
      "port": "8080"
    }
  }'
```

**Request Body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `script` | string | Yes | The JavaScript script to execute |
| `target` | string | No | Target value for `{{target}}` variable |
| `params` | object | No | Additional parameters for template rendering |

**Response:**
```json
{
  "result": "hello",
  "rendered_script": "trim(\"  hello  \")"
}
```

`{{variable}}` placeholders in `script` are rendered from `target` and `params` first; the rendered script is then executed in the JavaScript script engine.

**Error Responses (400):** `Invalid request body`, `script is required`, `Template rendering failed: ...`, `Execution failed: ...`.

---

## List Utility Functions

Get a flat list of all available utility functions. Each entry carries its category as a single-element `tags` array.

```bash
curl http://localhost:8002/tango/api/functions/list \
  -H "Authorization: Bearer $TOKEN"
```

**Response:**
```json
{
  "functions": [
    {
      "name": "file_exists(path)",
      "description": "Check if file exists",
      "return_type": "bool",
      "example": "file_exists('/tmp/test.txt')",
      "tags": ["file"]
    },
    {
      "name": "trim(str)",
      "description": "Trim whitespace",
      "return_type": "string",
      "example": "trim('  hello  ')",
      "tags": ["string"]
    },
    {
      "name": "log_info(message)",
      "description": "Log info message with [INFO] prefix",
      "return_type": "void",
      "example": "log_info('Scan completed')",
      "tags": ["logging"]
    },
    {
      "name": "http_get(url)",
      "description": "HTTP GET request with structured response",
      "return_type": "object",
      "example": "http_get('https://api.example.com/data')",
      "tags": ["http"]
    }
  ],
  "total": 4
}
```

**Response Fields:**

| Field | Type | Description |
|-------|------|-------------|
| `functions[].name` | string | Function signature, e.g. `file_exists(path)` |
| `functions[].description` | string | What the function does |
| `functions[].return_type` | string | Return type |
| `functions[].example` | string | Usage example (omitted when empty) |
| `functions[].tags` | array | One element: the function's category |
| `total` | int | Number of functions returned |

The order of entries is not stable between requests. Function names are snake_case (`file_exists`, `read_file`, `sort_unix`, `base64_encode`); camelCase names such as `fileExists` are not registered.

**Function Categories (values of `tags`):**
- `file` - File operations (file_exists, read_file, remove_file, etc.)
- `string` - String manipulation (trim, etc.)
- `type_conversion` - Type conversions
- `utility` - General utilities (len, is_empty, exec_cmd, command_exists)
- `logging` - Logging functions (log_info, etc.)
- `color_printing` - Colored console output
- `runtime_vars` - Runtime variable access
- `http` - HTTP requests (http_get, etc.)
- `llm` - LLM calls
- `generation` - Random values (random_string, uuid)
- `encoding` - Encoding helpers (base64_encode, etc.)
- `data_query` - Data querying
- `notification` - Notifications
- `event_generation` - Event emission
- `cdn_storage` - Cloud storage operations
- `unix_commands` - Unix command wrappers (sort_unix, etc.)
- `archive` - Archive operations
- `snapshot` - Workspace snapshots
- `diff` - Diff helpers
- `output` - Output helpers
- `url_processing` - URL processing
- `markdown` - Markdown rendering functions
- `database` - Database operations
- `installer` - Installer helpers
- `environment` - Environment helpers
- `type_detection` - Type detection
- `ssh` - SSH execution and sync
- `tmux` - tmux session management
- `distributed` - Distributed (master/worker) helpers

Call the endpoint for the authoritative list; the registry is defined in `internal/functions/constants.go`.
