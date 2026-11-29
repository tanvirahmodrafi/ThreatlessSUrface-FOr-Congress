# Step Results

## List Step Results

Get a paginated list of step execution results with optional filtering.

**List all step results:**
```bash
curl http://localhost:8002/tango/api/step-results \
  -H "Authorization: Bearer $TOKEN"
```

**With pagination:**
```bash
curl "http://localhost:8002/tango/api/step-results?offset=0&limit=50" \
  -H "Authorization: Bearer $TOKEN"
```

**Filter by workspace:**
```bash
curl "http://localhost:8002/tango/api/step-results?workspace=example_com" \
  -H "Authorization: Bearer $TOKEN"
```

**Filter by status:**
```bash
curl "http://localhost:8002/tango/api/step-results?status=completed" \
  -H "Authorization: Bearer $TOKEN"
```

**Filter by step type:**
```bash
curl "http://localhost:8002/tango/api/step-results?step_type=bash" \
  -H "Authorization: Bearer $TOKEN"
```

**Filter by run UUID:**
```bash
curl "http://localhost:8002/tango/api/step-results?run_uuid=550e8400-e29b-41d4-a716-446655440000" \
  -H "Authorization: Bearer $TOKEN"
```

**Multiple filters:**
```bash
curl "http://localhost:8002/tango/api/step-results?workspace=example_com&status=completed&limit=100" \
  -H "Authorization: Bearer $TOKEN"
```

**Query Parameters:**

| Parameter | Type | Description |
|-----------|------|-------------|
| `workspace` | string | Filter by workspace name |
| `status` | string | Filter by status (pending, running, completed, failed) |
| `step_type` | string | Filter by step type (bash, function, foreach, parallel-steps, remote-bash, http, llm, agent, agent-acp) |
| `run_uuid` | string | Filter by run UUID (`run_id` is not a supported filter) |
| `offset` | int | Pagination offset (default: 0) |
| `limit` | int | Maximum records to return (default: 20, max: 10000) |

**Response:**
```json
{
  "data": [
    {
      "id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
      "run_id": 123,
      "step_name": "run-subfinder",
      "step_type": "bash",
      "status": "completed",
      "command": "subfinder -d example.com -o {{Output}}/subdomains.txt",
      "output": "Found 150 subdomains",
      "started_at": "2025-01-15T10:00:00Z",
      "completed_at": "2025-01-15T10:01:30Z",
      "duration_ms": 90000,
      "created_at": "2025-01-15T10:00:00Z"
    },
    {
      "id": "b2c3d4e5-f6a7-8901-bcde-f12345678901",
      "run_id": 123,
      "step_name": "run-httpx",
      "step_type": "bash",
      "status": "completed",
      "command": "httpx -l {{Output}}/subdomains.txt -o {{Output}}/httpx.txt",
      "output": "Probed 150 hosts, 120 alive",
      "started_at": "2025-01-15T10:01:30Z",
      "completed_at": "2025-01-15T10:03:00Z",
      "duration_ms": 90000,
      "created_at": "2025-01-15T10:01:30Z"
    },
    {
      "id": "c3d4e5f6-a7b8-9012-cdef-123456789012",
      "run_id": 124,
      "step_name": "process-results",
      "step_type": "function",
      "status": "completed",
      "command": "",
      "output": "true",
      "started_at": "2025-01-15T11:00:00Z",
      "completed_at": "2025-01-15T11:00:01Z",
      "duration_ms": 1000,
      "created_at": "2025-01-15T11:00:00Z"
    }
  ],
  "pagination": {
    "total": 250,
    "offset": 0,
    "limit": 20
  }
}
```

Results are ordered by `completed_at` ascending. Each item has the same fields as [Get Run Steps](runs.md#get-run-steps): `id` is a string, `run_id` is the run's numeric ID, and `run_uuid`, `command`, `output`, `error_message`, `exports` and `log_file` are omitted when empty. There is no `updated_at` field.

**Step Status Values:**

| Status | Description |
|--------|-------------|
| `pending` | Step is queued but not yet started |
| `running` | Step is currently executing |
| `completed` | Step finished successfully |
| `failed` | Step failed with an error |
| `skipped` | Step was skipped (pre_condition not met) |

**Step Types:**

| Type | Description |
|------|-------------|
| `bash` | Shell command execution |
| `function` | Utility function execution |
| `foreach` | Loop over input items |
| `parallel-steps` | Execute steps in parallel |
| `remote-bash` | Remote command execution (Docker/SSH) |
| `http` | HTTP request step |
| `llm` | LLM/AI step |
| `agent` | Agentic LLM loop with tool calling |
| `agent-acp` | External coding agent run over ACP |
