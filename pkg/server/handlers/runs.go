package handlers

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"math/rand"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/core"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/ThreatlessHQ/tango/v5/internal/distributed"
	"github.com/ThreatlessHQ/tango/v5/internal/executor"
	"github.com/ThreatlessHQ/tango/v5/internal/heuristics"
	"github.com/ThreatlessHQ/tango/v5/internal/logger"
	"github.com/ThreatlessHQ/tango/v5/internal/parser"
	"github.com/ThreatlessHQ/tango/v5/internal/profiles"
	"github.com/ThreatlessHQ/tango/v5/internal/runlimit"
	"github.com/ThreatlessHQ/tango/v5/internal/template"
	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"go.uber.org/zap"
)

// killProcessAndChildren delegates to core.KillProcessAndChildren.
func killProcessAndChildren(pid int) bool {
	return core.KillProcessAndChildren(pid)
}

// generateEmptyTarget creates a placeholder target name for empty_target mode
func generateEmptyTarget() string {
	const chars = "abcdefghijklmnopqrstuvwxyz0123456789"
	random := make([]byte, 6)
	for i := range random {
		random[i] = chars[rand.Intn(len(chars))]
	}
	return fmt.Sprintf("empty-%s-%d", string(random), time.Now().Unix())
}

// calculateTotalSteps returns the appropriate step count based on workflow kind.
// For module workflows, it returns len(Steps). For flow workflows, it sums steps from all modules.
func calculateTotalSteps(workflow *core.Workflow, loader *parser.Loader) int {
	if workflow.Kind != core.KindFlow {
		return len(workflow.Steps)
	}

	// Flow workflow: sum steps from all modules
	if loader == nil {
		return len(workflow.Modules)
	}

	log := logger.Get()
	totalSteps := 0

	for _, modRef := range workflow.Modules {
		if modRef.Path == "" {
			totalSteps++
			continue
		}

		module, err := loader.LoadWorkflowByPath(modRef.Path)
		if err != nil {
			log.Warn("Failed to load module for step counting",
				zap.String("module", modRef.Name),
				zap.String("path", modRef.Path),
				zap.Error(err),
			)
			totalSteps++
			continue
		}

		totalSteps += len(module.Steps)
	}

	return totalSteps
}

// computeWorkspace computes the workspace name from target and params
// This mirrors the executor's logic for computing TargetSpace
func computeWorkspace(target string, params map[string]string) string {
	if spaceName := params["space_name"]; spaceName != "" {
		return spaceName
	}

	heuristicsLevel := params["heuristics_check"]
	if heuristicsLevel == "" {
		heuristicsLevel = "basic"
	}

	// If target is a file path, try to derive workspace from the first
	// domain inside the file rather than from the filename itself.
	if info, err := os.Stat(target); err == nil && !info.IsDir() {
		if domain := firstDomainInFile(target); domain != "" {
			if heuristicsLevel != "none" {
				hi, err := heuristics.Analyze(domain, heuristicsLevel)
				if err == nil && hi != nil && hi.RootDomain != "" {
					return sanitizeTargetForWorkspace(hi.RootDomain)
				}
			}
			return sanitizeTargetForWorkspace(domain)
		}
	}

	if heuristicsLevel != "none" {
		info, err := heuristics.Analyze(target, heuristicsLevel)
		if err == nil && info != nil && info.RootDomain != "" {
			return sanitizeTargetForWorkspace(info.RootDomain)
		}
	}

	return sanitizeTargetForWorkspace(target)
}

// firstDomainInFile reads the first non-empty line from a file and returns it
// if it looks like a domain or subdomain.
func firstDomainInFile(path string) string {
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer func() { _ = f.Close() }()

	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		return line
	}
	return ""
}

// sanitizeTargetForWorkspace creates a filesystem-safe workspace name from target
// This mirrors the executor's sanitizeTargetSpace function
func sanitizeTargetForWorkspace(target string) string {
	sanitized := make([]rune, 0, len(target))
	for _, r := range target {
		switch r {
		case '/', '\\', ':', '*', '?', '"', '<', '>', '|',
			';', '$', '`', '(', ')', '&', '{', '}', '\'', '\n', '\r':
			sanitized = append(sanitized, '_')
		default:
			sanitized = append(sanitized, r)
		}
	}
	result := string(sanitized)
	// Limit length to avoid filesystem issues
	if len(result) > 200 {
		result = result[:200]
	}
	return result
}

// createRunRecord creates a database record for a run
func createRunRecord(ctx context.Context, _ *config.Config, workflow *core.Workflow, loader *parser.Loader, target string, params map[string]string, triggerType, jobID, priority, runMode, createdByUUID string) (*database.Run, error) {
	now := time.Now()
	runID := uuid.New().String()

	paramsInterface := make(map[string]interface{})
	for k, v := range params {
		paramsInterface[k] = v
	}

	// Compute workspace from target and params
	workspace := computeWorkspace(target, params)

	run := &database.Run{
		RunUUID:      runID,
		WorkflowName: workflow.Name,
		WorkflowKind: string(workflow.Kind),
		Target:       target,
		Params:       paramsInterface,
		Status:       "running",
		TriggerType:  triggerType,
		RunGroupID:   jobID,
		StartedAt:    &now,
		TotalSteps:   calculateTotalSteps(workflow, loader),
		Workspace:    workspace,
		// Empty is the normal case: the insert hook resolves the org from the
		// workspace, so a run into an org-assigned workspace joins that org.
		OrgUUID:       params["org_uuid"],
		RunPriority:   priority,
		RunMode:       runMode,
		HooksEnabled:  workflow.HookCount() > 0,
		CreatedByUUID: createdByUUID,
	}

	if err := database.CreateRun(ctx, run); err != nil {
		return nil, err
	}

	return run, nil
}

// workflowExpectsFileTarget returns true when the workflow declares its Target
// variable with type "file". Such workflows (e.g. domain-list-recon) consume the file
// path, so the API must not fan out the file contents into per-domain child runs.
func workflowExpectsFileTarget(wf *core.Workflow) bool {
	if wf == nil || wf.Dependencies == nil {
		return false
	}
	for _, v := range wf.Dependencies.Variables {
		if strings.EqualFold(v.Name, "Target") && strings.Contains(string(v.Type), "file") {
			return true
		}
	}
	return false
}

