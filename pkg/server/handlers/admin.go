package handlers

import (
	"context"
	"fmt"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/ThreatlessHQ/tango/v5/pkg/product"
	"github.com/ThreatlessHQ/tango/v5/pkg/server/middleware"
	"github.com/gofiber/fiber/v2"
)

// clearScanDataConfirmation must be sent as "confirm" to clear scan data.
const clearScanDataConfirmation = "DELETE"

// ClearScanDataRequest confirms the destructive clear.
type ClearScanDataRequest struct {
	Confirm string `json:"confirm"` // must be "DELETE"
}

// isAdmin reports whether the caller may use admin-only endpoints: the
// superadmin logged in with a JWT, or anyone when the server runs with
// --no-auth. API-key callers are automation, not admins.
func isAdmin(c *fiber.Ctx, noAuth bool) bool {
	if noAuth {
		return true
	}
	if claims := product.GetProductClaims(c); claims != nil {
		return claims.Role == product.RoleAdmin || claims.Role == product.RoleSuperAdmin
	}
	claims := middleware.GetUser(c)
	if claims == nil {
		return false
	}
	username, _, ok := config.SuperadminCredentials()
	return ok && secureEqual(claims.Username, username)
}

// GetCurrentUser returns who the caller is and whether they are an admin
// @Summary Current user
// @Description Get the logged-in username and whether it has admin rights
// @Tags Auth
// @Produce json
// @Success 200 {object} map[string]interface{} "username and is_admin"
// @Security BearerAuth
// @Router /tango/api/auth/me [get]
func GetCurrentUser(noAuth bool) fiber.Handler {
	return func(c *fiber.Ctx) error {
		if claims := product.GetProductClaims(c); claims != nil {
			return c.JSON(fiber.Map{
				"username": claims.Email,
				"is_admin": claims.Role == product.RoleAdmin || claims.Role == product.RoleSuperAdmin,
			})
		}
		username := ""
		if claims := middleware.GetUser(c); claims != nil {
			username = claims.Username
		}
		return c.JSON(fiber.Map{
			"username": username,
			"is_admin": isAdmin(c, noAuth),
		})
	}
}

// ClearScanData deletes every scan, run, asset, vulnerability and related
// result across all workspaces and orgs
// @Summary Delete all scan data (admin)
// @Description Remove all scans, runs, step results, artifacts, event logs, assets, vulnerabilities and their diffs. Orgs, schedules, auth profiles and workflows are kept; files on disk are not touched. Refused while any run or scan is still active.
// @Tags Admin
// @Accept json
// @Produce json
// @Param body body ClearScanDataRequest true "Confirmation, confirm must be DELETE"
// @Success 200 {object} map[string]interface{} "Rows removed per table"
// @Failure 400 {object} map[string]interface{} "Missing confirmation"
// @Failure 403 {object} map[string]interface{} "Not an admin"
// @Failure 409 {object} map[string]interface{} "Runs or scans still active"
// @Failure 500 {object} map[string]interface{} "Failed to clear"
// @Security BearerAuth
// @Router /tango/api/admin/clear-scan-data [post]
func ClearScanData(noAuth bool) fiber.Handler {
	return func(c *fiber.Ctx) error {
		if !isAdmin(c, noAuth) {
			return c.Status(fiber.StatusForbidden).JSON(fiber.Map{
				"error":   true,
				"message": "Only an admin can delete scan data",
			})
		}

		var req ClearScanDataRequest
		if err := c.BodyParser(&req); err != nil || req.Confirm != clearScanDataConfirmation {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": fmt.Sprintf("This deletes all scan data. Send confirm=%q to proceed.", clearScanDataConfirmation),
			})
		}

		ctx := context.Background()

		runs, scans, err := database.CountActiveScanWork(ctx)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": err.Error(),
			})
		}
		if runs > 0 || scans > 0 {
			return c.Status(fiber.StatusConflict).JSON(fiber.Map{
				"error": true,
				"message": fmt.Sprintf("%d run(s) and %d scan(s) are still active. Cancel them first.",
					runs, scans),
				"active_runs":  runs,
				"active_scans": scans,
			})
		}

		result, err := database.ClearScanData(ctx)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to delete scan data: " + err.Error(),
			})
		}

		return c.JSON(fiber.Map{
			"message":    "All scan data deleted",
			"removed":    result.Tables,
			"workspaces": result.Workspaces,
		})
	}
}
