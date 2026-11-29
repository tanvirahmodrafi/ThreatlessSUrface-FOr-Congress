# Artifacts

## List Artifacts

Get a paginated list of artifacts across all runs and workspaces, newest first.

```bash
curl http://localhost:8002/tango/api/artifacts \
  -H "Authorization: Bearer $TOKEN"
```

**With pagination:**
```bash
curl "http://localhost:8002/tango/api/artifacts?offset=0&limit=50" \
  -H "Authorization: Bearer $TOKEN"
```

**Filter by workspace:**
```bash
curl "http://localhost:8002/tango/api/artifacts?workspace=example.com" \
  -H "Authorization: Bearer $TOKEN"
```

**Search, keeping only artifacts that still exist on disk:**
```bash
curl "http://localhost:8002/tango/api/artifacts?search=nuclei&verify_exist=true" \
  -H "Authorization: Bearer $TOKEN"
```

**Query Parameters:**

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `workspace` | string | - | Filter by workspace name (exact match) |
| `search` | string | - | Partial match against `id`, `run_id`, `workspace`, `name`, `artifact_path`, `artifact_type`, `content_type` and `description` |
| `verify_exist` | bool | false | Check each `artifact_path` on disk. Artifacts whose path no longer exists are dropped from `data`, and the remaining items gain `path_exists` and `path_is_dir` |
| `status_code` | int | - | Accepted (also as `statusCode`) but has no effect on the result |
| `offset` | int | 0 | Number of records to skip |
| `limit` | int | 20 | Maximum records to return (max 10000) |

This endpoint does not accept `org`.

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
    }
  ],
  "pagination": {
    "total": 100,
    "offset": 0,
    "limit": 20
  }
}
```

With `verify_exist=true`, each item additionally has:

```json
{
  "path_exists": true,
  "path_is_dir": false
}
```

Because missing artifacts are filtered out after the database query, a page may hold fewer than `limit` items and `pagination.total` still counts the artifacts that were dropped.

**Artifact Fields Reference:**

| Field | Type | Description |
|-------|------|-------------|
| `id` | string | Artifact ID |
| `run_id` | int | Numeric ID of the run that produced the artifact |
| `workspace` | string | Workspace name |
| `name` | string | Artifact name |
| `artifact_path` | string | Absolute path of the file or folder on the server |
| `artifact_type` | string | `report`, `state_file`, `output`, or `screenshot` (omitted when empty unless `verify_exist=true`) |
| `content_type` | string | `json`, `jsonl`, `yaml`, `html`, `md`, `log`, `pdf`, `png`, `txt`, `zip`, `folder`, or `unknown` (omitted when empty unless `verify_exist=true`) |
| `size_bytes` | int | Size in bytes |
| `line_count` | int | Number of lines |
| `optional` | bool | Whether the artifact is optional |
| `description` | string | Description (omitted when empty unless `verify_exist=true`) |
| `created_at` | timestamp | Creation timestamp |

To list the artifacts of a single run, use `GET /tango/api/runs/{run_uuid}/artifacts` (see [Runs](runs.md#get-run-artifacts)).

---

## Download Workspace Artifact

Download a single file from a workspace. The file is addressed by its path relative to the workspace directory; the endpoint does not produce a zip of the workspace (use [Snapshots](snapshots.md) for that).

```bash
curl "http://localhost:8002/tango/api/artifacts/example.com?artifact_path=subdomain/final.txt" \
  -H "Authorization: Bearer $TOKEN" \
  --output final.txt
```

**Path Parameters:**

| Parameter | Description |
|-----------|-------------|
| `workspace_name` | Workspace name. Must not be empty, `.`, `..`, or contain `/`, `\` or `..` |

**Query Parameters:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `artifact_path` | string | Yes | Path of the file relative to the workspace directory. Absolute paths and paths that climb out of the workspace are rejected |

The workspace directory is the workspace's `local_path` from the database when it is set, otherwise `<workspaces dir>/<workspace_name>`.

**Response:** the raw file contents. The content type is derived from the file extension.

**Error Responses:**

| Status | Message |
|--------|---------|
| 400 | `Invalid workspace name` |
| 400 | `artifact_path query parameter is required` |
| 400 | `Invalid artifact_path` |
| 400 | `artifact_path must point to a file` (the path is a directory) |
| 403 | `Path traversal attempt detected` |
| 404 | `Artifact not found` |
| 500 | `Failed to read artifact: ...` |

---

## Artifact Types

| Type | Description |
|------|-------------|
| `report` | Generated reports from the workflow's reports section |
| `state_file` | State files like run-state.json |
| `output` | General output files from steps |
| `screenshot` | Screenshots captured during the scan |
