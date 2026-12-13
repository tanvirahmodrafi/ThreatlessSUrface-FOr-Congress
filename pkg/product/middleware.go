package product

import (
	"fmt"
	"strings"
	"time"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/gofiber/fiber/v2"
	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/crypto/bcrypt"
)

func RequireAuth(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		if ok := tryAPIKeyAuth(c); ok {
			return c.Next()
		}

		tokenString := extractToken(c)
		if tokenString == "" {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Missing authorization",
			})
		}

		claims := &ProductClaims{}
		token, err := jwt.ParseWithClaims(tokenString, claims, func(token *jwt.Token) (interface{}, error) {
			if _, ok := token.Method.(*jwt.SigningMethodHMAC); !ok {
				return nil, fmt.Errorf("unexpected signing method: %v", token.Header["alg"])
			}
			return []byte(cfg.Server.JWT.SecretSigningKey), nil
		})

		if err != nil || !token.Valid {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid or expired token",
			})
		}

		if IsTokenRevoked(claims.ID) {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Token has been revoked",
			})
		}

		db := database.GetDB()
		if db == nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Database not available",
			})
		}

		var user User
		err = db.NewSelect().Model(&user).Where("uuid = ?", claims.UserUUID).Scan(c.Context())
		if err != nil || user.Status != UserStatusActive {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Account not found or disabled",
			})
		}

		c.Locals("product_user", &user)
		c.Locals("product_claims", claims)

		return c.Next()
	}
}

func RequireRole(roles ...string) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		if claims.Role == RoleSuperAdmin {
			return c.Next()
		}

		for _, r := range roles {
			if claims.Role == r {
				return c.Next()
			}
		}

		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{
			"error":   true,
			"message": "Insufficient permissions",
		})
	}
}

func RequireMinRole(minRole string) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := GetProductClaims(c)
		if claims == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		if roleLevel(claims.Role) < roleLevel(minRole) {
			return c.Status(fiber.StatusForbidden).JSON(fiber.Map{
				"error":   true,
				"message": "Insufficient permissions",
			})
		}

		return c.Next()
	}
}

func GetProductUser(c *fiber.Ctx) *User {
	user, ok := c.Locals("product_user").(*User)
	if !ok {
		return nil
	}
	return user
}

func GetProductClaims(c *fiber.Ctx) *ProductClaims {
	claims, ok := c.Locals("product_claims").(*ProductClaims)
	if !ok {
		return nil
	}
	return claims
}

func roleLevel(role string) int {
	switch role {
	case RoleSuperAdmin:
		return 4
	case RoleAdmin:
		return 3
	case RoleAnalyst:
		return 2
	case RoleViewer:
		return 1
	default:
		return 0
	}
}

func extractToken(c *fiber.Ctx) string {
	authHeader := c.Get("Authorization")
	if authHeader != "" {
		parts := strings.Split(authHeader, " ")
		if len(parts) == 2 && parts[0] == "Bearer" {
			return parts[1]
		}
	}

	cookie := c.Cookies("tango_session")
	return cookie
}

func tryAPIKeyAuth(c *fiber.Ctx) bool {
	apiKey := c.Get("X-API-Key")
	if apiKey == "" {
		return false
	}

	if len(apiKey) < 8 {
		return false
	}
	prefix := apiKey[:8]

	db := database.GetDB()
	if db == nil {
		return false
	}

	var key APIKey
	err := db.NewSelect().Model(&key).Where("key_prefix = ?", prefix).Scan(c.Context())
	if err != nil {
		return false
	}

	if key.IsRevoked {
		return false
	}

	if key.ExpiresAt != nil && key.ExpiresAt.Before(time.Now()) {
		return false
	}

	if bcrypt.CompareHashAndPassword([]byte(key.KeyHash), []byte(apiKey)) != nil {
		return false
	}

	now := time.Now()
	key.LastUsedAt = &now
	_, _ = db.NewUpdate().Model(&key).Column("last_used_at").WherePK().Exec(c.Context())

	claims := &ProductClaims{
		UserUUID: key.CreatedByUUID,
		Role:     permissionToRole(key.Permission),
		OrgUUID:  key.OrgUUID,
	}

	var user User
	err = db.NewSelect().Model(&user).Where("uuid = ?", key.CreatedByUUID).Scan(c.Context())
	if err == nil && user.Status == UserStatusActive {
		claims.Email = user.Email
		c.Locals("product_user", &user)
		if key.Permission == APIKeyPermRead {
			c.Locals("intel_mode", APIKeyPermRead)
		}
	}
	c.Locals("product_claims", claims)

	return true
}

