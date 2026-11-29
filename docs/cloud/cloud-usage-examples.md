# Cloud Usage Examples

Practical examples for running distributed security scans and custom commands on cloud infrastructure.

## Getting Started

### First Scan in 5 Minutes

```bash
# Step 0: Enable cloud feature
tango config set cloud.enabled true

# Step 1: Configure AWS credentials
tango cloud config set providers.aws.access_key_id ${AWS_ACCESS_KEY_ID}
tango cloud config set providers.aws.secret_access_key ${AWS_SECRET_ACCESS_KEY}
tango cloud config set providers.aws.region ap-southeast-1
tango cloud config set defaults.provider aws

# Step 2: SSH keys
tango cloud config set ssh.private_key_path ~/.ssh/id_rsa
tango cloud config set ssh.public_key_path ~/.ssh/id_rsa.pub

# Step 3: Clean the setup scripts first, then add setup commands for workers
tango cloud config set setup.commands.clear ""
tango cloud config set setup.commands.add "curl -fsSL https://www.tango.org/install.sh | bash"
tango cloud config set setup.commands.add "tango install base --preset"

# Step 4: Run your first scan
tango cloud run -f fast -t example.com --auto-destroy
```

This provisions 1 AWS instance, installs tango + tools, runs the `fast` flow against `example.com`, streams output to your terminal, and destroys the instance when done.

### Verify Configuration

```bash
# View all settings
tango cloud config list

# View with secrets visible
tango cloud config list --show-secrets
```

## Workflow Mode Examples

### Single Target

```bash
# Run a flow
tango cloud run -f fast -t example.com

# Run a specific module
tango cloud run -m tango-enum-subdomain -t example.com

# With timeout
tango cloud run -f general -t example.com --timeout 2h

# With specific provider
tango cloud run -f fast -t example.com --provider digitalocean
```

### Multiple Targets

```bash
# Distribute targets across 5 workers
tango cloud run -f fast -T targets.txt --instances 5

# 10 targets per worker (auto-calculates worker count)
tango cloud run -f fast -T targets.txt --instances 10 --chunk-size 10

# Split into exactly 3 chunks
tango cloud run -f fast -T targets.txt --instances 5 --chunk-count 3
```

### Full Lifecycle

```bash
# Provision, scan, sync results back, then destroy
tango cloud run -f fast -t example.com --sync-back --auto-destroy

# Same with multiple targets
tango cloud run -f fast -T targets.txt --instances 3 --sync-back --auto-destroy
```

### Reusing Infrastructure

```bash
# First run: provision and scan
tango cloud run -f fast -t target1.com

# Second run: reuse same instances for a different target
tango cloud run -f fast -t target2.com --reuse

# Reuse specific machines by IP
tango cloud run -f fast -t target3.com --reuse-with "1.2.3.4,5.6.7.8"

# When done, destroy manually
tango cloud destroy <infra-id>
```

## Custom Command Examples

### Basic Usage

```bash
# Run a single command
tango cloud run --custom-cmd "nmap -sV {{Target}}" -t example.com

# Run on existing infrastructure
tango cloud run --custom-cmd "whoami && id" -t example.com --reuse
```

### Recon Pipeline

```bash
# Subdomain enumeration → HTTP probing → screenshot
tango cloud run \
  --custom-cmd "subfinder -d {{Target}} -o /tmp/tango-custom/subs.txt" \
  --custom-cmd "cat /tmp/tango-custom/subs.txt | httpx -o /tmp/tango-custom/live.txt" \
  --custom-cmd "cat /tmp/tango-custom/live.txt | gowitness scan -o /tmp/tango-custom/screenshots" \
  --sync-path "/tmp/tango-custom/" \
  -t example.com --auto-destroy
```

### Vulnerability Scanning

```bash
# Nuclei scan with custom templates
tango cloud run \
  --custom-cmd "nuclei -u {{Target}} -t cves/ -o /tmp/tango-custom/cves.txt" \
  --custom-cmd "nuclei -u {{Target}} -t exposures/ -o /tmp/tango-custom/exposures.txt" \
  --custom-post-cmd "cat /tmp/tango-custom/cves.txt /tmp/tango-custom/exposures.txt | sort -u > /tmp/tango-custom/all-findings.txt" \
  --sync-path "/tmp/tango-custom/all-findings.txt" \
  -t example.com
```