// collectTargetsFromRequest collects targets from Target, Targets, and TargetFile fields
func collectTargetsFromRequest(req *CreateRunRequest) ([]string, error) {
	var allTargets []string

	// 1. Add single target if provided
	if req.Target != "" {
		allTargets = append(allTargets, req.Target)
	}

	// 2. Add targets array if provided
	allTargets = append(allTargets, req.Targets...)

	// 3. Read targets from file if provided
	if req.TargetFile != "" {
		fileTargets, err := readTargetsFromFile(req.TargetFile)
		if err != nil {
			return nil, fmt.Errorf("failed to read target file: %w", err)
		}
		allTargets = append(allTargets, fileTargets...)
	}

	// Deduplicate and filter empty entries
	return deduplicateTargets(allTargets), nil
}

// executeRunsConcurrently runs workflows for multiple targets with concurrency control
func executeRunsConcurrently(
	workflow *core.Workflow,
	targets []string,
	baseParams map[string]string,
	cfg *config.Config,
	maxConcurrency int,
	isFlow bool,
	jobID string,
	priority string,
	runMode string,
	createdByUUID string,
) {
	if maxConcurrency <= 0 {
		maxConcurrency = 1
	}

	loader := parser.NewLoader(cfg.WorkflowsPath)

	sem := make(chan struct{}, maxConcurrency) // Semaphore
	var wg sync.WaitGroup

	for _, target := range targets {
		wg.Add(1)
		go func(t string) {
			defer wg.Done()

			// Acquire semaphore
			sem <- struct{}{}
			defer func() { <-sem }()

			// Clone params and set target
			targetParams := make(map[string]string)
			for k, v := range baseParams {
				targetParams[k] = v
			}
			targetParams["target"] = t

			ctx := ServerContext()

			// Create run record in database
			run, err := createRunRecord(ctx, cfg, workflow, loader, t, targetParams, "api", jobID, priority, runMode, createdByUUID)
			var runUUID string
			var runID int64
			if err == nil && run != nil {
				runUUID = run.RunUUID
				runID = run.ID
			}

			// Execute workflow
			exec := executor.NewExecutor()
			exec.SetServerMode(true) // Enable file logging for server mode
			exec.SetLoader(loader)

			// Set up database progress tracking
			if runUUID != "" {
				exec.SetDBRunUUID(runUUID)
				exec.SetDBRunID(runID)
				exec.SetOnStepCompleted(func(stepCtx context.Context, dbRunUUID string) {
					_ = database.IncrementRunCompletedSteps(stepCtx, dbRunUUID)
				})
				exec.SetOnRunEvent(func(ruUID string, eventType string, data map[string]interface{}) {
					GetRunPubSub().Publish(ruUID, RunEvent{
						Type: eventType,
						Data: data,
					})
				})
				exec.SetOnLogLine(func(runUUID, step, output string) {
					GetLogPubSub().Publish(runUUID, LogEvent{
						Step:      step,
						Line:      output,
						Stream:    "stdout",
						Timestamp: time.Now().UnixMilli(),
					})
				})
			}

			release, err := runlimit.Acquire(ctx, runUUID)
			if err != nil {
				return
			}
			defer release()

			var execErr error
			if isFlow && workflow.IsFlow() {
				_, execErr = exec.ExecuteFlow(ctx, workflow, targetParams, cfg)
			} else {
				_, execErr = exec.ExecuteModule(ctx, workflow, targetParams, cfg)
			}

			// Update run status in database
			recordRunOutcome(ctx, runUUID, execErr)
		}(target)
	}

	// Wait for all runs to complete (optional - could also return immediately)
	wg.Wait()
}

