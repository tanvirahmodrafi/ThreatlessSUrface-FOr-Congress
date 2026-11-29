# Deployment Guide

This guide covers building, deploying, and running Tango in various environments.

## Prerequisites

- Go 1.26+ (for local builds; see `go.mod`)
- Docker 20.10+ (for containerized deployment)
- Docker Compose 2.0+ (for distributed mode)

## Quick Start

```bash
# Local build and run
make build
./build/bin/tango serve

# Docker single container
docker build -t tango:latest -f build/docker/Dockerfile .
docker run -p 8002:8002 tango:latest serve

# Distributed mode with Docker Compose
docker-compose -f build/docker/docker-compose.yml up -d
```

## Building

### Local Build

```bash
# Build for current platform
make build

# Cross-platform builds
make build-all       # All platforms
make build-linux     # Linux amd64
make build-darwin    # macOS amd64 + arm64
make build-windows   # Windows amd64

# Output location
./build/bin/tango
```

### Docker Build

```bash
docker build -t tango:latest -f build/docker/Dockerfile .

# Development image (single-stage build that keeps the Go toolchain)
docker build -t tango:dev -f build/docker/Dockerfile.dev .

# With build metadata (the Dockerfile accepts BUILD_TIME and COMMIT_HASH)
docker build \
  --build-arg BUILD_TIME=$(date -u +%Y-%m-%dT%H:%M:%SZ) \
  --build-arg COMMIT_HASH=$(git rev-parse --short HEAD) \
  -t tango:latest -f build/docker/Dockerfile .
```

The image's entrypoint is `tango` and its default command is `--help`, so pass the subcommand explicitly (`serve`, `run`, ...). The default server port is 8002.

## Deployment Modes

### Single Host

#### Direct Binary

```bash
# Run server
./build/bin/tango serve --port 8002

# Run with authentication disabled (development only)
./build/bin/tango serve -A

# Run a scan
./build/bin/tango scan -f general -t example.com
```

#### Docker Container

```bash
# Basic server
docker run -d \
  --name tango \
  -p 8002:8002 \
  -v tango-data:/root/tango-core \
  -v workspaces:/root/workspaces-tango \
  tango:latest serve

# With custom workflows
docker run -d \
  --name tango \
  -p 8002:8002 \
  -v /path/to/workflows:/root/tango-core/workflows \
  -v /path/to/workspaces:/root/workspaces-tango \
  tango:latest serve
```

### Distributed Mode (Master/Worker)

Distributed mode allows scaling scan workloads across multiple worker nodes using Redis as a message queue.

#### Architecture

```
                    ┌─────────────┐
                    │   Client    │
                    └──────┬──────┘
                           │ REST API
                    ┌──────▼──────┐
                    │   Master    │
                    │  (Server)   │
                    └──────┬──────┘
                           │
                    ┌──────▼──────┐
                    │    Redis    │
                    │   (Queue)   │
                    └──────┬──────┘
              ┌────────────┼────────────┐
              │            │            │
        ┌─────▼────┐ ┌─────▼────┐ ┌─────▼────┐
        │ Worker 1 │ │ Worker 2 │ │ Worker N │
        └──────────┘ └──────────┘ └──────────┘
```

#### Docker Compose Setup

```bash
# Start with 2 workers (default)
docker-compose -f build/docker/docker-compose.yml up -d

# Scale to 5 workers
docker-compose -f build/docker/docker-compose.yml up -d --scale worker=5

# View logs
docker-compose -f build/docker/docker-compose.yml logs -f

# Stop all services
docker-compose -f build/docker/docker-compose.yml down

# Stop and remove volumes
docker-compose -f build/docker/docker-compose.yml down -v
```

#### Manual Distributed Setup

If not using Docker Compose:

```bash
# 1. Start Redis
docker run -d --name redis -p 6379:6379 redis:7-alpine

# 2. Start Master
./build/bin/tango serve --master --port 8002 --redis-url redis://localhost:6379

# 3. Start Workers (on same or different machines)
./build/bin/tango worker join --redis-url redis://localhost:6379
```

#### Submitting Distributed Scans

```bash
# Submit scan to distributed queue
./build/bin/tango scan -f general -t example.com -D

# With custom Redis URL
./build/bin/tango scan -f general -t example.com -D --redis-url redis://redis-host:6379

# Check worker status
./build/bin/tango worker status
```

## Configuration

### Configuration File

Default location: `~/tango-core/tango-settings.yaml`

