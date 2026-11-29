package functions

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"time"

	"github.com/ThreatlessHQ/tango/v5/internal/logger"
	"github.com/ThreatlessHQ/tango/v5/internal/terminal"
	"github.com/ThreatlessHQ/tango/v5/pkg/product"
	"github.com/dop251/goja"
	"go.uber.org/zap"
)

func toInt(v interface{}) int {
	switch c := v.(type) {
	case int64:
		return int(c)
	case float64:
		return int(c)
	case string:
		if n, err := strconv.Atoi(c); err == nil {
			return n
		}
	}
	return 0
}

func init() { RegisterPack(continuumPack) }

func continuumPack(vf *vmFunc) *pack {
	return &pack{
		name:     "continuum",
		category: "scanning",
		fns: map[string]interface{}{
			FnContinuumScan:   vf.continuumScan,
			FnContinuumStatus: vf.continuumStatus,
			FnContinuumExport: vf.continuumExport,
		},
	}
}

// continuumScan starts a Continuum scan via REST API, polls until completion,
// and writes findings to the specified output path as JSONL.
// Usage: continuum_scan(target, strategy, output_path, options?) -> map
//
//	strategy: "lite", "balanced", "deep" (or empty for default)
//	Returns: {scan_uuid, status, findings_count, duration_seconds, output_path}
func (vf *vmFunc) continuumScan(call goja.FunctionCall) goja.Value {
	logger.Get().Debug("Calling " + terminal.HiGreen("continuumScan"))

	if len(call.Arguments) < 3 {
		return vf.errorValue("continuum_scan requires at least 3 arguments: target, strategy, output_path")
	}

	target := call.Argument(0).String()
	strategy := call.Argument(1).String()
	outputPath := call.Argument(2).String()

	if target == "" || target == "undefined" {
		return vf.errorValue("target cannot be empty")
	}
	if outputPath == "" || outputPath == "undefined" {
		return vf.errorValue("output_path cannot be empty")
	}

	client := product.GetContinuumClient()
	if client == nil {
		return vf.errorValue("continuum client not initialized; set continuum.base_url and credentials in config")
	}

	req := product.ContinuumScanRequest{
		Targets:       []string{target},
		Strategy:      strategy,
		OutputFormats: []string{"jsonl"},
	}

	if len(call.Arguments) >= 4 {
		optArg := call.Argument(3)
		if !goja.IsUndefined(optArg) && !goja.IsNull(optArg) {
			exported := optArg.Export()
			if opts, ok := exported.(map[string]interface{}); ok {
				if v, ok := opts["modules"]; ok {
					switch m := v.(type) {
					case []interface{}:
						for _, item := range m {
							req.Modules = append(req.Modules, fmt.Sprintf("%v", item))
						}
					case string:
						req.Modules = []string{m}
					}
				}
				if v, ok := opts["headers"]; ok {
					if hdrs, ok := v.(map[string]interface{}); ok {
						req.Headers = make(map[string]string, len(hdrs))
						for k, hv := range hdrs {
							req.Headers[k] = fmt.Sprintf("%v", hv)
						}
					}
				}
				if v, ok := opts["concurrency"]; ok {
					req.Concurrency = toInt(v)
				}
				if v, ok := opts["timeout"]; ok {
					req.Timeout = fmt.Sprintf("%v", v)
				}
				if v, ok := opts["scanning_profile"]; ok {
					req.ScanningProfile = fmt.Sprintf("%v", v)
				}
				if v, ok := opts["intensity"]; ok {
					req.Intensity = fmt.Sprintf("%v", v)
				}
				if v, ok := opts["max_per_host"]; ok {
					req.MaxPerHost = toInt(v)
				}
			}
		}
	}

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Hour)
	defer cancel()

	startTime := time.Now()

	scanResp, err := client.StartScan(ctx, req)
	if err != nil {
		return vf.errorValue(fmt.Sprintf("failed to start continuum scan: %v", err))
	}

	logger.Get().Info("Continuum scan started",
		zap.String("scan_uuid", scanResp.ScanUUID),
		zap.String("target", target),
		zap.String("strategy", strategy),
	)

	status, err := client.WaitForCompletion(ctx, scanResp.ScanUUID, 10*time.Second)
	if err != nil {
		return vf.errorValue(fmt.Sprintf("error waiting for scan completion: %v", err))
	}

	duration := time.Since(startTime).Seconds()

	if status.Status == "failed" {
		logger.Get().Warn("Continuum scan failed",
			zap.String("scan_uuid", scanResp.ScanUUID),
			zap.String("error", status.ErrorMessage),
		)
		return vf.vm.ToValue(map[string]interface{}{
			"scan_uuid":        scanResp.ScanUUID,
			"status":           "failed",
			"error":            status.ErrorMessage,
			"findings_count":   0,
			"duration_seconds": duration,
		})
	}

	findings, err := client.GetFindings(ctx, scanResp.ScanUUID, 500)
	if err != nil {
		return vf.errorValue(fmt.Sprintf("failed to get findings: %v", err))
	}

	if err := os.MkdirAll(filepath.Dir(outputPath), 0o755); err != nil {
		return vf.errorValue(fmt.Sprintf("failed to create output directory: %v", err))
	}

	f, err := os.Create(outputPath)
	if err != nil {
		return vf.errorValue(fmt.Sprintf("failed to create output file: %v", err))
	}
	defer func() { _ = f.Close() }()

	enc := json.NewEncoder(f)
	for _, finding := range findings {
		record := map[string]interface{}{
			"type": "finding",
			"data": finding,
		}
		if err := enc.Encode(record); err != nil {
			logger.Get().Warn("Failed to write finding record", zap.Error(err))
		}
	}

	logger.Get().Info("Continuum scan completed",
		zap.String("scan_uuid", scanResp.ScanUUID),
		zap.Int("findings", len(findings)),
		zap.String("duration", fmt.Sprintf("%.1fs", duration)),
		zap.String("output", outputPath),
	)

	return vf.vm.ToValue(map[string]interface{}{
		"scan_uuid":        scanResp.ScanUUID,
		"status":           status.Status,
		"findings_count":   len(findings),
		"duration_seconds": duration,
		"output_path":      outputPath,
	})
}

