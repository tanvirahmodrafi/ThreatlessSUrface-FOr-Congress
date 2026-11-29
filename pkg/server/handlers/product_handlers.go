package handlers

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/ThreatlessHQ/tango/v5/pkg/product"
	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"github.com/uptrace/bun"
)

var validRoles = map[string]bool{
	product.RoleSuperAdmin: true,
	product.RoleAdmin:      true,
	product.RoleAnalyst:    true,
	product.RoleViewer:     true,
}

func isValidEmail(email string) bool {
	at := strings.LastIndex(email, "@")
	if at < 1 {
		return false
	}
	domain := email[at+1:]
	if domain == "" {
		return false
	}
	dot := strings.LastIndex(domain, ".")
	if dot < 1 || dot >= len(domain)-1 {
		return false
	}
	return true
}

func ListProductUsers(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		db := database.GetDB()

		countQ := db.NewSelect().Model((*product.User)(nil)).Where("org_uuid = ?", claims.OrgUUID)
		if status := c.Query("status"); status != "" {
			countQ = countQ.Where("status = ?", status)
		}
		total, err := countQ.Count(c.Context())
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to count users",
			})
		}

		var users []product.User
		q := db.NewSelect().Model(&users).Where("org_uuid = ?", claims.OrgUUID)
		if status := c.Query("status"); status != "" {
			q = q.Where("status = ?", status)
		}

		limit := c.QueryInt("limit", 50)
		if limit > 500 {
			limit = 500
		}
		offset := c.QueryInt("offset", 0)
		q = q.Order("created_at DESC").Limit(limit).Offset(offset)

		if err := q.Scan(c.Context()); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to list users",
			})
		}

		return c.JSON(fiber.Map{
			"users": users,
			"total": total,
		})
	}
}

func CreateProductUser(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		var req struct {
			Email    string `json:"email"`
			Username string `json:"username"`
			Password string `json:"password"`
			Role     string `json:"role"`
		}
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid request body",
			})
		}

		if req.Email == "" || req.Username == "" || req.Password == "" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Email, username, and password are required",
			})
		}

		if !isValidEmail(req.Email) {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid email address",
			})
		}

		if len(req.Password) < 10 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Password must be at least 10 characters",
			})
		}

		role := req.Role
		if role == "" {
			role = product.RoleAnalyst
		}
		if !validRoles[role] {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid role. Must be one of: super_admin, admin, analyst, viewer",
			})
		}
		if role == product.RoleSuperAdmin && claims.Role != product.RoleSuperAdmin {
			return c.Status(fiber.StatusForbidden).JSON(fiber.Map{
				"error":   true,
				"message": "Only super_admin can create super_admin users",
			})
		}

		db := database.GetDB()

		var planCfg product.PlanConfig
		err := db.NewSelect().Model(&planCfg).Where("org_uuid = ?", claims.OrgUUID).Scan(c.Context())
		if err == nil {
			var userCount int
			userCount, err = db.NewSelect().Model((*product.User)(nil)).
				Where("org_uuid = ?", claims.OrgUUID).
				Where("status = ?", product.UserStatusActive).
				Count(c.Context())
			if err == nil && userCount >= planCfg.MaxUsers {
				return c.Status(fiber.StatusForbidden).JSON(fiber.Map{
					"error":   true,
					"message": "User limit reached for your plan",
				})
			}
		}

		hash, err := product.HashPassword(req.Password)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to hash password",
			})
		}

		user := &product.User{
			UUID:               uuid.New().String(),
			Email:              req.Email,
			Username:           req.Username,
			PasswordHash:       hash,
			Role:               role,
			OrgUUID:            claims.OrgUUID,
			Status:             product.UserStatusActive,
			MustChangePassword: true,
			CreatedAt:          time.Now(),
			UpdatedAt:          time.Now(),
		}

		_, err = db.NewInsert().Model(user).Exec(c.Context())
		if err != nil {
			if strings.Contains(err.Error(), "UNIQUE") || strings.Contains(err.Error(), "duplicate") {
				return c.Status(fiber.StatusConflict).JSON(fiber.Map{
					"error":   true,
					"message": "User with this email already exists",
				})
			}
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to create user",
			})
		}

		writeAuditLog(c, claims, "user.created", "user", user.UUID, "")

		user.PasswordHash = ""
		return c.Status(fiber.StatusCreated).JSON(fiber.Map{
			"user": user,
		})
	}
}

