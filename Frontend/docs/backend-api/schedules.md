# Schedules

## List Schedules

Get a paginated list of all scheduled workflows.

```bash
curl http://localhost:8002/tango/api/schedules \
  -H "Authorization: Bearer $TOKEN"
```

**With pagination:**
```bash
curl "http://localhost:8002/tango/api/schedules?offset=0&limit=50" \
  -H "Authorization: Bearer $TOKEN"
```

**Response:**
```json
{
  "data": [
    {
      "id": "sch_1234567890",
      "name": "daily-scan",
      "workflow_name": "subdomain-enum",
      "workflow_kind": "flow",
      "target": "example.com",
      "params": {
        "threads": "50"
      },
      "trigger_name": "daily-scan",
      "trigger_type": "cron",
      "schedule": "0 2 * * *",
      "is_enabled": true,
      "last_run": "2025-01-15T02:00:00Z",
      "next_run": "2025-01-16T02:00:00Z",
      "run_count": 30,
      "created_at": "2025-01-01T00:00:00Z",
      "updated_at": "2025-01-15T02:00:00Z"
    },
    {
      "id": "sch_0987654321",
      "name": "weekly-full-recon",
      "workflow_name": "full-recon",
      "workflow_kind": "flow",
      "target": "example.com",
      "params": {
        "threads": "100"
      },
      "trigger_name": "weekly-full-recon",
      "trigger_type": "cron",
      "schedule": "0 0 * * 0",
      "is_enabled": true,
      "last_run": "2025-01-12T00:00:00Z",
      "next_run": "2025-01-19T00:00:00Z",
      "run_count": 5,
      "created_at": "2025-01-01T00:00:00Z",
      "updated_at": "2025-01-12T00:00:00Z"
    }
  ],
  "pagination": {
    "total": 5,
    "offset": 0,
    "limit": 20
  }
}
```

**Schedule Fields Reference:**

| Field | Type | Description |
|-------|------|-------------|
| `id` | string | Schedule ID |
| `name` | string | Schedule name |
| `workflow_name` | string | Workflow to run |
| `workflow_kind` | string | `module` or `flow` (omitted when empty) |
| `target` | string | Target to scan (omitted when empty) |
| `workspace` | string | Workspace name (omitted when empty) |
| `params` | object | Workflow parameters (omitted when empty) |
| `trigger_name` | string | Trigger name; set to the schedule `name` on creation |
| `trigger_type` | string | `cron`, `event`, `watch`, or `manual` |
| `schedule` | string | Cron expression (omitted when empty) |
| `event_topic` | string | Event topic for `event` triggers (omitted when empty) |
| `watch_path` | string | Path for `watch` triggers (omitted when empty) |
| `is_enabled` | bool | Whether the schedule is enabled |
| `last_run` / `next_run` | timestamp | Omitted until set |
| `run_count` | int | Number of times the schedule has run |
| `created_at` / `updated_at` | timestamp | Record timestamps |

---

## Create Schedule

Create a new scheduled workflow execution.

```bash
curl -X POST http://localhost:8002/tango/api/schedules \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "daily-scan",
    "workflow_name": "subdomain-enum",
    "workflow_kind": "flow",
    "target": "example.com",
    "schedule": "0 2 * * *",
    "enabled": true
  }'
```

**With additional parameters:**
```bash
curl -X POST http://localhost:8002/tango/api/schedules \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "weekly-full-scan",
    "workflow_name": "full-recon",
    "workflow_kind": "flow",
    "target": "example.com",
    "schedule": "0 0 * * 0",
    "enabled": true,
    "params": {
      "threads": "100"
    }
  }'
```

**Request Body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `name` | string | Yes | Schedule name (also used as the trigger name) |
| `workflow_name` | string | Yes | Workflow to run |
| `schedule` | string | Yes | Cron expression. Required by the handler for every trigger type |
| `workflow_kind` | string | No | `module` or `flow` |
| `target` | string | No | Target to scan |
| `workspace` | string | No | Workspace name |
| `params` | object | No | Workflow parameters |
| `trigger_type` | string | No | `cron` (default), `event`, `watch`, or `manual` |
| `event_topic` | string | No | Event topic for `event` triggers |
| `watch_path` | string | No | Path for `watch` triggers |
| `enabled` | bool | No | Whether the schedule starts enabled (default `false`) |
| `runner_type` | string | No | Accepted but not stored or used |

