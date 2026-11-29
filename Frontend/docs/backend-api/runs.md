# Runs (Scans)

## Create a New Scan

Execute a workflow against a target.

**Basic scan with flow workflow:**
```bash
curl -X POST http://localhost:8002/tango/api/runs \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "flow": "subdomain-enum",
    "target": "example.com"
  }'
```

**Basic scan with module workflow:**
```bash
curl -X POST http://localhost:8002/tango/api/runs \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "module": "port-scan",
    "target": "example.com"
  }'
```

**Scan with custom parameters:**
```bash
curl -X POST http://localhost:8002/tango/api/runs \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "flow": "subdomain-enum",
    "target": "example.com",
    "params": {
      "threads": "50",
      "timeout": "30"
    }
  }'
```

**Scan with priority and timeout:**
```bash
curl -X POST http://localhost:8002/tango/api/runs \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "flow": "subdomain-enum",
    "target": "example.com",
    "priority": "high",
    "timeout": 60
  }'
```

**Scan with Docker runner:**
```bash
curl -X POST http://localhost:8002/tango/api/runs \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "flow": "subdomain-enum",
    "target": "example.com",
    "runner_type": "docker",
    "docker_image": "tango/tango:latest"
  }'
```

**Scan with SSH runner:**
```bash
curl -X POST http://localhost:8002/tango/api/runs \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "flow": "subdomain-enum",
    "target": "example.com",
    "runner_type": "ssh",
    "ssh_host": "worker1.example.com"
  }'
```

**Request Body Parameters:**

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `flow` | string | No* | - | Flow workflow name to execute |
| `module` | string | No* | - | Module workflow name to execute (used only when `flow` is empty) |
| `target` | string | No** | - | Single target to scan |
| `targets` | array | No** | - | Multiple targets to scan |
| `target_file` | string | No** | - | Path (on the server) to a file containing targets, one per line |
| `empty_target` | bool | No** | `false` | Run without a target; a placeholder target `empty-<random>-<unix time>` is generated |
| `params` | object | No | `{}` | Custom workflow parameters (string values). `space_name` overrides the workspace name; `org_uuid` attributes the run to a specific org |
| `priority` | string | No | `normal` | Priority level: `low`, `normal`, `high`, `critical` (`medium` is accepted and stored as `normal`) |
| `run_mode` | string | No | `local` | Execution mode: `local`, `distributed`, `cloud` |
| `timeout` | int | No | - | Timeout in minutes for the run (0 = no timeout) |
| `concurrency` | int | No | 1 | Number of targets run concurrently (multi-target, local mode) |
| `runner_type` | string | No | `host` | Execution environment: `host`, `docker`, `ssh` |
| `docker_image` | string | No | - | Docker image for docker runner |
| `ssh_host` | string | No | - | SSH host for ssh runner |
| `threads_hold` | int | No | - | Override thread count (0 = use the workflow default) |
| `heuristics_check` | string | No | - | Heuristics check level: `none`, `basic`, `advanced` |
| `repeat` | bool | No | `false` | Repeat the run after completion |
| `repeat_wait_time` | string | No | - | Wait time between repeats (e.g. `30s`, `20m`, `10h`, `1d`) |
| `skip_validation` | bool | No | `false` | Skip the forbidden-character check described below |
| `cloud_provider` | string | No | config default | Cloud provider: `aws`, `gcp`, `digitalocean`, `linode`, `azure`, `hetzner` |
| `cloud_instances` | int | No | 1 | Number of cloud instances to provision |
| `cloud_instance_type` | string | No | provider default | Instance size override (e.g., `t3.medium`, `s-2vcpu-4gb`) |
| `cloud_region` | string | No | provider default | Region override |
| `cloud_auto_destroy` | bool | No | `false` | Destroy cloud infrastructure when scan completes |
| `cloud_reuse_infra` | string | No | - | Existing infrastructure ID to reuse instead of provisioning |
| `cloud_use_spot` | bool | No | `false` | Use spot/preemptible instances |
| `schedule` | string | No | - | Cron expression. Echoed back in the response only; this endpoint does not create a schedule (use [Schedules](schedules.md)) |
| `schedule_enabled` | bool | No | `false` | Echoed back together with `schedule` |
| `notify_on_complete` | bool | No | `false` | Accepted but not used by the handler |

