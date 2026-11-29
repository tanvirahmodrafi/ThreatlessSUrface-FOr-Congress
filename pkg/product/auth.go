package product

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/gofiber/fiber/v2"
	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
)

type ProductClaims struct {
	UserUUID string `json:"user_uuid"`
	Email    string `json:"email"`
	Role     string `json:"role"`
	OrgUUID  string `json:"org_uuid"`
	jwt.RegisteredClaims
}

// EnsureSuperAdminFromEnv creates the initial super_admin from the
// TANGO_SUPERADMIN_USERNAME / TANGO_SUPERADMIN_PASSWORD env credentials when no
// super_admin exists yet, so a fresh deploy needs no manual `user seed-admin`
// step. It is idempotent and safe: if any super_admin already exists it does
// nothing (it never overwrites an existing account's password), and if the env
// credentials are unset it is a no-op. Best-effort: callers log and continue on
// error rather than failing startup.
func EnsureSuperAdminFromEnv(ctx context.Context) error {
	email, password, ok := config.SuperadminCredentials()
	if !ok || email == "" || password == "" {
		return nil // not configured; nothing to seed
	}

	db := database.GetDB()
	exists, err := db.NewSelect().Model((*User)(nil)).
		Where("role = ?", RoleSuperAdmin).
		Exists(ctx)
	if err != nil {
		return fmt.Errorf("check existing super_admin: %w", err)
	}
	if exists {
		return nil // already seeded; never overwrite an existing account
	}

	hash, err := HashPassword(password)
	if err != nil {
		return fmt.Errorf("hash superadmin password: %w", err)
	}

	username := email
	if i := strings.IndexByte(email, '@'); i > 0 {
		username = email[:i]
	}

	user := &User{
		UUID:         uuid.New().String(),
		Email:        email,
		Username:     username,
		PasswordHash: hash,
		Role:         RoleSuperAdmin,
		OrgUUID:      database.DefaultOrgUUID,
		Status:       UserStatusActive,
		CreatedAt:    time.Now(),
		UpdatedAt:    time.Now(),
	}
	if _, err := db.NewInsert().Model(user).Exec(ctx); err != nil {
		return fmt.Errorf("create super_admin: %w", err)
	}
	return nil
}

func Login(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		var req struct {
			Email    string `json:"email"`
			Password string `json:"password"`
		}
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid request body",
			})
		}

		if req.Email == "" || req.Password == "" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Email and password are required",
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
		err := db.NewSelect().Model(&user).Where("email = ?", req.Email).Scan(c.Context())
		if err != nil {
			WriteAuditLog(c, "", req.Email, "", "user.login_failed", "user", "", `{"reason":"unknown_email"}`, "failed")
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid credentials",
			})
		}

		if user.Status != UserStatusActive {
			WriteAuditLog(c, user.UUID, user.Email, user.Role, "user.login_failed", "user", user.UUID, `{"reason":"account_disabled"}`, "failed")
			return c.Status(fiber.StatusForbidden).JSON(fiber.Map{
				"error":   true,
				"message": "Account is disabled",
			})
		}

		if !CheckPassword(user.PasswordHash, req.Password) {
			WriteAuditLog(c, user.UUID, user.Email, user.Role, "user.login_failed", "user", user.UUID, `{"reason":"wrong_password"}`, "failed")
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid credentials",
			})
		}

		token, err := GenerateProductToken(&user, cfg)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to generate token",
			})
		}

		now := time.Now()
		user.LastLoginAt = &now
		_, _ = db.NewUpdate().Model(&user).Column("last_login_at").WherePK().Exec(c.Context())

		WriteAuditLog(c, user.UUID, user.Email, user.Role, "user.login", "user", user.UUID, "", "ok")

		c.Cookie(&fiber.Cookie{
			Name:     "tango_session",
			Value:    token,
			Expires:  time.Now().Add(time.Duration(cfg.Server.JWT.ExpirationMinutes) * time.Minute),
			HTTPOnly: true,
			Secure:   true,
			SameSite: "Lax",
			Path:     "/",
		})

		resp := fiber.Map{
			"token": token,
			"user": fiber.Map{
				"uuid":     user.UUID,
				"email":    user.Email,
				"username": user.Username,
				"role":     user.Role,
				"org_uuid": user.OrgUUID,
			},
		}
		if user.MustChangePassword {
			resp["must_change_password"] = true
		}

		return c.JSON(resp)
	}
}

