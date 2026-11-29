package handlers

import (
	"strconv"
	"time"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/core"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/ThreatlessHQ/tango/v5/internal/executor"
	"github.com/ThreatlessHQ/tango/v5/internal/runlimit"
	"github.com/ThreatlessHQ/tango/v5/pkg/product"
	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
)

// verifyScanOrgAccess checks that the scan belongs to the caller's org.
func verifyScanOrgAccess(c *fiber.Ctx, scan *database.Scan) error {
	claims := product.GetProductClaims(c)
	if claims == nil || claims.Role == product.RoleSuperAdmin {
		return nil
	}
	if scan.OrgUUID != claims.OrgUUID {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "access denied"})
	}
	return nil
}

type createScanRequest struct {
	Target   string                 `json:"target"`
	Mode     string                 `json:"mode"`
	OrgUUID  string                 `json:"org_uuid,omitempty"`
	Settings map[string]interface{} `json:"settings,omitempty"`
}

type scopeScanRequest struct {
	ScopedSubdomains   []string `json:"scoped_subdomains"`
	ExcludedSubdomains []string `json:"excluded_subdomains,omitempty"`
}

type triageScanRequest struct {
	DeepScanTargets []string `json:"deep_scan_targets"`
	AuthProfileID   *int64   `json:"auth_profile_id,omitempty"`
}

func CreateScan(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		var req createScanRequest
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid request body"})
		}

		if req.Target == "" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "target is required"})
		}
		if req.Mode == "" {
			req.Mode = string(core.ScanModeAutopilot)
		}
		if req.Mode != string(core.ScanModeAutopilot) && req.Mode != string(core.ScanModeGuided) {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "mode must be autopilot or guided"})
		}

		orgUUID := req.OrgUUID
		if orgUUID == "" {
			orgUUID = database.DefaultOrgUUID
		}
		if claims := product.GetProductClaims(c); claims != nil && claims.Role != product.RoleSuperAdmin {
			orgUUID = claims.OrgUUID
		}

		now := time.Now()
		scan := &database.Scan{
			ScanUUID:    uuid.New().String(),
			Target:      req.Target,
			Workspace:   computeWorkspace(req.Target, map[string]string{}),
			OrgUUID:     orgUUID,
			Mode:        req.Mode,
			Status:      string(core.ScanStatusPending),
			Phase:       string(core.ScanPhaseDiscovery),
			Settings:    req.Settings,
			TotalPhases: 6,
			StartedAt:   &now,
			CreatedAt:   now,
			UpdatedAt:   now,
		}

		db := database.GetDB()
		if db == nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database not available"})
		}

		if _, err := db.NewInsert().Model(scan).Exec(c.Context()); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "internal server error"})
		}

		return c.Status(fiber.StatusCreated).JSON(fiber.Map{"data": scan})
	}
}

func GetScan(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		scanID := c.Params("id")
		db := database.GetDB()
		if db == nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database not available"})
		}

		orgUUID, errResp := ResolveOrgQuery(c.Context(), c)
		if errResp != nil {
			return errResp
		}

		var scan database.Scan
		q := db.NewSelect().Model(&scan).Where("scan_uuid = ?", scanID)
		if orgUUID != "" {
			q.Where("org_uuid = ?", orgUUID)
		}
		err := q.Scan(c.Context())
		if err != nil {
			q2 := db.NewSelect().Model(&scan).Where("id = ?", scanID)
			if orgUUID != "" {
				q2.Where("org_uuid = ?", orgUUID)
			}
			if err := q2.Scan(c.Context()); err != nil {
				return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "scan not found"})
			}
		}

		var runs []database.Run
		_ = db.NewSelect().Model(&runs).
			Where("scan_uuid = ?", scan.ScanUUID).
			OrderExpr("created_at ASC").
			Scan(c.Context())

		return c.JSON(fiber.Map{
			"data": scan,
			"runs": runs,
		})
	}
}

func ListScans(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		offset, _ := strconv.Atoi(c.Query("offset", "0"))
		limit, _ := strconv.Atoi(c.Query("limit", "20"))
		status := c.Query("status")
		phase := c.Query("phase")
		mode := c.Query("mode")
		target := c.Query("target")

		if limit <= 0 {
			limit = 20
		}
		if limit > 1000 {
			limit = 1000
		}

		db := database.GetDB()
		if db == nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database not available"})
		}

		var scans []database.Scan
		query := db.NewSelect().Model(&scans).OrderExpr("created_at DESC").Offset(offset).Limit(limit)

		orgUUID, errResp := ResolveOrgQuery(c.Context(), c)
		if errResp != nil {
			return errResp
		}
		if orgUUID != "" {
			query.Where("org_uuid = ?", orgUUID)
		}
		if status != "" {
			query.Where("status = ?", status)
		}
		if phase != "" {
			query.Where("phase = ?", phase)
		}
		if mode != "" {
			query.Where("mode = ?", mode)
		}
		if target != "" {
			query.Where("target LIKE ?", "%"+target+"%")
		}

		count, err := query.ScanAndCount(c.Context())
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "internal server error"})
		}

		return c.JSON(fiber.Map{
			"data": scans,
			"pagination": fiber.Map{
				"total":  count,
				"offset": offset,
				"limit":  limit,
			},
		})
	}
}

