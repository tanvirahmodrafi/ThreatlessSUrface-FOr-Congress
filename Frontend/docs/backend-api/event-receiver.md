# Event Receiver

The event receiver hosts the scheduler for cron, watch and event triggers defined in workflows. These three endpoints are registered only when the event receiver is enabled, which is the default; they do not exist (the request falls through to the web UI) when the server is started with `--no-event-receiver` or `--no-schedule`.

## Get Event Receiver Status

Get whether the event receiver is running and how many workflows and triggers are registered.

```bash
curl http://localhost:8002/tango/api/event-receiver/status \
  -H "Authorization: Bearer $TOKEN"
```

**Response:**
```json
{
  "enabled": true,
  "running": true,
  "workflow_count": 10,
  "trigger_count": 12
}
```

**Response Fields:**

| Field | Type | Description |
|-------|------|-------------|
| `enabled` | bool | Whether the event receiver is enabled |
| `running` | bool | Whether it is currently running |
| `workflow_count` | int | Number of workflows registered with the receiver |
| `trigger_count` | int | Number of registered triggers |

---

## List Event Receiver Workflows

Get the workflows registered with the event receiver and a flat list of their triggers.

```bash
curl http://localhost:8002/tango/api/event-receiver/workflows \
  -H "Authorization: Bearer $TOKEN"
```

**Response:**
```json
{
  "workflows": [
    {
      "name": "subdomain-enum",
      "kind": "flow",
      "description": "Comprehensive subdomain enumeration and probing workflow",
      "triggers": ["on-new-asset"]
    }
  ],
  "triggers": [
    {
      "workflow_name": "subdomain-enum",
      "trigger_name": "on-new-asset",
      "topic": "assets.new",
      "enabled": true
    },
    {
      "workflow_name": "subdomain-enum",
      "trigger_name": "daily-scan",
      "topic": "",
      "enabled": true
    }
  ]
}
```

**Response Fields:**

| Field | Type | Description |
|-------|------|-------------|
| `workflows[].name` | string | Workflow name |
| `workflows[].kind` | string | `flow` or `module` |
| `workflows[].description` | string | Workflow description |
| `workflows[].triggers` | array | Names of the workflow's enabled **event** triggers only |
| `triggers[].workflow_name` | string | Workflow the trigger belongs to |
| `triggers[].trigger_name` | string | Trigger name |
| `triggers[].topic` | string | Event topic; empty for triggers that are not event triggers |
| `triggers[].enabled` | bool | Whether the trigger is enabled |

The response does not include the trigger type, cron schedule, watch path, or next run time.

---

## Emit Event

Emit an event so that workflows with a matching event trigger run.

```bash
curl -X POST http://localhost:8002/tango/api/events/emit \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "topic": "assets.new",
    "source": "external-scanner",
    "data": {
      "url": "https://new-subdomain.example.com"
    }
  }'
```

**Request Body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `topic` | string | Yes | Event topic to emit (e.g., `assets.new`) |
| `name` | string | No | Event name |
| `source` | string | No | Free-text source of the event |
| `data` | object | No | Event payload, available to triggered workflows as `event_data.<field>` |
| `data_type` | string | No | Type label for the payload |

**Response:**
```json
{
  "success": true,
  "message": "Event emitted successfully",
  "event_id": "7c9e6679-7425-40de-944b-e07fc1f90ae7"
}
```

The response also carries an `event_id` string, a UUID assigned to the emitted event. Events emitted here are recorded with source type `api`. The response does not list which workflows were triggered; use [Event Logs](event-logs.md) and [Runs](runs.md) to follow up.

**Error Responses:**

| Status | Message |
|--------|---------|
| 400 | `Invalid request body: ...` |
| 400 | `Topic is required` |
| 503 | `Event receiver is not running` |
| 500 | `Failed to emit event: ...` |