### Port Scanning at Scale

```bash
# Distribute an IP list across 10 workers for masscan + nmap
tango cloud run \
  --custom-cmd "cat {{Target}} | while read ip; do masscan \$ip -p1-65535 --rate 1000 -oG /tmp/tango-custom/masscan-\$(echo \$ip | tr '.' '-').txt; done" \
  --custom-post-cmd "cat /tmp/tango-custom/masscan-*.txt > /tmp/tango-custom/all-ports.txt" \
  --sync-path "/tmp/tango-custom/" \
  -T ip-list.txt --instances 10 --auto-destroy
```

### SAST Scanning

```bash
# Clone a repo and run semgrep
tango cloud run \
  --custom-cmd "git clone https://github.com/org/repo.git /tmp/tango-custom/repo" \
  --custom-cmd "semgrep --config auto /tmp/tango-custom/repo --sarif -o /tmp/tango-custom/semgrep.sarif" \
  --sync-path "/tmp/tango-custom/semgrep.sarif" \
  -t org/repo --auto-destroy
```

### Custom Sync Destination

```bash
# Download to a specific local directory
tango cloud run \
  --custom-cmd "nmap -sV {{Target}} -oA /tmp/tango-custom/nmap" \
  --sync-path "/tmp/tango-custom/" \
  --sync-dest "./nmap-results" \
  -t example.com

# Results land in: ./nmap-results/<worker-name>-<ip>/tmp/tango-custom/nmap.*
```

### Using Worker Variables

```bash
# Log worker info alongside scan results
tango cloud run \
  --custom-cmd "echo 'Worker {{worker_name}} ({{public_ip}}) scanning {{Target}}' > /tmp/tango-custom/info.txt" \
  --custom-cmd "nmap -sV {{Target}} -oA /tmp/tango-custom/nmap" \
  --sync-path "/tmp/tango-custom/" \
  -t example.com
```

## Real-World Scenarios

### Bug Bounty: Enumerate Multiple Programs

```bash
# targets.txt contains: hackerone.com, bugcrowd.com, intigriti.com, ...
tango cloud run \
  -f general -T targets.txt --instances 5 \
  --sync-back --auto-destroy --provider digitalocean
```

### Scan a Large IP Range

```bash
# ip-ranges.txt contains CIDR ranges, one per line
tango cloud run \
  --custom-cmd "cat {{Target}} | nmap -iL - -sV -oA /tmp/tango-custom/scan" \
  --sync-path "/tmp/tango-custom/" \
  -T ip-ranges.txt --instances 10 --auto-destroy
```

### Persistent Campaign

```bash
# Create infrastructure once
tango cloud create --provider aws -n 3

# Run multiple scans over time
tango cloud run -f fast -t target1.com --reuse
tango cloud run -f fast -t target2.com --reuse
tango cloud run --custom-cmd "nuclei -u target3.com -o /tmp/tango-custom/nuclei.txt" \
  --sync-path "/tmp/tango-custom/" -t target3.com --reuse

# Destroy when the campaign is over
tango cloud destroy all --force
```

### Multi-Provider Strategy

```bash
# Use Hetzner for cheap bulk scanning
tango cloud run -f fast -T targets.txt --instances 10 --provider hetzner

# Use AWS for targets requiring specific geo-location
tango cloud run -f fast -t us-target.com --provider aws
```

## Provider Configuration Examples

### AWS

```bash
tango cloud config set providers.aws.access_key_id ${AWS_ACCESS_KEY_ID}
tango cloud config set providers.aws.secret_access_key ${AWS_SECRET_ACCESS_KEY}
tango cloud config set providers.aws.region ap-southeast-1
tango cloud config set providers.aws.instance_type t3.medium
tango cloud config set providers.aws.use_spot true
tango cloud config set defaults.provider aws
```

See [AWS Provider Guide](./cloud-provider-aws.md) for detailed setup and examples.

### Hetzner

