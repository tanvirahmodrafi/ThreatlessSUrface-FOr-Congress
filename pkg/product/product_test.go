package product

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gofiber/fiber/v2"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestHashPassword(t *testing.T) {
	hash, err := HashPassword("testpassword123")
	require.NoError(t, err)
	assert.NotEmpty(t, hash)
	assert.NotEqual(t, "testpassword123", hash)
}

func TestCheckPassword(t *testing.T) {
	hash, err := HashPassword("correcthorse")
	require.NoError(t, err)

	assert.True(t, CheckPassword(hash, "correcthorse"))
	assert.False(t, CheckPassword(hash, "wrongpassword"))
	assert.False(t, CheckPassword(hash, ""))
}

func TestRoleLevel(t *testing.T) {
	tests := []struct {
		role  string
		level int
	}{
		{RoleSuperAdmin, 4},
		{RoleAdmin, 3},
		{RoleAnalyst, 2},
		{RoleViewer, 1},
		{"unknown", 0},
		{"", 0},
	}

	for _, tt := range tests {
		t.Run(tt.role, func(t *testing.T) {
			assert.Equal(t, tt.level, roleLevel(tt.role))
		})
	}
}

func TestRoleHierarchy(t *testing.T) {
	assert.Greater(t, roleLevel(RoleSuperAdmin), roleLevel(RoleAdmin))
	assert.Greater(t, roleLevel(RoleAdmin), roleLevel(RoleAnalyst))
	assert.Greater(t, roleLevel(RoleAnalyst), roleLevel(RoleViewer))
}

func TestPermissionToRole(t *testing.T) {
	assert.Equal(t, RoleAdmin, permissionToRole(APIKeyPermFull))
	assert.Equal(t, RoleAnalyst, permissionToRole(APIKeyPermScan))
	assert.Equal(t, RoleViewer, permissionToRole(APIKeyPermRead))
	assert.Equal(t, RoleViewer, permissionToRole("unknown"))
}

func TestRoleConstants(t *testing.T) {
	assert.Equal(t, "super_admin", RoleSuperAdmin)
	assert.Equal(t, "admin", RoleAdmin)
	assert.Equal(t, "analyst", RoleAnalyst)
	assert.Equal(t, "viewer", RoleViewer)
}

func TestUserStatusConstants(t *testing.T) {
	assert.Equal(t, "active", UserStatusActive)
	assert.Equal(t, "disabled", UserStatusDisabled)
}

func TestAPIKeyPermConstants(t *testing.T) {
	assert.Equal(t, "read", APIKeyPermRead)
	assert.Equal(t, "scan", APIKeyPermScan)
	assert.Equal(t, "full", APIKeyPermFull)
}

func TestProductModels(t *testing.T) {
	models := ProductModels()
	assert.Len(t, models, 10)
}

func TestGetOrgUUID_NilClaims(t *testing.T) {
	app := fiber.New()
	app.Get("/test", func(c *fiber.Ctx) error {
		orgUUID := GetOrgUUID(c)
		return c.SendString(orgUUID)
	})

	req := httptest.NewRequest("GET", "/test", nil)
	resp, err := app.Test(req)
	require.NoError(t, err)
	assert.Equal(t, fiber.StatusOK, resp.StatusCode)
}

func TestGetOrgUUID_WithClaims(t *testing.T) {
	app := fiber.New()
	app.Get("/test", func(c *fiber.Ctx) error {
		c.Locals("product_claims", &ProductClaims{
			OrgUUID: "test-org-uuid",
		})
		orgUUID := GetOrgUUID(c)
		return c.SendString(orgUUID)
	})

	req := httptest.NewRequest("GET", "/test", nil)
	resp, err := app.Test(req)
	require.NoError(t, err)
	assert.Equal(t, fiber.StatusOK, resp.StatusCode)

	body := make([]byte, 256)
	n, _ := resp.Body.Read(body)
	assert.Equal(t, "test-org-uuid", string(body[:n]))
}

func TestExtractToken_BearerHeader(t *testing.T) {
	app := fiber.New()
	app.Get("/test", func(c *fiber.Ctx) error {
		token := extractToken(c)
		return c.SendString(token)
	})

	req := httptest.NewRequest("GET", "/test", nil)
	req.Header.Set("Authorization", "Bearer my-jwt-token")
	resp, err := app.Test(req)
	require.NoError(t, err)

	body := make([]byte, 256)
	n, _ := resp.Body.Read(body)
	assert.Equal(t, "my-jwt-token", string(body[:n]))
}

func TestExtractToken_Cookie(t *testing.T) {
	app := fiber.New()
	app.Get("/test", func(c *fiber.Ctx) error {
		token := extractToken(c)
		return c.SendString(token)
	})

	req := httptest.NewRequest("GET", "/test", nil)
	req.AddCookie(&http.Cookie{Name: "tango_session", Value: "raw-token-value"})
	resp, err := app.Test(req)
	require.NoError(t, err)

	body := make([]byte, 256)
	n, _ := resp.Body.Read(body)
	assert.Equal(t, "raw-token-value", string(body[:n]))
}

func TestExtractToken_Empty(t *testing.T) {
	app := fiber.New()
	app.Get("/test", func(c *fiber.Ctx) error {
		token := extractToken(c)
		if token == "" {
			return c.SendString("empty")
		}
		return c.SendString(token)
	})

	req := httptest.NewRequest("GET", "/test", nil)
	resp, err := app.Test(req)
	require.NoError(t, err)

	body := make([]byte, 256)
	n, _ := resp.Body.Read(body)
	assert.Equal(t, "empty", string(body[:n]))
}
