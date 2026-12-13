package product

import (
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/gofiber/fiber/v2"
)

func IntelAllowed(u *User, c *ProductClaims, mode, scope string) bool {
	if u == nil || c == nil || u.Status != UserStatusActive || u.UUID == "" || u.UUID != c.UserUUID || u.OrgUUID == "" || u.OrgUUID != c.OrgUUID {
		return false
	}
	switch scope {
	case "shared":
		return mode == "session" || mode == APIKeyPermRead
	case "private":
		return mode == "session"
	case "ops":
		return mode == "session" && u.Role == RoleSuperAdmin && c.Role == RoleSuperAdmin
	}
	return false
}

func RequireIntel(scope string) fiber.Handler {
	return func(c *fiber.Ctx) error {
		mode, _ := c.Locals("intel_mode").(string)
		user := GetProductUser(c)
		if !IntelAllowed(user, GetProductClaims(c), mode, scope) {
			return fiber.ErrForbidden
		}
		if org, err := database.GetOrgByUUID(c.UserContext(), user.OrgUUID); err != nil || org == nil {
			return fiber.ErrForbidden
		}
		return c.Next()
	}
}
