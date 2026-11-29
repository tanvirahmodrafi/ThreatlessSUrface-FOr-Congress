package handlers

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/crypto"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/ThreatlessHQ/tango/v5/pkg/product"
	"github.com/gofiber/fiber/v2"
	"github.com/uptrace/bun"
)

type contextAsset struct {
	AssetValue   string   `json:"asset_value"`
	URL          string   `json:"url,omitempty"`
	AssetType    string   `json:"asset_type,omitempty"`
	StatusCode   int      `json:"status_code,omitempty"`
	ContentType  string   `json:"content_type,omitempty"`
	Title        string   `json:"title,omitempty"`
	Technologies []string `json:"technologies,omitempty"`
	OpenPorts    []string `json:"open_ports,omitempty"`
	HostIP       string   `json:"host_ip,omitempty"`
	IsCDN        bool     `json:"is_cdn,omitempty"`
	IsWAF        bool     `json:"is_waf,omitempty"`
	Source       string   `json:"source,omitempty"`
}

type contextVuln struct {
	Title      string `json:"title"`
	Severity   string `json:"severity"`
	Confidence string `json:"confidence,omitempty"`
	AssetValue string `json:"asset_value"`
	VulnInfo   string `json:"vuln_info,omitempty"`
	VulnDesc   string `json:"description,omitempty"`
}

type deepScanContext struct {
	GeneratedAt     string            `json:"generated_at"`
	Workspace       string            `json:"workspace"`
	Targets         []string          `json:"targets"`
	Assets          []contextAsset    `json:"assets"`
	Vulnerabilities []contextVuln     `json:"vulnerabilities"`
	AuthHeaders     map[string]string `json:"auth_headers,omitempty"`
}

func GenerateDeepScanContext(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		var req struct {
			Workspace     string   `json:"workspace"`
			Targets       []string `json:"targets"`
			AuthProfileID *int64   `json:"auth_profile_id"`
		}
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid request body",
			})
		}

		if req.Workspace == "" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "workspace is required",
			})
		}
		if len(req.Targets) == 0 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "targets list is required",
			})
		}
		if len(req.Targets) > 500 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Maximum 500 targets per context request",
			})
		}

		db := database.GetDB()

		if claims.Role != product.RoleSuperAdmin {
			var ws database.Workspace
			err := db.NewSelect().Model(&ws).Where("name = ?", req.Workspace).Scan(c.Context())
			if err != nil {
				return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
					"error":   true,
					"message": "Workspace not found",
				})
			}
			if ws.OrgUUID != claims.OrgUUID {
				return c.Status(fiber.StatusForbidden).JSON(fiber.Map{
					"error":   true,
					"message": "Workspace does not belong to your organization",
				})
			}
		}

		var assets []database.Asset
		assetQ := db.NewSelect().Model(&assets).
			Where("workspace = ?", req.Workspace).
			Where("asset_value IN (?)", bun.In(req.Targets)).
			Limit(5000)
		_ = assetQ.Scan(c.Context())

		ctxAssets := make([]contextAsset, 0, len(assets))
		for _, a := range assets {
			ctxAssets = append(ctxAssets, contextAsset{
				AssetValue:   a.AssetValue,
				URL:          a.URL,
				AssetType:    a.AssetType,
				StatusCode:   a.StatusCode,
				ContentType:  a.ContentType,
				Title:        a.Title,
				Technologies: a.Technologies,
				OpenPorts:    a.OpenPorts,
				HostIP:       a.HostIP,
				IsCDN:        a.IsCDN,
				IsWAF:        a.IsWAF,
				Source:       a.Source,
			})
		}

		var vulns []database.Vulnerability
		vulnQ := db.NewSelect().Model(&vulns).
			Where("workspace = ?", req.Workspace).
			Where("asset_value IN (?)", bun.In(req.Targets)).
			Limit(5000)
		_ = vulnQ.Scan(c.Context())

		ctxVulns := make([]contextVuln, 0, len(vulns))
		for _, v := range vulns {
			ctxVulns = append(ctxVulns, contextVuln{
				Title:      v.VulnTitle,
				Severity:   v.Severity,
				Confidence: v.Confidence,
				AssetValue: v.AssetValue,
				VulnInfo:   v.VulnInfo,
				VulnDesc:   v.VulnDesc,
			})
		}

		var authHeaders map[string]string
		if req.AuthProfileID != nil {
			headers, err := resolveAuthHeaders(c, cfg, *req.AuthProfileID)
			if err == nil {
				authHeaders = headers
			}
		}

		ctx := deepScanContext{
			GeneratedAt:     time.Now().UTC().Format(time.RFC3339),
			Workspace:       req.Workspace,
			Targets:         req.Targets,
			Assets:          ctxAssets,
			Vulnerabilities: ctxVulns,
			AuthHeaders:     authHeaders,
		}

		data, err := json.MarshalIndent(ctx, "", "  ")
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to serialize context",
			})
		}

		wsDir := filepath.Join(cfg.GetWorkspacesDir(), req.Workspace)
		if err := os.MkdirAll(wsDir, 0o755); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to create workspace directory",
			})
		}

		contextPath := filepath.Join(wsDir, "deep-scan-context.json")
		if err := os.WriteFile(contextPath, data, 0o644); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to write context file",
			})
		}

		writeAuditLog(c, claims, "deep_scan.context_generated", "workspace", req.Workspace, "")

		return c.JSON(fiber.Map{
			"context_path": contextPath,
			"asset_count":  len(ctxAssets),
			"vuln_count":   len(ctxVulns),
			"has_auth":     authHeaders != nil,
		})
	}
}

