package handlers

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/ThreatlessHQ/tango/v5/internal/intelligence"
	"github.com/ThreatlessHQ/tango/v5/pkg/product"
	"github.com/golang-jwt/jwt/v5"
	"github.com/stretchr/testify/require"
	"golang.org/x/crypto/bcrypt"
)

func TestIntelAccessAndReplay(t *testing.T) {
	ctx := context.Background()
	app := newDocsApp(t) // existing disposable, fully migrated product database
	db := database.GetDB()
	cfg := &config.Config{}
	cfg.Server.JWT.SecretSigningKey = "test-only"
	api := app.Group("/product", product.UnifiedAuth(cfg, true))
	RegisterIntelligence(api, intelligence.NewService(db))
	user := &product.User{UUID: "u", OrgUUID: database.DefaultOrgUUID, Status: product.UserStatusActive, Role: product.RoleSuperAdmin, Email: "test@example.invalid", Username: "test", PasswordHash: "unused", CreatedAt: time.Now(), UpdatedAt: time.Now()}
	_, err := db.NewInsert().Model(user).Exec(ctx)
	require.NoError(t, err)
	key := "temporary-read-fixture"
	hash, err := bcrypt.GenerateFromPassword([]byte(key), bcrypt.MinCost)
	require.NoError(t, err)
	k := &product.APIKey{UUID: "key", Name: "fixture", KeyPrefix: key[:8], KeyHash: string(hash), CreatedByUUID: user.UUID, OrgUUID: user.OrgUUID, Permission: product.APIKeyPermRead}
	_, err = db.NewInsert().Model(k).Exec(ctx)
	require.NoError(t, err)
	exec := func(q string, args ...any) { _, e := db.ExecContext(ctx, q, args...); require.NoError(t, e) }
	exec("INSERT INTO intel_jobs(job_key,stage,payload,due,status) VALUES('fetch:failed','fetch','CVE-2099-1001',1,'failed')")
	call := func(path, auth string) int {
		method := "GET"
		if path == "/ops/replay" {
			method = "POST"
		}
		req := httptest.NewRequest(method, "/product/intelligence"+path, strings.NewReader(`{"reason":"recovered","keys":["fetch:failed"]}`))
		if auth == key {
			req.Header.Set("X-API-Key", key)
		} else if auth != "" {
			claims := &product.ProductClaims{UserUUID: user.UUID, OrgUUID: user.OrgUUID, Role: auth}
			token, e := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(cfg.Server.JWT.SecretSigningKey))
			require.NoError(t, e)
			req.Header.Set("Authorization", "Bearer "+token)
		}
		resp, e := app.Test(req)
		require.NoError(t, e)
		require.NoError(t, resp.Body.Close())
		return resp.StatusCode
	}
	for _, auth := range []string{"", key, product.RoleViewer, product.RoleAdmin} {
		require.Equal(t, 403, call("/ops/replay", auth))
	}
	require.Equal(t, 200, call("/cves", key))
	require.Equal(t, 403, call("/alerts", key))
	exec("UPDATE api_keys SET is_revoked=TRUE")
	require.Equal(t, 403, call("/cves", key))
	exec("UPDATE api_keys SET is_revoked=FALSE,created_by_uuid='missing'")
	require.Equal(t, 403, call("/cves", key))
	exec("UPDATE users SET status='disabled'")
	require.Equal(t, 401, call("/ops/replay", product.RoleSuperAdmin))
	exec("UPDATE users SET status='active',org_uuid='other'")
	require.Equal(t, 403, call("/alerts", product.RoleSuperAdmin))
	exec("UPDATE users SET org_uuid=?,role=?", user.OrgUUID, product.RoleViewer)
	require.Equal(t, 403, call("/ops/replay", product.RoleSuperAdmin))
	exec("UPDATE users SET role=?", product.RoleSuperAdmin)
	require.Equal(t, 200, call("/ops/replay", product.RoleSuperAdmin))
	var count int
	require.NoError(t, db.NewRaw("SELECT COUNT(*) FROM audit_logs WHERE action='intelligence.replay'").Scan(ctx, &count))
	require.Equal(t, 1, count)
	require.NoError(t, db.NewRaw("SELECT COUNT(*) FROM intel_deliveries").Scan(ctx, &count))
	require.Zero(t, count)
}
