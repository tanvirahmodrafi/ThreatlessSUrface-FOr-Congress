//go:build cloud

package handlers

import (
	"context"
	"fmt"
	"sync"
	"time"

	"github.com/ThreatlessHQ/tango/v5/internal/cloud"
	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/core"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/ThreatlessHQ/tango/v5/internal/logger"
	"github.com/ThreatlessHQ/tango/v5/internal/parser"
	"github.com/ThreatlessHQ/tango/v5/internal/runner"
	"go.uber.org/zap"
)

func handleCloudRunMode(
	cfg *config.Config,
	cfgCopy *config.Config,
	req *CreateRunRequest,
	workflow *core.Workflow,
	loader *parser.Loader,
	targets []string,
	params map[string]string,
	isFlow bool,
	jobID string,
	priority string,
	runMode string,
) (runIDs []string, infraID string, err error) {
	cloudCfg, err := cloud.LoadCloudConfig(cfg.Cloud.CloudSettings)
	if err != nil {
		return nil, "", fmt.Errorf("failed to load cloud configuration: %w", err)
	}
	cloud.ResolveTemplatePaths(cloudCfg, cfg.BaseFolder)

	providerName := req.CloudProvider
	if providerName == "" {
		providerName = cloudCfg.Defaults.Provider
	}
	if providerName == "" {
		return nil, "", fmt.Errorf("no cloud provider specified and no default provider configured")
	}

	provider, err := cloud.CreateProvider(cloudCfg, cloud.ProviderType(providerName))
	if err != nil {
		return nil, "", fmt.Errorf("failed to create cloud provider %q: %w", providerName, err)
	}

	if err := provider.Validate(context.Background()); err != nil {
		return nil, "", fmt.Errorf("cloud provider validation failed: %w", err)
	}

	for _, target := range targets {
		targetParams := make(map[string]string)
		for k, v := range params {
			targetParams[k] = v
		}
		targetParams["target"] = target

		ctx := context.Background()
		run, _ := createRunRecord(ctx, cfgCopy, workflow, loader, target, targetParams, "api", jobID, priority, runMode, "")
		if run != nil {
			runIDs = append(runIDs, run.RunUUID)
		}
	}

	instanceCount := req.CloudInstances
	if instanceCount <= 0 {
		instanceCount = 1
	}

	createOpts := &cloud.CreateOptions{
		Mode:          cloud.ModeVM,
		InstanceCount: instanceCount,
		InstanceType:  req.CloudInstanceType,
		UseSpot:       req.CloudUseSpot,
		Tags:          map[string]string{"job_id": jobID, "source": "api"},
		Timeout:       10 * time.Minute,
	}

	if req.CloudRegion != "" {
		createOpts.Tags["region_override"] = req.CloudRegion
	}

	go func(runUUIDs []string, autoDestroy bool, reuseInfraID string) {
		ctx := context.Background()
		lgr := logger.Get()

		var infra *cloud.Infrastructure
		var provisionErr error

		if reuseInfraID != "" {
			infra, provisionErr = cloud.LoadInfrastructureState(reuseInfraID, cloudCfg.State.Path)
			if provisionErr != nil {
				lgr.Error("Failed to load existing infrastructure", zap.String("infra_id", reuseInfraID), zap.Error(provisionErr))
				for _, id := range runUUIDs {
					_ = database.UpdateRunStatus(ctx, id, "failed", fmt.Sprintf("failed to load infrastructure %s: %v", reuseInfraID, provisionErr))
				}
				return
			}
		} else {
			lm := cloud.NewLifecycleManager(cloudCfg, provider, nil)
			infra, provisionErr = lm.CreateAndRun(ctx, createOpts)
			if provisionErr != nil {
				lgr.Error("Failed to provision cloud infrastructure", zap.Error(provisionErr))
				for _, id := range runUUIDs {
					_ = database.UpdateRunStatus(ctx, id, "failed", fmt.Sprintf("cloud provisioning failed: %v", provisionErr))
				}
				return
			}
		}

		lgr.Info("Cloud infrastructure ready", zap.String("infra_id", infra.ID), zap.Int("resources", len(infra.Resources)))

		kind := "module"
		if isFlow {
			kind = "flow"
		}

		var wg sync.WaitGroup
		for i, target := range targets {
			resource := infra.Resources[i%len(infra.Resources)]
			if resource.PublicIP == "" {
				continue
			}

			runUUID := ""
			if i < len(runUUIDs) {
				runUUID = runUUIDs[i]
			}

			wg.Add(1)
			go func(target, ip, runID, wfName, wfKind string) {
				defer wg.Done()
				execCtx := context.Background()

				flag := "m"
				if wfKind == "flow" {
					flag = "f"
				}
				remoteCmd := fmt.Sprintf("tango run -%s %s -t %s", flag, wfName, target)

				sshRunnerCfg := &core.RunnerConfig{
					Host:     ip,
					User:     cloudCfg.SSH.User,
					KeyFile:  cloudCfg.SSH.PrivateKeyPath,
					Password: cloudCfg.SSH.Password,
					Port:     22,
				}

				sshRunner, sshErr := runner.NewSSHRunner(sshRunnerCfg, "")
				if sshErr != nil {
					lgr.Error("Failed to create SSH runner", zap.String("ip", ip), zap.Error(sshErr))
					if runID != "" {
						_ = database.UpdateRunStatus(execCtx, runID, "failed", fmt.Sprintf("SSH runner creation failed: %v", sshErr))
					}
					return
				}

				if setupErr := sshRunner.Setup(execCtx); setupErr != nil {
					lgr.Error("Failed to setup SSH connection", zap.String("ip", ip), zap.Error(setupErr))
					if runID != "" {
						_ = database.UpdateRunStatus(execCtx, runID, "failed", fmt.Sprintf("SSH connection failed: %v", setupErr))
					}
					return
				}
				defer func() { _ = sshRunner.Cleanup(execCtx) }()

				result, execErr := sshRunner.Execute(execCtx, remoteCmd)
				if runID != "" {
					if execErr != nil || (result != nil && result.ExitCode != 0) {
						errMsg := ""
						if execErr != nil {
							errMsg = execErr.Error()
						} else if result != nil {
							errMsg = fmt.Sprintf("remote command exited with code %d", result.ExitCode)
						}
						_ = database.UpdateRunStatus(execCtx, runID, "failed", errMsg)
					} else {
						_ = database.UpdateRunStatus(execCtx, runID, "completed", "")
					}
				}
			}(target, resource.PublicIP, runUUID, workflow.Name, kind)
		}

		wg.Wait()

		if autoDestroy && infra != nil {
			lm := cloud.NewLifecycleManager(cloudCfg, provider, nil)
			if destroyErr := lm.Destroy(ctx, infra); destroyErr != nil {
				lgr.Warn("Failed to auto-destroy cloud infrastructure", zap.String("infra_id", infra.ID), zap.Error(destroyErr))
			}
		}
	}(runIDs, req.CloudAutoDestroy, req.CloudReuseInfra)

	if req.CloudReuseInfra != "" {
		infraID = req.CloudReuseInfra
	} else {
		infraID = jobID
	}

	return runIDs, infraID, nil
}
