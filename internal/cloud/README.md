# Cloud Infrastructure Feature - Implementation Summary

## Overview

This implementation provides the foundation for automated cloud infrastructure provisioning using Pulumi's Go SDK, enabling users to spin up ephemeral worker nodes across multiple cloud providers for distributed scanning.

## What Was Implemented

### ✅ Phase 1: Foundation (COMPLETED)

#### 1. Package Structure
Created `/internal/cloud/` with the following files:
- `config.go` - Cloud config loading, validation, and environment variable resolution
- `provider.go` - Provider interface and type definitions
- `pulumi.go` - Pulumi Automation API wrapper
- `pulumi_writer.go` - Colorized writer for Pulumi progress output
- `lifecycle.go` - Orchestration logic (cost validation → create → save state → wait for workers; destroy)
- `cost.go` - Cost tracking and limit enforcement
- `state.go` - Infrastructure state persistence (JSON format)
- `worker.go` - Worker registration waiting and filtering
- `registry.go` - Provider factory and registration
- `cloudinit.go` - Cloud-init user data script generation
- `ssh.go` - SSH/SFTP client used for worker setup, command streaming, and file transfer
- `digitalocean.go` - DigitalOcean provider implementation
- `aws.go` - AWS EC2 provider implementation
- `gcp.go` - GCP Compute Engine provider implementation
- `linode.go` - Linode provider implementation
- `azure.go` - Azure provider implementation
- `hetzner.go` - Hetzner Cloud provider implementation

#### 2. Configuration System
- **Extended `/internal/config/config.go`**:
  - Added `CloudConfig` struct to main `Config`
  - Added cloud section to embedded YAML template

- **Created `/internal/config/cloud_config.go`**:
  - `CloudConfigs` struct matching YAML schema
  - Provider configs (AWS, GCP, DigitalOcean, Linode, Azure, Hetzner)
  - Defaults, Limits, State, SSH, Setup sections
  - `DefaultCloudConfigs()` factory function

- **Environment Variable Resolution**:
  - Supports `${VAR_NAME}` syntax in config values
  - Automatically expands on load

#### 3. CLI Commands
Created `/pkg/cli/cloud.go` with full command tree:
```
tango cloud
├── config
│   ├── set [<key> <value>]   # Update cloud-settings.yaml (--from-file for batch/stdin)
│   ├── list [filter]         # Display current config (aliases: ls, show; --show-secrets)
│   └── clean                 # Reset config and state to the preset (--force)
├── create                     # Provision infrastructure and set up workers
├── list                       # List active resources (alias: ls)
├── destroy [id|all]          # Teardown infrastructure ('all' requires --force)
├── run                        # Provision or reuse + run workflow/custom commands (+ optional sync and destroy)
└── setup <ip> [ip...]        # Run setup commands on existing machines (no provisioning)
```

**Flags** (`create`):
- `--provider`, `-p` - Override default provider
- `--mode`, `-m` - vm or serverless (only vm is implemented)
- `--instances`, `-n` - Number of instances
- `--force`, `-f` - Force recreation of existing infrastructure
- `--skip-setup` - Skip worker setup after provisioning
- `--verbose-setup` - Show full setup output
- `--ansible` - Use ansible playbook for setup

**Flags** (`run`): `--flow/-f`, `--module/-m`, `--target/-t`, `--target-file/-T`, `--provider/-p`, `--instances/-n`, `--timeout`, `--auto-destroy`, `--reuse`, `--reuse-with`, `--verbose-setup`, `--ansible`, `--chunk-size`, `--chunk-count`, `--sync-back`, `--custom-cmd`, `--custom-post-cmd`, `--sync-path`, `--sync-dest`

**Registered** in `/pkg/cli/root.go` (`rootCmd.AddCommand(cloudCmd)`)

**REST API**: handlers in `/pkg/server/handlers/cloud.go`, routes under `/tango/api/cloud/` (`providers`, `providers/:name/validate`, `instances`, `instances/:id`, `instances/:id/status`, `estimate`)