// CreateRun handles run creation
// @Summary Create a new run
// @Description Execute a workflow against one or more targets. Supports multiple targets via array or file, concurrency control, priority levels, custom timeouts, runner configuration (host/docker/ssh), and scheduling via cron expressions.
// @Tags Runs
// @Accept json
// @Produce json
// @Param run body CreateRunRequest true "Run configuration with optional priority, timeout, runner config, and scheduling"
// @Success 202 {object} map[string]interface{} "Run started"
// @Failure 400 {object} map[string]interface{} "Invalid request"
// @Failure 404 {object} map[string]interface{} "Workflow not found"
// @Security BearerAuth
// @Router /tango/api/runs [post]
func CreateRun(cfg *config.Config, master *distributed.Master) fiber.Handler {
	return func(c *fiber.Ctx) error {
		var req CreateRunRequest
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid request body",
			})
		}

		// Validate input for dangerous shell characters
		if !req.SkipValidation {
			if err := validateCreateRunInput(&req); err != nil {
				return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
					"error":   true,
					"message": err.Error(),
				})
			}
		}

		// Handle empty target mode
		if req.EmptyTarget {
			req.Target = generateEmptyTarget()
		}

		// Restrict target_file to the uploads directory to prevent path traversal
		if req.TargetFile != "" {
			uploadsDir := cfg.DataPath + "/uploads"
			absUploads, _ := filepath.Abs(uploadsDir)
			absFile, _ := filepath.Abs(req.TargetFile)
			if !strings.HasPrefix(absFile, absUploads+string(filepath.Separator)) {
				return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
					"error":   true,
					"message": "target_file must be within the uploads directory",
				})
			}
		}

		// Collect all targets from Target, Targets, and TargetFile
		targets, err := collectTargetsFromRequest(&req)
		if err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": err.Error(),
			})
		}

		if len(targets) == 0 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "At least one target is required (target, targets, target_file, or empty_target)",
			})
		}

		// Validate heuristics_check if provided
		if req.HeuristicsCheck != "" {
			validHeuristics := map[string]bool{"none": true, "basic": true, "advanced": true}
			if !validHeuristics[req.HeuristicsCheck] {
				return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
					"error":   true,
					"message": "Invalid heuristics_check value. Must be: none, basic, or advanced",
				})
			}
		}

		// Determine workflow name and kind
		workflowName := req.Flow
		isFlow := true
		if workflowName == "" {
			workflowName = req.Module
			isFlow = false
		}

		if workflowName == "" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Either 'flow' or 'module' is required",
			})
		}

		// Load workflow
		loader := parser.NewLoader(cfg.WorkflowsPath)
		workflow, err := loader.LoadWorkflow(workflowName)
		if err != nil {
			logger.Get().Warn("Failed to load workflow",
				zap.String("workflow", workflowName),
				zap.String("workflows_path", cfg.WorkflowsPath),
				zap.Error(err),
			)
			// A server with no workflows directory is misconfigured, not a
			// caller asking for something that does not exist.
			if errors.Is(err, parser.ErrWorkflowsDirNotConfigured) {
				return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
					"error":   true,
					"message": "Workflows path is not configured on the server",
				})
			}
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
				"error":   true,
				"message": fmt.Sprintf("Workflow not found: %s", err.Error()),
			})
		}

		// For workflows that declare Target with type "file" (e.g. domain-list-recon
		// in guided mode), a target_file should NOT be fanned out into
		// per-domain child runs. Pass the file path itself as a single target
		// so the workflow receives it as {{Target}}.
		if req.TargetFile != "" && workflowExpectsFileTarget(workflow) {
			targets = []string{req.TargetFile}
		}

		// Initialize params: load profile first, then overlay user params
		userParams := req.Params
		params := make(map[string]string)

		if req.Profile == "" {
			req.Profile = "full"
		}

		{
			profileParams, err := profiles.LoadProfile(req.Profile)
			if err != nil {
				return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
					"error":   true,
					"message": fmt.Sprintf("Failed to load profile: %v", err),
				})
			}
			for k, v := range profileParams {
				params[k] = v
			}
		}

		for k, v := range userParams {
			params[k] = v
		}
		params["profile"] = req.Profile

		// Set default priority if not specified
		priority := req.Priority
		if priority == "" {
			priority = "normal"
		}
		// Validate priority
		validPriorities := map[string]bool{"low": true, "normal": true, "medium": true, "high": true, "critical": true}
		if !validPriorities[priority] {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid priority. Must be one of: low, normal, medium, high, critical",
			})
		}
		// Normalize "medium" to "normal"
		if priority == "medium" {
			priority = "normal"
		}

		// Set default run_mode if not specified
		runMode := req.RunMode
		if runMode == "" {
			runMode = "local"
		}
		// Validate run_mode
		validModes := map[string]bool{"local": true, "distributed": true, "cloud": true}
		if !validModes[runMode] {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid run_mode. Must be one of: local, distributed, cloud",
			})
		}

		// Validate distributed mode requirements
		if runMode == "distributed" && master == nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Distributed mode requires the server to be started with --master flag",
			})
		}

		// Validate cloud mode requirements
		if runMode == "cloud" {
			if !cfg.Cloud.Enabled {
				return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
					"error":   true,
					"message": "Cloud mode requires cloud features to be enabled in configuration",
				})
			}

			// Validate cloud provider if specified
			if req.CloudProvider != "" {
				validProviders := map[string]bool{
					"aws": true, "gcp": true, "digitalocean": true,
					"linode": true, "azure": true, "hetzner": true,
				}
				if !validProviders[req.CloudProvider] {
					return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
						"error":   true,
						"message": "Invalid cloud_provider. Must be one of: aws, gcp, digitalocean, linode, azure, hetzner",
					})
				}
			}

			if req.CloudInstances < 0 {
				return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
					"error":   true,
					"message": "cloud_instances must be a positive number",
				})
			}
		}

		// Add runner configuration to params if specified
		if req.RunnerType != "" {
			params["runner_type"] = req.RunnerType
		}
		if req.DockerImage != "" {
			params["docker_image"] = req.DockerImage
		}
		if req.SSHHost != "" {
			params["ssh_host"] = req.SSHHost
		}
		if req.Timeout > 0 {
			params["timeout"] = fmt.Sprintf("%d", req.Timeout)
		}

		// Add execution options to params
		if req.ThreadsHold > 0 {
			params["threads_hold"] = fmt.Sprintf("%d", req.ThreadsHold)
		}
		if req.HeuristicsCheck != "" {
			params["heuristics_check"] = req.HeuristicsCheck
		}
		if req.Repeat {
			params["repeat"] = "true"
		}
		if req.RepeatWaitTime != "" {
			params["repeat_wait_time"] = req.RepeatWaitTime
		}

		// Set concurrency default
		concurrency := req.Concurrency
		if concurrency <= 0 {
			concurrency = 1
		}

		cfgCopy := config.Get()

		// Generate a job ID for grouping runs from this request
		jobID := uuid.New().String()[:8]

		// Create run record(s) and execute based on run_mode
		var runIDs []string
		var infraID string

		switch runMode {
		case "distributed":
			// Submit tasks to distributed worker queue
			for _, target := range targets {
				targetParams := make(map[string]string)
				for k, v := range params {
					targetParams[k] = v
				}
				targetParams["target"] = target

				ctx := ServerContext()
				run, _ := createRunRecord(ctx, cfgCopy, workflow, loader, target, targetParams, "api", jobID, priority, runMode, "")
				if run != nil {
					runIDs = append(runIDs, run.RunUUID)
				}

				kind := "module"
				if isFlow {
					kind = "flow"
				}

				// Convert params to map[string]interface{} for distributed task
				taskParams := make(map[string]interface{})
				for k, v := range targetParams {
					taskParams[k] = v
				}

				task := &distributed.Task{
					WorkflowName: workflow.Name,
					WorkflowKind: kind,
					Target:       target,
					Params:       taskParams,
				}
				if run != nil {
					task.ScanID = run.RunUUID
				}

				if err := master.SubmitTask(ctx, task); err != nil {
					lgr := logger.Get()
					lgr.Warn("Failed to submit distributed task", zap.String("target", target), zap.Error(err))
					if run != nil {
						_ = database.UpdateRunStatus(ctx, run.RunUUID, "failed", fmt.Sprintf("failed to submit to distributed queue: %v", err))
					}
					continue
				}

				// Log the link between run and distributed task
				if run != nil && task.ID != "" {
					lgr := logger.Get()
					lgr.Info("Linked run to distributed task", zap.String("run_uuid", run.RunUUID), zap.String("task_id", task.ID))
				}
			}

		case "cloud":
			cloudRunIDs, cloudInfraID, cloudErr := handleCloudRunMode( //nolint:staticcheck // non-cloud stub always errors; real cloud build can return nil
				cfg, cfgCopy, &req, workflow, loader, targets, params, isFlow, jobID, priority, runMode,
			)
			if cloudErr != nil { //nolint:staticcheck // see above
				return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
					"error":   true,
					"message": cloudErr.Error(),
				})
			}
			runIDs = cloudRunIDs
			infraID = cloudInfraID

		default:
			// Local mode - existing behavior
			if len(targets) == 1 {
				// Single target
				params["target"] = targets[0]

				ctx := ServerContext()
				run, _ := createRunRecord(ctx, cfgCopy, workflow, loader, targets[0], params, "api", jobID, priority, runMode, "")
				if run != nil {
					runIDs = append(runIDs, run.RunUUID)
				}

				exec := executor.NewExecutor()
				exec.SetServerMode(true)
				exec.SetLoader(loader)
				if req.EmptyTarget {
					exec.SetSkipWorkspace(true)
				}

				if run != nil {
					exec.SetDBRunUUID(run.RunUUID)
					exec.SetDBRunID(run.ID)
					exec.SetOnStepCompleted(func(stepCtx context.Context, dbRunUUID string) {
						_ = database.IncrementRunCompletedSteps(stepCtx, dbRunUUID)
					})
					exec.SetOnRunEvent(func(ruUID string, eventType string, data map[string]interface{}) {
						GetRunPubSub().Publish(ruUID, RunEvent{
							Type: eventType,
							Data: data,
						})
					})
					exec.SetOnLogLine(func(runUUID, step, output string) {
						GetLogPubSub().Publish(runUUID, LogEvent{
							Step:      step,
							Line:      output,
							Stream:    "stdout",
							Timestamp: time.Now().UnixMilli(),
						})
					})
				}

				go func(runID string) {
					ctx := ServerContext()
					release, err := runlimit.Acquire(ctx, runID)
					if err != nil {
						return
					}
					defer release()
					var execErr error
					if isFlow && workflow.IsFlow() {
						_, execErr = exec.ExecuteFlow(ctx, workflow, params, cfgCopy)
					} else {
						_, execErr = exec.ExecuteModule(ctx, workflow, params, cfgCopy)
					}
					if runID != "" {
						recordRunOutcome(ctx, runID, execErr)
					}
				}(func() string {
					if run != nil {
						return run.RunUUID
					}
					return ""
				}())
			} else {
				// Multiple targets - concurrent execution
				go executeRunsConcurrently(workflow, targets, params, cfgCopy, concurrency, isFlow, jobID, priority, runMode, "")
			}
		}

		// Build response
		response := fiber.Map{
			"message":      "Run started",
			"workflow":     workflow.Name,
			"kind":         workflow.Kind,
			"target_count": len(targets),
			"priority":     priority,
			"run_mode":     runMode,
			"job_id":       jobID,
			"status":       "queued",
			"poll_url":     fmt.Sprintf("/tango/api/jobs/%s", jobID),
		}

		// For single target, include target field and run_uuid for backward compatibility
		if len(targets) == 1 {
			response["target"] = targets[0]
			if len(runIDs) > 0 {
				response["run_uuid"] = runIDs[0]
			}
		} else {
			response["targets"] = targets
			response["concurrency"] = concurrency
		}

		// Add optional fields to response
		if req.RunnerType != "" {
			response["runner_type"] = req.RunnerType
		}
		if req.Timeout > 0 {
			response["timeout"] = req.Timeout
		}
		if req.Schedule != "" {
			response["schedule"] = req.Schedule
			response["schedule_enabled"] = req.ScheduleEnabled
		}
		if req.ThreadsHold > 0 {
			response["threads_hold"] = req.ThreadsHold
		}
		if req.EmptyTarget {
			response["empty_target"] = true
		}
		if req.HeuristicsCheck != "" {
			response["heuristics_check"] = req.HeuristicsCheck
		}
		if req.Repeat {
			response["repeat"] = true
			if req.RepeatWaitTime != "" {
				response["repeat_wait_time"] = req.RepeatWaitTime
			}
		}

		// Add cloud-specific response fields
		if runMode == "cloud" {
			if infraID != "" {
				response["infra_id"] = infraID
				response["infra_status_url"] = fmt.Sprintf("/tango/api/cloud/instances/%s/status", infraID)
			}
			if req.CloudProvider != "" {
				response["cloud_provider"] = req.CloudProvider
			}
			if req.CloudInstances > 0 {
				response["cloud_instances"] = req.CloudInstances
			}
		}

		return c.Status(fiber.StatusAccepted).JSON(response)
	}
}