func resolveAuthHeaders(c *fiber.Ctx, cfg *config.Config, profileID int64) (map[string]string, error) {
	db := database.GetDB()
	if db == nil {
		return nil, fmt.Errorf("database not available")
	}

	var profile database.AuthProfile
	if err := db.NewSelect().Model(&profile).Where("id = ?", profileID).Scan(c.Context()); err != nil {
		return nil, fmt.Errorf("auth profile not found")
	}

	key := getEncryptionKey(cfg)
	decrypted, err := crypto.Decrypt(profile.EncryptedData, key)
	if err != nil {
		return nil, fmt.Errorf("failed to decrypt credentials")
	}

	var creds map[string]string
	if err := json.Unmarshal(decrypted, &creds); err != nil {
		return nil, fmt.Errorf("invalid credential format")
	}

	return credsToHeaders(profile.AuthType, creds), nil
}

func credsToHeaders(authType string, creds map[string]string) map[string]string {
	headers := make(map[string]string)
	switch authType {
	case database.AuthTypeCookie:
		if v, ok := creds["cookie"]; ok {
			headers["Cookie"] = v
		} else if v, ok := creds["value"]; ok {
			headers["Cookie"] = v
		}
	case database.AuthTypeBearer:
		if v, ok := creds["token"]; ok {
			headers["Authorization"] = "Bearer " + v
		}
	case database.AuthTypeBasic:
		user := creds["username"]
		pass := creds["password"]
		encoded := base64.StdEncoding.EncodeToString([]byte(user + ":" + pass))
		headers["Authorization"] = "Basic " + encoded
	case database.AuthTypeCustomHeaders:
		for k, v := range creds {
			headers[k] = v
		}
	case database.AuthTypeOAuth:
		if v, ok := creds["access_token"]; ok {
			headers["Authorization"] = "Bearer " + v
		}
	}
	return headers
}

func GetAuthProfileHeaders(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		id := c.Params("id")
		db := database.GetDB()
		if db == nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Database not available",
			})
		}

		orgUUID, errResp := ResolveOrgQuery(c.Context(), c)
		if errResp != nil {
			return errResp
		}

		var profile database.AuthProfile
		q := db.NewSelect().Model(&profile).Where("id = ?", id)
		if orgUUID != "" {
			q.Where("org_uuid = ?", orgUUID)
		}
		if err := q.Scan(c.Context()); err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
				"error":   true,
				"message": "Auth profile not found",
			})
		}

		key := getEncryptionKey(cfg)
		decrypted, err := crypto.Decrypt(profile.EncryptedData, key)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to decrypt credentials",
			})
		}

		var creds map[string]string
		if err := json.Unmarshal(decrypted, &creds); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid credential format",
			})
		}

		headers := credsToHeaders(profile.AuthType, creds)

		return c.JSON(fiber.Map{
			"headers":   headers,
			"auth_type": profile.AuthType,
		})
	}
}
