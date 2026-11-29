# Assets

## List Assets

Get a paginated list of assets with optional workspace filtering.

**List all assets:**
```bash
curl http://localhost:8002/tango/api/assets \
  -H "Authorization: Bearer $TOKEN"
```

**List assets with pagination:**
```bash
curl "http://localhost:8002/tango/api/assets?offset=0&limit=100" \
  -H "Authorization: Bearer $TOKEN"
```

**Filter by workspace:**
```bash
curl "http://localhost:8002/tango/api/assets?workspace=example.com" \
  -H "Authorization: Bearer $TOKEN"
```

**Combine workspace filter with pagination:**
```bash
curl "http://localhost:8002/tango/api/assets?workspace=example.com&offset=50&limit=25" \
  -H "Authorization: Bearer $TOKEN"
```

**Filter by org (spans every workspace in that org):**
```bash
curl "http://localhost:8002/tango/api/assets?org=acme" \
  -H "Authorization: Bearer $TOKEN"

# The org may be given by name or UUID
curl "http://localhost:8002/tango/api/assets?org=f072a502-0a35-4e8f-aef0-79e048e082f7" \
  -H "Authorization: Bearer $TOKEN"
```

**Search and filter by status code:**
```bash
curl "http://localhost:8002/tango/api/assets?search=admin&status_code=200" \
  -H "Authorization: Bearer $TOKEN"
```

**Query Parameters:**

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `workspace` | string | - | Filter by workspace name |
| `org` | string | - | Org name or UUID. Omit for no org filter (all orgs). An unknown org returns `400`. See [Orgs](orgs.md) |
| `search` | string | - | Search in `asset_value`, `url`, `title`, `host_ip` |
| `status_code` | int | - | Filter by HTTP status code |
| `offset` | int | 0 | Number of records to skip |
| `limit` | int | 20 | Maximum records to return (max 10000) |

**Response:**
```json
{
  "data": [
    {
      "id": 1,
      "workspace": "example.com",
      "org_uuid": "00000000-0000-0000-0000-000000000001",
      "asset_value": "api.example.com",
      "url": "https://api.example.com",
      "input": "api.example.com",
      "scheme": "https",
      "method": "GET",
      "path": "/",
      "status_code": 200,
      "content_type": "application/json",
      "content_length": 4523,
      "title": "API Documentation",
      "words": 523,
      "lines": 89,
      "host_ip": "93.184.216.34",
      "dns_records": ["93.184.216.34", "93.184.216.35"],
      "tls": "TLS 1.3",
      "asset_type": "web",
      "tech": ["nginx/1.21.0", "nodejs", "express"],
      "time": "245ms",
      "remarks": ["production"],
      "source": "httpx",
      "created_at": "2025-01-15T10:30:00Z",
      "updated_at": "2025-01-15T10:30:00Z"
    },
    {
      "id": 2,
      "workspace": "example.com",
      "org_uuid": "00000000-0000-0000-0000-000000000001",
      "asset_value": "admin.example.com",
      "url": "https://admin.example.com",
      "input": "admin.example.com",
      "scheme": "https",
      "method": "GET",
      "path": "/login",
      "status_code": 401,
      "content_type": "text/html",
      "content_length": 2156,
      "title": "Admin Login - Example Corp",
      "words": 156,
      "lines": 45,
      "host_ip": "93.184.216.36",
      "dns_records": ["93.184.216.36"],
      "tls": "TLS 1.2",
      "asset_type": "web",
      "tech": ["nginx/1.20.0", "php/8.1", "wordpress"],
      "time": "312ms",
      "remarks": ["admin-panel"],
      "source": "httpx",
      "created_at": "2025-01-15T10:31:00Z",
      "updated_at": "2025-01-15T10:31:00Z"
    }
  ],
  "pagination": {
    "total": 500,
    "offset": 0,
    "limit": 20
  }
}
```

**Asset Fields Reference:**

