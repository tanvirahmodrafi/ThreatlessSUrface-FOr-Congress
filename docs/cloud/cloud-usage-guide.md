# Cloud Usage Guide

Tango Cloud provisions virtual machines across cloud providers and runs security workflows or arbitrary commands on them. This guide covers the architecture, configuration, and operational patterns.

## How It Works

```
Local Machine                          Cloud Provider
┌──────────────┐                      ┌──────────────────┐
│ tango     │   1. Provision       │  Worker VM 1     │
│ cloud run    │ ──────────────────►  │  ┌────────────┐  │
│              │   2. SSH setup       │  │ tango   │  │
│              │ ──────────────────►  │  │ + tools    │  │
│              │   3. Stream output   │  └────────────┘  │
│              │ ◄──────────────────  │                  │
│              │                      ├──────────────────┤
│              │   (same for each)    │  Worker VM 2     │
│              │ ◄──────────────────► │  ...             │
│              │                      ├──────────────────┤
│              │   4. Sync results    │  Worker VM N     │
│              │ ◄──────────────────  │  ...             │
│              │   5. Destroy         └──────────────────┘
└──────────────┘
```

**Lifecycle:**

1. **Provision** -- Create VMs via Pulumi (or reuse existing ones)
2. **Setup** -- SSH into each worker, run setup commands (install tango, tools, etc.)
3. **Execute** -- Run workflow or custom commands, stream output back in real time
4. **Sync** -- Download results to local machine (optional)
5. **Destroy** -- Tear down infrastructure (optional, can be automatic)

## Supported Providers

| Provider | Config Key | Instance Types |
|----------|-----------|----------------|
| AWS | `aws` | t3.medium, t3.large, t3.xlarge |
| DigitalOcean | `digitalocean` | s-2vcpu-4gb, s-4vcpu-8gb, s-8vcpu-16gb |
| GCP | `gcp` | n1-standard-2, n1-standard-4 |
| Hetzner | `hetzner` | cx23, cx33, cx43 |
| Linode | `linode` | g6-standard-2, g6-standard-4 |
| Azure | `azure` | Standard_B2s, Standard_D2s_v3 |

## Configuration

Cloud config lives in `~/tango-core/cloud/cloud-settings.yaml` (the `cloud.cloud_settings` path in `tango-settings.yaml`; created from the built-in preset on first use). Manage it with:

```bash
# Set a value
tango cloud config set <key> <value>

# Set many values at once from a file (or `-` for stdin)
tango cloud config set --from-file cloud-config.txt

# View current config (aliases: ls, show; secrets are redacted unless --show-secrets)
tango cloud config list
tango cloud config list aws          # filter by substring of key or value

# Reset config and saved state to the preset (asks for confirmation; --force skips it)
tango cloud config clean
```

### Required Configuration

Every provider needs four things: **cloud enabled**, **credentials**, **SSH keys**, and **setup commands**.

```bash
# 0. Enable cloud feature
tango config set cloud.enabled true

# 1. Provider credentials (example: AWS)
tango cloud config set providers.aws.access_key_id ${AWS_ACCESS_KEY_ID}
tango cloud config set providers.aws.secret_access_key ${AWS_SECRET_ACCESS_KEY}
tango cloud config set providers.aws.region ap-southeast-1

# 2. SSH keys (used to connect to workers)
tango cloud config set ssh.private_key_path ~/.ssh/id_rsa
tango cloud config set ssh.public_key_path ~/.ssh/id_rsa.pub

# 3. Clean the setup scripts first, then add setup commands (run on each worker before scanning)
tango cloud config set setup.commands.clear ""
tango cloud config set setup.commands.add "curl -fsSL https://www.tango.org/install.sh | bash"
tango cloud config set setup.commands.add "tango install base --preset"

# 4. Set default provider
tango cloud config set defaults.provider aws
```

### Optional Configuration

```bash
# Instance type
tango cloud config set providers.aws.instance_type t3.large

# Use spot/preemptible instances (70-80% cheaper)
tango cloud config set providers.aws.use_spot true

# Cost limits
tango cloud config set limits.max_hourly_spend 1.00
tango cloud config set limits.max_total_spend 10.00
tango cloud config set limits.max_instances 10

# Default timeout
tango cloud config set defaults.timeout 2h

# SSH user (default: root for most providers, ubuntu for AWS)
tango cloud config set ssh.user root
```

### Post-Setup Commands

Post-setup commands run per-worker after the main setup, with template variables expanded:

```bash
tango cloud config set setup.post_commands.add "echo 'Worker {{index}} ready at {{public_ip}}'"
```

Available variables: `{{public_ip}}`, `{{private_ip}}`, `{{worker_name}}`, `{{worker_id}}`, `{{infra_id}}`, `{{provider}}`, `{{ssh_user}}`, `{{index}}`

## Two Execution Modes

### Workflow Mode (default)

Runs an tango flow or module on remote workers:

```bash
# Run a flow
tango cloud run -f fast -t example.com

# Run a module
tango cloud run -m tango-enum-subdomain -t example.com
```

### Custom Command Mode