\* One of `flow` or `module` is required.
\** At least one of `target`, `targets`, `target_file`, or `empty_target` is required. Targets from all three sources are merged and de-duplicated.

There is no top-level `workspace` field; set `params.space_name` to choose the workspace name.

**Input validation:** unless `skip_validation` is `true`, the request is rejected with `400` when `target`, `targets[]`, `target_file`, `flow`, `module`, `ssh_host`, `docker_image`, `repeat_wait_time`, any `cloud_*` string field, or any `params` value contains a space or one of ``; ' " | & ` $ ( ) { } [ ]``. The message has the form `field "target" contains forbidden character ";"`.

**Response (202 Accepted):**
```json
{
  "message": "Run started",
  "workflow": "subdomain-enum",
  "kind": "flow",
  "target": "example.com",
  "target_count": 1,
  "priority": "high",
  "run_mode": "local",
  "job_id": "a1b2c3d4",
  "run_uuid": "550e8400-e29b-41d4-a716-446655440000",
  "status": "queued",
  "poll_url": "/tango/api/jobs/a1b2c3d4",
  "runner_type": "docker",
  "timeout": 60
}
```

`job_id` groups every run created by this request; poll it with [Get Job Status](#get-job-status). `run_uuid` and `target` are present only for single-target requests. `runner_type`, `timeout`, `schedule`/`schedule_enabled`, `threads_hold`, `empty_target`, `heuristics_check`, `repeat` and `repeat_wait_time` are echoed only when set in the request.

**Error Responses:**

| Status | Message |
|--------|---------|
| 400 | `Invalid request body` |
| 400 | `At least one target is required (target, targets, target_file, or empty_target)` |
| 400 | `Either 'flow' or 'module' is required` |
| 400 | `Invalid priority. Must be one of: low, normal, medium, high, critical` |
| 400 | `Invalid run_mode. Must be one of: local, distributed, cloud` |
| 400 | `Invalid heuristics_check value. Must be: none, basic, or advanced` |
| 404 | `Workflow not found: ...` |
| 500 | `Workflows path is not configured on the server` |

---

## Multi-Target Scanning

Scan multiple targets with concurrency control:

```bash
curl -X POST http://localhost:8002/tango/api/runs \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "flow": "subdomain-enum",
    "targets": ["example.com", "test.com", "demo.com"],
    "concurrency": 3
  }'
```

**Response:**
```json
{
  "message": "Run started",
  "workflow": "subdomain-enum",
  "kind": "flow",
  "target_count": 3,
  "targets": ["example.com", "test.com", "demo.com"],
  "concurrency": 3,
  "priority": "normal",
  "run_mode": "local",
  "job_id": "b2c3d4e5",
  "status": "queued",
  "poll_url": "/tango/api/jobs/b2c3d4e5"
}
```

Multi-target responses carry `targets` and `concurrency` instead of `target` and `run_uuid`. Use `job_id` to find the individual runs.

---

## Scan from Uploaded Target File

Use an uploaded target file (from `/tango/api/upload-file`) for running:

```bash
curl -X POST http://localhost:8002/tango/api/runs \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "module": "port-scan",
    "target_file": "/home/user/tango-core/data/uploads/targets.txt",
    "concurrency": 5
  }'
```

This is similar to CLI's `-T` flag: `tango run -m port-scan -T targets.txt`

---

## Distributed Mode

Submit scans to the distributed worker pool. Requires the server to be started with the `--master` flag.

```bash
curl -X POST http://localhost:8002/tango/api/runs \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "flow": "subdomain-enum",
    "targets": ["example.com", "test.com", "demo.com"],
    "run_mode": "distributed",
    "priority": "high"
  }'
```

Each target is submitted as a separate task to the distributed worker queue (see [Distributed Mode](distributed.md)). The response has the same shape as above with `"run_mode": "distributed"`.

**Error when the server is not in master mode (400):**
```json
{
  "error": true,
  "message": "Distributed mode requires the server to be started with --master flag"
}
```

---

## Cloud Mode

Provision cloud infrastructure and execute scans on remote instances. Requires `cloud.enabled: true` in `config.yaml`.

```bash
curl -X POST http://localhost:8002/tango/api/runs \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "flow": "subdomain-enum",
    "targets": ["example.com", "test.com", "demo.com"],
    "run_mode": "cloud",
    "cloud_provider": "digitalocean",
    "cloud_instances": 3,
    "cloud_auto_destroy": true
  }'
```

Targets are distributed round-robin across the provisioned instances. When `cloud_auto_destroy` is `true`, infrastructure is torn down after all scans complete. Pass `cloud_reuse_infra` to run on existing infrastructure instead of provisioning (see [Cloud](cloud.md)).

**Additional response fields in cloud mode:**

| Field | Description |
|-------|-------------|
| `infra_id` | The reused infrastructure ID, or the `job_id` when provisioning new infrastructure |
| `infra_status_url` | `/tango/api/cloud/instances/{infra_id}/status` |
| `cloud_provider` | Echoed when set in the request |
| `cloud_instances` | Echoed when greater than 0 |

**Errors (400):** `Cloud mode requires cloud features to be enabled in configuration`, `Invalid cloud_provider. Must be one of: aws, gcp, digitalocean, linode, azure, hetzner`, `No cloud provider specified and no default provider configured`, `Cloud provider validation failed: ...`.

---

## List Runs

Get a paginated list of all runs.

```bash
curl http://localhost:8002/tango/api/runs \
  -H "Authorization: Bearer $TOKEN"
```

**Query Parameters:**

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `status` | string | - | Filter by status: `pending`, `running`, `completed`, `failed`, `cancelled` |
| `workflow` | string | - | Filter by workflow name (exact match) |
| `target` | string | - | Filter by target (partial match) |
| `workspace` | string | - | Filter by workspace name (exact match) |
| `run_mode` | string | - | Filter by run mode (`local`, `queue`, `distributed`, `cloud`) |
| `org` | string | - | Org name or UUID. Omit for no org filter (all orgs). An unknown org returns `400`. See [Orgs](orgs.md) |
| `offset` | int | 0 | Pagination offset |
| `limit` | int | 20 | Maximum records to return (max 10000) |

**Response:**
```json
{
  "data": [
    {
      "id": 1,
      "run_uuid": "550e8400-e29b-41d4-a716-446655440000",
      "workflow_name": "subdomain-enum",
      "workflow_kind": "flow",
      "target": "example.com",
      "params": {"target": "example.com", "threads": "50"},
      "status": "running",
      "workspace": "example.com",
      "org_uuid": "00000000-0000-0000-0000-000000000001",
      "started_at": "2025-01-15T10:00:00Z",
      "completed_at": null,
      "trigger_type": "api",
      "run_group_id": "a1b2c3d4",
      "total_steps": 10,
      "completed_steps": 3,
      "current_pid": 12345,
      "run_priority": "normal",
      "run_mode": "local",
      "hooks_enabled": false,
      "is_queued": false,
      "input_is_file": false,
      "created_at": "2025-01-15T10:00:00Z",
      "updated_at": "2025-01-15T10:03:00Z"
    }
  ],
  "pagination": {
    "total": 50,
    "offset": 0,
    "limit": 20
  }
}
```

**Run Fields Reference:**

| Field | Type | Description |
|-------|------|-------------|
| `id` | int | Numeric database ID |
| `run_uuid` | string | Run UUID. This is the identifier every `/runs/{id}` endpoint expects |
| `workflow_name` | string | Workflow name |
| `workflow_kind` | string | `flow` or `module` |
| `target` | string | Scan target |
| `params` | object | Parameters the run was started with |
| `status` | string | `pending`, `running`, `completed`, `failed`, `cancelled` |
| `workspace` | string | Workspace name |
| `org_uuid` | string | UUID of the org the run belongs to |
| `started_at` / `completed_at` | timestamp | Start and completion time (`null` until set) |
| `error_message` | string | Failure reason (omitted when empty) |
| `schedule_id` | string | Schedule that produced the run (omitted when empty) |
| `trigger_type` | string | How the run was started, e.g. `api`, `webhook`, `manual`, `cron`, `event` (omitted when empty) |
| `trigger_name` | string | Trigger name (omitted when empty) |
| `run_group_id` | string | Job ID shared by all runs from the same request (omitted when empty) |
| `total_steps` / `completed_steps` | int | Step progress |
| `current_pid` | int | PID of the currently running command (omitted when 0) |
| `run_priority` | string | `low`, `normal`, `high`, `critical` |
| `run_mode` | string | `local`, `queue`, `distributed`, `cloud` |
| `hooks_enabled` | bool | Whether the workflow defines hooks |
| `is_queued` | bool | Run is waiting in the queue |
| `input_is_file` | bool | Target was supplied as a file |
| `input_file_path` | string | Path of that file (omitted when empty) |
| `webhook_uuid` | string | Webhook UUID for webhook-enabled runs (omitted when empty) |
| `webhook_auth_key` | string | Webhook auth key (omitted when empty) |
| `created_at` / `updated_at` | timestamp | Record timestamps |

---

## Get Run Details

Get details of a specific run by its `run_uuid`. The numeric `id` is not accepted here or on any other `/runs/{id}` endpoint; the lookup matches `run_uuid` only.

```bash
curl http://localhost:8002/tango/api/runs/550e8400-e29b-41d4-a716-446655440000 \
  -H "Authorization: Bearer $TOKEN"
```

**Include steps and artifacts in the same response:**
```bash
curl "http://localhost:8002/tango/api/runs/550e8400-e29b-41d4-a716-446655440000?include_steps=true&include_artifacts=true" \
  -H "Authorization: Bearer $TOKEN"
```

**Query Parameters:**

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `include_steps` | bool | false | Add a `steps` array (same objects as Get Run Steps) |
| `include_artifacts` | bool | false | Add an `artifacts` array (same objects as Get Run Artifacts) |

**Response:**
```json
{
  "data": {
    "id": 1,
    "run_uuid": "550e8400-e29b-41d4-a716-446655440000",
    "workflow_name": "subdomain-enum",
    "workflow_kind": "flow",
    "target": "example.com",
    "params": {"target": "example.com", "threads": "50"},
    "status": "completed",
    "workspace": "example.com",
    "org_uuid": "00000000-0000-0000-0000-000000000001",
    "started_at": "2025-01-15T10:00:00Z",
    "completed_at": "2025-01-15T10:30:00Z",
    "trigger_type": "api",
    "run_group_id": "a1b2c3d4",
    "total_steps": 10,
    "completed_steps": 10,
    "run_priority": "normal",
    "run_mode": "local",
    "hooks_enabled": false,
    "is_queued": false,
    "input_is_file": false,
    "created_at": "2025-01-15T10:00:00Z",
    "updated_at": "2025-01-15T10:30:00Z"
  }
}
```

**Error Response (404):**
```json
{
  "error": true,
  "message": "Run not found"
}
```

---

## Cancel Run

Cancel a pending or running workflow execution. This terminates the running processes (and tmux sessions) associated with the run and sets its status to `cancelled`.

```bash
curl -X DELETE http://localhost:8002/tango/api/runs/550e8400-e29b-41d4-a716-446655440000 \
  -H "Authorization: Bearer $TOKEN"
```

**Response (processes killed):**
```json
{
  "message": "Run cancelled successfully",
  "id": 1,
  "run_uuid": "550e8400-e29b-41d4-a716-446655440000",
  "kill_method": "control_plane",
  "killed_pids": [12345, 12346],
  "processes_terminated": 2
}
```

**Response (no active processes found):**
```json
{
  "message": "Run cancelled successfully",
  "id": 1,
  "run_uuid": "550e8400-e29b-41d4-a716-446655440000",
  "note": "No active processes found to terminate; database status updated"
}
```

**Optional response fields:**

| Field | Description |
|-------|-------------|
| `kill_method` | `control_plane` (processes tracked in memory by the server) or `database_pid` (fallback: the `current_pid` stored on the run) |
| `killed_pids`, `processes_terminated` | PIDs that were killed and their count |
| `killed_tmux_sessions`, `tmux_sessions_terminated` | tmux sessions that were killed and their count |
| `note` | Present when nothing was found to terminate |

**Error Responses:**

| Status | Message |
|--------|---------|
| 404 | `Run not found` |
| 400 | `Cannot cancel run with status '<status>'` (only `pending` and `running` runs can be cancelled) |

---

## Get Run Steps

Get all step results for a specific run (by `run_uuid`), ordered by creation time ascending. `run_id` in each step is the run's numeric `id`. An unknown run returns `404`.

```bash
curl http://localhost:8002/tango/api/runs/550e8400-e29b-41d4-a716-446655440000/steps \
  -H "Authorization: Bearer $TOKEN"
```

**Response:**
```json
{
  "data": [
    {
      "id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
      "run_id": 1,
      "step_name": "run-subfinder",
      "step_type": "bash",
      "status": "completed",
      "command": "subfinder -d example.com -o subdomains.txt",
      "output": "Found 150 subdomains",
      "error_message": "",
      "exports": {"subdomains_file": "subdomains.txt"},
      "duration_ms": 45000,
      "log_file": "/workspaces/example.com/logs/run-subfinder.log",
      "started_at": "2025-01-15T10:01:00Z",
      "completed_at": "2025-01-15T10:01:45Z",
      "created_at": "2025-01-15T10:01:00Z"
    },
    {
      "id": "b2c3d4e5-f6a7-8901-bcde-f12345678901",
      "run_id": 1,
      "step_name": "run-httpx",
      "step_type": "bash",
      "status": "completed",
      "command": "httpx -l subdomains.txt -o alive.txt",
      "output": "Probed 150 hosts, 89 alive",
      "error_message": "",
      "exports": {"alive_file": "alive.txt"},
      "duration_ms": 120000,
      "log_file": "/workspaces/example.com/logs/run-httpx.log",
      "started_at": "2025-01-15T10:01:45Z",
      "completed_at": "2025-01-15T10:03:45Z",
      "created_at": "2025-01-15T10:01:45Z"
    }
  ]
}
```

---

## Get Run Artifacts

Get all output artifacts for a specific run (by `run_uuid`), newest first. An unknown run returns `404`.

```bash
curl http://localhost:8002/tango/api/runs/550e8400-e29b-41d4-a716-446655440000/artifacts \
  -H "Authorization: Bearer $TOKEN"
```

**Response:**
```json
{
  "data": [
    {
      "id": "c3d4e5f6-a7b8-9012-cdef-123456789012",
      "run_id": 1,
      "workspace": "example.com",
      "name": "subdomains.txt",
      "artifact_path": "/workspaces/example.com/subdomains.txt",
      "artifact_type": "output",
      "content_type": "txt",
      "size_bytes": 4523,
      "line_count": 150,
      "optional": false,
      "description": "Discovered subdomains",
      "created_at": "2025-01-15T10:01:45Z"
    },
    {
      "id": "e5f6a7b8-c9d0-1234-ef01-345678901234",
      "run_id": 1,
      "workspace": "example.com",
      "name": "nuclei-results.json",
      "artifact_path": "/workspaces/example.com/nuclei-results.json",
      "artifact_type": "output",
      "content_type": "json",
      "size_bytes": 15234,
      "line_count": 45,
      "optional": false,
      "description": "Nuclei vulnerability scan results",
      "created_at": "2025-01-15T10:15:00Z"
    }
  ]
}
```

See [Artifacts](artifacts.md) for the artifact fields, types, and the download endpoint.

---

## Duplicate Run

Create a copy of an existing run (same workflow, target, params and workspace) with a new UUID and `pending` status. The copy is not executed until it is started.

```bash
curl -X POST http://localhost:8002/tango/api/runs/550e8400-e29b-41d4-a716-446655440000/duplicate \
  -H "Authorization: Bearer $TOKEN"
```

**Response (201 Created):**
```json
{
  "message": "Run duplicated",
  "original_run_uuid": "550e8400-e29b-41d4-a716-446655440000",
  "run_uuid": "660e8400-e29b-41d4-a716-446655440001",
  "workflow": "subdomain-enum",
  "target": "example.com",
  "status": "pending"
}
```

An unknown run returns `404` (`Run not found`).

---

## Start Run

Start a run that is in `pending` status (for example a duplicated run). The workflow executes in the background.

```bash
curl -X POST http://localhost:8002/tango/api/runs/660e8400-e29b-41d4-a716-446655440001/start \
  -H "Authorization: Bearer $TOKEN"
```

**Response (202 Accepted):**
```json
{
  "message": "Run started",
  "run_uuid": "660e8400-e29b-41d4-a716-446655440001",
  "workflow": "subdomain-enum",
  "kind": "flow",
  "target": "example.com",
  "status": "running"
}
```

**Error Responses:**

| Status | Message |
|--------|---------|
| 404 | `Run not found` |
| 400 | `Cannot start run with status '<status>'. Only runs with 'pending' status can be started.` |
| 404 | `Workflow '<name>' not found` |

---

## Get Job Status

Get the aggregated status of a job: every run created by one `POST /tango/api/runs` request shares the `job_id` returned by that request (stored as `run_group_id` on each run).

```bash
curl http://localhost:8002/tango/api/jobs/a1b2c3d4 \
  -H "Authorization: Bearer $TOKEN"
```

**Response:**
```json
{
  "run_group_id": "a1b2c3d4",
  "status": "running",
  "runs": [
    {
      "id": 1,
      "run_uuid": "550e8400-e29b-41d4-a716-446655440000",
      "workflow_name": "subdomain-enum",
      "target": "example.com",
      "status": "completed"
    },
    {
      "id": 2,
      "run_uuid": "550e8400-e29b-41d4-a716-446655440001",
      "workflow_name": "subdomain-enum",
      "target": "test.com",
      "status": "running"
    }
  ],
  "progress": {
    "total": 2,
    "pending": 0,
    "running": 1,
    "completed": 1,
    "failed": 0
  }
}
```

`runs` holds full run objects (see Run Fields Reference; abbreviated above), ordered by creation time.

**Job `status` values:**

| Status | Meaning |
|--------|---------|
| `running` | At least one run is running |
| `pending` | Runs are pending and none has completed or failed |
| `completed` | Every run completed |
| `failed` | Every run failed |
| `partial` | No run is running and some, but not all, runs completed or failed |

`progress` counts only `pending`, `running`, `completed` and `failed` runs; a `cancelled` run is included in `total` but in none of the other counters.

An unknown job ID returns `404` (`Job not found`).

---

## Webhook Runs

A run that has a `webhook_uuid` acts as a template that can be re-triggered over HTTP.

### List Webhook Runs

List every run that has a webhook UUID. Requires authentication.

```bash
curl http://localhost:8002/tango/api/webhook-runs/list \
  -H "Authorization: Bearer $TOKEN"
```

**Response:**
```json
{
  "data": [
    {
      "id": 7,
      "run_uuid": "770e8400-e29b-41d4-a716-446655440000",
      "workflow_name": "subdomain-enum",
      "workflow_kind": "flow",
      "target": "example.com",
      "status": "completed",
      "webhook_uuid": "9b2f6c1e-4d3a-4f6b-8a57-0c1d2e3f4a5b",
      "webhook_auth_key": "s3cret",
      "webhook_url": "/tango/api/webhook-runs/9b2f6c1e-4d3a-4f6b-8a57-0c1d2e3f4a5b/trigger"
    }
  ],
  "total": 1
}
```

Each item is a full run object plus `webhook_url`. `data` is `null` when there are no webhook runs.

### Trigger Webhook Run

Start a new run from a webhook template. **No JWT or API key is required**; the webhook UUID (and the optional key) is the credential. These two routes exist only when `server.enable_trigger_via_webhook` is `true` in `config.yaml` (default `false`).

```bash
# GET: run the template as-is
curl "http://localhost:8002/tango/api/webhook-runs/9b2f6c1e-4d3a-4f6b-8a57-0c1d2e3f4a5b/trigger?key=s3cret"

# POST: optionally override target and workflow
curl -X POST "http://localhost:8002/tango/api/webhook-runs/9b2f6c1e-4d3a-4f6b-8a57-0c1d2e3f4a5b/trigger?key=s3cret" \
  -H "Content-Type: application/json" \
  -d '{"target": "other.com", "module": "port-scan"}'
```

**Query Parameters:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `key` | string | Only when the template run has a `webhook_auth_key` | Must equal that key |

**Request Body (POST only, all optional):**

| Field | Type | Description |
|-------|------|-------------|
| `target` | string | Override the template's target |
| `flow` | string | Run this flow instead of the template's workflow |
| `module` | string | Run this module instead (takes precedence over `flow`) |

**Response (202 Accepted):**
```json
{
  "message": "Run triggered successfully",
  "run_uuid": "880e8400-e29b-41d4-a716-446655440000",
  "run_id": 8,
  "target": "example.com",
  "workflow": "subdomain-enum"
}
```

The new run is created with `trigger_type: "webhook"`; the template run is left unchanged.

**Error Responses:**

| Status | Message |
|--------|---------|
| 404 | `Webhook not found` |
| 401 | `Invalid or missing authentication key` |
| 404 | `Workflow '<name>' not found` |

---

## Priority Levels

| Priority | Description |
|----------|-------------|
| `low` | Lowest priority |
| `normal` | Default priority (used when not specified) |
| `high` | Higher priority |
| `critical` | Highest priority |

`medium` is accepted as an alias and stored as `normal`. The value is recorded on the run as `run_priority`.