// DryRunPreview shows the execution plan for a workflow without running it
// @Summary Preview workflow execution plan
// @Description Load and resolve a workflow, returning the step plan with rendered commands
// @Tags Runs
// @Accept json
// @Produce json
// @Param run body CreateRunRequest true "Run configuration"
// @Success 200 {object} map[string]interface{} "Execution plan"
// @Security BearerAuth
// @Router /tango/api/runs/dry-run [post]
func DryRunPreview(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		var req CreateRunRequest
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid request body",
			})
		}

		target := req.Target
		if target == "" && len(req.Targets) > 0 {
			target = req.Targets[0]
		}
		if target == "" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "At least one target is required",
			})
		}

		workflowName := req.Flow
		isFlow := true
		if workflowName == "" {
			workflowName = req.Module
			isFlow = false
		}
		if workflowName == "" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Either 'flow' or 'module' is required",
			})
		}

		loader := parser.NewLoader(cfg.WorkflowsPath)
		workflow, err := loader.LoadWorkflow(workflowName)
		if err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
				"error":   true,
				"message": fmt.Sprintf("Workflow not found: %s", err.Error()),
			})
		}

		params := req.Params
		if params == nil {
			params = make(map[string]string)
		}
		params["target"] = target

		tmplEngine := template.NewEngine()
		workspace := computeWorkspace(target, params)

		vars := map[string]any{
			"Target":    target,
			"Workspace": workspace,
			"Output":    cfg.WorkspacesPath + "/" + workspace,
			"Home":      cfg.BaseFolder,
			"Arsenal":   cfg.BinariesPath,
			"Data":      cfg.DataPath,
			"Workflows": cfg.WorkflowsPath,
			"Today":     time.Now().Format("2006-01-02"),
		}
		for k, v := range params {
			vars[k] = v
		}

		// Initialize workflow params with defaults
		for _, p := range workflow.Params {
			if _, exists := vars[p.Name]; !exists && p.Default != "" {
				vars[p.Name] = p.Default
			}
		}

		kind := "module"
		if isFlow {
			kind = "flow"
		}

		response := fiber.Map{
			"workflow":    workflow.Name,
			"kind":        kind,
			"target":      target,
			"workspace":   workspace,
			"total_steps": calculateTotalSteps(workflow, loader),
			"params":      vars,
		}

		if workflow.IsFlow() {
			var modules []fiber.Map
			for _, modRef := range workflow.Modules {
				modInfo := fiber.Map{
					"name":       modRef.Name,
					"path":       modRef.Path,
					"depends_on": modRef.DependsOn,
					"condition":  modRef.Condition,
				}

				if modRef.Path != "" {
					mod, loadErr := loader.LoadWorkflow(modRef.Path)
					if loadErr == nil {
						var steps []fiber.Map
						for _, step := range mod.Steps {
							steps = append(steps, renderStepPreview(tmplEngine, &step, vars))
						}
						modInfo["steps"] = steps
						modInfo["step_count"] = len(mod.Steps)
					}
				} else if len(modRef.Steps) > 0 {
					var steps []fiber.Map
					for _, step := range modRef.Steps {
						steps = append(steps, renderStepPreview(tmplEngine, &step, vars))
					}
					modInfo["steps"] = steps
					modInfo["step_count"] = len(modRef.Steps)
				}

				// Render condition if present
				if modRef.Condition != "" {
					rendered, _ := tmplEngine.Render(modRef.Condition, vars)
					modInfo["condition_rendered"] = rendered
				}

				modules = append(modules, modInfo)
			}
			response["modules"] = modules
		} else {
			var steps []fiber.Map
			for _, step := range workflow.Steps {
				steps = append(steps, renderStepPreview(tmplEngine, &step, vars))
			}
			response["steps"] = steps
		}

		return c.JSON(response)
	}
}

