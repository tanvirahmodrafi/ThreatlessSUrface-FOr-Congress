package handlers

import (
	"fmt"
	"time"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/ThreatlessHQ/tango/v5/pkg/product"
	"github.com/gofiber/fiber/v2"
	"github.com/uptrace/bun"
)

func resolveTriageWorkspace(c *fiber.Ctx, claims *product.ProductClaims) (*bun.DB, error) {
	workspace := c.Query("workspace")
	if workspace == "" {
		_ = c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
			"error":   true,
			"message": "workspace query parameter is required",
		})
		return nil, fmt.Errorf("workspace required")
	}

	if claims.Role != product.RoleSuperAdmin {
		db := database.GetDB()
		var ws database.Workspace
		err := db.NewSelect().Model(&ws).Where("name = ?", workspace).Scan(c.Context())
		if err != nil {
			_ = c.Status(fiber.StatusNotFound).JSON(fiber.Map{
				"error":   true,
				"message": "Workspace not found",
			})
			return nil, fmt.Errorf("workspace not found")
		}
		if ws.OrgUUID != claims.OrgUUID {
			_ = c.Status(fiber.StatusForbidden).JSON(fiber.Map{
				"error":   true,
				"message": "Workspace does not belong to your organization",
			})
			return nil, fmt.Errorf("workspace forbidden")
		}
	}

	scanDB := database.GetScanDB(workspace)
	if scanDB == nil {
		_ = c.Status(fiber.StatusNotFound).JSON(fiber.Map{
			"error":   true,
			"message": "Workspace not found",
		})
		return nil, fmt.Errorf("workspace DB unavailable")
	}

	return scanDB, nil
}

func TriageAsset(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		assetID := c.Params("id")

		var req struct {
			Scope    *string `json:"triage_scope"`
			Priority *string `json:"triage_priority"`
			Owner    *string `json:"triage_owner"`
			Notes    *string `json:"triage_notes"`
		}
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid request body",
			})
		}

		if req.Scope == nil && req.Priority == nil && req.Owner == nil && req.Notes == nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "No triage fields provided",
			})
		}

		scanDB, err := resolveTriageWorkspace(c, claims)
		if err != nil {
			return nil
		}

		var asset database.Asset
		if err := scanDB.NewSelect().Model(&asset).Where("id = ?", assetID).Scan(c.Context()); err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
				"error":   true,
				"message": "Asset not found",
			})
		}

		now := time.Now()
		q := scanDB.NewUpdate().TableExpr("assets")
		if req.Scope != nil {
			q = q.Set("triage_scope = ?", *req.Scope)
		}
		if req.Priority != nil {
			q = q.Set("triage_priority = ?", *req.Priority)
		}
		if req.Owner != nil {
			q = q.Set("triage_owner = ?", *req.Owner)
		}
		if req.Notes != nil {
			q = q.Set("triage_notes = ?", *req.Notes)
		}
		q = q.Set("triaged_at = ?", now).
			Set("triaged_by_uuid = ?", claims.UserUUID).
			Where("id = ?", assetID)

		if _, err := q.Exec(c.Context()); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to update asset triage",
			})
		}

		writeAuditLog(c, claims, "asset.triaged", "asset", assetID, "")

		return c.JSON(fiber.Map{"message": "Asset triage updated"})
	}
}

func TriageVulnerability(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		vulnID := c.Params("id")

		var req struct {
			Status   *string `json:"triage_status"`
			Priority *string `json:"triage_priority"`
			Owner    *string `json:"triage_owner"`
			Notes    *string `json:"triage_notes"`
			DueDate  *string `json:"triage_due_date"`
		}
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid request body",
			})
		}

		if req.Status == nil && req.Priority == nil && req.Owner == nil && req.Notes == nil && req.DueDate == nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "No triage fields provided",
			})
		}

		scanDB, err := resolveTriageWorkspace(c, claims)
		if err != nil {
			return nil
		}

		var vuln database.Vulnerability
		if err := scanDB.NewSelect().Model(&vuln).Where("id = ?", vulnID).Scan(c.Context()); err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
				"error":   true,
				"message": "Vulnerability not found",
			})
		}

		now := time.Now()
		q := scanDB.NewUpdate().TableExpr("vulnerabilities")
		if req.Status != nil {
			q = q.Set("triage_status = ?", *req.Status)
		}
		if req.Priority != nil {
			q = q.Set("triage_priority = ?", *req.Priority)
		}
		if req.Owner != nil {
			q = q.Set("triage_owner = ?", *req.Owner)
		}
		if req.Notes != nil {
			q = q.Set("triage_notes = ?", *req.Notes)
		}
		if req.DueDate != nil {
			q = q.Set("triage_due_date = ?", *req.DueDate)
		}
		q = q.Set("triaged_at = ?", now).
			Set("triaged_by_uuid = ?", claims.UserUUID).
			Where("id = ?", vulnID)

		if _, err := q.Exec(c.Context()); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to update vulnerability triage",
			})
		}

		writeAuditLog(c, claims, "vulnerability.triaged", "vulnerability", vulnID, "")

		return c.JSON(fiber.Map{"message": "Vulnerability triage updated"})
	}
}