func GetProductUser(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		userUUID := c.Params("uuid")
		db := database.GetDB()

		var user product.User
		err := db.NewSelect().Model(&user).
			Where("uuid = ?", userUUID).
			Where("org_uuid = ?", claims.OrgUUID).
			Scan(c.Context())
		if err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
				"error":   true,
				"message": "User not found",
			})
		}

		return c.JSON(fiber.Map{"user": user})
	}
}

func UpdateProductUser(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		userUUID := c.Params("uuid")
		db := database.GetDB()

		var user product.User
		err := db.NewSelect().Model(&user).
			Where("uuid = ?", userUUID).
			Where("org_uuid = ?", claims.OrgUUID).
			Scan(c.Context())
		if err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
				"error":   true,
				"message": "User not found",
			})
		}

		var req struct {
			Username *string `json:"username"`
			Role     *string `json:"role"`
			Status   *string `json:"status"`
		}
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid request body",
			})
		}

		columns := []string{"updated_at"}
		user.UpdatedAt = time.Now()

		if req.Username != nil {
			user.Username = *req.Username
			columns = append(columns, "username")
		}
		if req.Role != nil {
			if !validRoles[*req.Role] {
				return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
					"error":   true,
					"message": "Invalid role. Must be one of: super_admin, admin, analyst, viewer",
				})
			}
			if *req.Role == product.RoleSuperAdmin && claims.Role != product.RoleSuperAdmin {
				return c.Status(fiber.StatusForbidden).JSON(fiber.Map{
					"error":   true,
					"message": "Only super_admin can assign super_admin role",
				})
			}
			user.Role = *req.Role
			columns = append(columns, "role")
		}
		if req.Status != nil {
			if *req.Status != product.UserStatusActive && *req.Status != product.UserStatusDisabled {
				return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
					"error":   true,
					"message": "Invalid status. Must be one of: active, disabled",
				})
			}
			user.Status = *req.Status
			columns = append(columns, "status")
		}

		_, err = db.NewUpdate().Model(&user).Column(columns...).WherePK().Exec(c.Context())
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to update user",
			})
		}

		writeAuditLog(c, claims, "user.updated", "user", userUUID, "")

		return c.JSON(fiber.Map{"user": user})
	}
}

func DeleteProductUser(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		userUUID := c.Params("uuid")

		if userUUID == claims.UserUUID {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Cannot delete your own account",
			})
		}

		db := database.GetDB()
		var user product.User
		err := db.NewSelect().Model(&user).
			Where("uuid = ?", userUUID).
			Where("org_uuid = ?", claims.OrgUUID).
			Scan(c.Context())
		if err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
				"error":   true,
				"message": "User not found",
			})
		}

		user.Status = product.UserStatusDisabled
		user.UpdatedAt = time.Now()
		_, err = db.NewUpdate().Model(&user).Column("status", "updated_at").WherePK().Exec(c.Context())
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to disable user",
			})
		}

		writeAuditLog(c, claims, "user.deleted", "user", userUUID, "")

		return c.JSON(fiber.Map{"message": "User disabled"})
	}
}

