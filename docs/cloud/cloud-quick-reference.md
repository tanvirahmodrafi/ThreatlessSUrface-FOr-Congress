# Cloud Quick Reference

## Setup (30 seconds)

```bash
# Enable cloud feature
tango config set cloud.enabled true

# Set credentials (pick your provider)
tango cloud config set providers.aws.access_key_id ${AWS_ACCESS_KEY_ID}
tango cloud config set providers.aws.secret_access_key ${AWS_SECRET_ACCESS_KEY}
tango cloud config set providers.aws.region ap-southeast-1
tango cloud config set defaults.provider aws

# SSH keys
tango cloud config set ssh.private_key_path ~/.ssh/id_rsa
tango cloud config set ssh.public_key_path ~/.ssh/id_rsa.pub

# Clean the setup scripts first
tango cloud config set setup.commands.clear ""

# Worker setup commands
tango cloud config set setup.commands.add "curl -fsSL https://www.tango.org/install.sh | bash"
tango cloud config set setup.commands.add "tango install base --preset"
```

## Configuration

```bash
tango cloud config list                              # View all settings
tango cloud config set <key> <value>                 # Set a value
tango cloud config set <key>.add <value>             # Append to list (setup.commands, setup.post_commands)
tango cloud config set --from-file cloud-config.txt  # Batch set from file (- for stdin)
tango cloud config list --show-secrets               # Show unredacted values
tango cloud config clean                             # Reset to defaults

# Provider credentials
tango cloud config set providers.<provider>.<key> <value>

# Instance type
tango cloud config set providers.aws.instance_type t3.large

# Spot instances (70-80% cheaper)
tango cloud config set providers.aws.use_spot true

# Cost limits
tango cloud config set limits.max_hourly_spend 1.00
tango cloud config set limits.max_total_spend 10.00
tango cloud config set limits.max_instances 10
```

## Infrastructure

```bash
tango cloud create --provider aws -n 3               # Create instances
tango cloud create --provider aws -n 3 --skip-setup  # Create without running setup
tango cloud list                                     # List active infra
tango cloud destroy <infra-id>                       # Destroy by ID
tango cloud destroy all --force                      # Destroy everything
tango cloud setup 1.2.3.4 5.6.7.8                    # Setup existing machines
```

## Workflow Mode

```bash
# Basic
tango cloud run -f fast -t example.com
tango cloud run -m tango-enum-subdomain -t example.com --timeout 30m

# Multiple instances
tango cloud run -f general -t example.com --instances 3 --provider aws

# Multiple targets distributed across workers
tango cloud run -f fast -T targets.txt --instances 5
tango cloud run -f fast -T targets.txt --chunk-size 10    # 10 targets per worker
tango cloud run -f fast -T targets.txt --chunk-count 3    # Split into 3 chunks

# Reuse existing infrastructure
tango cloud run -f fast -t example.com --reuse
tango cloud run -f fast -t example.com --reuse-with "1.2.3.4,5.6.7.8"

# Sync results back + auto-destroy
tango cloud run -f fast -t example.com --sync-back --auto-destroy
```

## Custom Command Mode

Run arbitrary commands on cloud instances (mutually exclusive with `-f`/`-m`):

```bash
# Single command
tango cloud run --custom-cmd "nmap -sV {{Target}}" -t example.com

# Multiple sequential commands
tango cloud run \
  --custom-cmd "subfinder -d {{Target}} -o /tmp/tango-custom/subs.txt" \
  --custom-cmd "cat /tmp/tango-custom/subs.txt | httpx -o /tmp/tango-custom/live.txt" \
  -t example.com

# Post-commands (run only if all custom-cmds succeed)
tango cloud run \
  --custom-cmd "nuclei -u {{Target}} -o /tmp/tango-custom/results.txt" \
  --custom-post-cmd "cat /tmp/tango-custom/results.txt | notify" \
  -t example.com

# Sync results back
tango cloud run \
  --custom-cmd "nmap -sV {{Target}} -oA /tmp/tango-custom/scan" \
  --sync-path "/tmp/tango-custom/" \
  --sync-dest "./my-results" \
  -t example.com

# Distribute targets across workers
tango cloud run \
  --custom-cmd "cat {{Target}} | httpx -o /tmp/tango-custom/live.txt" \
  --sync-path "/tmp/tango-custom/live.txt" \
  -T targets.txt --instances 5 --auto-destroy
```

### Template Variables

| Variable | Description |
|----------|-------------|
| `{{Target}}` | Target string or chunk file path (with `-T`) |
| `{{public_ip}}` | Worker's public IP |
| `{{private_ip}}` | Worker's private IP |
| `{{worker_name}}` | Resource name |
| `{{worker_id}}` | Cloud resource ID |
| `{{infra_id}}` | Infrastructure ID |
| `{{provider}}` | Provider name |
| `{{ssh_user}}` | SSH username |
| `{{index}}` | Worker index (0, 1, 2, ...) |

### Behavior

- Commands run in `/tmp/tango-custom/` on the remote (created automatically)
- Custom-cmds run sequentially per worker, in parallel across workers
- First failure stops remaining commands and skips post-cmds for that worker
- Sync downloads to: `<sync-dest>/<worker_name>-<ip>/<remote_path>`

## Flags Reference

| Flag | Short | Description |
|------|-------|-------------|
| `--flow` | `-f` | Flow workflow name |
| `--module` | `-m` | Module workflow name |
| `--target` | `-t` | Single target |
| `--target-file` | `-T` | File containing targets |
| `--provider` | `-p` | Cloud provider |
| `--instances` | `-n` | Number of instances |
| `--timeout` | | Scan timeout (e.g., `2h`, `30m`) |
| `--auto-destroy` | | Destroy infrastructure after completion |
| `--reuse` | | Auto-discover existing infrastructure |
| `--reuse-with` | | Reuse specific instances by public IP or name (comma-separated) |
| `--sync-back` | | Download workflow results (workflow mode) |
| `--verbose-setup` | | Show full setup command output |
| `--ansible` | | Use Ansible playbook for setup |
| `--chunk-size` | | Targets per worker chunk |
| `--chunk-count` | | Split targets into N chunks |
| `--custom-cmd` | | Custom command (repeatable) |
| `--custom-post-cmd` | | Post-command (repeatable) |
| `--sync-path` | | Remote path to download (repeatable) |
| `--sync-dest` | | Local sync directory (default: `./tango-sync-back`) |

## Cost Reference

| Provider | Instance | vCPU | RAM | Hourly |
|----------|----------|------|-----|--------|
| Hetzner | cx23 | 2 | 4 GB | ~$0.005 |
| Linode | g6-standard-2 | 2 | 4 GB | $0.015 |
| DigitalOcean | s-2vcpu-4gb | 2 | 4 GB | $0.02232 |
| AWS | t3.medium | 2 | 4 GB | $0.0416 |
| GCP | n1-standard-2 | 2 | 7.5 GB | $0.095 |
| Azure | Standard_B2s | 2 | 4 GB | $0.042 |
