# Tango Registry Metadata

[![Tango](https://img.shields.io/badge/Tango-Registry-39ff14?style=for-the-badge&logo=github&logoColor=white&labelColor=black)](https://github.com/ThreatlessHQ/tango)

This repository generates and maintains **registry metadata** for [Tango](https://github.com/ThreatlessHQ/tango) third-party tool installation. It powers the `tango install binary` command by providing download URLs, version information, and installation instructions for security tools.

## Overview

When you run:

```bash
tango install binary
```

Tango reads this registry metadata to:

1. **Discover available tools** — List installable security tools with descriptions
2. **Download binaries** — Fetch pre-built binaries for your OS/architecture
3. **Execute installation** — Run package manager commands or custom install scripts
4. **Track versions** — Show current tool versions from upstream releases

The metadata is embedded in the Tango binary: `make snapshot-release` in the main repo copies `registry-metadata-direct-fetch.json` to `public/presets/`, and `tango install binary` uses that embedded copy unless `--registry <path-or-url>` points elsewhere.

## Repository Files

| File | Purpose |
|------|---------|
| `registry-metadata-direct-fetch.json` | Tool registry consumed by `tango install binary` |
| `update_registry_metadata.py` | Refreshes versions, descriptions, and download URLs from GitHub releases |
| `install.sh` | Tango CLI installer — downloads the latest release binary (override with `TANGO_VERSION`); shipped as `dist/install.sh` by `make snapshot-release` |
| `nightly-install.sh` | Same installer pinned to the `v0.0.0-nightly` release |

## Quick Start

### Update All Tool Versions

```bash
# Set GitHub token for higher rate limits (optional but recommended)
export GH_TOKEN="your_github_token"

# Update all tools
python3 update_registry_metadata.py

# Update a specific tool (must be a key in REPO_WITH_ARTIFACTS)
python3 update_registry_metadata.py --tool subfinder

# Read the token from a different environment variable
python3 update_registry_metadata.py --token-env GITHUB_TOKEN
```

### Requirements

- Python 3.6+
- `requests` library (`pip install requests`)
- GitHub API access (token recommended for rate limits)

## Registry Format

### registry-metadata-direct-fetch.json

The registry defines tools with three installation methods:

#### 1. GitHub Releases (Direct Download)

```json
{
  "subfinder": {
    "desc": "Fast passive subdomain enumeration tool.",
    "version": "2.12.0",
    "repo_link": "https://github.com/projectdiscovery/subfinder",
    "package-manager": "github-release",
    "tags": ["recon", "subdomain", "passive"],
    "valide-command": "",
    "linux": {
      "amd64": "https://github.com/.../subfinder_2.12.0_linux_amd64.zip",
      "arm64": "https://github.com/.../subfinder_2.12.0_linux_arm64.zip"
    },
    "darwin": {
      "amd64": "https://github.com/.../subfinder_2.12.0_macOS_amd64.zip",
      "arm64": "https://github.com/.../subfinder_2.12.0_macOS_arm64.zip"
    }
  }
}
```

#### 2. Go Getter (go install)

```json
{
  "dalfox": {
    "desc": "Powerful open-source XSS scanner",
    "package-manager": "go-getter",
    "command-dual": {
      "dual": "github.com/hahwul/dalfox/v2@latest"
    }
  }
}
```

#### 3. Package Manager / Custom Commands

```json
{
  "curl": {
    "desc": "Command line tool for transferring data with URL syntax",
    "package-manager": "<auto_detect_package_manager>",
    "multi-commands-linux": [
      "<auto_detect_package_manager> install curl",
      "curl -h"
    ],
    "multi-commands-darwin": [
      "<auto_detect_package_manager> install curl",
      "curl -h"
    ]
  }
}
```

### Field Reference

| Field | Description |
|-------|-------------|
| `desc` | Tool description (pulled from GitHub repo) |
| `version` | Current version number |
| `repo_link` | GitHub repository URL |
| `package-manager` | Installation method label: `github-release`, `go-getter`, `pip`, `direct-fetch`, `source`, `none`, or `<auto_detect_package_manager>` |
| `tags` | Categories for filtering (e.g., `recon`, `scanning`, `optional`) |
| `valide-command` | Command to verify installation |
| `linux` / `darwin` | OS-specific download URLs by architecture |
| `command-dual` | Cross-platform installation command |
| `command-linux` / `command-darwin` | OS-specific installation command (`dual` key or per-architecture) |
| `multi-commands-*` | Sequence of installation commands |
| `_last_update_at` | Top-level timestamp written by the update script; keys starting with `_` are skipped by the installer |

The installer picks the first match in this order: `multi-commands-<os>`, `command-dual`, `command-<os>`, then the `linux` / `darwin` download URL. `<auto_detect_package_manager>` is replaced with the system package manager at install time.

## Supported Tools

### Core Security Tools

| Tool | Category | Description |
|------|----------|-------------|
| **amass** | Recon | In-depth attack surface mapping and asset discovery |
| **subfinder** | Recon | Fast passive subdomain enumeration |
| **nuclei** | Scanning | Customizable vulnerability scanner with YAML DSL |
| **pd-httpx** | Probing | Multi-purpose HTTP toolkit (ProjectDiscovery httpx) |
| **naabu** | Scanning | Fast port scanner |
| **ffuf** | Fuzzing | Fast web fuzzer |
| **dnsx** | DNS | Multi-purpose DNS toolkit |
| **katana** | Crawling | Web crawler for endpoint discovery |
| **trufflehog** | Secrets | Secret detection and scanning |

### Optional Tools

Tools tagged with `optional` are available but skipped by `tango install binary --all` unless `--install-optional` is passed:

- **trivy** — Container/code vulnerability scanner
- **semgrep** — Static analysis for code scanning
- **dalfox** — XSS scanner and utility
- **cloudfox** — Cloud penetration testing automation
- **legba** — Multi-protocol credential bruteforcer

### Utilities

Common utilities that workflows may depend on:

- **curl**, **wget**, **rsync**, **jq**, **rg** (ripgrep), **coreutils**

## Contributing

### Add a New Tool

1. **Add to registry JSON** — Create entry in `registry-metadata-direct-fetch.json`

2. **For GitHub release tools** — Add repo mapping in `update_registry_metadata.py`:
   ```python
   REPO_WITH_ARTIFACTS = {
       "your-tool": "owner/repo",
       # ...
   }
   ```

3. **Run update script** to populate versions and URLs:
   ```bash
   python3 update_registry_metadata.py --tool your-tool
   ```

4. **Test with Tango**:
   ```bash
   tango install binary --name your-tool
   ```

### Tool Entry Template

```json
{
  "tool-name": {
    "desc": "Brief description",
    "repo_link": "https://github.com/owner/repo",
    "version": "1.0.0",
    "package-manager": "github-release",
    "tags": ["category1", "category2"],
    "valide-command": "",
    "linux": {
      "amd64": "https://github.com/.../download/v1.0.0/tool_linux_amd64.tar.gz",
      "arm64": "https://github.com/.../download/v1.0.0/tool_linux_arm64.tar.gz"
    },
    "darwin": {
      "amd64": "https://github.com/.../download/v1.0.0/tool_darwin_amd64.tar.gz",
      "arm64": "https://github.com/.../download/v1.0.0/tool_darwin_arm64.tar.gz"
    }
  }
}
```

## Automation

The `update_registry_metadata.py` script:

- Fetches latest release versions from GitHub API
- Updates download URLs with new version numbers
- Pulls repository descriptions
- Handles various filename patterns (e.g., `tool_1.0.0_linux_amd64.zip`, `tool-linux-amd64-1.0.0.tgz`)

### GitHub Actions (Recommended)

Set up automated updates with a scheduled workflow:

```yaml
name: Update Registry
on:
  schedule:
    - cron: '0 0 * * 0'  # Weekly
  workflow_dispatch:

jobs:
  update:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-python@v5
        with:
          python-version: '3.x'
      - run: pip install requests
      - run: python3 update_registry_metadata.py
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
      - uses: stefanzweifel/git-auto-commit-action@v5
        with:
          commit_message: "chore: update registry metadata"
```

## Related

- [Tango](https://github.com/ThreatlessHQ/tango) — Security orchestration engine
- [Tango Documentation](https://docs.tango.org) — Full documentation
- [Tango Workflows](https://docs.tango.org/workflows/overview) — Writing custom workflows

## License

MIT License — Part of the [Tango](https://github.com/ThreatlessHQ/tango) project.