func ListAuditLogs(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		db := database.GetDB()

		countQ := db.NewSelect().Model((*product.AuditLog)(nil))
		if claims.Role != product.RoleSuperAdmin {
			countQ = countQ.Where("al.user_uuid IN (SELECT uuid FROM users WHERE org_uuid = ?)", claims.OrgUUID)
		}
		if action := c.Query("action"); action != "" {
			countQ = countQ.Where("al.action = ?", action)
		}
		if userUUID := c.Query("user_uuid"); userUUID != "" {
			countQ = countQ.Where("al.user_uuid = ?", userUUID)
		}
		if userEmail := c.Query("user_email"); userEmail != "" {
			countQ = countQ.Where("al.user_email LIKE ?", "%"+userEmail+"%")
		}
		total, err := countQ.Count(c.Context())
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to count audit logs",
			})
		}

		var logs []product.AuditLog
		q := db.NewSelect().Model(&logs)
		if claims.Role != product.RoleSuperAdmin {
			q = q.Where("al.user_uuid IN (SELECT uuid FROM users WHERE org_uuid = ?)", claims.OrgUUID)
		}
		if action := c.Query("action"); action != "" {
			q = q.Where("al.action = ?", action)
		}
		if userUUID := c.Query("user_uuid"); userUUID != "" {
			q = q.Where("al.user_uuid = ?", userUUID)
		}
		if userEmail := c.Query("user_email"); userEmail != "" {
			q = q.Where("al.user_email LIKE ?", "%"+userEmail+"%")
		}

		limit := c.QueryInt("limit", 50)
		if limit > 200 {
			limit = 200
		}
		offset := c.QueryInt("offset", 0)

		q = q.Order("al.created_at DESC").Limit(limit).Offset(offset)

		if err := q.Scan(c.Context()); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to list audit logs",
			})
		}

		return c.JSON(fiber.Map{
			"audit_logs": logs,
			"total":      total,
		})
	}
}

func GetPlanConfig(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		db := database.GetDB()
		var plan product.PlanConfig
		err := db.NewSelect().Model(&plan).Where("org_uuid = ?", claims.OrgUUID).Scan(c.Context())
		if err != nil {
			return c.JSON(fiber.Map{
				"plan": fiber.Map{
					"plan_name":                "starter",
					"max_domains":              5,
					"max_subdomains":           500,
					"max_deep_scans_per_month": 50,
					"max_users":                5,
					"max_api_keys":             3,
					"deep_scans_used":          0,
				},
			})
		}

		return c.JSON(fiber.Map{"plan": plan})
	}
}

func UpdatePlanConfig(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		var req struct {
			PlanName             *string `json:"plan_name"`
			MaxDomains           *int    `json:"max_domains"`
			MaxSubdomains        *int    `json:"max_subdomains"`
			MaxDeepScansPerMonth *int    `json:"max_deep_scans_per_month"`
			MaxUsers             *int    `json:"max_users"`
			MaxAPIKeys           *int    `json:"max_api_keys"`
		}
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid request body",
			})
		}

		for _, v := range []*int{req.MaxDomains, req.MaxSubdomains, req.MaxDeepScansPerMonth, req.MaxUsers, req.MaxAPIKeys} {
			if v != nil && *v < 0 {
				return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
					"error":   true,
					"message": "Plan limits must be non-negative",
				})
			}
		}

		db := database.GetDB()
		var plan product.PlanConfig
		err := db.NewSelect().Model(&plan).Where("org_uuid = ?", claims.OrgUUID).Scan(c.Context())
		if err != nil {
			plan = product.PlanConfig{
				OrgUUID:              claims.OrgUUID,
				PlanName:             "starter",
				MaxDomains:           5,
				MaxSubdomains:        500,
				MaxDeepScansPerMonth: 50,
				MaxUsers:             5,
				MaxAPIKeys:           3,
				CurrentPeriodStart:   time.Now(),
				CreatedAt:            time.Now(),
				UpdatedAt:            time.Now(),
			}
		}

		if req.PlanName != nil {
			plan.PlanName = *req.PlanName
		}
		if req.MaxDomains != nil {
			plan.MaxDomains = *req.MaxDomains
		}
		if req.MaxSubdomains != nil {
			plan.MaxSubdomains = *req.MaxSubdomains
		}
		if req.MaxDeepScansPerMonth != nil {
			plan.MaxDeepScansPerMonth = *req.MaxDeepScansPerMonth
		}
		if req.MaxUsers != nil {
			plan.MaxUsers = *req.MaxUsers
		}
		if req.MaxAPIKeys != nil {
			plan.MaxAPIKeys = *req.MaxAPIKeys
		}
		plan.UpdatedAt = time.Now()

		if plan.ID == 0 {
			_, err = db.NewInsert().Model(&plan).Exec(c.Context())
		} else {
			_, err = db.NewUpdate().Model(&plan).WherePK().Exec(c.Context())
		}
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to update plan",
			})
		}

		writeAuditLog(c, claims, "plan.updated", "plan_config", claims.OrgUUID, "")

		return c.JSON(fiber.Map{"plan": plan})
	}
}