func permissionToRole(perm string) string {
	switch perm {
	case APIKeyPermFull:
		return RoleAdmin
	case APIKeyPermScan:
		return RoleAnalyst
	default:
		return RoleViewer
	}
}

func UnifiedAuth(cfg *config.Config, noAuth ...bool) fiber.Handler {
	passthrough := len(noAuth) > 0 && noAuth[0]

	return func(c *fiber.Ctx) error {
		if ok := tryAPIKeyAuth(c); ok {
			return c.Next()
		}

		tokenString := extractToken(c)
		if tokenString == "" {
			if passthrough {
				c.Locals("product_claims", &ProductClaims{
					Email:   "debug@localhost",
					Role:    RoleSuperAdmin,
					OrgUUID: "00000000-0000-0000-0000-000000000001",
				})
				return c.Next()
			}
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Missing authorization",
			})
		}

		productClaims := &ProductClaims{}
		token, err := jwt.ParseWithClaims(tokenString, productClaims, func(token *jwt.Token) (interface{}, error) {
			if _, ok := token.Method.(*jwt.SigningMethodHMAC); !ok {
				return nil, fmt.Errorf("unexpected signing method: %v", token.Header["alg"])
			}
			return []byte(cfg.Server.JWT.SecretSigningKey), nil
		})

		if err != nil || !token.Valid {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid or expired token",
			})
		}

		if IsTokenRevoked(productClaims.ID) {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Token has been revoked",
			})
		}

		if productClaims.UserUUID != "" {
			db := database.GetDB()
			if db == nil {
				return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
					"error":   true,
					"message": "Database not available",
				})
			}

			var user User
			err = db.NewSelect().Model(&user).Where("uuid = ?", productClaims.UserUUID).Scan(c.Context())
			if err != nil || user.Status != UserStatusActive {
				return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
					"error":   true,
					"message": "Account not found or disabled",
				})
			}

			c.Locals("product_user", &user)
			c.Locals("product_claims", productClaims)
			if cfg.Server.JWT.SecretSigningKey != "" {
				c.Locals("intel_mode", "session")
			}
			return c.Next()
		}

		legacyClaims := &struct {
			Username string `json:"username"`
			jwt.RegisteredClaims
		}{}
		_, _ = jwt.ParseWithClaims(tokenString, legacyClaims, func(token *jwt.Token) (interface{}, error) {
			return []byte(cfg.Server.JWT.SecretSigningKey), nil
		})

		if db := database.GetDB(); db != nil && legacyClaims.Username != "" {
			var user User
			err = db.NewSelect().Model(&user).
				Where("email = ? OR username = ?", legacyClaims.Username, legacyClaims.Username).
				Scan(c.Context())
			if err == nil && user.Status == UserStatusActive {
				mappedClaims := &ProductClaims{
					UserUUID: user.UUID,
					Email:    user.Email,
					Role:     user.Role,
					OrgUUID:  user.OrgUUID,
				}
				c.Locals("product_user", &user)
				c.Locals("product_claims", mappedClaims)
				return c.Next()
			}
		}

		var productUserCount int
		if db := database.GetDB(); db != nil {
			productUserCount, _ = db.NewSelect().Model((*User)(nil)).Count(c.Context())
		}
		if productUserCount > 0 {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Legacy login disabled. Use /product/login",
			})
		}

		mappedClaims := &ProductClaims{
			Email:   legacyClaims.Username,
			Role:    RoleSuperAdmin,
			OrgUUID: "00000000-0000-0000-0000-000000000001",
		}
		c.Locals("product_claims", mappedClaims)

		return c.Next()
	}
}

func GetOrgUUID(c *fiber.Ctx) string {
	claims := GetProductClaims(c)
	if claims == nil {
		return ""
	}
	return claims.OrgUUID
}
