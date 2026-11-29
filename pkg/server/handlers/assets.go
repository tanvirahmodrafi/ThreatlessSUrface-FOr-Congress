package handlers

import (
	"context"
	"strconv"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/gofiber/fiber/v2"
	"github.com/uptrace/bun"
)

// ListAssets handles listing assets with pagination and filtering
// @Summary List assets
// @Description Get a paginated list of assets with optional filtering
// @Tags Assets
// @Produce json
// @Param workspace query string false "Filter by workspace name"
// @Param org query string false "Filter by org name or UUID (omit for all orgs)"
// @Param search query string false "Search in asset_value, url, title, host_ip"
// @Param status_code query int false "Filter by HTTP status code"
// @Param offset query int false "Number of records to skip" default(0)
// @Param limit query int false "Maximum number of records to return" default(20)
// @Success 200 {object} map[string]interface{} "List of assets with pagination"
// @Failure 400 {object} map[string]interface{} "Unknown org"
// @Failure 500 {object} map[string]interface{} "Failed to fetch assets"
// @Security BearerAuth
// @Router /tango/api/assets [get]
func ListAssets(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		// Parse query parameters
		workspace := c.Query("workspace")
		search := c.Query("search")
		assetType := c.Query("type")
		source := c.Query("source")
		statusCode, _ := strconv.Atoi(c.Query("status_code", "0"))
		offset, _ := strconv.Atoi(c.Query("offset", "0"))
		limit, _ := strconv.Atoi(c.Query("limit", "20"))

		// Validate pagination
		if offset < 0 {
			offset = 0
		}
		if limit <= 0 {
			limit = 20
		}
		if limit > 10000 {
			limit = 10000
		}

		ctx := context.Background()

		orgUUID, errResp := ResolveOrgQuery(ctx, c)
		if errResp != nil {
			return errResp
		}

		// Get assets from database
		result, err := database.ListAssets(ctx, database.AssetQuery{
			Workspace:  workspace,
			OrgUUID:    orgUUID,
			Search:     search,
			AssetType:  assetType,
			Source:     source,
			StatusCode: statusCode,
			Offset:     offset,
			Limit:      limit,
		})
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": err.Error(),
			})
		}

		data := result.Data
		if data == nil {
			data = []database.Asset{}
		}
		return c.JSON(fiber.Map{
			"data": data,
			"pagination": fiber.Map{
				"total":  result.TotalCount,
				"offset": result.Offset,
				"limit":  result.Limit,
			},
		})
	}
}

// GetAsset handles getting a single asset by ID
// @Summary Get asset by ID
// @Description Get a single asset by its ID
// @Tags Assets
// @Produce json
// @Param id path int true "Asset ID"
// @Success 200 {object} map[string]interface{} "Asset details"
// @Failure 400 {object} map[string]interface{} "Invalid ID"
// @Failure 404 {object} map[string]interface{} "Asset not found"
// @Security BearerAuth
// @Router /tango/api/assets/{id} [get]
func GetAsset(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		idStr := c.Params("id")
		id, err := strconv.ParseInt(idStr, 10, 64)
		if err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid asset ID",
			})
		}

		ctx := context.Background()

		orgUUID, errResp := ResolveOrgQuery(ctx, c)
		if errResp != nil {
			return errResp
		}

		workspace := c.Query("workspace")
		asset, err := database.GetAssetByID(ctx, workspace, orgUUID, id)
		if err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
				"error":   true,
				"message": "Asset not found",
			})
		}

		return c.JSON(fiber.Map{
			"data": asset,
		})
	}
}

func ListScoredAssets(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		workspace := c.Query("workspace")
		if workspace == "" && database.PerWorkspaceScanDBs() {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "workspace parameter is required",
			})
		}

		minScore, _ := strconv.ParseFloat(c.Query("min_score", "0"), 64)
		offset, _ := strconv.Atoi(c.Query("offset", "0"))
		limit, _ := strconv.Atoi(c.Query("limit", "50"))

		if offset < 0 {
			offset = 0
		}
		if limit <= 0 {
			limit = 50
		}
		if limit > 500 {
			limit = 500
		}

		ctx := context.Background()

		orgUUID, errResp := ResolveOrgQuery(ctx, c)
		if errResp != nil {
			return errResp
		}

		db := database.GetScanDB(workspace)
		if db == nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database not available"})
		}

		applyFilters := func(q *bun.SelectQuery) *bun.SelectQuery {
			q = q.Where("attack_surface_score >= ?", minScore)
			if workspace != "" {
				q = q.Where("workspace = ?", workspace)
			}
			if orgUUID != "" {
				q = q.Where("org_uuid = ?", orgUUID)
			}
			return q
		}

		countQuery := db.NewSelect().Model((*database.Asset)(nil))
		countQuery = applyFilters(countQuery)
		total, err := countQuery.Count(ctx)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": err.Error()})
		}

		var assets []database.Asset
		dataQuery := db.NewSelect().Model(&assets)
		dataQuery = applyFilters(dataQuery)
		err = dataQuery.
			Order("attack_surface_score DESC").
			Offset(offset).
			Limit(limit).
			Scan(ctx)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": err.Error()})
		}

		return c.JSON(fiber.Map{
			"data": assets,
			"pagination": fiber.Map{
				"total":  total,
				"offset": offset,
				"limit":  limit,
			},
		})
	}
}