// continuumStatus checks a Continuum scan's status without waiting.
// Usage: continuum_status(scan_uuid) -> map
func (vf *vmFunc) continuumStatus(call goja.FunctionCall) goja.Value {
	logger.Get().Debug("Calling " + terminal.HiGreen("continuumStatus"))

	if len(call.Arguments) < 1 {
		return vf.errorValue("continuum_status requires 1 argument: scan_uuid")
	}

	scanUUID := call.Argument(0).String()
	if scanUUID == "" || scanUUID == "undefined" {
		return vf.errorValue("scan_uuid cannot be empty")
	}

	client := product.GetContinuumClient()
	if client == nil {
		return vf.errorValue("continuum client not initialized")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	status, err := client.GetScanStatus(ctx, scanUUID)
	if err != nil {
		return vf.errorValue(fmt.Sprintf("failed to get scan status: %v", err))
	}

	return vf.vm.ToValue(map[string]interface{}{
		"scan_uuid":      status.UUID,
		"status":         status.Status,
		"findings_count": status.TotalFindings,
		"started_at":     status.StartedAt,
		"finished_at":    status.FinishedAt,
		"duration_ms":    status.DurationMs,
		"error":          status.ErrorMessage,
	})
}

// continuumExport exports findings from a completed Continuum scan to a JSONL file.
// Usage: continuum_export(scan_uuid, output_path, filter?) -> int (record count)
//
//	filter: "findings" (default), "all"
func (vf *vmFunc) continuumExport(call goja.FunctionCall) goja.Value {
	logger.Get().Debug("Calling " + terminal.HiGreen("continuumExport"))

	if len(call.Arguments) < 2 {
		return vf.errorValue("continuum_export requires at least 2 arguments: scan_uuid, output_path")
	}

	scanUUID := call.Argument(0).String()
	outputPath := call.Argument(1).String()

	if scanUUID == "" || scanUUID == "undefined" {
		return vf.errorValue("scan_uuid cannot be empty")
	}
	if outputPath == "" || outputPath == "undefined" {
		return vf.errorValue("output_path cannot be empty")
	}

	client := product.GetContinuumClient()
	if client == nil {
		return vf.errorValue("continuum client not initialized")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()

	findings, err := client.GetFindings(ctx, scanUUID, 500)
	if err != nil {
		return vf.errorValue(fmt.Sprintf("failed to get findings: %v", err))
	}

	if err := os.MkdirAll(filepath.Dir(outputPath), 0o755); err != nil {
		return vf.errorValue(fmt.Sprintf("failed to create output directory: %v", err))
	}

	f, err := os.Create(outputPath)
	if err != nil {
		return vf.errorValue(fmt.Sprintf("failed to create output file: %v", err))
	}
	defer func() { _ = f.Close() }()

	enc := json.NewEncoder(f)
	count := 0
	for _, finding := range findings {
		record := map[string]interface{}{
			"type": "finding",
			"data": finding,
		}
		if err := enc.Encode(record); err != nil {
			logger.Get().Warn("Failed to write finding record", zap.Error(err))
			continue
		}
		count++
	}

	logger.Get().Info("Continuum export completed",
		zap.String("scan_uuid", scanUUID),
		zap.Int("records", count),
		zap.String("output", outputPath),
	)

	return vf.vm.ToValue(count)
}