func ListAPIKeys(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		db := database.GetDB()
		var keys []product.APIKey
		err := db.NewSelect().Model(&keys).
			Where("org_uuid = ?", claims.OrgUUID).
			Order("created_at DESC").
			Scan(c.Context())
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to list API keys",
			})
		}

		return c.JSON(fiber.Map{
			"api_keys": keys,
			"total":    len(keys),
		})
	}
}

func CreateAPIKey(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		var req struct {
			Name       string `json:"name"`
			Permission string `json:"permission"`
			ExpiresIn  int    `json:"expires_in_days"`
		}
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid request body",
			})
		}

		if req.Name == "" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Name is required",
			})
		}

		perm := req.Permission
		if perm == "" {
			perm = product.APIKeyPermRead
		}
		if perm != product.APIKeyPermRead && perm != product.APIKeyPermScan && perm != product.APIKeyPermFull {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid permission. Must be one of: read, scan, full",
			})
		}

		db := database.GetDB()

		var planCfg product.PlanConfig
		err := db.NewSelect().Model(&planCfg).Where("org_uuid = ?", claims.OrgUUID).Scan(c.Context())
		if err == nil {
			var keyCount int
			keyCount, err = db.NewSelect().Model((*product.APIKey)(nil)).
				Where("org_uuid = ?", claims.OrgUUID).
				Where("is_revoked = ?", false).
				Count(c.Context())
			if err == nil && keyCount >= planCfg.MaxAPIKeys {
				return c.Status(fiber.StatusForbidden).JSON(fiber.Map{
					"error":   true,
					"message": "API key limit reached for your plan",
				})
			}
		}

		rawKey := make([]byte, 32)
		if _, err := rand.Read(rawKey); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to generate key",
			})
		}
		plainKey := "tng_" + hex.EncodeToString(rawKey)

		keyHash, err := product.HashPassword(plainKey)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to hash key",
			})
		}

		key := &product.APIKey{
			UUID:          uuid.New().String(),
			Name:          req.Name,
			KeyHash:       keyHash,
			KeyPrefix:     plainKey[:8],
			OrgUUID:       claims.OrgUUID,
			CreatedByUUID: claims.UserUUID,
			Permission:    perm,
			CreatedAt:     time.Now(),
		}

		if req.ExpiresIn > 0 {
			exp := time.Now().AddDate(0, 0, req.ExpiresIn)
			key.ExpiresAt = &exp
		}

		_, err = db.NewInsert().Model(key).Exec(c.Context())
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to create API key",
			})
		}

		writeAuditLog(c, claims, "api_key.created", "api_key", key.UUID, "")

		key.KeyHash = ""
		return c.Status(fiber.StatusCreated).JSON(fiber.Map{
			"api_key": key,
			"key":     plainKey,
		})
	}
}

func RevokeAPIKey(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		keyUUID := c.Params("uuid")
		db := database.GetDB()

		var key product.APIKey
		err := db.NewSelect().Model(&key).
			Where("uuid = ?", keyUUID).
			Where("org_uuid = ?", claims.OrgUUID).
			Scan(c.Context())
		if err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
				"error":   true,
				"message": "API key not found",
			})
		}

		key.IsRevoked = true
		_, err = db.NewUpdate().Model(&key).Column("is_revoked").WherePK().Exec(c.Context())
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to revoke key",
			})
		}

		writeAuditLog(c, claims, "api_key.revoked", "api_key", keyUUID, "")

		return c.JSON(fiber.Map{"message": "API key revoked"})
	}
}