func renderStepPreview(tmplEngine *template.Engine, step *core.Step, vars map[string]any) fiber.Map {
	info := fiber.Map{
		"name": step.Name,
		"type": string(step.Type),
	}

	if step.PreCondition != "" {
		rendered, _ := tmplEngine.Render(step.PreCondition, vars)
		info["pre_condition"] = rendered
	}

	if step.Command != "" {
		rendered, _ := tmplEngine.Render(step.Command, vars)
		info["command"] = rendered
	}

	if len(step.Commands) > 0 {
		var rendered []string
		for _, cmd := range step.Commands {
			r, _ := tmplEngine.Render(cmd, vars)
			rendered = append(rendered, r)
		}
		info["commands"] = rendered
	}

	if step.Function != "" {
		rendered, _ := tmplEngine.Render(step.Function, vars)
		info["function"] = rendered
	}

	if len(step.Functions) > 0 {
		var rendered []string
		for _, fn := range step.Functions {
			r, _ := tmplEngine.Render(fn, vars)
			rendered = append(rendered, r)
		}
		info["functions"] = rendered
	}

	if step.HasExports() {
		var exports []string
		for name := range step.Exports {
			exports = append(exports, name)
		}
		info["exports"] = exports
	}

	if len(step.DependsOn) > 0 {
		info["depends_on"] = step.DependsOn
	}

	return info
}

// ListRuns handles listing runs
// @Summary List runs
// @Description Get a paginated list of workflow runs with optional filters
// @Tags Runs
// @Produce json
// @Param offset query int false "Number of records to skip" default(0)
// @Param limit query int false "Maximum number of records to return" default(20)
// @Param status query string false "Filter by status (pending, running, completed, failed, cancelled)"
// @Param workflow query string false "Filter by workflow name"
// @Param target query string false "Filter by target (partial match)"
// @Param workspace query string false "Filter by workspace name (exact match)"
// @Success 200 {object} map[string]interface{} "List of runs"
// @Security BearerAuth
// @Router /tango/api/runs [get]
func ListRuns(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		offset, _ := strconv.Atoi(c.Query("offset", "0"))
		limit, _ := strconv.Atoi(c.Query("limit", "20"))
		status := c.Query("status")
		workflow := c.Query("workflow")
		target := c.Query("target")
		workspace := c.Query("workspace")
		runMode := c.Query("run_mode")

		if offset < 0 {
			offset = 0
		}
		if limit <= 0 {
			limit = 20
		}
		if limit > 10000 {
			limit = 10000
		}

		ctx := ServerContext()

		orgUUID, errResp := ResolveOrgQuery(ctx, c)
		if errResp != nil {
			return errResp
		}

		result, err := database.ListRuns(ctx, offset, limit, status, workflow, target, workspace, runMode, orgUUID)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": err.Error(),
			})
		}

		return c.JSON(fiber.Map{
			"data": result.Data,
			"pagination": fiber.Map{
				"total":  result.TotalCount,
				"offset": result.Offset,
				"limit":  result.Limit,
			},
		})
	}
}

// GetRun handles getting a single run
// @Summary Get run details
// @Description Get details of a specific run by ID, including steps and artifacts
// @Tags Runs
// @Produce json
// @Param id path string true "Run ID or RunID"
// @Param include_steps query bool false "Include step results" default(false)
// @Param include_artifacts query bool false "Include artifacts" default(false)
// @Success 200 {object} map[string]interface{} "Run details"
// @Failure 404 {object} map[string]interface{} "Run not found"
// @Security BearerAuth
// @Router /tango/api/runs/{id} [get]
func GetRun(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		id := c.Params("id")
		includeSteps := c.Query("include_steps") == "true"
		includeArtifacts := c.Query("include_artifacts") == "true"

		ctx := ServerContext()
		run, err := database.GetRunByID(ctx, id, includeSteps, includeArtifacts)
		if err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
				"error":   true,
				"message": "Run not found",
			})
		}

		return c.JSON(fiber.Map{"data": run})
	}
}