#### 4. Dependencies
Added to `go.mod`:
- `github.com/pulumi/pulumi/sdk/v3` (v3.220.0)
- `github.com/pulumi/pulumi-digitalocean/sdk/v4` (v4.57.0)
- `github.com/pulumi/pulumi-aws/sdk/v6` (v6.83.2)
- `github.com/pulumi/pulumi-gcp/sdk/v8` (v8.41.1)
- `github.com/pulumi/pulumi-linode/sdk/v4` (v4.39.0)
- `github.com/pulumi/pulumi-hcloud/sdk` (v1.32.1)
- `github.com/pulumi/pulumi-azure-native-sdk/{compute,network,resources}/v2` (v2.92.0)
- `github.com/digitalocean/godo` (v1.175.0)
- `github.com/hetznercloud/hcloud-go/v2` (v2.37.0)
- `github.com/linode/linodego` (v1.67.0)

#### 5. Core Abstractions

**Provider Interface**:
```go
type Provider interface {
    Validate(ctx) error
    EstimateCost(mode, count) (*CostEstimate, error)
    CreateInfrastructure(ctx, opts) (*Infrastructure, error)
    DestroyInfrastructure(ctx, infra) error
    GetStatus(ctx, infra) (*InfraStatus, error)
    Type() ProviderType
}
```

**Key Types**:
- `ProviderType`: aws, gcp, digitalocean, linode, azure, hetzner
- `ExecutionMode`: vm, serverless (constant defined; every provider currently rejects anything but vm)
- `Infrastructure`: Resources, Pulumi stack ID, metadata
- `Resource`: VM/function details, IPs, worker ID, status
- `CostEstimate`: Hourly/daily rates, breakdown, notes

**LifecycleManager**:
- Cost validation before provisioning
- Worker registration waiting (polls every 5s; only when a distributed client is passed -- the CLI passes none and sets workers up over SSH instead)
- Cleanup on failure (configurable)

**CostTracker**:
- Real-time cost calculation based on elapsed time
- Limit enforcement (`CheckLimits` covers max_total_spend; max_hourly_spend is checked before provisioning by `LifecycleManager.validateCostLimits`)
- Summary formatting for display

**State Management**:
- JSON persistence in `{{base_folder}}/cloud-state/infrastructure/`
- `SaveInfrastructureState()` / `LoadInfrastructureState()`
- `ListInfrastructures()` for `cloud list` command
- Recovery from interruptions

**Worker Integration**:
- `WaitForWorkers()` polls `distributed.Client.GetAllWorkers()`
- Filters by `wtango-` or `cloud-` prefix
- Timeout handling (default 5min)
- Status callback support

#### 6. DigitalOcean Provider
- **Provider struct**: Token, region, size, snapshot, SSH keys, godo client
- **Validation**: Tests API access via account info
- **Cost estimation**: Pricing map for common droplet sizes
- **Cloud-init script**: Installs tango, sets up SSH, joins as worker
- **Pulumi integration**: `createDropletProgram()` creates (or reuses) the SSH key, a firewall, and the droplets, exporting each worker's IP and ID

#### 7. Other Providers
AWS (`aws.go`), GCP (`gcp.go`), Linode (`linode.go`), Azure (`azure.go`) and Hetzner (`hetzner.go`) implement the same `Provider` interface and are wired into `CreateProvider()` in `registry.go`.

## What's NOT Yet Implemented

### ⏳ Phase 2: Completion Tasks

> **Status update:** several items from the original Phase 2 list have since been implemented. DigitalOcean droplet creation (item 1) and the additional providers (item 5, plus Hetzner) are done. Result collection (item 2) is done differently from the plan: `cloud run --sync-back` exports the workspace on the worker with `tango snapshot export`, downloads it over SFTP and imports it locally, and `--sync-path` downloads arbitrary files. `cloud run` (item 3) provisions or reuses VMs and runs the workflow over SSH rather than through `distributed.Master`; `LifecycleManager.MonitorCost()` exists but is not called by the CLI. Tests (item 7) live in `test/integration/cloud_integration_test.go`, `test/e2e/cloud_test.go` and `test/e2e/cloud_setup_test.go`; user docs (item 8) live in `docs/cloud/`. The `cloud build` command (item 6) still does not exist.

1. **DigitalOcean Droplet Creation** (done)
   - Complete `createDropletProgram()` with actual Pulumi resources
   - SSH key creation/upload
   - Firewall rules
   - Output extraction (IPs, droplet IDs)
   - Status monitoring

