# Tango API Documentation

## Overview

The Tango API provides a RESTful interface for managing security automation workflows, runs, and distributed task execution.

**Base URL:** `http://localhost:8002`

**Default Port:** `8002`

## Authentication

Most API endpoints require authentication. Two methods are supported:

1. **JWT Token**: Obtain a token via the login endpoint, then include it in requests using the `Authorization: Bearer <token>` header.

2. **API Key**: Use a static API key via the `x-tango-api-key` header. Configure in `~/tango-core/config.yaml` under `server.auth_api_key`.

See [Authentication](authentication.md) for details.

## API Reference

| Category | Description |
|----------|-------------|
| [Public Endpoints](public.md) | Server info, health checks, Swagger docs |
| [Authentication](authentication.md) | Login, logout, and JWT token management |
| [Workflows](workflows.md) | List, view, and refresh workflows |
| [Runs](runs.md) | Create and manage workflow executions, job status, webhook-triggered runs |
| [File Uploads](uploads.md) | Upload target files and workflows |
| [Snapshots](snapshots.md) | Export and import workspace snapshots |
| [Workspaces](workspaces.md) | List and manage workspaces |
| [Orgs](orgs.md) | Group workspaces for cross-workspace queries |
| [Artifacts](artifacts.md) | List and download output artifacts |
| [Assets](assets.md) | View discovered assets and asset diffs |
| [Vulnerabilities](vulnerabilities.md) | View and manage vulnerabilities and vulnerability diffs |
| [Event Logs](event-logs.md) | View execution event logs |
| [Step Results](steps.md) | Query step execution results |
| [Functions](functions.md) | Execute and list utility functions |
| [System Statistics](system.md) | Get aggregated system stats |
| [Settings](settings.md) | View server configuration, reload it, and check its status |
| [Database](database.md) | List database tables and clear them |
| [Installation](install.md) | Install binaries and workflows |
| [Schedules](schedules.md) | Manage scheduled workflows |
| [Event Receiver](event-receiver.md) | Event-triggered workflows and event emission |
| [Distributed Mode](distributed.md) | Worker and task management |
| [Cloud](cloud.md) | Cloud providers, infrastructure provisioning, and cost estimates |
| [LLM API](llm.md) | Large Language Model API and ACP agent chat completions |
| [Reference](reference.md) | Error codes, pagination, cron expressions, step types |

## Quick Start

```bash
# Get server info (no auth required)
curl http://localhost:8002/server-info

# Login and get token
export TOKEN=$(curl -s -X POST http://localhost:8002/tango/api/login \
  -H "Content-Type: application/json" \
  -d '{"username": "tango", "password": "admin"}' | jq -r '.token')

# List workflows
curl http://localhost:8002/tango/api/workflows \
  -H "Authorization: Bearer $TOKEN"

# Start a scan
curl -X POST http://localhost:8002/tango/api/runs \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"flow": "subdomain-enum", "target": "example.com"}'
```
