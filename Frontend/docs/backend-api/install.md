# Installation

## Get Registry Info

Fetch binary registry metadata with installation status. Supports two modes:
- `direct-fetch` (default): Binary download URLs from registry JSON
- `nix-build`: Nix flake binaries grouped by category

**Query Parameters:**

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `registry_mode` | string | `direct-fetch` | Registry mode: `direct-fetch` or `nix-build` (any other value is treated as `direct-fetch`) |
| `registry_url` | string | _(embedded)_ | Custom registry URL or local file path. **Direct-fetch mode**: source for the full binary list. **Nix-build mode**: metadata overlay (desc, tags, version). |

**Note on custom registries:** when `registry_url` is supplied, the `valide-command` of each entry is **not executed**; `installed` falls back to a `PATH` lookup. Only the embedded registry is trusted to run validation commands. In nix-build mode, a `registry_url` that cannot be loaded returns `500` instead of silently dropping the metadata.

---

### Direct-Fetch Mode (Default)

Returns binary metadata with download URLs for each platform/architecture.

```bash
curl http://localhost:8002/tango/api/registry-info \
  -H "Authorization: Bearer $TOKEN"
```

**With a custom registry URL or local file path:**
```bash
curl "http://localhost:8002/tango/api/registry-info?registry_url=https://example.com/my-registry.json" \
  -H "Authorization: Bearer $TOKEN"

curl "http://localhost:8002/tango/api/registry-info?registry_url=/etc/tango/registry.json" \
  -H "Authorization: Bearer $TOKEN"
```

**Response:**
```json
{
  "registry_mode": "direct-fetch",
  "registry_url": "https://raw.githubusercontent.com/tango/tango-core/main/registry-metadata.json",
  "binaries": {
    "nuclei": {
      "desc": "Vulnerability scanner",
      "tags": ["vuln", "scanner"],
      "version": "3.0.0",
      "linux": {
        "amd64": "https://github.com/projectdiscovery/nuclei/releases/download/v3.0.0/nuclei_3.0.0_linux_amd64.zip",
        "arm64": "https://github.com/projectdiscovery/nuclei/releases/download/v3.0.0/nuclei_3.0.0_linux_arm64.zip"
      },
      "darwin": {
        "amd64": "https://github.com/projectdiscovery/nuclei/releases/download/v3.0.0/nuclei_3.0.0_darwin_amd64.zip",
        "arm64": "https://github.com/projectdiscovery/nuclei/releases/download/v3.0.0/nuclei_3.0.0_darwin_arm64.zip"
      },
      "installed": true,
      "path": "/usr/local/bin/nuclei",
      "optional": false
    },
    "amass": {
      "desc": "In-depth attack surface mapping",
      "tags": ["recon", "subdomain"],
      "version": "4.0.0",
      "linux": {
        "amd64": "https://github.com/owasp-amass/amass/releases/download/v4.0.0/amass_linux_amd64.zip"
      },
      "darwin": {
        "amd64": "https://github.com/owasp-amass/amass/releases/download/v4.0.0/amass_darwin_amd64.zip"
      },
      "installed": false,
      "optional": false
    }
  }
}
```

**Response Fields (direct-fetch):**

| Field | Type | Description |
|-------|------|-------------|
| `registry_mode` | string | Always `"direct-fetch"` |
| `registry_url` | string | The `registry_url` that was requested, or the default registry URL when the embedded registry was used |
| `binaries` | object | Map of binary names to their metadata |
| `binaries[name].desc` | string | Description of the binary tool |
| `binaries[name].tags` | []string | Tags/categories for the binary |
| `binaries[name].repo_link` | string | Repository URL |
| `binaries[name].version` | string | Version of the binary |
| `binaries[name].valide-command` | string | Command used to check whether the binary is installed (the key is spelled `valide-command`) |
| `binaries[name].linux` | object | Linux download URLs by architecture (amd64, arm64) |
| `binaries[name].darwin` | object | macOS download URLs by architecture |
| `binaries[name].windows` | object | Windows download URLs by architecture |
| `binaries[name].command-linux` | object | Linux install commands by architecture |
| `binaries[name].command-darwin` | object | macOS install commands by architecture |
| `binaries[name].command-dual` | object | Install commands shared by Linux and macOS |
| `binaries[name].multi-commands-linux` | []string | Multi-step Linux install commands |
| `binaries[name].multi-commands-darwin` | []string | Multi-step macOS install commands |
| `binaries[name].installed` | boolean | Whether the binary is currently installed |
| `binaries[name].path` | string | Full path to the binary found in `PATH` (omitted when not found) |
| `binaries[name].optional` | boolean | `true` when the entry's tags include `optional` |

All per-binary fields except `installed` and `optional` are omitted when empty.

---

### Nix-Build Mode

Returns Nix flake binaries grouped by category with registry metadata.

```bash
curl "http://localhost:8002/tango/api/registry-info?registry_mode=nix-build" \
  -H "Authorization: Bearer $TOKEN"
```

**With a custom metadata registry:**
```bash
curl "http://localhost:8002/tango/api/registry-info?registry_mode=nix-build&registry_url=/etc/tango/registry.json" \
  -H "Authorization: Bearer $TOKEN"
```