func UpdateScanPhase(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		scanID := c.Params("id")

		var body struct {
			Phase  string `json:"phase"`
			Status string `json:"status,omitempty"`
		}
		if err := c.BodyParser(&body); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid request body"})
		}

		if body.Phase == "" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "phase is required"})
		}

		phaseOrder := map[string]int{
			"discovery": 1, "scoping": 2, "easm": 3,
			"triage": 4, "deep_scan": 5, "reporting": 6, "complete": 7,
		}
		if _, ok := phaseOrder[body.Phase]; !ok {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid phase value"})
		}

		db := database.GetDB()
		if db == nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database not available"})
		}

		var scan database.Scan
		if err := db.NewSelect().Model(&scan).Where("scan_uuid = ?", scanID).Scan(c.Context()); err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "scan not found"})
		}
		if errResp := verifyScanOrgAccess(c, &scan); errResp != nil {
			return errResp
		}

		update := db.NewUpdate().Model((*database.Scan)(nil)).
			Set("phase = ?", body.Phase).
			Set("updated_at = ?", time.Now()).
			Where("scan_uuid = ?", scanID)

		if body.Status != "" {
			update.Set("status = ?", body.Status)
		}

		if idx, ok := phaseOrder[body.Phase]; ok {
			update.Set("completed_phases = ?", idx-1)
		}
		if body.Phase == string(core.ScanPhaseComplete) {
			now := time.Now()
			update.Set("completed_at = ?", now)
			update.Set("status = ?", string(core.ScanStatusCompleted))
			update.Set("completed_phases = ?", 6)
		}

		_, err := update.Exec(c.Context())
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "internal server error"})
		}

		return c.JSON(fiber.Map{"message": "phase updated", "scan_uuid": scanID, "phase": body.Phase})
	}
}

func ScopeScan(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		scanID := c.Params("id")

		var req scopeScanRequest
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid request body"})
		}

		if len(req.ScopedSubdomains) == 0 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "scoped_subdomains is required"})
		}

		db := database.GetDB()
		if db == nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database not available"})
		}

		var scan database.Scan
		if err := db.NewSelect().Model(&scan).Where("scan_uuid = ?", scanID).Scan(c.Context()); err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "scan not found"})
		}
		if errResp := verifyScanOrgAccess(c, &scan); errResp != nil {
			return errResp
		}

		res, err := db.NewUpdate().Model((*database.Scan)(nil)).
			Set("scoped_subdomains = ?", req.ScopedSubdomains).
			Set("excluded_subdomains = ?", req.ExcludedSubdomains).
			Set("phase = ?", string(core.ScanPhaseEASM)).
			Set("status = ?", string(core.ScanStatusRunning)).
			Set("completed_phases = ?", 2).
			Set("updated_at = ?", time.Now()).
			Where("scan_uuid = ?", scanID).
			Exec(c.Context())
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "internal server error"})
		}

		rows, _ := res.RowsAffected()
		if rows == 0 {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "scan not found"})
		}

		return c.JSON(fiber.Map{
			"message":   "scoping complete, ready for EASM",
			"scan_uuid": scanID,
			"phase":     "easm",
			"scoped":    len(req.ScopedSubdomains),
			"excluded":  len(req.ExcludedSubdomains),
		})
	}
}

func TriageScan(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		scanID := c.Params("id")

		var req triageScanRequest
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid request body"})
		}

		if len(req.DeepScanTargets) == 0 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "deep_scan_targets is required"})
		}

		db := database.GetDB()
		if db == nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database not available"})
		}

		var scan database.Scan
		if err := db.NewSelect().Model(&scan).Where("scan_uuid = ?", scanID).Scan(c.Context()); err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "scan not found"})
		}
		if errResp := verifyScanOrgAccess(c, &scan); errResp != nil {
			return errResp
		}

		update := db.NewUpdate().Model((*database.Scan)(nil)).
			Set("deep_scan_targets = ?", req.DeepScanTargets).
			Set("phase = ?", string(core.ScanPhaseDeepScan)).
			Set("status = ?", string(core.ScanStatusRunning)).
			Set("completed_phases = ?", 4).
			Set("updated_at = ?", time.Now()).
			Where("scan_uuid = ?", scanID)

		if req.AuthProfileID != nil {
			update.Set("auth_profile_id = ?", *req.AuthProfileID)
		}

		res, err := update.Exec(c.Context())
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "internal server error"})
		}

		rows, _ := res.RowsAffected()
		if rows == 0 {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "scan not found"})
		}

		return c.JSON(fiber.Map{
			"message":      "triage complete, ready for deep scan",
			"scan_uuid":    scanID,
			"phase":        "deep_scan",
			"targets":      len(req.DeepScanTargets),
			"auth_profile": req.AuthProfileID,
		})
	}
}