func ResetUserPassword(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		userUUID := c.Params("uuid")

		var req struct {
			Password string `json:"password"`
		}
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid request body",
			})
		}

		if len(req.Password) < 10 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Password must be at least 10 characters",
			})
		}

		db := database.GetDB()
		var user product.User
		err := db.NewSelect().Model(&user).
			Where("uuid = ?", userUUID).
			Where("org_uuid = ?", claims.OrgUUID).
			Scan(c.Context())
		if err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
				"error":   true,
				"message": "User not found",
			})
		}

		hash, err := product.HashPassword(req.Password)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to hash password",
			})
		}

		user.PasswordHash = hash
		user.MustChangePassword = true
		user.UpdatedAt = time.Now()
		_, err = db.NewUpdate().Model(&user).
			Column("password_hash", "must_change_password", "updated_at").
			WherePK().
			Exec(c.Context())
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to reset password",
			})
		}

		writeAuditLog(c, claims, "user.password_reset", "user", userUUID, "")

		return c.JSON(fiber.Map{"message": "Password reset successfully"})
	}
}

func writeAuditLog(c *fiber.Ctx, claims *product.ProductClaims, action, resourceType, resourceID, details string) {
	if claims == nil {
		return
	}
	db := database.GetDB()
	if db == nil {
		return
	}

	log := &product.AuditLog{
		UserUUID:     claims.UserUUID,
		UserEmail:    claims.Email,
		UserRole:     claims.Role,
		Action:       action,
		ResourceType: resourceType,
		ResourceID:   resourceID,
		Details:      details,
		IPAddress:    c.IP(),
		Result:       "ok",
		CreatedAt:    time.Now(),
	}

	_, _ = db.NewInsert().Model(log).Exec(c.Context())
}

var validReportTypes = map[string]bool{
	"organisation": true,
	"asset":        true,
	"assessment":   true,
	"executive":    true,
}

func ListReports(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		db := database.GetDB()

		countQ := db.NewSelect().Model((*product.Report)(nil)).Where("org_uuid = ?", claims.OrgUUID)
		if rt := c.Query("report_type"); rt != "" {
			countQ = countQ.Where("report_type = ?", rt)
		}
		if ws := c.Query("workspace"); ws != "" {
			countQ = countQ.Where("workspace = ?", ws)
		}
		total, err := countQ.Count(c.Context())
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to count reports",
			})
		}

		var reports []product.Report
		q := db.NewSelect().Model(&reports).Where("org_uuid = ?", claims.OrgUUID)
		if rt := c.Query("report_type"); rt != "" {
			q = q.Where("report_type = ?", rt)
		}
		if ws := c.Query("workspace"); ws != "" {
			q = q.Where("workspace = ?", ws)
		}

		limit := c.QueryInt("limit", 50)
		if limit > 200 {
			limit = 200
		}
		offset := c.QueryInt("offset", 0)
		q = q.Order("created_at DESC").Limit(limit).Offset(offset)

		if err := q.Scan(c.Context()); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to list reports",
			})
		}

		return c.JSON(fiber.Map{
			"reports": reports,
			"total":   total,
		})
	}
}

func CreateReport(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		var req struct {
			Title      string `json:"title"`
			ReportType string `json:"report_type"`
			Format     string `json:"format"`
			Workspace  string `json:"workspace"`
			ScanUUID   string `json:"scan_uuid"`
		}
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid request body",
			})
		}

		if req.Title == "" || req.ReportType == "" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Title and report_type are required",
			})
		}

		if !validReportTypes[req.ReportType] {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid report_type. Must be one of: organisation, asset, assessment, executive",
			})
		}

		format := req.Format
		if format == "" {
			format = "json"
		}
		if format != "json" && format != "pdf" && format != "csv" && format != "html" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid format. Must be one of: json, pdf, csv, html",
			})
		}

		db := database.GetDB()

		if req.Workspace != "" && claims.Role != product.RoleSuperAdmin {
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

		reportData, sizeBytes, err := generateReportData(c, claims, req.ReportType, req.Workspace, req.ScanUUID)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to generate report data",
			})
		}

		report := &product.Report{
			UUID:            uuid.New().String(),
			OrgUUID:         claims.OrgUUID,
			Title:           req.Title,
			ReportType:      req.ReportType,
			Format:          format,
			Workspace:       req.Workspace,
			ScanUUID:        req.ScanUUID,
			GeneratedByUUID: claims.UserUUID,
			FilePath:        reportData,
			SizeBytes:       sizeBytes,
			CreatedAt:       time.Now(),
		}

		_, err = db.NewInsert().Model(report).Exec(c.Context())
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to save report",
			})
		}

		writeAuditLog(c, claims, "report.created", "report", report.UUID, req.ReportType)

		return c.Status(fiber.StatusCreated).JSON(fiber.Map{
			"report": report,
		})
	}
}