// CancelRun handles cancelling a run
// @Summary Cancel a run
// @Description Cancel a running workflow execution. This will terminate all running processes associated with the run.
// @Tags Runs
// @Produce json
// @Param id path string true "Run ID or RunID"
// @Success 200 {object} map[string]interface{} "Run cancelled"
// @Failure 404 {object} map[string]interface{} "Run not found"
// @Failure 400 {object} map[string]interface{} "Run cannot be cancelled"
// @Security BearerAuth
// @Router /tango/api/runs/{id} [delete]
func CancelRun(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		id := c.Params("id")
		ctx := ServerContext()

		run, err := database.GetRunByID(ctx, id, false, false)
		if err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
				"error":   true,
				"message": "Run not found",
			})
		}

		if run.Status != "pending" && run.Status != "running" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": fmt.Sprintf("Cannot cancel run with status '%s'", run.Status),
			})
		}

		var killedPIDs []int
		var killedSessions []string
		var killMethod string

		// A run still queued for a slot has no processes yet; stop it from starting
		runlimit.Cancel(run.RunUUID)

		// Try to cancel via control plane first (kills running processes tracked in memory)
		controlPlane := executor.GetRunControlPlane()
		controlPlanePIDs, controlPlaneSessions, controlPlaneErr := controlPlane.Cancel(run.RunUUID)

		if controlPlaneErr == nil && (len(controlPlanePIDs) > 0 || len(controlPlaneSessions) > 0) {
			// Control plane had the run and tore down its side effects
			killedPIDs = controlPlanePIDs
			killedSessions = controlPlaneSessions
			killMethod = "control_plane"
		} else if run.CurrentPID > 0 {
			// Run not in control plane, but we have a PID from database - kill it directly
			killed := killProcessAndChildren(run.CurrentPID)
			if killed {
				killedPIDs = []int{run.CurrentPID}
				killMethod = "database_pid"
			}
		}

		// Update database status
		err = database.UpdateRunStatus(ctx, run.RunUUID, "cancelled", "Cancelled by user")
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to cancel run",
			})
		}

		response := fiber.Map{
			"message":  "Run cancelled successfully",
			"id":       run.ID,
			"run_uuid": run.RunUUID,
		}

		// Add PID information to response
		if len(killedPIDs) > 0 || len(killedSessions) > 0 {
			response["kill_method"] = killMethod
		}
		if len(killedPIDs) > 0 {
			response["killed_pids"] = killedPIDs
			response["processes_terminated"] = len(killedPIDs)
		}
		if len(killedSessions) > 0 {
			response["killed_tmux_sessions"] = killedSessions
			response["tmux_sessions_terminated"] = len(killedSessions)
		}
		if len(killedPIDs) == 0 && len(killedSessions) == 0 {
			response["note"] = "No active processes found to terminate; database status updated"
		}

		return c.JSON(response)
	}
}

// GetRunSteps handles getting run steps
func GetRunSteps(c *fiber.Ctx) error {
	runUUID := c.Params("id")
	if runUUID == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
			"error":   true,
			"message": "run ID is required",
		})
	}

	ctx := ServerContext()
	steps, err := database.GetRunSteps(ctx, runUUID)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
			"error":   true,
			"message": err.Error(),
		})
	}

	return c.JSON(fiber.Map{
		"data": steps,
	})
}

// GetRunArtifacts handles getting run artifacts
func GetRunArtifacts(c *fiber.Ctx) error {
	runUUID := c.Params("id")
	if runUUID == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
			"error":   true,
			"message": "run ID is required",
		})
	}

	ctx := ServerContext()
	artifacts, err := database.GetRunArtifacts(ctx, runUUID)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
			"error":   true,
			"message": err.Error(),
		})
	}

	return c.JSON(fiber.Map{
		"data": artifacts,
	})
}

// DownloadArtifact handles artifact download
func DownloadArtifact(c *fiber.Ctx) error {
	return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
		"error":   true,
		"message": "Artifact not found",
	})
}

// convertParamsToStringMap converts map[string]interface{} to map[string]string
func convertParamsToStringMap(params map[string]interface{}) map[string]string {
	result := make(map[string]string)
	for k, v := range params {
		if s, ok := v.(string); ok {
			result[k] = s
		} else {
			result[k] = fmt.Sprintf("%v", v)
		}
	}
	return result
}

// DuplicateRun duplicates an existing run with pending status
// @Summary Duplicate a run
// @Description Create a copy of an existing run with pending status. The duplicate will have the same workflow, target, and parameters but a new UUID.
// @Tags Runs
// @Produce json
// @Param id path string true "Run ID or RunUUID"
// @Success 201 {object} map[string]interface{} "Run duplicated"
// @Failure 404 {object} map[string]interface{} "Run not found"
// @Security BearerAuth
// @Router /tango/api/runs/{id}/duplicate [post]
func DuplicateRun(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		id := c.Params("id")
		ctx := ServerContext()

		// Get original run
		original, err := database.GetRunByID(ctx, id, false, false)
		if err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
				"error":   true,
				"message": "Run not found",
			})
		}

		// Create duplicate with new UUID and pending status
		newRun := &database.Run{
			RunUUID:      uuid.New().String(),
			WorkflowName: original.WorkflowName,
			WorkflowKind: original.WorkflowKind,
			Target:       original.Target,
			Params:       original.Params,
			Workspace:    original.Workspace,
			Status:       "pending",
			TriggerType:  "api",
			TotalSteps:   original.TotalSteps,
			HooksEnabled: original.HooksEnabled,
			// Reset timing/progress fields (StartedAt, CompletedAt, CompletedSteps are zero values)
		}

		if err := database.CreateRun(ctx, newRun); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to create duplicate run",
			})
		}

		return c.Status(fiber.StatusCreated).JSON(fiber.Map{
			"message":           "Run duplicated",
			"original_run_uuid": original.RunUUID,
			"run_uuid":          newRun.RunUUID,
			"workflow":          newRun.WorkflowName,
			"target":            newRun.Target,
			"status":            newRun.Status,
		})
	}
}