| Field | Type | Description |
|-------|------|-------------|
| `id` | int | Unique asset identifier |
| `workspace` | string | Workspace/scan target name |
| `org_uuid` | string | UUID of the org the asset belongs to (derived from its workspace) |
| `asset_value` | string | Primary asset identifier (hostname/subdomain) |
| `url` | string | Full URL of the asset |
| `input` | string | Original input value |
| `scheme` | string | Protocol scheme (http, https) |
| `method` | string | HTTP method used |
| `path` | string | URL path |
| `status_code` | int | HTTP response status code |
| `content_type` | string | Response content type |
| `content_length` | int | Response body size in bytes |
| `title` | string | HTML page title |
| `words` | int | Word count in response |
| `lines` | int | Line count in response |
| `host_ip` | string | Resolved IP address |
| `dns_records` | array | DNS records |
| `tls` | string | TLS version information |
| `open_ports` | array | Open ports in `port/protocol` form (e.g. `80/tcp`) |
| `port_json_data` | string | Raw port scan JSON |
| `asset_type` | string | Asset type classification (`http`, `dns`, `url`, `subdomain`, `ip`, `repository`, `file`, `link`, `content`, `archive`, `port`, `other`) |
| `tech` | array | Detected technologies |
| `time` | string | Response time |
| `remarks` | array | Custom labels/tags/remarks |
| `source` | string | Discovery source (httpx, nuclei, etc.) |
| `raw_json_data` | string | Original JSON line from the source tool |
| `raw_response` | string | Raw HTTP response |
| `screenshot_base64_data` | string | Base64-encoded screenshot |
| `is_cdn` | bool | Asset is behind a CDN |
| `is_cloud` | bool | CDN name matches a cloud provider |
| `is_waf` | bool | Asset is behind a WAF |
| `language` | string | Repository/source language |
| `size` | int | Repository/file size in bytes |
| `loc` | int | Lines of code (for repository assets) |
| `external_url` | string | External URL (for repository/file assets) |
| `blob_content` | string | Large content (raw files, keys, etc.) |
| `created_at` | timestamp | Creation timestamp |
| `updated_at` | timestamp | Last update timestamp |
| `last_seen_at` | timestamp | Last time the asset was seen by a scan |

Every field except `id`, `workspace`, `org_uuid`, `asset_value` and the three timestamps is omitted from the JSON when it is empty, zero or `false`.

---

## Get Asset Statistics

Get unique values for technologies, sources, remarks, and asset types across all assets.

**Get all asset stats:**
```bash
curl http://localhost:8002/tango/api/asset-stats \
  -H "Authorization: Bearer $TOKEN"
```

**Filter by workspace:**
```bash
curl "http://localhost:8002/tango/api/asset-stats?workspace=example.com" \
  -H "Authorization: Bearer $TOKEN"
```

**Response:**
```json
{
  "data": {
    "technologies": ["nginx/1.21.0", "nodejs", "php/8.1", "wordpress"],
    "sources": ["httpx", "nuclei"],
    "remarks": ["admin-panel", "production"],
    "asset_types": ["http", "dns", "subdomain"]
  }
}
```

**Query Parameters:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `workspace` | string | No | Filter stats by workspace name |

This endpoint does not accept `org`.

**Response Fields:**

| Field | Type | Description |
|-------|------|-------------|
| `technologies` | array | Unique detected technologies across all matching assets |
| `sources` | array | Unique discovery sources (httpx, nuclei, etc.) |
| `remarks` | array | Unique custom labels/tags/remarks |
| `asset_types` | array | Unique asset type classifications (http, dns, subdomain, ip, etc.) |

---

## Get Asset Diff

Compare a workspace's assets between two points in time and return the assets that were added, removed, or changed.

```bash
curl "http://localhost:8002/tango/api/assets/diff?workspace=example.com&from=2025-01-14T00:00:00Z&to=2025-01-15T00:00:00Z" \
  -H "Authorization: Bearer $TOKEN"
```

