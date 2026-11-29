# Cloud Cheatsheet

## First-Time Setup

```bash
# 0. Enable cloud feature
tango config set cloud.enabled true

# 1. Credentials (pick one provider)
tango cloud config set providers.aws.access_key_id <key>
tango cloud config set providers.aws.secret_access_key <secret>
tango cloud config set providers.aws.region ap-southeast-1
tango cloud config set defaults.provider aws

# 2. SSH
tango cloud config set ssh.private_key_path ~/.ssh/id_rsa
tango cloud config set ssh.public_key_path ~/.ssh/id_rsa.pub

# 3. Clean the setup scripts first, then add worker setup
tango cloud config set setup.commands.clear ""
tango cloud config set setup.commands.add "curl -fsSL https://www.tango.org/install.sh | bash"
tango cloud config set setup.commands.add "tango install base --preset"

# 4. Cost limits (recommended)
tango cloud config set limits.max_hourly_spend 1.00
tango cloud config set limits.max_total_spend 10.00
```

## Workflow Mode

```bash
tango cloud run -f fast -t example.com                          # Single target
tango cloud run -f fast -T targets.txt --instances 5            # Distributed
tango cloud run -f fast -t example.com --sync-back              # Sync results
tango cloud run -f fast -t example.com --auto-destroy           # Auto cleanup
tango cloud run -f fast -t example.com --sync-back --auto-destroy  # Full lifecycle
tango cloud run -f fast -t example.com --reuse                  # Reuse infra
tango cloud run -m tango-enum-subdomain -t example.com --timeout 30m  # Module + timeout
```

## Custom Command Mode

```bash
# Run anything on cloud instances
tango cloud run --custom-cmd "nmap -sV {{Target}}" -t example.com

# Pipeline: multiple commands, sync results
tango cloud run \
  --custom-cmd "subfinder -d {{Target}} -o /tmp/tango-custom/subs.txt" \
  --custom-cmd "cat /tmp/tango-custom/subs.txt | httpx -o /tmp/tango-custom/live.txt" \
  --custom-post-cmd "wc -l /tmp/tango-custom/live.txt" \
  --sync-path "/tmp/tango-custom/" \
  -t example.com --auto-destroy

# Distribute targets, sync to custom dir
tango cloud run \
  --custom-cmd "cat {{Target}} | nuclei -o /tmp/tango-custom/nuclei.txt" \
  --sync-path "/tmp/tango-custom/nuclei.txt" \
  --sync-dest "./nuclei-results" \
  -T targets.txt --instances 5
```

### Variables: `{{Target}}` `{{public_ip}}` `{{private_ip}}` `{{worker_name}}` `{{worker_id}}` `{{infra_id}}` `{{provider}}` `{{ssh_user}}` `{{index}}`

### Rules
- Commands run in `/tmp/tango-custom/` on remote
- Sequential per worker, parallel across workers
- First failure skips remaining cmds + post-cmds
- Sync destination: `<sync-dest>/<worker_name>-<ip>/<path>`

## Infrastructure

```bash
tango cloud create --provider aws -n 3     # Create
tango cloud list                           # List
tango cloud destroy <id>                   # Destroy one
tango cloud destroy all --force            # Destroy all
tango cloud setup 1.2.3.4 5.6.7.8          # Setup existing
```

## Config

```bash
tango cloud config list                    # View
tango cloud config set <key> <value>       # Set
tango cloud config set <key>.add <value>   # Append to list
tango cloud config clean                   # Reset
```

## Provider Quick Config

**AWS:**
```bash
tango cloud config set providers.aws.access_key_id ${AWS_ACCESS_KEY_ID}
tango cloud config set providers.aws.secret_access_key ${AWS_SECRET_ACCESS_KEY}
tango cloud config set providers.aws.region ap-southeast-1
tango cloud config set providers.aws.instance_type t3.medium
tango cloud config set providers.aws.use_spot true          # 70% cheaper
```

**Hetzner:**
```bash
tango cloud config set providers.hetzner.token ${HETZNER_API_TOKEN}
tango cloud config set providers.hetzner.location fsn1
tango cloud config set providers.hetzner.server_type cx23
```

**DigitalOcean:**
```bash
tango cloud config set providers.digitalocean.token ${DO_TOKEN}
tango cloud config set providers.digitalocean.region sgp1
tango cloud config set providers.digitalocean.size s-2vcpu-4gb
```

**GCP:**
```bash
tango cloud config set providers.gcp.project_id ${GCP_PROJECT}
tango cloud config set providers.gcp.credentials_file /path/to/sa-key.json
tango cloud config set providers.gcp.region us-central1
tango cloud config set providers.gcp.zone us-central1-a
tango cloud config set providers.gcp.machine_type n1-standard-2
```

**Linode:**
```bash
tango cloud config set providers.linode.token ${LINODE_TOKEN}
tango cloud config set providers.linode.region ap-south
tango cloud config set providers.linode.type g6-standard-2
```

**Azure:**
```bash
tango cloud config set providers.azure.subscription_id ${AZURE_SUB_ID}
tango cloud config set providers.azure.tenant_id ${AZURE_TENANT_ID}
tango cloud config set providers.azure.client_id ${AZURE_CLIENT_ID}
tango cloud config set providers.azure.client_secret ${AZURE_CLIENT_SECRET}
tango cloud config set providers.azure.location southeastasia
tango cloud config set providers.azure.vm_size Standard_B2s
```

## Cost Reference

| Provider | Instance | vCPU | RAM | $/hr |
|----------|----------|------|-----|------|
| Hetzner | cx23 | 2 | 4 GB | 0.005 |
| Linode | g6-standard-2 | 2 | 4 GB | 0.015 |
| DigitalOcean | s-2vcpu-4gb | 2 | 4 GB | 0.022 |
| AWS | t3.medium | 2 | 4 GB | 0.042 |
| Azure | Standard_B2s | 2 | 4 GB | 0.042 |
| GCP | n1-standard-2 | 2 | 7.5 GB | 0.095 |

5 x Hetzner cx23 x 2 hours = **$0.05** | 5 x DO s-2vcpu-4gb x 2 hours = **$0.22**

## Troubleshooting

```bash
tango cloud run -f fast -t example.com --verbose-setup   # See setup output
tango cloud run -f fast -t example.com --debug            # Full debug logs
tango cloud list                                          # Check for orphans
tango cloud destroy all --force                           # Emergency cleanup
```