func ChangePassword(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		var req struct {
			CurrentPassword string `json:"current_password"`
			NewPassword     string `json:"new_password"`
		}
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Invalid request body",
			})
		}

		if req.CurrentPassword == "" || req.NewPassword == "" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Current and new passwords are required",
			})
		}

		if len(req.NewPassword) < 10 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error":   true,
				"message": "Password must be at least 10 characters",
			})
		}

		user := GetProductUser(c)
		if user == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		if !CheckPassword(user.PasswordHash, req.CurrentPassword) {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Current password is incorrect",
			})
		}

		hash, err := HashPassword(req.NewPassword)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to hash password",
			})
		}

		db := database.GetDB()
		user.PasswordHash = hash
		user.MustChangePassword = false
		_, err = db.NewUpdate().Model(user).
			Column("password_hash", "must_change_password").
			WherePK().
			Exec(c.Context())
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to update password",
			})
		}

		if claims := GetProductClaims(c); claims != nil {
			if claims.ID != "" && claims.ExpiresAt != nil {
				RevokeToken(claims.ID, claims.ExpiresAt.Time)
			}
		}

		WriteAuditLog(c, user.UUID, user.Email, user.Role, "user.password_changed", "user", user.UUID, "", "ok")

		return c.JSON(fiber.Map{
			"message": "Password changed successfully",
		})
	}
}

func GetMe() fiber.Handler {
	return func(c *fiber.Ctx) error {
		user := GetProductUser(c)
		if user == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		return c.JSON(fiber.Map{"user": user})
	}
}

func GenerateProductToken(user *User, cfg *config.Config) (string, error) {
	expiration := time.Duration(cfg.Server.JWT.ExpirationMinutes) * time.Minute

	claims := &ProductClaims{
		UserUUID: user.UUID,
		Email:    user.Email,
		Role:     user.Role,
		OrgUUID:  user.OrgUUID,
		RegisteredClaims: jwt.RegisteredClaims{
			ID:        uuid.NewString(),
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(expiration)),
			IssuedAt:  jwt.NewNumericDate(time.Now()),
			Subject:   user.UUID,
		},
	}

	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	return token.SignedString([]byte(cfg.Server.JWT.SecretSigningKey))
}

func HashPassword(password string) (string, error) {
	hash, err := bcrypt.GenerateFromPassword([]byte(password), 12)
	if err != nil {
		return "", err
	}
	return string(hash), nil
}

func CheckPassword(hash, password string) bool {
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) == nil
}

func WriteAuditLog(c *fiber.Ctx, userUUID, email, role, action, resourceType, resourceID, details, result string) {
	db := database.GetDB()
	if db == nil {
		return
	}

	entry := &AuditLog{
		UserUUID:     userUUID,
		UserEmail:    email,
		UserRole:     role,
		Action:       action,
		ResourceType: resourceType,
		ResourceID:   resourceID,
		Details:      details,
		IPAddress:    c.IP(),
		Result:       result,
		CreatedAt:    time.Now(),
	}

	_, _ = db.NewInsert().Model(entry).Exec(c.Context())
}

func Logout() fiber.Handler {
	return func(c *fiber.Ctx) error {
		if claims := GetProductClaims(c); claims != nil {
			WriteAuditLog(c, claims.UserUUID, claims.Email, claims.Role, "user.logout", "user", claims.UserUUID, "", "success")
			if claims.ID != "" && claims.ExpiresAt != nil {
				RevokeToken(claims.ID, claims.ExpiresAt.Time)
			}
		}
		c.Cookie(&fiber.Cookie{
			Name:     "tango_session",
			Value:    "",
			Expires:  time.Now().Add(-time.Hour),
			HTTPOnly: true,
			Secure:   true,
			SameSite: "Lax",
			Path:     "/",
		})
		return c.JSON(fiber.Map{
			"message": "Logged out",
		})
	}
}

func RefreshToken(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		user := GetProductUser(c)
		if user == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   true,
				"message": "Not authenticated",
			})
		}

		if claims := GetProductClaims(c); claims != nil {
			if claims.ID != "" && claims.ExpiresAt != nil {
				RevokeToken(claims.ID, claims.ExpiresAt.Time)
			}
			WriteAuditLog(c, claims.UserUUID, claims.Email, claims.Role, "user.token_refresh", "user", claims.UserUUID, "", "success")
		}

		token, err := GenerateProductToken(user, cfg)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error":   true,
				"message": "Failed to generate token",
			})
		}

		c.Cookie(&fiber.Cookie{
			Name:     "tango_session",
			Value:    token,
			Expires:  time.Now().Add(time.Duration(cfg.Server.JWT.ExpirationMinutes) * time.Minute),
			HTTPOnly: true,
			Secure:   true,
			SameSite: "Lax",
			Path:     "/",
		})

		return c.JSON(fiber.Map{
			"token": token,
		})
	}
}
