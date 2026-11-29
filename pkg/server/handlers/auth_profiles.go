package handlers

import (
	"encoding/json"
	"time"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/crypto"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/gofiber/fiber/v2"
)

type createAuthProfileRequest struct {
	Name          string   `json:"name"`
	OrgUUID       string   `json:"org_uuid"`
	AuthType      string   `json:"auth_type"`
	Credentials   any      `json:"credentials"`
	TargetDomains []string `json:"target_domains"`
	Tags          []string `json:"tags"`
	AutoApproved  bool     `json:"auto_approved"`
}

type updateAuthProfileRequest struct {
	Name          *string  `json:"name,omitempty"`
	AuthType      *string  `json:"auth_type,omitempty"`
	Credentials   any      `json:"credentials,omitempty"`
	TargetDomains []string `json:"target_domains,omitempty"`
	Tags          []string `json:"tags,omitempty"`
	IsEnabled     *bool    `json:"is_enabled,omitempty"`
	AutoApproved  *bool    `json:"auto_approved,omitempty"`
}

type authProfileResponse struct {
	ID            int64    `json:"id"`
	Name          string   `json:"name"`
	OrgUUID       string   `json:"org_uuid"`
	AuthType      string   `json:"auth_type"`
	TargetDomains []string `json:"target_domains"`
	Tags          []string `json:"tags,omitempty"`
	IsEnabled     bool     `json:"is_enabled"`
	AutoApproved  bool     `json:"auto_approved"`
	CreatedAt     string   `json:"created_at"`
	UpdatedAt     string   `json:"updated_at"`
}

func toAuthProfileResponse(ap *database.AuthProfile) authProfileResponse {
	return authProfileResponse{
		ID:            ap.ID,
		Name:          ap.Name,
		OrgUUID:       ap.OrgUUID,
		AuthType:      ap.AuthType,
		TargetDomains: ap.TargetDomains,
		Tags:          ap.Tags,
		IsEnabled:     ap.IsEnabled,
		AutoApproved:  ap.AutoApproved,
		CreatedAt:     ap.CreatedAt.Format(time.RFC3339),
		UpdatedAt:     ap.UpdatedAt.Format(time.RFC3339),
	}
}

const defaultEncryptionKey = "tango-default-encryption-key"

func isDefaultEncryptionKey(cfg *config.Config) bool {
	return cfg.Server.JWT.SecretSigningKey == ""
}

func getEncryptionKey(cfg *config.Config) []byte {
	secret := cfg.Server.JWT.SecretSigningKey
	if secret == "" {
		secret = defaultEncryptionKey
	}
	return crypto.DeriveKey(secret)
}

func ListAuthProfiles(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		db := database.GetDB()
		if db == nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database not available"})
		}

		orgUUID, errResp := ResolveOrgQuery(c.Context(), c)
		if errResp != nil {
			return errResp
		}

		var profiles []database.AuthProfile
		query := db.NewSelect().Model(&profiles).OrderExpr("created_at DESC")

		if orgUUID != "" {
			query.Where("org_uuid = ?", orgUUID)
		}

		if err := query.Scan(c.Context()); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "internal server error"})
		}

		resp := make([]authProfileResponse, len(profiles))
		for i := range profiles {
			resp[i] = toAuthProfileResponse(&profiles[i])
		}

		return c.JSON(fiber.Map{"data": resp, "total": len(resp)})
	}
}