func TriageAssetByValue(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		var req struct {
			AssetValue string  `json:"asset_value"`
			Workspace  string  `json:"workspace"`
			Scope      *string `json:"triage_scope"`
			Priority   *string `json:"triage_priority"`
			Owner      *string `json:"triage_owner"`
		}
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid request body",
			})
		}

		if req.AssetValue == "" || req.Workspace == "" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "asset_value and workspace are required",
			})
		}

		if req.Scope == nil && req.Priority == nil && req.Owner == nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "No triage fields provided",
			})
		}

		c.Request().URI().QueryArgs().Set("workspace", req.Workspace)
		scanDB, err := resolveTriageWorkspace(c, claims)
		if err != nil {
			return nil
		}

		now := time.Now()
		q := scanDB.NewUpdate().TableExpr("assets")
		if req.Scope != nil {
			q = q.Set("triage_scope = ?", *req.Scope)
		}
		if req.Priority != nil {
			q = q.Set("triage_priority = ?", *req.Priority)
		}
		if req.Owner != nil {
			q = q.Set("triage_owner = ?", *req.Owner)
		}
		q = q.Set("triaged_at = ?", now).
			Set("triaged_by_uuid = ?", claims.UserUUID).
			Where("asset_value = ? OR asset_value LIKE ?", req.AssetValue, "%://"+req.AssetValue+"/%")

		result, execErr := q.Exec(c.Context())
		if execErr != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to update asset triage",
			})
		}

		rows, _ := result.RowsAffected()
		writeAuditLog(c, claims, "asset.triaged_by_value", "asset", req.AssetValue, req.Workspace)

		return c.JSON(fiber.Map{
			"message": "Asset triage updated",
			"matched": rows,
		})
	}
}

func BulkTriageAssets(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		var req struct {
			AssetIDs []int64 `json:"asset_ids"`
			Scope    *string `json:"triage_scope"`
			Priority *string `json:"triage_priority"`
			Owner    *string `json:"triage_owner"`
		}
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid request body",
			})
		}

		if len(req.AssetIDs) == 0 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "asset_ids is required",
			})
		}

		if len(req.AssetIDs) > 500 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Maximum 500 asset IDs per request",
			})
		}

		if req.Scope == nil && req.Priority == nil && req.Owner == nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "No triage fields provided",
			})
		}

		scanDB, err := resolveTriageWorkspace(c, claims)
		if err != nil {
			return nil
		}

		now := time.Now()
		q := scanDB.NewUpdate().TableExpr("assets")
		if req.Scope != nil {
			q = q.Set("triage_scope = ?", *req.Scope)
		}
		if req.Priority != nil {
			q = q.Set("triage_priority = ?", *req.Priority)
		}
		if req.Owner != nil {
			q = q.Set("triage_owner = ?", *req.Owner)
		}
		q = q.Set("triaged_at = ?", now).
			Set("triaged_by_uuid = ?", claims.UserUUID).
			Where("id IN (?)", bun.In(req.AssetIDs))

		if _, err = q.Exec(c.Context()); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to bulk triage assets",
			})
		}

		writeAuditLog(c, claims, "asset.bulk_triaged", "asset", fmt.Sprintf("%d assets", len(req.AssetIDs)), "")

		return c.JSON(fiber.Map{
			"message": "Bulk triage updated",
			"count":   len(req.AssetIDs),
		})
	}
}

func BulkTriageVulnerabilities(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		var req struct {
			VulnIDs  []int64 `json:"vuln_ids"`
			Status   *string `json:"triage_status"`
			Priority *string `json:"triage_priority"`
			Owner    *string `json:"triage_owner"`
			DueDate  *string `json:"triage_due_date"`
		}
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid request body",
			})
		}

		if len(req.VulnIDs) == 0 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "vuln_ids is required",
			})
		}

		if len(req.VulnIDs) > 500 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Maximum 500 vulnerability IDs per request",
			})
		}

		if req.Status == nil && req.Priority == nil && req.Owner == nil && req.DueDate == nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "No triage fields provided",
			})
		}

		scanDB, err := resolveTriageWorkspace(c, claims)
		if err != nil {
			return nil
		}

		now := time.Now()
		q := scanDB.NewUpdate().TableExpr("vulnerabilities")
		if req.Status != nil {
			q = q.Set("triage_status = ?", *req.Status)
		}
		if req.Priority != nil {
			q = q.Set("triage_priority = ?", *req.Priority)
		}
		if req.Owner != nil {
			q = q.Set("triage_owner = ?", *req.Owner)
		}
		if req.DueDate != nil {
			q = q.Set("triage_due_date = ?", *req.DueDate)
		}
		q = q.Set("triaged_at = ?", now).
			Set("triaged_by_uuid = ?", claims.UserUUID).
			Where("id IN (?)", bun.In(req.VulnIDs))

		if _, err = q.Exec(c.Context()); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to bulk triage vulnerabilities",
			})
		}

		writeAuditLog(c, claims, "vulnerability.bulk_triaged", "vulnerability", fmt.Sprintf("%d vulnerabilities", len(req.VulnIDs)), "")

		return c.JSON(fiber.Map{
			"message": "Bulk triage updated",
			"count":   len(req.VulnIDs),
		})
	}
}