When the event receiver is running and the schedule is enabled, it is registered with the live scheduler immediately.

**Response (201 Created):**
```json
{
  "message": "Schedule created",
  "data": {
    "id": "sch_1234567890",
    "name": "daily-scan",
    "workflow_name": "subdomain-enum",
    "workflow_kind": "flow",
    "target": "example.com",
    "trigger_name": "daily-scan",
    "trigger_type": "cron",
    "schedule": "0 2 * * *",
    "is_enabled": true,
    "run_count": 0,
    "created_at": "2025-01-01T00:00:00Z",
    "updated_at": "2025-01-01T00:00:00Z"
  }
}
```

**Error Response (400):**
```json
{
  "error": true,
  "message": "name, workflow_name, and schedule are required"
}
```

---

## Get Schedule

Get details of a specific schedule.

```bash
curl http://localhost:8002/tango/api/schedules/sch_1234567890 \
  -H "Authorization: Bearer $TOKEN"
```

**Response:**
```json
{
  "data": {
    "id": "sch_1234567890",
    "name": "daily-scan",
    "workflow_name": "subdomain-enum",
    "workflow_kind": "flow",
    "target": "example.com",
    "params": {
      "threads": "50"
    },
    "trigger_name": "daily-scan",
    "trigger_type": "cron",
    "schedule": "0 2 * * *",
    "is_enabled": true,
    "last_run": "2025-01-15T02:00:00Z",
    "next_run": "2025-01-16T02:00:00Z",
    "run_count": 30,
    "created_at": "2025-01-01T00:00:00Z",
    "updated_at": "2025-01-15T02:00:00Z"
  }
}
```

An unknown ID returns `404` (`Schedule not found`).

---

## Update Schedule

Update an existing schedule.

```bash
curl -X PUT http://localhost:8002/tango/api/schedules/sch_1234567890 \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "updated-daily-scan",
    "schedule": "0 3 * * *"
  }'
```

**Update only the schedule:**
```bash
curl -X PUT http://localhost:8002/tango/api/schedules/sch_1234567890 \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "schedule": "0 4 * * *"
  }'
```

**Request Body (all fields optional):**

| Field | Type | Description |
|-------|------|-------------|
| `name` | string | New schedule name |
| `target` | string | New target |
| `workspace` | string | New workspace |
| `schedule` | string | New cron expression |
| `params` | object | New workflow parameters |
| `enabled` | bool | Enable or disable the schedule |

`workflow_name`, `workflow_kind`, `trigger_type`, `event_topic` and `watch_path` cannot be changed through this endpoint.

**Response:**
```json
{
  "message": "Schedule updated",
  "data": {
    "id": "sch_1234567890",
    "name": "updated-daily-scan",
    "schedule": "0 3 * * *"
  }
}
```

`data` is the full updated schedule object (abbreviated above).

---

## Delete Schedule

Delete a schedule.

```bash
curl -X DELETE http://localhost:8002/tango/api/schedules/sch_1234567890 \
  -H "Authorization: Bearer $TOKEN"
```

**Response:**
```json
{
  "message": "Schedule deleted"
}
```

---

## Enable Schedule

Enable a disabled schedule.

```bash
curl -X POST http://localhost:8002/tango/api/schedules/sch_1234567890/enable \
  -H "Authorization: Bearer $TOKEN"
```

**Response:**
```json
{
  "message": "Schedule enabled"
}
```

---

## Disable Schedule

Disable an enabled schedule.

```bash
curl -X POST http://localhost:8002/tango/api/schedules/sch_1234567890/disable \
  -H "Authorization: Bearer $TOKEN"
```

**Response:**
```json
{
  "message": "Schedule disabled"
}
```

---

## Trigger Schedule

Manually trigger a scheduled workflow execution.

```bash
curl -X POST http://localhost:8002/tango/api/schedules/sch_1234567890/trigger \
  -H "Authorization: Bearer $TOKEN"
```

**Response (202 Accepted):**
```json
{
  "message": "Schedule triggered",
  "schedule": "daily-scan",
  "workflow": "subdomain-enum"
}
```

The workflow runs in the background with the schedule's `target` and string-valued `params`. An unknown ID returns `404` (`Schedule not found`); a workflow that cannot be loaded returns `500` (`Failed to load workflow`).
