package handlers

import (
	"context"
	"fmt"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/gofiber/fiber/v2"
)

// ServerInfoData holds cached server info set once at startup
type ServerInfoData struct {
	License string
	Version string
	Binary  string
	Repo    string
	Author  string
	Docs    string
	Build   string
	Commit  string
}

// cachedServerInfo holds server info set once at startup
var cachedServerInfo *ServerInfoData

// SetServerInfo sets the cached server info (called once at server startup)
func SetServerInfo(info *ServerInfoData) {
	cachedServerInfo = info
}

// serverCtx is a server-wide context cancelled on graceful shutdown.
// All long-running operations (workflow runs) derive from this so they
// receive a cancellation signal when the server stops.
var serverCtx = context.Background()

// SetServerContext stores the server-wide context. Called once at startup
// with a context that will be cancelled on shutdown.
func SetServerContext(ctx context.Context) {
	serverCtx = ctx
}

// ServerContext returns the server-wide context. Run goroutines should
// derive their context from this instead of context.Background().
func ServerContext() context.Context {
	return serverCtx
}

// HealthCheck handles health check requests
// @Summary Health check
// @Description Check if the server is running
// @Tags Health
// @Produce json
// @Success 200 {object} map[string]string "status: ok"
// @Router /health [get]
func HealthCheck(c *fiber.Ctx) error {
	return c.JSON(fiber.Map{
		"status": "ok",
	})
}

// ReadinessCheck handles readiness check requests
// @Summary Readiness check
// @Description Check if the server is ready to accept requests
// @Tags Health
// @Produce json
// @Success 200 {object} map[string]string "status: ready"
// @Router /health/ready [get]
func ReadinessCheck(c *fiber.Ctx) error {
	if db := database.GetDB(); db != nil {
		if db.Ping() != nil {
			return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{
				"status": "not ready",
				"reason": "database connection unavailable",
			})
		}
	}
	return c.JSON(fiber.Map{
		"status": "ready",
	})
}

// Root handles the root endpoint showing version info
// @Summary Server info
// @Description Get server version and info
// @Tags Info
// @Produce json
// @Success 200 {object} map[string]string "Server information"
// @Router / [get]
func Root(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		return c.JSON(fiber.Map{
			"message": fmt.Sprintf("Oh dear me, how delightful to notice you're taking a look at this! I'm ever so pleased to let you know that %s is ticking along quite nicely, thank you.", cachedServerInfo.Binary),
			"version": cachedServerInfo.Version,
			"repo":    cachedServerInfo.Repo,
			"author":  cachedServerInfo.Author,
			"docs":    cachedServerInfo.Docs,
			"license": cachedServerInfo.License,
			"build":   cachedServerInfo.Build,
			"commit":  cachedServerInfo.Commit,
		})
	}
}

// ServerInfo handles the /server-info endpoint
// @Summary Server info JSON
// @Description Get server version and info in JSON
// @Tags Info
// @Produce json
// @Success 200 {object} map[string]string "Server information"
// @Router /server-info [get]
func ServerInfo(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		return c.JSON(fiber.Map{
			"message": fmt.Sprintf("Oh dear me, how delightful to notice you're taking a look at this! I'm ever so pleased to let you know that %s is ticking along quite nicely, thank you.", cachedServerInfo.Binary),
			"version": cachedServerInfo.Version,
			"repo":    cachedServerInfo.Repo,
			"author":  cachedServerInfo.Author,
			"docs":    cachedServerInfo.Docs,
			"license": cachedServerInfo.License,
			"build":   cachedServerInfo.Build,
			"commit":  cachedServerInfo.Commit,
		})
	}
}