**Response:**
```json
{
  "registry_mode": "nix-build",
  "registry_url": "https://raw.githubusercontent.com/tango/tango-core/main/registry-metadata.json",
  "nix_installed": true,
  "categories": [
    {
      "name": "Subdomain",
      "tools": [
        {
          "name": "amass",
          "desc": "In-depth attack surface mapping and asset discovery",
          "tags": ["recon", "subdomain"],
          "version": "4.2.0",
          "repo_link": "https://github.com/owasp-amass/amass",
          "installed": true,
          "path": "/home/user/.nix-profile/bin/amass"
        },
        {
          "name": "subfinder",
          "desc": "Fast passive subdomain enumeration tool",
          "tags": ["recon", "subdomain"],
          "version": "2.6.0",
          "installed": false
        }
      ]
    },
    {
      "name": "Vuln",
      "tools": [
        {
          "name": "nuclei",
          "desc": "Fast, customizable vulnerability scanner",
          "tags": ["vuln", "scanner"],
          "version": "3.0.0",
          "installed": true,
          "path": "/home/user/.nix-profile/bin/nuclei"
        }
      ]
    }
  ]
}
```

**Response Fields (nix-build):**

| Field | Type | Description |
|-------|------|-------------|
| `registry_mode` | string | Always `"nix-build"` |
| `registry_url` | string | Registry URL or file path used for metadata (the default registry URL when the embedded registry was used) |
| `nix_installed` | boolean | Whether Nix package manager is installed |
| `categories` | array | List of tool categories from flake.nix |
| `categories[].name` | string | Category name (e.g., "Subdomain", "Vuln") |
| `categories[].tools` | array | List of tools in this category |
| `categories[].tools[].name` | string | Binary name |
| `categories[].tools[].desc` | string | Description from registry |
| `categories[].tools[].tags` | []string | Tags from registry |
| `categories[].tools[].version` | string | Version from registry |
| `categories[].tools[].repo_link` | string | Repository URL |
| `categories[].tools[].valide-command` | string | Validation command from the registry (only when set) |
| `categories[].tools[].installed` | boolean | Whether the binary is installed |
| `categories[].tools[].path` | string | Full path to installed binary (only when found in `PATH`) |

`desc`, `tags`, `version` and `repo_link` are present only for tools that have an entry in the metadata registry.

---

## Install Binaries or Workflows

Install binaries from registry or workflows from git/zip URL. Supports two installation modes for binaries.

**Endpoint:** `POST /tango/api/registry-install`

**Request Body:**

| Field | Type | Description |
|-------|------|-------------|
| `type` | string | **Required.** Either `"binary"` or `"workflow"` |
| `names` | []string | Binary names to install (for `type=binary`) |
| `install_all` | bool | Install all binaries from registry (for `type=binary`). In direct-fetch mode, binaries tagged `optional` are skipped unless `install_optional` is set |
| `install_optional` | bool | Include binaries tagged `optional` (direct-fetch mode, only with `install_all`) |
| `source` | string | Git URL, zip URL, or file path (for `type=workflow`) |
| `registry_url` | string | Custom registry URL or file path (optional, for `type=binary` in direct-fetch mode) |
| `registry_mode` | string | `"direct-fetch"` (default) or `"nix-build"` |

Either `names` or `install_all` is required for `type=binary`; `source` is required for `type=workflow`.

**Error Responses (400):** `Invalid request body`, `type must be 'binary' or 'workflow'`, `names array is required for binary installation (or set install_all=true)`, `source is required for workflow installation (git URL, zip URL, or local path)`.

Installation runs synchronously: the response is returned only after every binary has been processed. Individual failures do not fail the request; they are reported in `failed` (which, with `failed_count`, is present only when at least one binary failed).

---

### Install Binaries (Direct-Fetch Mode)

Downloads binaries directly from GitHub releases or configured URLs.

**Install specific binaries:**
```bash
curl -X POST http://localhost:8002/tango/api/registry-install \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "binary",
    "names": ["nuclei", "httpx", "ffuf"]
  }'
```

**Install all binaries from registry:**
```bash
curl -X POST http://localhost:8002/tango/api/registry-install \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "binary",
    "install_all": true
  }'
```

**Response:**
```json
{
  "message": "Binary installation completed",
  "registry_mode": "direct-fetch",
  "installed": ["nuclei", "httpx"],
  "installed_count": 2,
  "binaries_folder": "/home/user/tango-core/binaries",
  "failed": [
    {"name": "ffuf", "error": "download failed"}
  ],
  "failed_count": 1
}
```

---

### Install Binaries (Nix-Build Mode)

Installs binaries via Nix package manager using `nix profile add`.

**Install specific binaries via Nix:**
```bash
curl -X POST http://localhost:8002/tango/api/registry-install \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "binary",
    "names": ["amass", "subfinder", "nuclei"],
    "registry_mode": "nix-build"
  }'
```

**Install all Nix binaries:**
```bash
curl -X POST http://localhost:8002/tango/api/registry-install \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "binary",
    "install_all": true,
    "registry_mode": "nix-build"
  }'
```

**Response:**
```json
{
  "message": "Nix binary installation completed",
  "registry_mode": "nix-build",
  "installed": ["amass", "subfinder", "nuclei"],
  "installed_count": 3,
  "binaries_folder": "/home/user/tango-core/binaries"
}
```

**Error (Nix not installed):**
```json
{
  "error": true,
  "message": "Nix is not installed. Install Nix first or use registry_mode=direct-fetch"
}
```

---

### Install Workflow

Install a workflow from a git repository or zip archive.

**Install workflow from git URL:**
```bash
curl -X POST http://localhost:8002/tango/api/registry-install \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "workflow",
    "source": "https://github.com/ThreatlessHQ/tango-workflow.git"
  }'
```

**Install workflow from zip URL:**
```bash
curl -X POST http://localhost:8002/tango/api/registry-install \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "workflow",
    "source": "https://example.com/custom-workflow.zip"
  }'
```

**Response:**
```json
{
  "message": "Workflow installed successfully",
  "source": "https://github.com/ThreatlessHQ/tango-workflow.git",
  "workflow_folder": "/home/user/tango-core/workflow"
}
```