// StartRun starts a pending run (triggers workflow execution)
// @Summary Start a pending run
// @Description Start a run that is in pending status. This triggers the workflow execution.
// @Tags Runs
// @Produce json
// @Param id path string true "Run ID or RunUUID"
// @Success 202 {object} map[string]interface{} "Run started"
// @Failure 400 {object} map[string]interface{} "Run cannot be started (not in pending status)"
// @Failure 404 {object} map[string]interface{} "Run or workflow not found"
// @Security BearerAuth
// @Router /tango/api/runs/{id}/start [post]
func StartRun(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		id := c.Params("id")
		ctx := ServerContext()

		// Get run record
		run, err := database.GetRunByID(ctx, id, false, false)
		if err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
				"error":   true,
				"message": "Run not found",
			})
		}

		// A pending run waiting for a run slot is already owned by a goroutine
		if runlimit.IsWaiting(run.RunUUID) {
			return c.Status(fiber.StatusConflict).JSON(fiber.Map{
				"error":   true,
				"message": "Run is already queued and will start when a run slot is free",
			})
		}

		// Verify status is pending
		if run.Status != "pending" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": fmt.Sprintf("Cannot start run with status '%s'. Only runs with 'pending' status can be started.", run.Status),
			})
		}

		// Load workflow
		loader := parser.NewLoader(cfg.WorkflowsPath)
		workflow, err := loader.LoadWorkflow(run.WorkflowName)
		if err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
				"error":   true,
				"message": fmt.Sprintf("Workflow '%s' not found", run.WorkflowName),
			})
		}

		// Update status to running and set start time
		now := time.Now()
		if err := database.UpdateRunStatus(ctx, run.RunUUID, "running", ""); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to update run status",
			})
		}

		// Convert params and execute in goroutine
		params := convertParamsToStringMap(run.Params)
		params["target"] = run.Target

		cfgCopy := config.Get()
		isFlow := run.WorkflowKind == string(core.KindFlow)

		go func(runUUID string, runID int64, startTime time.Time) {
			execCtx := ServerContext()
			release, err := runlimit.Acquire(execCtx, runUUID)
			if err != nil {
				return
			}
			defer release()

			// Create executor
			exec := executor.NewExecutor()
			exec.SetServerMode(true)
			exec.SetLoader(loader)
			exec.SetDBRunUUID(runUUID)
			exec.SetDBRunID(runID)
			exec.SetOnStepCompleted(func(stepCtx context.Context, dbRunUUID string) {
				_ = database.IncrementRunCompletedSteps(stepCtx, dbRunUUID)
			})
			exec.SetOnRunEvent(func(ruUID string, eventType string, data map[string]interface{}) {
				GetRunPubSub().Publish(ruUID, RunEvent{
					Type: eventType,
					Data: data,
				})
			})
			exec.SetOnLogLine(func(runUUID, step, output string) {
				GetLogPubSub().Publish(runUUID, LogEvent{
					Step:      step,
					Line:      output,
					Stream:    "stdout",
					Timestamp: time.Now().UnixMilli(),
				})
			})

			var execErr error
			if isFlow && workflow.IsFlow() {
				_, execErr = exec.ExecuteFlow(execCtx, workflow, params, cfgCopy)
			} else {
				_, execErr = exec.ExecuteModule(execCtx, workflow, params, cfgCopy)
			}

			// Update final status
			recordRunOutcome(execCtx, runUUID, execErr)
		}(run.RunUUID, run.ID, now)

		return c.Status(fiber.StatusAccepted).JSON(fiber.Map{
			"message":  "Run started",
			"run_uuid": run.RunUUID,
			"workflow": run.WorkflowName,
			"kind":     run.WorkflowKind,
			"target":   run.Target,
			"status":   "running",
		})
	}
}

// PauseRun pauses a running workflow at the next checkpoint
func PauseRun(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		runID := c.Params("id")

		controlPlane := executor.GetRunControlPlane()
		if err := controlPlane.Pause(runID); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
		}

		_ = database.UpdateRunStatus(c.Context(), runID, "paused", "")

		return c.JSON(fiber.Map{"message": "run paused", "run_uuid": runID})
	}
}

// ResumeRun resumes a paused workflow run with optional data injection
func ResumeRun(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		runID := c.Params("id")

		var body struct {
			Data map[string]interface{} `json:"data"`
		}
		if err := c.BodyParser(&body); err != nil {
			body.Data = make(map[string]interface{})
		}

		controlPlane := executor.GetRunControlPlane()
		if err := controlPlane.Resume(runID, body.Data); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
		}

		_ = database.UpdateRunStatus(c.Context(), runID, "running", "")

		return c.JSON(fiber.Map{"message": "run resumed", "run_uuid": runID})
	}
}

// StreamRunProgress streams run events via Server-Sent Events
func StreamRunProgress(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		runID := c.Params("id")

		c.Set("Content-Type", "text/event-stream")
		c.Set("Cache-Control", "no-cache")
		c.Set("Connection", "keep-alive")
		c.Set("X-Accel-Buffering", "no")

		pubsub := GetRunPubSub()
		ch, err := pubsub.Subscribe(runID)
		if err != nil {
			return c.Status(fiber.StatusTooManyRequests).JSON(fiber.Map{
				"error":   true,
				"message": err.Error(),
			})
		}

		conn := c.Context().Conn()
		c.Context().SetBodyStreamWriter(func(w *bufio.Writer) {
			defer pubsub.Unsubscribe(runID, ch)

			heartbeat := time.NewTicker(30 * time.Second)
			defer heartbeat.Stop()

			maxDuration := time.NewTimer(4 * time.Hour)
			defer maxDuration.Stop()

			keepStreamWritable(conn)
			_, _ = fmt.Fprintf(w, "data: {\"type\":\"connected\",\"run_uuid\":\"%s\"}\n\n", runID)
			_ = w.Flush()

			for {
				select {
				case event, ok := <-ch:
					if !ok {
						return
					}
					keepStreamWritable(conn)
					if _, err := w.Write(event.ToSSE()); err != nil {
						return
					}
					if err := w.Flush(); err != nil {
						return
					}
				case <-heartbeat.C:
					keepStreamWritable(conn)
					if _, err := w.Write([]byte(": heartbeat\n\n")); err != nil {
						return
					}
					if err := w.Flush(); err != nil {
						return
					}
				case <-maxDuration.C:
					return
				}
			}
		})

		return nil
	}
}

// StreamRunLogs streams step log output from a running workflow via SSE
// @Summary Stream step logs
// @Description Subscribe to real-time step output from a running workflow
// @Tags Runs
// @Produce text/event-stream
// @Param id path string true "Run UUID"
// @Param step query string false "Filter by step name"
// @Success 200 {string} string "SSE stream of log events"
// @Security BearerAuth
// @Router /tango/api/runs/{id}/logs [get]
func StreamRunLogs(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		runUUID := c.Params("id")
		stepFilter := c.Query("step")

		logPubSub := GetLogPubSub()
		ch, err := logPubSub.Subscribe(runUUID)
		if err != nil {
			return c.Status(fiber.StatusTooManyRequests).JSON(fiber.Map{
				"error":   true,
				"message": err.Error(),
			})
		}

		c.Set("Content-Type", "text/event-stream")
		c.Set("Cache-Control", "no-cache")
		c.Set("Connection", "keep-alive")
		c.Set("X-Accel-Buffering", "no")

		conn := c.Context().Conn()
		c.Context().SetBodyStreamWriter(func(w *bufio.Writer) {
			defer logPubSub.Unsubscribe(runUUID, ch)

			keepStreamWritable(conn)
			_, _ = w.Write([]byte("data: {\"type\":\"connected\"}\n\n"))
			_ = w.Flush()

			heartbeat := time.NewTicker(30 * time.Second)
			defer heartbeat.Stop()

			maxDuration := time.NewTimer(4 * time.Hour)
			defer maxDuration.Stop()

			for {
				select {
				case event, ok := <-ch:
					if !ok {
						return
					}
					if stepFilter != "" && event.Step != stepFilter {
						continue
					}
					keepStreamWritable(conn)
					if _, writeErr := w.Write(event.ToSSE()); writeErr != nil {
						return
					}
					if flushErr := w.Flush(); flushErr != nil {
						return
					}
				case <-heartbeat.C:
					keepStreamWritable(conn)
					if _, writeErr := w.Write([]byte(": heartbeat\n\n")); writeErr != nil {
						return
					}
					if flushErr := w.Flush(); flushErr != nil {
						return
					}
				case <-maxDuration.C:
					return
				}
			}
		})

		return nil
	}
}

