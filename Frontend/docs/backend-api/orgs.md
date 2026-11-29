# Orgs

An org groups multiple workspaces so assets, vulnerabilities and runs can be queried across all of them at once. Tango derives a workspace per target (usually one apex domain), so a company with many root domains gets one org covering every workspace.

- Every row that does not name an org belongs to the built-in `default` org, whose UUID is fixed at `00000000-0000-0000-0000-000000000001`. The default org cannot be deleted or renamed.
- A request without an `org` query parameter applies **no** org filter and spans every org.
- An unknown org returns `400` on filter endpoints (`?org=`) and `404` on `/orgs/{uuid}`.

In every `/orgs/{uuid}` path below, `{uuid}` may be either the org UUID or the org name.

## List Orgs

Get every org with its workspace, asset, vulnerability and run counts. This endpoint is not paginated.

```bash
curl http://localhost:8002/tango/api/orgs \
  -H "Authorization: Bearer $TOKEN"
```

**Response:**
```json
{
  "data": [
    {
      "uuid": "00000000-0000-0000-0000-000000000001",
      "name": "default",
      "description": "Default org for data not assigned to a specific org",
      "tags": null,
      "is_default": true,
      "created_at": "2025-01-15T10:27:07Z",
      "updated_at": "2025-01-15T10:27:07Z",
      "stats": {
        "org_uuid": "00000000-0000-0000-0000-000000000001",
        "org_name": "default",
        "total_workspaces": 1,
        "total_assets": 1,
        "total_vulns": 0,
        "total_runs": 0,
        "workspaces": ["other.com"]
      }
    }
  ],
  "total": 1
}
```

**Org Fields Reference:**

| Field | Type | Description |
|-------|------|-------------|
| `uuid` | string | Org UUID |
| `name` | string | Unique org name |
| `description` | string | Free-text description |
| `tags` | array | Tags (`null` when none) |
| `is_default` | bool | `true` for the built-in default org. Only present in the list response |
| `created_at` / `updated_at` | timestamp | Record timestamps |
| `stats` | object | Aggregate counts (see Get Org Stats). Only present in the list response |

---

## Get Org

Get one org by name or UUID.

```bash
curl http://localhost:8002/tango/api/orgs/acme \
  -H "Authorization: Bearer $TOKEN"
```

**Response:**
```json
{
  "data": {
    "uuid": "f072a502-0a35-4e8f-aef0-79e048e082f7",
    "name": "acme",
    "description": "ACME Corp",
    "tags": ["corp"],
    "created_at": "2025-01-15T10:27:07Z",
    "updated_at": "2025-01-15T10:27:07Z"
  }
}
```

`description` and `tags` are omitted when empty. This response has no `is_default` or `stats` field.

**Error Response (404):**
```json
{
  "error": true,
  "message": "org not found: acme"
}
```

---

## Get Org Stats

Get workspace, asset, vulnerability and run counts for an org.

```bash
curl http://localhost:8002/tango/api/orgs/acme/stats \
  -H "Authorization: Bearer $TOKEN"
```

**Response:**
```json
{
  "data": {
    "org_uuid": "f072a502-0a35-4e8f-aef0-79e048e082f7",
    "org_name": "acme",
    "total_workspaces": 2,
    "total_assets": 340,
    "total_vulns": 12,
    "total_runs": 5,
    "workspaces": ["acme.com", "acme.io"]
  }
}
```