```yaml
base_folder: ~/tango-core

environments:
  external_binaries_path: "{{base_folder}}/external-binaries"
  external_data: "{{base_folder}}/external-data"
  external_configs: "{{base_folder}}/external-configs"
  workspaces: "$HOME/workspaces-tango"
  workflows: "{{base_folder}}/workflows"

server:
  host: 0.0.0.0
  port: 8002
  jwt:
    secret_signing_key: ""    # Auto-generated if empty
    expiration_minutes: 1440
  enabled_auth_api: true      # API key auth via the x-tango-api-key header
  auth_api_key: ""

# Required for distributed mode (leave host empty to disable)
redis:
  host: localhost
  port: 6379
  username: ""
  password: ""    # Optional
  db: 0

database:
  db_engine: sqlite    # or postgresql
  db_path: "{{base_folder}}/database-tango.sqlite"

scan_tactic:
  aggressive: 40
  default: 10
  gently: 5
```

### Environment Variables

Any settings-file value can be overridden by an environment variable: join the YAML path with `_`, upper-case it, and prefix `TANGO_` (`internal/config/envoverride.go`). This keeps secrets out of `tango-settings.yaml`.

| Variable | Overrides | Default |
|----------|-----------|---------|
| `TANGO_BASE_FOLDER` | `base_folder` | ~/tango-core |
| `TANGO_REDIS_HOST` | `redis.host` | (empty, Redis disabled) |
| `TANGO_REDIS_PORT` | `redis.port` | 6379 |
| `TANGO_DATABASE_PASSWORD` | `database.password` | tango |
| `TANGO_SERVER_JWT_SECRET_SIGNING_KEY` | `server.jwt.secret_signing_key` | (auto-generated) |

Server login is a single superadmin read only from the environment:
`TANGO_SUPERADMIN_USERNAME` and `TANGO_SUPERADMIN_PASSWORD`. While either is
unset, `tango serve` refuses every login (`--no-auth` aside).

### Command Line Overrides

```bash
# Override base folder
tango -b /custom/path scan -f general -t example.com

# Override workflow folder
tango -F /custom/workflows workflow list

# Override Redis URL (distributed mode)
tango scan -f general -t example.com -D --redis-url redis://user:pass@host:6379/0
```

## Docker Compose Reference

The included `build/docker/docker-compose.yml` provides a complete distributed setup:

### Services

| Service | Purpose | Ports |
|---------|---------|-------|
| `redis` | Task queue and coordination | 6379 |
| `master` | API server and task distributor | 8002 |
| `worker` | Task executor (scalable) | - |

### Volumes

| Volume | Purpose |
|--------|---------|
| `redis-data` | Redis persistence |
| `tango-data` | Workflows and configuration |
| `workspaces` | Scan output data |

### Scaling

```bash
# Scale workers dynamically
docker-compose -f build/docker/docker-compose.yml up -d --scale worker=10

# View running containers
docker-compose -f build/docker/docker-compose.yml ps
```

### Other Compose Files

| File | Purpose |
|------|---------|
| `build/docker/docker-compose.production.yaml` | Production stack: PostgreSQL, Redis, server and scalable workers (pairs with `tango-settings.production.yaml`) |
| `build/docker/docker-compose.toolbox.yaml` | Toolbox container with tools pre-installed (`make docker-toolbox-run`) |
| `build/docker/docker-compose.canary.yaml` | Canary test container (`make canary-up`) |
| `build/docker/docker-compose.test.yaml` | SSH test server for `make test-ssh` / `make test-e2e-ssh` |
| `build/docker/docker-compose.distributed-test.yaml` | Redis for `make test-distributed` / `make test-e2e-api` |
| `build/docker/docker-compose.distributed-e2e.yaml` | Redis + master + worker stack (`make distributed-e2e-up`) |

## Production Considerations

### Security

1. **Authentication**: Never use `-A` (no-auth) in production
2. **JWT Secret**: `server.jwt.secret_signing_key` is auto-generated when empty; to manage it yourself, set it in config or via `TANGO_SERVER_JWT_SECRET_SIGNING_KEY`
3. **TLS**: Use a reverse proxy (nginx, traefik) for HTTPS
4. **Network**: Restrict Redis access to internal network only

```yaml
# Example: Secure JWT configuration
server:
  jwt:
    secret_signing_key: "your-256-bit-secret-key-here"
    expiration_minutes: 30
```

### Resource Limits

Worker resource limits in docker-compose.yml:

```yaml
deploy:
  resources:
    limits:
      cpus: '1'
      memory: 1G
    reservations:
      cpus: '0.5'
      memory: 512M
```

Adjust based on workflow requirements.

### Health Checks