func CreateAuthProfile(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		var req createAuthProfileRequest
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid request body"})
		}

		if req.Name == "" || req.AuthType == "" || req.Credentials == nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "name, auth_type, and credentials are required"})
		}

		if isDefaultEncryptionKey(cfg) {
			return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{
				"error": "server.jwt.secret_signing_key must be configured before storing auth profiles",
			})
		}

		validTypes := map[string]bool{
			database.AuthTypeCookie: true, database.AuthTypeBearer: true,
			database.AuthTypeBasic: true, database.AuthTypeOAuth: true,
			database.AuthTypeCustomHeaders: true,
		}
		if !validTypes[req.AuthType] {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid auth_type"})
		}

		credJSON, err := json.Marshal(req.Credentials)
		if err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid credentials format"})
		}

		key := getEncryptionKey(cfg)
		encrypted, err := crypto.Encrypt(credJSON, key)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to encrypt credentials"})
		}

		db := database.GetDB()
		if db == nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database not available"})
		}

		orgUUID := req.OrgUUID
		if orgUUID == "" {
			orgUUID = database.DefaultOrgUUID
		}

		profile := &database.AuthProfile{
			Name:          req.Name,
			OrgUUID:       orgUUID,
			AuthType:      req.AuthType,
			EncryptedData: encrypted,
			TargetDomains: req.TargetDomains,
			Tags:          req.Tags,
			IsEnabled:     true,
			AutoApproved:  req.AutoApproved,
			CreatedAt:     time.Now(),
			UpdatedAt:     time.Now(),
		}

		if _, err := db.NewInsert().Model(profile).Exec(c.Context()); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "internal server error"})
		}

		return c.Status(fiber.StatusCreated).JSON(fiber.Map{"data": toAuthProfileResponse(profile)})
	}
}

func GetAuthProfile(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		id := c.Params("id")
		db := database.GetDB()
		if db == nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database not available"})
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
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "auth profile not found"})
		}

		return c.JSON(fiber.Map{"data": toAuthProfileResponse(&profile)})
	}
}

func UpdateAuthProfile(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		id := c.Params("id")
		db := database.GetDB()
		if db == nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database not available"})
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
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "auth profile not found"})
		}

		var req updateAuthProfileRequest
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid request body"})
		}

		if req.Name != nil {
			profile.Name = *req.Name
		}
		if req.AuthType != nil {
			profile.AuthType = *req.AuthType
		}
		if req.Credentials != nil {
			credJSON, err := json.Marshal(req.Credentials)
			if err != nil {
				return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "invalid credentials format"})
			}
			key := getEncryptionKey(cfg)
			encrypted, err := crypto.Encrypt(credJSON, key)
			if err != nil {
				return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "failed to encrypt credentials"})
			}
			profile.EncryptedData = encrypted
		}
		if req.TargetDomains != nil {
			profile.TargetDomains = req.TargetDomains
		}
		if req.Tags != nil {
			profile.Tags = req.Tags
		}
		if req.IsEnabled != nil {
			profile.IsEnabled = *req.IsEnabled
		}
		if req.AutoApproved != nil {
			profile.AutoApproved = *req.AutoApproved
		}
		profile.UpdatedAt = time.Now()

		if _, err := db.NewUpdate().Model(&profile).WherePK().Exec(c.Context()); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "internal server error"})
		}

		return c.JSON(fiber.Map{"data": toAuthProfileResponse(&profile)})
	}
}

func DeleteAuthProfile(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		id := c.Params("id")
		db := database.GetDB()
		if db == nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database not available"})
		}

		q := db.NewDelete().Model((*database.AuthProfile)(nil)).Where("id = ?", id)
		orgUUID, errResp := ResolveOrgQuery(c.Context(), c)
		if errResp != nil {
			return errResp
		}
		if orgUUID != "" {
			q.Where("org_uuid = ?", orgUUID)
		}
		res, err := q.Exec(c.Context())
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "internal server error"})
		}

		rows, _ := res.RowsAffected()
		if rows == 0 {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "auth profile not found"})
		}

		return c.JSON(fiber.Map{"message": "auth profile deleted"})
	}
}

func TestAuthProfile(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		id := c.Params("id")
		db := database.GetDB()
		if db == nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "database not available"})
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
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "auth profile not found"})
		}

		key := getEncryptionKey(cfg)
		_, err := crypto.Decrypt(profile.EncryptedData, key)
		if err != nil {
			return c.JSON(fiber.Map{"valid": false, "error": "failed to decrypt credentials"})
		}

		return c.JSON(fiber.Map{"valid": true, "auth_type": profile.AuthType, "name": profile.Name})
	}
}