func generateReportData(c *fiber.Ctx, claims *product.ProductClaims, reportType, workspace, scanUUID string) (string, int64, error) {
	db := database.GetDB()

	summary := map[string]interface{}{
		"generated_at": time.Now().UTC().Format(time.RFC3339),
		"report_type":  reportType,
		"org_uuid":     claims.OrgUUID,
		"generated_by": claims.Email,
	}

	assetQ := db.NewSelect().Model((*database.Asset)(nil)).Where("org_uuid = ?", claims.OrgUUID)
	if workspace != "" {
		assetQ = assetQ.Where("input_name = ?", workspace)
	}
	assetCount, _ := assetQ.Count(c.Context())
	summary["total_assets"] = assetCount

	vulnQ := db.NewSelect().Model((*database.Vulnerability)(nil)).Where("org_uuid = ?", claims.OrgUUID)
	if workspace != "" {
		vulnQ = vulnQ.Where("input_name = ?", workspace)
	}
	vulnCount, _ := vulnQ.Count(c.Context())
	summary["total_vulnerabilities"] = vulnCount

	if workspace != "" {
		summary["workspace"] = workspace
	}
	if scanUUID != "" {
		summary["scan_uuid"] = scanUUID
	}

	type sevCount struct {
		Severity string `bun:"severity"`
		Count    int    `bun:"count"`
	}
	var sevCounts []sevCount
	sevQ := db.NewSelect().
		TableExpr("vulnerabilities").
		ColumnExpr("severity").
		ColumnExpr("COUNT(*) AS count").
		Where("org_uuid = ?", claims.OrgUUID).
		GroupExpr("severity")
	if workspace != "" {
		sevQ = sevQ.Where("input_name = ?", workspace)
	}
	_ = sevQ.Scan(c.Context(), &sevCounts)

	sevMap := map[string]int{}
	for _, sc := range sevCounts {
		sevMap[sc.Severity] = sc.Count
	}
	summary["severity_breakdown"] = sevMap

	type typeCount struct {
		AssetType string `bun:"type"`
		Count     int    `bun:"count"`
	}
	var typeCounts []typeCount
	typeQ := db.NewSelect().
		TableExpr("assets").
		ColumnExpr("type").
		ColumnExpr("COUNT(*) AS count").
		Where("org_uuid = ?", claims.OrgUUID).
		GroupExpr("type")
	if workspace != "" {
		typeQ = typeQ.Where("input_name = ?", workspace)
	}
	_ = typeQ.Scan(c.Context(), &typeCounts)

	typeMap := map[string]int{}
	for _, tc := range typeCounts {
		typeMap[tc.AssetType] = tc.Count
	}
	summary["asset_type_breakdown"] = typeMap

	data, err := json.Marshal(summary)
	if err != nil {
		return "", 0, fmt.Errorf("marshal report: %w", err)
	}

	return string(data), int64(len(data)), nil
}

func GetReport(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		reportUUID := c.Params("uuid")
		db := database.GetDB()

		var report product.Report
		q := db.NewSelect().Model(&report).Where("uuid = ?", reportUUID)
		if claims.Role != product.RoleSuperAdmin {
			q = q.Where("org_uuid = ?", claims.OrgUUID)
		}
		if err := q.Scan(c.Context()); err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
				"error":   true,
				"message": "Report not found",
			})
		}

		return c.JSON(fiber.Map{"report": report})
	}
}