func CancelScan(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		scanID := c.Params("id")

		db := database.GetDB()
		if db == nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database not available"})
		}

		ctx := c.Context()

		var scan database.Scan
		err := db.NewSelect().Model(&scan).Where("scan_uuid = ?", scanID).Scan(ctx)
		if err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "scan not found"})
		}
		if errResp := verifyScanOrgAccess(c, &scan); errResp != nil {
			return errResp
		}

		if scan.Status == string(core.ScanStatusCompleted) || scan.Status == string(core.ScanStatusCancelled) {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "scan already " + scan.Status})
		}

		now := time.Now()

		cancelledRuns := 0
		for _, runUUID := range []string{scan.DiscoveryRunUUID, scan.EASMRunUUID, scan.DeepScanRunUUID} {
			if runUUID == "" {
				continue
			}
			controlPlane := executor.GetRunControlPlane()
			_, _, _ = controlPlane.Cancel(runUUID)
			runlimit.Cancel(runUUID)
			err := database.UpdateRunStatus(ctx, runUUID, "cancelled", "Parent scan cancelled")
			if err == nil {
				cancelledRuns++
			}
		}

		_, err = db.NewUpdate().Model((*database.Scan)(nil)).
			Set("status = ?", string(core.ScanStatusCancelled)).
			Set("completed_at = ?", now).
			Set("updated_at = ?", now).
			Where("scan_uuid = ?", scanID).
			Exec(ctx)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "internal server error"})
		}

		return c.JSON(fiber.Map{
			"message":        "scan cancelled",
			"scan_uuid":      scanID,
			"cancelled_runs": cancelledRuns,
		})
	}
}

func RetryPhase(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		scanID := c.Params("id")

		db := database.GetDB()
		if db == nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database not available"})
		}

		ctx := c.Context()

		var scan database.Scan
		if err := db.NewSelect().Model(&scan).Where("scan_uuid = ?", scanID).Scan(ctx); err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "scan not found"})
		}
		if errResp := verifyScanOrgAccess(c, &scan); errResp != nil {
			return errResp
		}

		if scan.Status != "awaiting_input" && scan.Status != "failed" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "scan is not in a retryable state"})
		}

		update := db.NewUpdate().Model((*database.Scan)(nil)).
			Set("status = ?", "awaiting_input").
			Set("updated_at = ?", time.Now()).
			Where("scan_uuid = ?", scanID)

		switch scan.Phase {
		case "discovery", "scoping":
			update.Set("discovery_run_uuid = ?", "")
		case "easm", "triage":
			update.Set("easm_run_uuid = ?", "")
		case "deep_scan", "reporting":
			update.Set("deep_scan_run_uuid = ?", "")
		}

		if _, err := update.Exec(ctx); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "internal server error"})
		}

		return c.JSON(fiber.Map{
			"message":   "phase ready for retry",
			"scan_uuid": scanID,
			"phase":     scan.Phase,
		})
	}
}

func LinkRunToScan(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		scanID := c.Params("id")

		var body struct {
			RunUUID string `json:"run_uuid"`
			Phase   string `json:"phase"`
		}
		if err := c.BodyParser(&body); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid request body"})
		}

		if body.RunUUID == "" || body.Phase == "" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "run_uuid and phase are required"})
		}

		db := database.GetDB()
		if db == nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database not available"})
		}

		ctx := c.Context()

		var scan database.Scan
		if err := db.NewSelect().Model(&scan).Where("scan_uuid = ?", scanID).Scan(ctx); err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "scan not found"})
		}
		if errResp := verifyScanOrgAccess(c, &scan); errResp != nil {
			return errResp
		}

		res, err := db.NewUpdate().Model((*database.Run)(nil)).
			Set("scan_uuid = ?", scanID).
			Set("updated_at = ?", time.Now()).
			Where("run_uuid = ?", body.RunUUID).
			Exec(ctx)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to link run to scan"})
		}
		rows, _ := res.RowsAffected()
		if rows == 0 {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "run not found: " + body.RunUUID})
		}

		update := db.NewUpdate().Model((*database.Scan)(nil)).
			Set("status = ?", "running").
			Set("updated_at = ?", time.Now()).
			Where("scan_uuid = ?", scanID)

		switch body.Phase {
		case "discovery":
			update.Set("discovery_run_uuid = ?", body.RunUUID)
		case "easm":
			update.Set("easm_run_uuid = ?", body.RunUUID)
		case "deep_scan":
			update.Set("deep_scan_run_uuid = ?", body.RunUUID)
		default:
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "phase must be discovery, easm, or deep_scan"})
		}

		res, err = update.Exec(ctx)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "internal server error"})
		}

		rows, _ = res.RowsAffected()
		if rows == 0 {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "scan not found"})
		}

		return c.JSON(fiber.Map{
			"message":   "run linked to scan",
			"scan_uuid": scanID,
			"run_uuid":  body.RunUUID,
			"phase":     body.Phase,
		})
	}
}
