package handlers

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/gofiber/fiber/v2"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func callLogin(t *testing.T, cfg *config.Config, username, password string) (int, map[string]interface{}) {
	t.Helper()
	app := fiber.New()
	app.Post("/tango/api/login", Login(cfg, false))

	payload, err := json.Marshal(LoginRequest{Username: username, Password: password})
	require.NoError(t, err)
	req := httptest.NewRequest("POST", "/tango/api/login", strings.NewReader(string(payload)))
	req.Header.Set("Content-Type", "application/json")
	resp, err := app.Test(req, 10000)
	require.NoError(t, err)

	raw, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	var body map[string]interface{}
	require.NoError(t, json.Unmarshal(raw, &body), "response: %s", raw)
	return resp.StatusCode, body
}

func loginTestConfig() *config.Config {
	cfg := &config.Config{}
	cfg.Server.JWT.SecretSigningKey = "test-signing-key"
	cfg.Server.JWT.ExpirationMinutes = 60
	// A legacy settings-file user must no longer be able to log in
	cfg.Server.SimpleUserMapKey = map[string]string{"tango": "legacy-pass"}
	return cfg
}

func TestLoginSuperadmin(t *testing.T) {
	t.Setenv(config.SuperadminUsernameEnv, "root")
	t.Setenv(config.SuperadminPasswordEnv, "s3cret")
	cfg := loginTestConfig()

	status, body := callLogin(t, cfg, "root", "s3cret")
	assert.Equal(t, http.StatusOK, status)
	assert.NotEmpty(t, body["token"])

	for _, tc := range []struct{ user, pass string }{
		{"root", "wrong"},
		{"other", "s3cret"},
		{"tango", "legacy-pass"},
		{"", ""},
	} {
		status, body := callLogin(t, cfg, tc.user, tc.pass)
		assert.Equal(t, http.StatusUnauthorized, status, "user %q", tc.user)
		assert.Equal(t, "Invalid credentials", body["message"])
	}
}

func TestLoginDisabledWithoutSuperadmin(t *testing.T) {
	t.Setenv(config.SuperadminUsernameEnv, "root")
	t.Setenv(config.SuperadminPasswordEnv, "")

	status, body := callLogin(t, loginTestConfig(), "tango", "legacy-pass")
	assert.Equal(t, http.StatusUnauthorized, status)
	assert.Contains(t, body["message"], "Login is disabled")
}