**Query Parameters:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `workspace` | string | Yes | Workspace name |
| `from` | string | Yes | Start time |
| `to` | string | No | End time (default: now) |

`from` and `to` accept RFC3339 (`2025-01-14T00:00:00Z`), a Unix timestamp in seconds, `2006-01-02T15:04:05`, `2006-01-02 15:04:05`, or `2006-01-02`.

**Response:**
```json
{
  "data": {
    "workspace_name": "example.com",
    "from_time": "2025-01-14T00:00:00Z",
    "to_time": "2025-01-15T00:00:00Z",
    "added": [
      {"id": 12, "workspace": "example.com", "asset_value": "new.example.com", "url": "https://new.example.com", "status_code": 200}
    ],
    "removed": [],
    "changed": [
      {
        "asset_id": 1,
        "asset_value": "api.example.com",
        "url": "https://api.example.com",
        "changes": [
          {"field": "status_code", "old_value": 200, "new_value": 403}
        ]
      }
    ],
    "summary": {
      "total_added": 1,
      "total_removed": 0,
      "total_changed": 1
    }
  }
}
```

`added` and `removed` hold full asset objects (see the fields reference above).

**Error Response (400):**
```json
{
  "error": true,
  "message": "workspace parameter is required"
}
```

Other `400` messages: `from parameter is required`, `invalid from time format: ...`, `invalid to time format: ...`.

---

## List Asset Diff Snapshots

Get a paginated list of stored asset diff snapshots. These snapshots capture changes in assets over time.

**List all asset diff snapshots:**
```bash
curl http://localhost:8002/tango/api/assets/diffs \
  -H "Authorization: Bearer $TOKEN"
```

**List with pagination:**
```bash
curl "http://localhost:8002/tango/api/assets/diffs?offset=0&limit=50" \
  -H "Authorization: Bearer $TOKEN"
```

**Filter by workspace:**
```bash
curl "http://localhost:8002/tango/api/assets/diffs?workspace=example.com" \
  -H "Authorization: Bearer $TOKEN"
```

**Combine workspace filter with pagination:**
```bash
curl "http://localhost:8002/tango/api/assets/diffs?workspace=example.com&offset=0&limit=25" \
  -H "Authorization: Bearer $TOKEN"
```

**Response:**
```json
{
  "data": [
    {
      "id": 1,
      "workspace_name": "example.com",
      "from_time": "2025-01-14T00:00:00Z",
      "to_time": "2025-01-15T00:00:00Z",
      "total_added": 15,
      "total_removed": 3,
      "total_changed": 7,
      "diff_data": "{\"added\":[...],\"removed\":[...],\"changed\":[...]}",
      "created_at": "2025-01-15T10:30:00Z"
    },
    {
      "id": 2,
      "workspace_name": "example.com",
      "from_time": "2025-01-15T00:00:00Z",
      "to_time": "2025-01-16T00:00:00Z",
      "total_added": 8,
      "total_removed": 1,
      "total_changed": 12,
      "diff_data": "{\"added\":[...],\"removed\":[...],\"changed\":[...]}",
      "created_at": "2025-01-16T10:30:00Z"
    }
  ],
  "pagination": {
    "total": 30,
    "offset": 0,
    "limit": 20
  }
}
```

**Asset Diff Snapshot Fields Reference:**

| Field | Type | Description |
|-------|------|-------------|
| `id` | int | Unique snapshot identifier |
| `workspace_name` | string | Workspace name for this diff |
| `from_time` | timestamp | Start time of the diff period |
| `to_time` | timestamp | End time of the diff period |
| `total_added` | int | Number of new assets added |
| `total_removed` | int | Number of assets removed |
| `total_changed` | int | Number of assets that changed |
| `diff_data` | string | JSON serialized diff data containing added, removed, and changed assets |
| `created_at` | timestamp | When the snapshot was created |