2. **Result Collection** (done via `--sync-back` / `--sync-path`)
   - SSH rsync integration from `internal/runner`
   - Workspace aggregation on master
   - Optional database import via `db_import_*` functions

3. **Cloud Run Workflow** (implemented over SSH)
   - Full lifecycle: create → wait → submit tasks → monitor → collect → destroy
   - Distributed task submission via `distributed.Master`
   - Progress UI via `terminal.Printer`
   - Cost monitoring ticker

4. **Error Handling**
   - Robust retry logic
   - Partial failure handling
   - Resource leak prevention
   - Better error messages

5. **Additional Providers** (done)
   - AWS EC2 implementation
   - GCP Compute Engine implementation
   - Linode implementation
   - Azure implementation

6. **Image Building**
   - `cloud build` command to create provider images/snapshots
   - Packer integration or provider-native tools
   - Pre-baked tango images for faster boot

7. **Testing** (integration and E2E tests exist)
   - Unit tests for config, cost, state
   - Integration tests (requires cloud credentials)
   - End-to-end test script
   - Cost limit validation tests

8. **Documentation** (see `docs/cloud/`)
   - Usage examples in CLAUDE.md
   - API documentation
   - Troubleshooting guide

## Testing the Current Implementation

### Build Test
```bash
make fmt && make build
# ✅ Compiles successfully (152MB binary)
```

### CLI Test
```bash
./bin/tango cloud --help
# ✅ Shows cloud command help

./bin/tango cloud config --help
# ✅ Shows config subcommands

./bin/tango cloud create --help
# ✅ Shows create flags
```

### Config Test
```bash
# Set a config value
tango cloud config set defaults.provider digitalocean
tango cloud config set providers.digitalocean.token ${DIGITALOCEAN_TOKEN}

# Show current config
tango cloud config show
```

## Architecture Decisions

1. **Local Pulumi State**: No Pulumi Cloud account required, state stored in `{{base_folder}}/cloud-state/`
2. **Provider in Same Package**: Moved from `cloud/providers/` to `cloud/` to avoid import cycles
3. **Worker Auto-Registration**: Leverages existing `distributed.Worker` system, no custom registration needed
4. **State Persistence**: JSON format for easy inspection and debugging
5. **Cost Tracking**: Proactive limits prevent accidental overspending
6. **Cleanup**: `cloud run --auto-destroy` tears infrastructure down after a run; there are no signal handlers, so an interrupted run leaves infrastructure in place (remove it with `tango cloud destroy`)

## Next Steps for Full Implementation

> **Note:** this is the original Phase 1 plan, kept for history. Priorities 1-3 are implemented (see the status update above).

### Priority 1: Complete DigitalOcean Provider
1. Implement full Pulumi program in `createDropletProgram()`
2. Add SSH key management
3. Extract outputs (IPs, IDs) from Pulumi stack
4. Test single-instance creation end-to-end

### Priority 2: Implement Cloud Run Workflow
1. Add distributed task submission logic
2. Integrate cost monitoring ticker
3. Add confirmation prompts
4. Test full lifecycle with simple workflow

### Priority 3: Result Collection
1. Integrate SSH runner's `CopyFromRemote()`
2. Aggregate results to master workspace
3. Optional: Auto-import to master database

### Priority 4: Error Handling & Polish
1. Add retry logic for API failures
2. Better error messages
3. Progress indicators
4. Confirmation prompts

## Files Modified

### Created
- `/internal/cloud/*.go` (originally 9 files; 17 today)
- `/internal/config/cloud_config.go`
- `/pkg/cli/cloud.go`
- `/internal/cloud/README.md` (this file)

### Modified
- `/internal/config/config.go` (added CloudConfig struct + YAML template)
- `/pkg/cli/root.go` (registered cloudCmd)
- `go.mod` (added Pulumi + provider SDK dependencies)

## Summary

The cloud infrastructure feature foundation is **complete and compiles successfully**. The architecture is sound, the CLI is functional, and the abstractions are clean. The work originally listed as remaining here (the DigitalOcean Pulumi program, `cloud run` orchestration, result collection via SSH) has since been implemented; see the status update under "What's NOT Yet Implemented" for what is still open.

The implementation follows Tango patterns (Cobra CLI, YAML config, terminal printer) and integrates seamlessly with the existing distributed system.