`workspaces` (the names of the org's workspaces) is omitted when the org has none.

---

## Create Org

```bash
curl -X POST http://localhost:8002/tango/api/orgs \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "acme",
    "description": "ACME Corp",
    "tags": ["corp"]
  }'
```

**Request Body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `name` | string | Yes | Org name (must be unique) |
| `description` | string | No | Free-text description |
| `tags` | array | No | Tags |
| `uuid` | string | No | Create the org with this UUID instead of a generated one |

**Response (201 Created):**
```json
{
  "data": {
    "uuid": "f072a502-0a35-4e8f-aef0-79e048e082f7",
    "name": "acme",
    "description": "ACME Corp",
    "tags": ["corp"],
    "created_at": "2025-01-15T10:27:07Z",
    "updated_at": "2025-01-15T10:27:07Z"
  }
}
```

**Error Response (400):** returned when the body is invalid (`invalid request body: ...`), `name` is missing (`name is required`), or the org cannot be created, for example because the name is taken (`failed to create org "acme": ...`).

---

## Update Org

Update an org's metadata and, optionally, assign workspaces to it in the same call. Assigning cascades the org to every asset, vulnerability and run in those workspaces; this is how data that predates the org gets grouped without re-scanning.

```bash
curl -X PUT http://localhost:8002/tango/api/orgs/acme \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "description": "ACME Corporation",
    "workspaces": ["acme.com", "acme.io"]
  }'
```

**Request Body (all fields optional):**

| Field | Type | Description |
|-------|------|-------------|
| `name` | string | New name. An empty value leaves the name unchanged |
| `description` | string | New description. An empty value leaves it unchanged, so a description cannot be cleared through this endpoint |
| `tags` | array | Replacement tags. Omit to leave them unchanged |
| `workspaces` | array | Workspace names to move into this org |

**Response:**
```json
{
  "data": {
    "uuid": "f072a502-0a35-4e8f-aef0-79e048e082f7",
    "name": "acme",
    "description": "ACME Corporation",
    "created_at": "2025-01-15T10:27:07Z",
    "updated_at": "2025-01-15T10:52:50Z"
  },
  "assigned": {
    "workspaces": 2,
    "assets": 2,
    "vulnerabilities": 1,
    "runs": 0
  }
}
```

`assigned` is present only when `workspaces` was non-empty; it holds the number of rows updated per table.

**Error Responses:**

| Status | Cause |
|--------|-------|
| 400 | Invalid request body |
| 403 | Renaming the default org (`the default org cannot be deleted or renamed`) |
| 404 | Org not found |

---

## Delete Org

By default the org's workspaces, assets, vulnerabilities and runs are reassigned to the default org: nothing is lost, only the grouping.

```bash
curl -X DELETE http://localhost:8002/tango/api/orgs/acme \
  -H "Authorization: Bearer $TOKEN"
```

Pass `purge=true` to delete that data along with the org:

```bash
curl -X DELETE "http://localhost:8002/tango/api/orgs/acme?purge=true" \
  -H "Authorization: Bearer $TOKEN"
```

**Query Parameters:**

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `purge` | bool | false | Also delete the org's workspaces, assets, vulnerabilities and runs |

**Response:**
```json
{
  "message": "org deleted",
  "uuid": "f072a502-0a35-4e8f-aef0-79e048e082f7",
  "name": "acme",
  "purged": false
}
```

Deleting the default org returns `403`; an unknown org returns `404`.

---

## Filtering Other Endpoints by Org

These list endpoints accept `?org=<name|uuid>`:

| Endpoint | Behavior |
|----------|----------|
| `GET /tango/api/assets` | Assets across every workspace in the org |
| `GET /tango/api/vulnerabilities` | Vulnerabilities across the org |
| `GET /tango/api/runs` | Runs across the org |
| `GET /tango/api/workspaces` | Workspaces belonging to the org (database mode only) |

```bash
curl "http://localhost:8002/tango/api/vulnerabilities?org=acme&severity=high" \
  -H "Authorization: Bearer $TOKEN"
```

An unknown org on any of these returns:

```json
{
  "error": true,
  "message": "org not found: acme"
}
```

with status `400`. No other endpoint reads `org`: `/asset-stats`, `/vulnerabilities/summary`, `/artifacts`, `/step-results`, `/event-logs`, `/stats` and the diff endpoints are not org-filtered.

Each asset, vulnerability, run and workspace record carries an `org_uuid` field.

---

## Attributing New Scans to an Org

Runs created through `POST /tango/api/runs` inherit the org of the target's workspace automatically, so a scan into a workspace that already belongs to an org joins that org. To force a specific org, pass `org_uuid` in the run `params`.
