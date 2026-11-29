# Workspaces

## List Workspaces

Get a list of all run workspaces.

**List workspaces from database (default):**
```bash
curl http://localhost:8002/tango/api/workspaces \
  -H "Authorization: Bearer $TOKEN"
```

**List workspaces with pagination:**
```bash
curl "http://localhost:8002/tango/api/workspaces?offset=0&limit=50" \
  -H "Authorization: Bearer $TOKEN"
```

**List workspaces from filesystem/assets:**
```bash
curl "http://localhost:8002/tango/api/workspaces?filesystem=true" \
  -H "Authorization: Bearer $TOKEN"
```

**Combine pagination with filesystem mode:**
```bash
curl "http://localhost:8002/tango/api/workspaces?filesystem=true&offset=20&limit=10" \
  -H "Authorization: Bearer $TOKEN"
```

**Filter by org (database mode only):**
```bash
curl "http://localhost:8002/tango/api/workspaces?org=acme" \
  -H "Authorization: Bearer $TOKEN"
```

**Query Parameters:**

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `filesystem` | bool | `false` | List workspaces derived from assets and the workspaces directory instead of the workspaces table |
| `org` | string | - | Org name or UUID. Limits the result to workspaces in that org. Omit for no org filter (all orgs). An unknown org returns `400`. Ignored when `filesystem=true`. See [Orgs](orgs.md) |
| `offset` | int | 0 | Number of records to skip |
| `limit` | int | 20 | Maximum records to return (max 10000) |

**Response (database mode):**
```json
{
  "data": [
    {
      "id": 1,
      "name": "example.com",
      "org_uuid": "00000000-0000-0000-0000-000000000001",
      "data_source": "local",
      "local_path": "/home/user/tango-core/workspaces/example.com",
      "total_assets": 150,
      "total_subdomains": 120,
      "total_urls": 500,
      "total_vulns": 12,
      "vuln_critical": 2,
      "vuln_high": 3,
      "vuln_medium": 4,
      "vuln_low": 3,
      "vuln_potential": 0,
      "risk_score": 7.5,
      "tags": ["production", "priority"],
      "last_run": "2025-01-15T10:30:00Z",
      "run_workflow": "subdomain-enum",
      "created_at": "2025-01-10T08:00:00Z",
      "updated_at": "2025-01-15T10:30:00Z"
    },
    {
      "id": 2,
      "name": "test.com",
      "local_path": "/home/user/tango-core/workspaces/test.com",
      "total_assets": 50,
      "total_subdomains": 35,
      "total_urls": 120,
      "total_vulns": 3,
      "vuln_critical": 0,
      "vuln_high": 1,
      "vuln_medium": 2,
      "vuln_low": 0,
      "vuln_potential": 5,
      "risk_score": 4.2,
      "tags": ["staging"],
      "last_run": "2025-01-14T15:00:00Z",
      "run_workflow": "port-scan",
      "created_at": "2025-01-12T12:00:00Z",
      "updated_at": "2025-01-14T15:00:00Z"
    }
  ],
  "pagination": {
    "total": 100,
    "offset": 0,
    "limit": 20
  }
}
```

Results are ordered by `name` ascending.

**Response (filesystem mode, `filesystem=true`):**

Merges workspace names found in the assets table with the directories under the workspaces folder. Records carry only the fields below, and the response adds a top-level `workspaces_dir`.

```json
{
  "data": [
    {
      "name": "example.com",
      "local_path": "/home/user/workspaces-tango/example.com",
      "data_source": "filesystem",
      "total_assets": 150,
      "tags": ["filesystem"]
    },
    {
      "name": "orphan.com",
      "local_path": "/home/user/workspaces-tango/orphan.com",
      "data_source": "filesystem",
      "total_assets": 0,
      "tags": ["filesystem", "filesystem-only"]
    }
  ],
  "workspaces_dir": "/home/user/workspaces-tango",
  "pagination": {
    "total": 2,
    "offset": 0,
    "limit": 20
  }
}
```

`local_path` is omitted when the workspace has assets but no directory on disk. The `filesystem-only` tag marks a directory that has no assets in the database.

**Workspace Fields Reference:**

| Field | Type | Description |
|-------|------|-------------|
| `id` | int | Unique workspace identifier |
| `name` | string | Workspace name (usually the target domain) |
| `org_uuid` | string | UUID of the org the workspace belongs to |
| `local_path` | string | Full path to workspace directory |
| `data_source` | string | How the workspace was created: `local`, `cloud`, or `imported` |
| `total_assets` | int | Total discovered assets |
| `total_subdomains` | int | Total discovered subdomains |
| `total_urls` | int | Total discovered URLs |
| `total_vulns` | int | Total vulnerabilities found |
| `total_ips` | int | Total `ip` assets |
| `total_links` | int | Total `link` assets |
| `total_content` | int | Total `content` assets |
| `total_archive` | int | Total `archive` assets |
| `vuln_critical` | int | Critical severity vulnerabilities |
| `vuln_high` | int | High severity vulnerabilities |
| `vuln_medium` | int | Medium severity vulnerabilities |
| `vuln_low` | int | Low severity vulnerabilities |
| `vuln_potential` | int | Potential/informational findings |
| `risk_score` | float | Calculated risk score (0-10) |
| `tags` | array | Custom tags for organization |
| `last_run` | timestamp | Last workflow run timestamp |
| `run_workflow` | string | Name of last executed workflow |
| `state_execution_log` | string | Path to execution log file |
| `state_completed_file` | string | Path to completed marker file |
| `state_workflow_file` | string | Path to workflow YAML file |
| `state_workflow_folder` | string | Path to workflow folder |
| `created_at` | timestamp | Workspace creation timestamp |
| `updated_at` | timestamp | Last update timestamp |

---

## List Workspace Names

Get a lightweight, alphabetically sorted list of workspace names from the workspaces table. The response is a bare JSON array, not an object, and takes no query parameters (it is not filtered by `org`).

```bash
curl http://localhost:8002/tango/api/workspace-names \
  -H "Authorization: Bearer $TOKEN"
```

**Response:**
```json
["demo.org", "example.com", "test.com"]
```

---

## Workspace State Files

There is no `GET /tango/api/workspaces/{name}/state-file` endpoint; the server does not register that route. The `state_execution_log`, `state_completed_file`, `state_workflow_file` and `state_workflow_folder` fields on a workspace record are filesystem paths. To read one of those files over HTTP, download it with `GET /tango/api/artifacts/{workspace_name}?artifact_path=<path relative to the workspace>` (see [Artifacts](artifacts.md)).