```bash
tango cloud config set providers.hetzner.token ${HETZNER_API_TOKEN}
tango cloud config set providers.hetzner.location fsn1
tango cloud config set providers.hetzner.server_type cx23
tango cloud config set defaults.provider hetzner
```

See [Hetzner Provider Guide](./cloud-provider-hetzner.md) for detailed setup and examples.

### DigitalOcean

```bash
tango cloud config set providers.digitalocean.token ${DO_TOKEN}
tango cloud config set providers.digitalocean.region sgp1
tango cloud config set providers.digitalocean.size s-2vcpu-4gb
tango cloud config set defaults.provider digitalocean
```

### GCP

```bash
tango cloud config set providers.gcp.project_id ${GCP_PROJECT}
tango cloud config set providers.gcp.credentials_file /path/to/sa-key.json
tango cloud config set providers.gcp.region us-central1
tango cloud config set providers.gcp.zone us-central1-a
tango cloud config set providers.gcp.machine_type n1-standard-2
tango cloud config set providers.gcp.use_preemptible true
tango cloud config set defaults.provider gcp
```

### Linode

```bash
tango cloud config set providers.linode.token ${LINODE_TOKEN}
tango cloud config set providers.linode.region ap-south
tango cloud config set providers.linode.type g6-standard-2
tango cloud config set defaults.provider linode
```

### Azure

```bash
tango cloud config set providers.azure.subscription_id ${AZURE_SUB_ID}
tango cloud config set providers.azure.tenant_id ${AZURE_TENANT_ID}
tango cloud config set providers.azure.client_id ${AZURE_CLIENT_ID}
tango cloud config set providers.azure.client_secret ${AZURE_CLIENT_SECRET}
tango cloud config set providers.azure.location southeastasia
tango cloud config set providers.azure.vm_size Standard_B2s
tango cloud config set defaults.provider azure
```

## Advanced Topics

### Custom Snapshots

Pre-install tools on a VM, snapshot it, then use the snapshot for faster boot:

```bash
# 1. Create and set up a VM manually via your provider's console
# 2. Install tango + all tools
# 3. Create a snapshot/image in the provider console
# 4. Configure tango to use it

# AWS
tango cloud config set providers.aws.ami ami-0123456789abcdef0

# DigitalOcean
tango cloud config set providers.digitalocean.snapshot_id 12345678

# Hetzner
tango cloud config set providers.hetzner.image 12345678
```

Boot time drops from ~5 minutes to ~30 seconds.

### Custom Worker Setup

```bash
# Add setup commands (run in order on each worker)
tango cloud config set setup.commands.add "apt-get update && apt-get install -y nmap masscan"
tango cloud config set setup.commands.add "go install github.com/projectdiscovery/nuclei/v3/cmd/nuclei@latest"

# Add post-setup commands (with per-worker variable expansion)
tango cloud config set setup.post_commands.add "echo '{{worker_name}} at {{public_ip}}' >> /tmp/workers.txt"
```

### Ansible Setup

```bash
tango cloud config set setup.ansible.enabled true
tango cloud config set setup.ansible.playbook_path /path/to/setup.yaml
tango cloud run -f fast -t example.com --ansible
```

### Environment Variable Expansion

All config values support `${ENV_VAR}` syntax:

```bash
tango cloud config set providers.aws.access_key_id '${AWS_ACCESS_KEY_ID}'
tango cloud config set providers.aws.secret_access_key '${AWS_SECRET_ACCESS_KEY}'
```

Values are expanded at runtime from your shell environment.

## Troubleshooting

### Workers not connecting
```bash
tango cloud run -f fast -t example.com --verbose-setup  # See SSH output
tango cloud run -f fast -t example.com --debug          # Full debug logs
```

### Orphaned infrastructure
```bash
tango cloud list                    # Check what's running
tango cloud destroy all --force     # Emergency cleanup
```

### Cost limit exceeded
```bash
tango cloud config set limits.max_hourly_spend 5.00   # Increase limit
```

### Custom command failed
- Check if the tool is installed in your setup commands
- Use `--verbose-setup` to verify setup completed
- Test with a simple command first: `--custom-cmd "which nmap"`