Runs arbitrary shell commands on remote workers -- no tango workflow required:

```bash
tango cloud run --custom-cmd "nmap -sV {{Target}} -oA /tmp/tango-custom/nmap" -t example.com
```

`--custom-cmd` is mutually exclusive with `-f`/`-m`. See [Custom Command Mode](#custom-command-mode-details) below.

## Infrastructure Management

### Provisioning

```bash
# Provision with cloud run (creates + runs + optional destroy)
tango cloud run -f fast -t example.com --instances 3

# Provision separately (no scan)
tango cloud create --provider aws -n 3

# Provision only, without running setup commands on the new workers
tango cloud create --provider aws -n 3 --skip-setup
```

### Listing

```bash
tango cloud list          # alias: tango cloud ls
tango cloud list --json
```

### Reusing Existing Infrastructure

```bash
# Auto-discover from saved state
tango cloud run -f fast -t example.com --reuse

# Specify IPs directly
tango cloud run -f fast -t example.com --reuse-with "1.2.3.4,5.6.7.8"
```

### Destroying

```bash
# Destroy specific infrastructure
tango cloud destroy <infra-id>

# Destroy all
tango cloud destroy all --force
```

## Target Distribution

When scanning multiple targets across multiple workers, tango splits the target list into chunks:

```bash
# 100 targets across 5 workers = 20 targets each
tango cloud run -f fast -T targets.txt --instances 5

# Control chunk size: 10 targets per worker
tango cloud run -f fast -T targets.txt --instances 10 --chunk-size 10

# Control chunk count: split into exactly 3 chunks
tango cloud run -f fast -T targets.txt --instances 5 --chunk-count 3
```

Each worker receives its chunk as a file at `/tmp/tango-targets-{i}.txt` on the remote machine.

## Custom Command Mode Details

Run any commands on cloud instances without using tango workflows. Commands run in `/tmp/tango-custom/` on the remote.

### Flags

| Flag | Description |
|------|-------------|
| `--custom-cmd` | Command to run (repeatable, sequential per worker) |
| `--custom-post-cmd` | Runs after all custom-cmds succeed (repeatable) |
| `--sync-path` | Remote path to download after execution (repeatable) |
| `--sync-dest` | Local base directory for downloads (default: `./tango-sync-back`) |

### Template Variables

All commands and sync paths support these variables:

| Variable | Description | Example |
|----------|-------------|---------|
| `{{Target}}` | Target string, or chunk file path with `-T` | `example.com` or `/tmp/tango-targets-0.txt` |
| `{{public_ip}}` | Worker's public IP | `203.0.113.10` |
| `{{private_ip}}` | Worker's private IP | `10.0.0.5` |
| `{{worker_name}}` | Resource name | `tangow-1775159841-0` |
| `{{worker_id}}` | Cloud resource ID | `i-0437adf5...` |
| `{{infra_id}}` | Infrastructure ID | `cloud-aws-1775159841` |
| `{{provider}}` | Provider name | `aws` |
| `{{ssh_user}}` | SSH username | `ubuntu` |
| `{{index}}` | Worker index | `0`, `1`, `2` |

### Execution Rules

- Custom-cmds run **sequentially** on each worker, but **in parallel** across workers
- If any `--custom-cmd` fails (non-zero exit), remaining commands and all `--custom-post-cmd` are skipped for that worker
- Post-cmd failures are logged but do not affect other workers

### Sync-Back

Downloaded files are placed at: `<sync-dest>/<worker_name>-<ip>/<remote_path>`

For example, `--sync-path /tmp/tango-custom/results.txt` from worker `tangow-0` at `1.2.3.4`:
```
./tango-sync-back/tangow-0-1.2.3.4/tmp/tango-custom/results.txt
```

### Examples

```bash
# Simple: run nmap on a cloud instance
tango cloud run \
  --custom-cmd "nmap -sV {{Target}} -oA /tmp/tango-custom/nmap-result" \
  --sync-path "/tmp/tango-custom/" \
  -t example.com --auto-destroy

# Multi-step pipeline with post-processing
tango cloud run \
  --custom-cmd "subfinder -d {{Target}} -o /tmp/tango-custom/subs.txt" \
  --custom-cmd "cat /tmp/tango-custom/subs.txt | httpx -o /tmp/tango-custom/live.txt" \
  --custom-post-cmd "wc -l /tmp/tango-custom/live.txt" \
  --sync-path "/tmp/tango-custom/subs.txt" \
  --sync-path "/tmp/tango-custom/live.txt" \
  -t example.com

# Distribute target list across 5 workers
tango cloud run \
  --custom-cmd "cat {{Target}} | nuclei -o /tmp/tango-custom/nuclei.txt" \
  --sync-path "/tmp/tango-custom/nuclei.txt" \
  --sync-dest "./nuclei-results" \
  -T targets.txt --instances 5 --auto-destroy
```

## Syncing Results

### Workflow Mode: `--sync-back`

Exports tango workspaces (including database state) from remote workers and imports them locally:

```bash
tango cloud run -f fast -t example.com --sync-back
```

### Custom Mode: `--sync-path`

Downloads specific files or directories via SFTP:

```bash
tango cloud run --custom-cmd "..." --sync-path "/tmp/tango-custom/" -t example.com
```

## Cost Management

### Pre-Provisioning Estimates

Costs are estimated before provisioning. Set limits to prevent overspending:

```bash
tango cloud config set limits.max_hourly_spend 1.00
tango cloud config set limits.max_total_spend 10.00
tango cloud config set limits.max_instances 10
```

How the limits are applied:

- `limits.max_hourly_spend` -- provisioning is blocked if the estimated hourly cost exceeds it
- `limits.max_total_spend` -- provisioning is blocked if the estimated **24-hour** cost exceeds it
- `limits.max_instances` -- enforced by `tango cloud create` and when `tango cloud run` provisions new instances
- A limit of `0` disables the two spend checks

Estimates come from a built-in per-provider price table, so they are approximations of your real bill.

### Spot/Preemptible Instances

Save 70-80% on instance costs:

```bash
# AWS spot instances
tango cloud config set providers.aws.use_spot true

# GCP preemptible instances
tango cloud config set providers.gcp.use_preemptible true
```

> **Note:** `providers.gcp.use_preemptible` launches preemptible VMs. `providers.aws.use_spot` requests one-time EC2 spot instances that terminate on interruption, and applies a spot discount to the cost estimate.

### Cost Reference

| Provider | Instance | vCPU | RAM | Hourly |
|----------|----------|------|-----|--------|
| Hetzner | cx23 | 2 | 4 GB | ~$0.005 |
| Linode | g6-standard-2 | 2 | 4 GB | $0.015 |
| DigitalOcean | s-2vcpu-4gb | 2 | 4 GB | $0.02232 |
| AWS | t3.medium | 2 | 4 GB | $0.0416 |
| GCP | n1-standard-2 | 2 | 7.5 GB | $0.095 |
| Azure | Standard_B2s | 2 | 4 GB | $0.042 |

**Example:** 5 DigitalOcean s-2vcpu-4gb instances for 2 hours = 5 x $0.02232 x 2 = **$0.22**

## Worker Setup

Workers are set up via SSH after provisioning. The setup flow:

1. **Cloud-init** (automatic): Installs tango via the install script and authorizes your SSH public key
2. **Setup commands** (`setup.commands`): Install tango, tools, base data
3. **Post-setup commands** (`setup.post_commands`): Per-worker configuration with template variables

### Ansible Alternative

For complex setups, use Ansible instead of SSH commands:

```bash
tango cloud config set setup.ansible.enabled true
tango cloud config set setup.ansible.playbook_path /path/to/playbook.yaml
tango cloud run -f fast -t example.com --ansible
```

### Setup on Existing Machines

`cloud setup` takes the machine IPs as positional arguments. It runs `setup.commands` (and `setup.post_commands`) over SSH without provisioning anything, then saves the machines as a `remote-adhoc-<timestamp>` infrastructure so `--reuse` can find them:

```bash
tango cloud setup 1.2.3.4 5.6.7.8

# Show full setup output, or use the Ansible playbook instead of SSH commands
tango cloud setup 1.2.3.4 --verbose-setup
tango cloud setup 1.2.3.4 5.6.7.8 --ansible

# Then scan using those machines
tango cloud run -f fast -t example.com --reuse
```

## REST API

When `tango server` is running with `cloud.enabled: true`, the same operations are exposed under `/tango/api/cloud/`:

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/tango/api/cloud/providers` | List configured providers |
| `POST` | `/tango/api/cloud/providers/{name}/validate` | Validate a provider's credentials |
| `POST` | `/tango/api/cloud/estimate` | Estimate cost |
| `POST` | `/tango/api/cloud/instances` | Provision infrastructure |
| `GET` | `/tango/api/cloud/instances` | List infrastructure |
| `GET` | `/tango/api/cloud/instances/{id}` | Get one infrastructure |
| `GET` | `/tango/api/cloud/instances/{id}/status` | Poll provisioning status |
| `DELETE` | `/tango/api/cloud/instances/{id}` | Destroy infrastructure |

## Troubleshooting

### Workers Not Connecting

```bash
# Verbose setup to see SSH output
tango cloud run -f fast -t example.com --verbose-setup

# Debug mode for full logging
tango cloud run -f fast -t example.com --debug
```

### Infrastructure Stuck

```bash
# List all infrastructure
tango cloud list

# Force destroy everything
tango cloud destroy all --force
```

### Cost Exceeded

If cost limits are hit, provisioning is blocked. Adjust limits:

```bash
tango cloud config set limits.max_hourly_spend 5.00
```

## Best Practices

1. **Always set cost limits** before running large-scale scans
2. **Use `--auto-destroy`** to avoid forgotten instances accruing charges
3. **Use spot instances** for non-critical scans (70-80% savings)
4. **Use `--reuse`** to avoid re-provisioning for iterative work
5. **Start small** -- test with 1 instance before scaling up
6. **Use custom snapshots** with tools pre-installed to cut setup time from 5min to 30s
7. **Check `cloud list`** regularly to verify no orphaned infrastructure