func DeleteReport(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		reportUUID := c.Params("uuid")
		db := database.GetDB()

		var report product.Report
		q := db.NewSelect().Model(&report).Where("uuid = ?", reportUUID)
		if claims.Role != product.RoleSuperAdmin {
			q = q.Where("org_uuid = ?", claims.OrgUUID)
		}
		if err := q.Scan(c.Context()); err != nil {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
				"error":   true,
				"message": "Report not found",
			})
		}

		_, err := db.NewDelete().Model(&report).WherePK().Exec(c.Context())
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to delete report",
			})
		}

		writeAuditLog(c, claims, "report.deleted", "report", reportUUID, "")

		return c.JSON(fiber.Map{"message": "Report deleted"})
	}
}

func CheckDeepScanLimit(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		db := database.GetDB()
		var plan product.PlanConfig
		err := db.NewSelect().Model(&plan).Where("org_uuid = ?", claims.OrgUUID).Scan(c.Context())
		if err != nil {
			return c.JSON(fiber.Map{
				"allowed":   true,
				"used":      0,
				"limit":     50,
				"remaining": 50,
			})
		}

		resetPlanPeriod(c, db, &plan)

		remaining := plan.MaxDeepScansPerMonth - plan.DeepScansUsed
		if remaining < 0 {
			remaining = 0
		}

		return c.JSON(fiber.Map{
			"allowed":   plan.DeepScansUsed < plan.MaxDeepScansPerMonth,
			"used":      plan.DeepScansUsed,
			"limit":     plan.MaxDeepScansPerMonth,
			"remaining": remaining,
		})
	}
}

func IncrementDeepScanUsage(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		db := database.GetDB()
		var plan product.PlanConfig
		err := db.NewSelect().Model(&plan).Where("org_uuid = ?", claims.OrgUUID).Scan(c.Context())
		if err != nil {
			plan = product.PlanConfig{
				OrgUUID:              claims.OrgUUID,
				PlanName:             "starter",
				MaxDomains:           5,
				MaxSubdomains:        500,
				MaxDeepScansPerMonth: 50,
				MaxUsers:             5,
				MaxAPIKeys:           3,
				CurrentPeriodStart:   time.Now(),
				CreatedAt:            time.Now(),
				UpdatedAt:            time.Now(),
			}
			_, err = db.NewInsert().Model(&plan).Exec(c.Context())
			if err != nil {
				return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
					"error":   true,
					"message": "Failed to initialize plan",
				})
			}
		}

		resetPlanPeriod(c, db, &plan)

		if plan.DeepScansUsed >= plan.MaxDeepScansPerMonth {
			return c.Status(fiber.StatusForbidden).JSON(fiber.Map{
				"error":     true,
				"message":   "Deep scan limit reached for this billing period",
				"used":      plan.DeepScansUsed,
				"limit":     plan.MaxDeepScansPerMonth,
				"remaining": 0,
			})
		}

		plan.DeepScansUsed++
		plan.UpdatedAt = time.Now()
		_, err = db.NewUpdate().Model(&plan).Column("deep_scans_used", "updated_at").WherePK().Exec(c.Context())
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to update scan usage",
			})
		}

		writeAuditLog(c, claims, "deep_scan.started", "plan_config", claims.OrgUUID, "")

		remaining := plan.MaxDeepScansPerMonth - plan.DeepScansUsed
		if remaining < 0 {
			remaining = 0
		}

		return c.JSON(fiber.Map{
			"allowed":   true,
			"used":      plan.DeepScansUsed,
			"limit":     plan.MaxDeepScansPerMonth,
			"remaining": remaining,
		})
	}
}

func resetPlanPeriod(c *fiber.Ctx, db *bun.DB, plan *product.PlanConfig) {
	if time.Since(plan.CurrentPeriodStart) > 30*24*time.Hour {
		plan.DeepScansUsed = 0
		plan.CurrentPeriodStart = time.Now()
		plan.UpdatedAt = time.Now()
		_, _ = db.NewUpdate().Model(plan).
			Column("deep_scans_used", "current_period_start", "updated_at").
			WherePK().
			Exec(c.Context())
	}
}
