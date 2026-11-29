# Database Management

Administrative endpoints for inspecting and clearing database tables.

## List Database Tables

Get the row count of each managed table, plus the list of table names accepted by the clear endpoint.

```bash
curl http://localhost:8002/tango/api/database/tables \
  -H "Authorization: Bearer $TOKEN"
```

**Response:**
```json
{
  "data": [
    {"name": "runs", "row_count": 150},
    {"name": "step_results", "row_count": 2500},
    {"name": "artifacts", "row_count": 800},
    {"name": "assets", "row_count": 5000},
    {"name": "event_logs", "row_count": 1200},
    {"name": "schedules", "row_count": 8},
    {"name": "workspaces", "row_count": 50},
    {"name": "vulnerabilities", "row_count": 120},
    {"name": "asset_diffs", "row_count": 30},
    {"name": "vuln_diffs", "row_count": 12}
  ],
  "valid_tables": [
    "runs", "step_results", "artifacts", "assets", "event_logs",
    "schedules", "workspaces", "vulnerabilities", "asset_diffs", "vuln_diffs"
  ]
}
```

**Error Response (500):**
```json
{
  "error": true,
  "message": "Failed to list tables: ..."
}
```

---

## Clear Database Table

Delete **all** records from one table. This is destructive and cannot be undone. The request body must contain `"force": true`.

```bash
curl -X POST http://localhost:8002/tango/api/database/tables/runs/clear \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"force": true}'
```

**Path Parameters:**

| Parameter | Description |
|-----------|-------------|
| `table` | One of the valid table names listed below |

**Request Body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `force` | bool | Yes | Must be `true` to confirm the deletion |

**Response:**
```json
{
  "message": "Table cleared successfully",
  "table": "runs"
}
```

The response does not report how many rows were deleted.

**Error Response (400 - missing confirmation):**
```json
{
  "error": true,
  "message": "This is a destructive operation. Set force=true to confirm deletion of all records.",
  "valid_tables": ["runs", "step_results", "artifacts", "assets", "event_logs", "schedules", "workspaces", "vulnerabilities", "asset_diffs", "vuln_diffs"]
}
```

**Error Response (400 - unknown table):**
```json
{
  "error": true,
  "message": "unknown table: foo (valid tables: runs, step_results, artifacts, assets, event_logs, schedules, workspaces, vulnerabilities, asset_diffs, vuln_diffs)",
  "valid_tables": ["runs", "step_results", "artifacts", "assets", "event_logs", "schedules", "workspaces", "vulnerabilities", "asset_diffs", "vuln_diffs"]
}
```

A request with a missing or unparsable body returns `400` (`Invalid request body`). Any other failure while clearing is also reported with status `400`.

**Valid Table Names:**

| Name | Contents |
|------|----------|
| `runs` | Workflow run records |
| `step_results` | Step execution results |
| `artifacts` | Output artifacts |
| `assets` | Discovered assets |
| `event_logs` | Event log records |
| `schedules` | Scheduled workflows |
| `workspaces` | Workspace metadata |
| `vulnerabilities` | Vulnerability records |
| `asset_diffs` | Asset diff snapshots |
| `vuln_diffs` | Vulnerability diff snapshots |

The `orgs` table and the workflow index are not clearable through this endpoint.