// DeepenRequest represents a request to create a child deep-scan run
type DeepenRequest struct {
	Targets []string          `json:"targets,omitempty"`
	Params  map[string]string `json:"params,omitempty"`
	Profile string            `json:"profile,omitempty"`
}

// deepScanFlow is the bundled single-target flow a deepen request runs.
const deepScanFlow = "url"

// DeepenRun creates a child deep-scan run from a completed parent run
// @Summary Create a deep-scan child run
// @Description Trigger a focused deep scan on specific targets using the parent run's context
// @Tags Runs
// @Accept json
// @Produce json
// @Param id path string true "Parent run UUID"
// @Param body body DeepenRequest false "Deep scan configuration"
// @Success 202 {object} map[string]interface{} "Child run created"
// @Security BearerAuth
// @Router /tango/api/runs/{id}/deepen [post]
func DeepenRun(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		parentID := c.Params("id")

		parentRun, err := database.GetRunByID(c.Context(), parentID, false, false)
		if err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
				"error":   true,
				"message": fmt.Sprintf("Parent run not found: %s", err.Error()),
			})
		}

		if parentRun.Status != "completed" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": fmt.Sprintf("Parent run must be completed, current status: %s", parentRun.Status),
			})
		}

		var req DeepenRequest
		_ = c.BodyParser(&req)

		target := parentRun.Target
		if len(req.Targets) > 0 {
			target = req.Targets[0]
		}

		loader := parser.NewLoader(cfg.WorkflowsPath)
		workflow, err := loader.LoadWorkflow(deepScanFlow)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": fmt.Sprintf("Failed to load deep scan workflow: %s", err.Error()),
			})
		}

		params := make(map[string]string)

		if req.Profile != "" {
			profileParams, profErr := profiles.LoadProfile(req.Profile)
			if profErr != nil {
				return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
					"error":   true,
					"message": fmt.Sprintf("Failed to load profile: %v", profErr),
				})
			}
			for k, v := range profileParams {
				params[k] = v
			}
		}

		parentParams := convertParamsToStringMap(parentRun.Params)
		for k, v := range parentParams {
			params[k] = v
		}
		for k, v := range req.Params {
			params[k] = v
		}
		params["target"] = target

		cfgCopy := config.Get()
		jobID := uuid.New().String()[:8]

		ctx := ServerContext()
		run, err := createRunRecord(ctx, cfgCopy, workflow, loader, target, params, "api", jobID, "high", "local", "")
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": fmt.Sprintf("Failed to create run record: %s", err.Error()),
			})
		}

		// Link child to parent
		_, updateErr := database.GetDB().NewUpdate().
			Model((*database.Run)(nil)).
			Set("parent_run_uuid = ?", parentRun.RunUUID).
			Set("scan_uuid = ?", parentRun.ScanUUID).
			Set("org_uuid = ?", parentRun.OrgUUID).
			Where("id = ?", run.ID).
			Exec(ctx)
		if updateErr != nil {
			logger.Get().Warn("Failed to link child run to parent",
				zap.String("child", run.RunUUID),
				zap.String("parent", parentRun.RunUUID),
				zap.Error(updateErr))
		}

		go func(runUUID string, runID int64) {
			execCtx := ServerContext()
			release, acqErr := runlimit.Acquire(execCtx, runUUID)
			if acqErr != nil {
				return
			}
			defer release()

			exec := executor.NewExecutor()
			exec.SetServerMode(true)
			exec.SetLoader(loader)
			exec.SetDBRunUUID(runUUID)
			exec.SetDBRunID(runID)
			exec.SetOnStepCompleted(func(stepCtx context.Context, dbRunUUID string) {
				_ = database.IncrementRunCompletedSteps(stepCtx, dbRunUUID)
			})
			exec.SetOnRunEvent(func(ruUID string, eventType string, data map[string]interface{}) {
				GetRunPubSub().Publish(ruUID, RunEvent{
					Type: eventType,
					Data: data,
				})
			})
			exec.SetOnLogLine(func(runUUID, step, output string) {
				GetLogPubSub().Publish(runUUID, LogEvent{
					Step:      step,
					Line:      output,
					Stream:    "stdout",
					Timestamp: time.Now().UnixMilli(),
				})
			})

			var execErr error
			if workflow.IsFlow() {
				_, execErr = exec.ExecuteFlow(execCtx, workflow, params, cfgCopy)
			} else {
				_, execErr = exec.ExecuteModule(execCtx, workflow, params, cfgCopy)
			}
			recordRunOutcome(execCtx, runUUID, execErr)
		}(run.RunUUID, run.ID)

		return c.Status(fiber.StatusAccepted).JSON(fiber.Map{
			"message":         "Deep scan started",
			"run_uuid":        run.RunUUID,
			"parent_run_uuid": parentRun.RunUUID,
			"target":          target,
			"workflow":        deepScanFlow,
			"status":          "queued",
		})
	}
}

// sseWriteWindow bounds one write to an SSE client. fasthttp applies the
// server's WriteTimeout once, to the whole response, so a stream older than
// that (90s) failed on its next write and the client went quiet for good.
// Each write moves the deadline on instead; the 30s heartbeat keeps a live
// stream inside it, and a client that stops reading still times out.
const sseWriteWindow = 90 * time.Second

func keepStreamWritable(conn net.Conn) {
	if conn != nil {
		_ = conn.SetWriteDeadline(time.Now().Add(sseWriteWindow))
	}
}