The server exposes health endpoints (the compose files use `/health` for the master's healthcheck):

```bash
# Check master health
curl http://localhost:8002/health

# Check readiness
curl http://localhost:8002/health/ready
```

### Logging

```bash
# View master logs
docker logs tango-master -f

# View all worker logs
docker-compose -f build/docker/docker-compose.yml logs -f worker

# Log levels are controlled by --verbose/-v flag
./build/bin/tango -v serve
```

### Database Options

For production, consider PostgreSQL instead of SQLite:

```yaml
database:
  db_engine: postgresql
  host: postgres-host
  port: 5432
  db_name: tango
  username: tango
  password: secure-password
  ssl_mode: disable    # disable, require, verify-ca, verify-full
```

`build/docker/docker-compose.production.yaml` provides a ready-made PostgreSQL-backed stack.

### Backup

```bash
# Backup volumes
docker run --rm \
  -v tango-data:/data \
  -v $(pwd):/backup \
  alpine tar czf /backup/tango-backup.tar.gz /data

# Backup workspaces
docker run --rm \
  -v workspaces:/data \
  -v $(pwd):/backup \
  alpine tar czf /backup/workspaces-backup.tar.gz /data
```

## Ansible Deployment

Deploy Tango on Ubuntu/Debian servers using Ansible. Uses the official install script, SQLite storage, and no Redis — designed for simple single-host setups.

### Prerequisites

- **Control machine**: Ansible 2.12+
- **Target server**: Ubuntu 20.04+ or Debian 11+
- SSH access with root or sudo privileges

### Quick Start

```bash
cd build/infra

# 1. Copy and edit inventory
cp inventory.example.ini inventory.ini
# Edit inventory.ini with your server IP/hostname

# 2. Deploy with secure credentials
ansible-playbook -i inventory.ini deploy.yaml \
  -e tango_admin_password=YourSecurePassword \
  -e tango_jwt_secret=$(openssl rand -base64 32)

# 3. Dry run (preview changes without applying)
ansible-playbook -i inventory.ini deploy.yaml --check
```

### What It Does

1. Installs system dependencies (curl, tmux, git, chromium, etc.)
2. Installs Tango via `curl -fsSL https://www.tango.org/install.sh | bash`
3. Deploys `tango-settings.yaml` configured with SQLite (no Redis)
4. Runs `tango health` to verify the installation
5. Sets up a systemd service for auto-start on boot

### Playbook Files

```
build/infra/
├── deploy.yaml                 # Main playbook
├── inventory.example.ini       # Example inventory
└── templates/
    ├── tango-settings.yaml.j2   # Settings config template
    └── tango.service.j2    # Systemd unit template
```

### Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `tango_server_port` | `8002` | API server port |
| `tango_admin_user` | `admin` | Superadmin username (set in the systemd unit) |
| `tango_admin_password` | `CHANGE_ME_ADMIN_PASSWORD` | Superadmin password (set in the systemd unit) |
| `tango_jwt_secret` | `CHANGE_ME_JWT_SECRET_MIN_32_CHARS` | JWT signing secret |
| `tango_jwt_expiration_minutes` | `1440` | Token expiry (24h) |
| `tango_threads_aggressive` | `50` | Aggressive scan threads |
| `tango_threads_default` | `20` | Default scan threads |
| `tango_threads_gently` | `5` | Gentle scan threads |
| `tango_enable_service` | `true` | Install systemd service |
| `tango_telegram_enabled` | `false` | Enable Telegram notifications |
| `tango_telegram_bot_token` | `""` | Telegram bot token |
| `tango_telegram_chat_id` | `""` | Telegram chat ID |
| `tango_global_variables` | `[]` | Extra env vars for workflows |

### Customization

Override any variable at deploy time with `-e`:

```bash
# Custom port and thread settings
ansible-playbook -i inventory.ini deploy.yaml \
  -e tango_server_port=9090 \
  -e tango_threads_default=30

# With Telegram notifications
ansible-playbook -i inventory.ini deploy.yaml \
  -e tango_telegram_enabled=true \
  -e tango_telegram_bot_token=your_bot_token \
  -e tango_telegram_chat_id=your_chat_id

# Skip systemd service setup
ansible-playbook -i inventory.ini deploy.yaml \
  -e tango_enable_service=false
```

### Post-Deployment

```bash
# Check service status
ssh root@YOUR_SERVER systemctl status tango

# Run a scan
ssh root@YOUR_SERVER tango run -f general -t example.com

# View logs
ssh root@YOUR_SERVER journalctl -u tango -f
```

## Troubleshooting

### Common Issues

**Workers not connecting:**
```bash
# Check Redis connectivity
docker exec tango-redis redis-cli ping

# Check worker logs
docker-compose logs worker
```

**Scans not executing:**
```bash
# Verify workflow exists
./build/bin/tango workflow list

# Check master logs
docker logs tango-master
```

**Port conflicts:**
```bash
# Use different ports
docker run -p 8080:8002 tango:latest serve
```

### Useful Commands

```bash
# Environment health check
./build/bin/tango health

# Validate workflows
./build/bin/tango workflow validate <workflow-name>

# Test workflow (dry-run)
./build/bin/tango scan -f general -t example.com --dry-run
```
