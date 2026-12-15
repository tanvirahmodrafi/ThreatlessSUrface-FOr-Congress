package server

import (
	"context"
	"fmt"
	"net/http"
	"runtime"
	"strings"
	"time"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/core"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/ThreatlessHQ/tango/v5/internal/distributed"
	oslogger "github.com/ThreatlessHQ/tango/v5/internal/logger"
	"github.com/ThreatlessHQ/tango/v5/internal/metrics"
	"github.com/ThreatlessHQ/tango/v5/internal/terminal"
	"github.com/ThreatlessHQ/tango/v5/pkg/product"
	"github.com/ThreatlessHQ/tango/v5/pkg/server/handlers"
	"github.com/ThreatlessHQ/tango/v5/pkg/server/middleware"
	"github.com/ThreatlessHQ/tango/v5/public"
	"github.com/gofiber/adaptor/v2"
	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/cors"
	"github.com/gofiber/fiber/v2/middleware/favicon"
	"github.com/gofiber/fiber/v2/middleware/limiter"
	"github.com/gofiber/fiber/v2/middleware/logger"
	"github.com/gofiber/fiber/v2/middleware/recover"
	"github.com/gofiber/swagger"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"go.uber.org/zap"

	_ "github.com/ThreatlessHQ/tango/v5/docs/api-swagger" // swagger docs
)

// Options contains server configuration options
type Options struct {
	NoAuth              bool                // Disable authentication when true
	Master              *distributed.Master // Master node for distributed mode (nil if not in master mode)
	Debug               bool                // Enable debug mode (log request bodies, detailed errors)
	HotReload           bool                // Enable config hot reload (watches config.yaml for changes)
	EnableEventReceiver bool                // Enable event receiver for event-triggered workflows (default: true)
	EnableScheduler     bool                // Enable scheduler for cron, watch, and event triggers (default: true)
}

// cachedServerInfo holds server info read once at startup to avoid reading config on every request
var cachedServerInfo struct {
	License string
	Version string
	Binary  string
	Repo    string
	Author  string
	Docs    string
	Build   string
	Commit  string
}

// Server represents the web server
type Server struct {
	app            *fiber.App
	config         *config.Config
	configProvider handlers.ConfigProvider
	hotConfig      *config.HotReloadableConfig // nil if hot reload is disabled
	options        *Options
	eventReceiver  *EventReceiver     // nil if event receiver is disabled
	cancelRuns     context.CancelFunc // cancels the server-wide context for running workflows
}

// New creates a new server instance
func New(cfg *config.Config, opts *Options) (*Server, error) {
	if opts == nil {
		opts = &Options{}
	}

	if !opts.NoAuth && cfg.Server.JWT.SecretSigningKey == "" {
		return nil, fmt.Errorf("JWT secret is required when auth is enabled; set server.jwt.secret_signing_key in config or use --no-auth for development")
	}

	// Initialize database connection once at startup
	_, err := database.Connect(cfg)
	if err != nil {
		return nil, fmt.Errorf("failed to connect to database: %w", err)
	}

	// Run migrations once at startup
	ctx := context.Background()
	if err := database.Migrate(ctx); err != nil {
		return nil, fmt.Errorf("failed to run database migrations: %w", err)
	}
	oslogger.Get().Debug("Database initialized", zap.String("engine", cfg.Database.DBEngine))

	// Run product layer migrations (users, api_keys, audit_logs, plan_configs, reports)
	if err := product.MigrateProduct(ctx, database.GetDB()); err != nil {
		return nil, fmt.Errorf("failed to run product migrations: %w", err)
	}

	// Auto-seed the initial super_admin from TANGO_SUPERADMIN_* env credentials so
	// a fresh deploy can log in with no manual `tango user seed-admin` step.
	// Idempotent (skips when a super_admin already exists) and best-effort.
	if err := product.EnsureSuperAdminFromEnv(ctx); err != nil {
		oslogger.Get().Warn("Failed to seed super_admin from env", zap.Error(err))
	}

	// Recover runs left in "running" state from a previous crash
	if recovered, err := database.RecoverStaleRuns(ctx); err != nil {
		oslogger.Get().Warn("Failed to recover stale runs", zap.Error(err))
	} else if recovered > 0 {
		oslogger.Get().Info("Recovered stale runs from previous session", zap.Int("count", recovered))
	}

	// Initialize Continuum client if configured
	if cfg.Continuum.Enabled && cfg.Continuum.BaseURL != "" {
		product.InitContinuumClient(cfg.Continuum.BaseURL, cfg.Continuum.Username, cfg.Continuum.Password, cfg.Continuum.AccessCode)
		oslogger.Get().Info("Continuum integration enabled", zap.String("base_url", cfg.Continuum.BaseURL))
	}

	// Index workflows from filesystem to database at startup
	if cfg.WorkflowsPath != "" {
		result, err := database.IndexWorkflowsFromFilesystem(ctx, cfg.WorkflowsPath, false)
		if err != nil {
			oslogger.Get().Warn("Failed to index workflows at startup", zap.Error(err))
		} else {
			oslogger.Get().Info("Workflows indexed at startup",
				zap.Int("added", result.Added),
				zap.Int("updated", result.Updated),
				zap.Int("removed", result.Removed),
			)
		}
	}

	// Cache server info at startup (read once, not on every request)
	license := cfg.Server.License
	if license == "" {
		license = core.LICENSE // fallback to constant
	}
	cachedServerInfo.License = license
	cachedServerInfo.Version = core.VERSION
	cachedServerInfo.Binary = core.BINARY
	cachedServerInfo.Repo = core.REPO_URL
	cachedServerInfo.Author = core.AUTHOR
	cachedServerInfo.Docs = core.DOCS
	cachedServerInfo.Build = core.BuildTime
	cachedServerInfo.Commit = core.CommitHash

	// Set cached info for handlers to use
	handlers.SetServerInfo(&handlers.ServerInfoData{
		License: cachedServerInfo.License,
		Version: cachedServerInfo.Version,
		Binary:  cachedServerInfo.Binary,
		Repo:    cachedServerInfo.Repo,
		Author:  cachedServerInfo.Author,
		Docs:    cachedServerInfo.Docs,
		Build:   cachedServerInfo.Build,
		Commit:  cachedServerInfo.Commit,
	})

	// Select error handler based on debug mode
	var errHandler fiber.ErrorHandler
	if opts.Debug {
		errHandler = middleware.DebugErrorHandler
	} else {
		errHandler = errorHandler
	}

	app := fiber.New(fiber.Config{
		AppName:               "Tango API Server",
		ServerHeader:          "",
		ErrorHandler:          errHandler,
		DisableStartupMessage: true,
		ReadTimeout:           30 * time.Second,
		WriteTimeout:          90 * time.Second,
		IdleTimeout:           120 * time.Second,
	})

	// Apply middleware
	app.Use(recover.New())
	app.Use(logger.New(logger.Config{
		Next: func(c *fiber.Ctx) bool {
			// Skip logging for Next.js static routes
			return strings.Contains(c.Path(), "_next")
		},
	}))
	corsOrigins := cfg.Server.GetCORSAllowedOrigins()
	app.Use(cors.New(cors.Config{
		AllowOriginsFunc: func(origin string) bool {
			if corsOrigins == "reflect-origin" || corsOrigins == "*" {
				return strings.HasPrefix(origin, "http://localhost") ||
					strings.HasPrefix(origin, "http://127.0.0.1") ||
					strings.HasPrefix(origin, "http://0.0.0.0") ||
					strings.HasPrefix(origin, "https://localhost")
			}
			for _, allowed := range strings.Split(corsOrigins, ",") {
				if strings.TrimSpace(allowed) == origin {
					return true
				}
			}
			return false
		},
		AllowMethods:     "GET,POST,PUT,DELETE,OPTIONS,HEAD",
		AllowHeaders:     "Origin,Content-Type,Accept,Authorization,X-API-Key",
		AllowCredentials: true,
	}))

	app.Use(middleware.SecurityHeaders())

	// Apply Prometheus metrics middleware (conditional)
	if cfg.Server.IsMetricsEnabled() {
		app.Use(middleware.PrometheusMetrics())
	}

	// Apply debug middleware if debug mode is enabled
	if opts.Debug {
		app.Use(middleware.BodyReusable())
		app.Use(middleware.DebugRequestBody())
		app.Use(middleware.DebugResponseLogger())
	}

	runCtx, cancelRuns := context.WithCancel(context.Background())
	handlers.SetServerContext(runCtx)

	s := &Server{
		app:        app,
		config:     cfg,
		options:    opts,
		cancelRuns: cancelRuns,
	}

	// Initialize config provider (hot reload or static)
	if opts.HotReload && cfg.BaseFolder != "" {
		hotCfg, err := config.NewHotReloadableConfig(cfg.BaseFolder)
		if err != nil {
			oslogger.Get().Warn("Failed to initialize hot reload config, falling back to static",
				zap.Error(err),
			)
			s.configProvider = handlers.NewStaticConfigProvider(cfg)
		} else {
			s.hotConfig = hotCfg
			s.configProvider = handlers.NewHotReloadConfigProvider(hotCfg)

			// Start watching for config changes
			if err := hotCfg.Watch(); err != nil {
				oslogger.Get().Warn("Failed to start config watcher",
					zap.Error(err),
				)
			} else {
				oslogger.Get().Debug("Config hot reload enabled",
					zap.String("config_path", hotCfg.GetConfigPath()),
				)
			}
		}
	} else {
		s.configProvider = handlers.NewStaticConfigProvider(cfg)
	}

	// Initialize event receiver if enabled (default: true when not explicitly disabled)
	// Event receiver requires scheduler to be enabled (it contains the scheduler)
	if opts.EnableEventReceiver && opts.EnableScheduler {
		er, err := NewEventReceiver(cfg)
		if err != nil {
			oslogger.Get().Warn("Failed to initialize event receiver", zap.Error(err))
		} else {
			s.eventReceiver = er
			oslogger.Get().Debug("Event receiver initialized")
		}
	}

	// Setup routes
	s.setupRoutes()

	// Start memory metrics collector if metrics are enabled
	if cfg.Server.IsMetricsEnabled() {
		startMemoryMetricsCollector(runCtx, 15*time.Second)
	}

	return s, nil
}

// setupRoutes configures all API routes
func (s *Server) setupRoutes() {
	// Favicon from embedded filesystem
	s.app.Use(favicon.New(favicon.Config{
		File:       "favicon.ico",
		FileSystem: http.FS(public.EmbedFS),
	}))

	// Health checks
	s.app.Get("/health", handlers.HealthCheck)
	s.app.Get("/health/ready", handlers.ReadinessCheck)

	// Prometheus metrics endpoint (conditional)
	if s.config.Server.IsMetricsEnabled() {
		s.app.Get("/metrics", adaptor.HTTPHandler(promhttp.Handler()))
	}

	// Server info (JSON version info)
	s.app.Get("/server-info", handlers.ServerInfo(s.config))
	s.app.Get("/status", handlers.ServerInfo(s.config))   // Alias for /server-info
	s.app.Get("/api/info", handlers.ServerInfo(s.config)) // Alternative endpoint for server info

	// Swagger documentation
	s.app.Get("/swagger/*", swagger.HandlerDefault)

	// API routes
	api := s.app.Group("/tango/api")

	// Rate limit login endpoints (stricter: 10/min per IP)
	loginLimiter := limiter.New(limiter.Config{
		Max:               10,
		Expiration:        60 * time.Second,
		LimiterMiddleware: limiter.SlidingWindow{},
		KeyGenerator: func(c *fiber.Ctx) string {
			return c.IP()
		},
		LimitReached: func(c *fiber.Ctx) error {
			return c.Status(fiber.StatusTooManyRequests).JSON(fiber.Map{
				"error": "too many login attempts, try again later",
			})
		},
	})

	// Login - always accessible (legacy superadmin + product multi-user)
	api.Post("/login", loginLimiter, handlers.Login(s.config, s.options.NoAuth))
	api.Post("/product/login", loginLimiter, product.Login(s.config))

	// Logout - legacy endpoint stays pre-auth; product logout moves below
	// the auth middleware so WriteAuditLog can read the caller's claims.
	api.Post("/logout", handlers.Logout())

	// Webhook trigger endpoint (no auth - uses webhook UUID + optional key)
	if s.config.Server.EnableTriggerViaWebhook {
		api.Get("/webhook-runs/:uuid/trigger", handlers.TriggerWebhookRun(s.config))
		api.Post("/webhook-runs/:uuid/trigger", handlers.TriggerWebhookRun(s.config))
	}

	// Public docs page (pitch deck + technical docs). No auth: the handlers
	// gate on the admin-set visibility window and return 403 outside it.
	docsRoutes := func() []fiber.Route { return s.app.GetRoutes(true) }
	docsLimiter := limiter.New(limiter.Config{
		Max:               60,
		Expiration:        60 * time.Second,
		LimiterMiddleware: limiter.SlidingWindow{},
		KeyGenerator: func(c *fiber.Ctx) string {
			return c.IP()
		},
		LimitReached: func(c *fiber.Ctx) error {
			return c.Status(fiber.StatusTooManyRequests).JSON(fiber.Map{
				"error": "rate limit exceeded, try again later",
			})
		},
	})
	api.Get("/docs", docsLimiter, handlers.GetPublicDocs(s.config, docsRoutes))
	api.Get("/docs/live", docsLimiter, handlers.GetPublicDocsLive(s.config, docsRoutes))

	// Notification ingest for internal producers (the threat-intel service).
	// Authenticated by X-Service-Key, not user auth, because a producer posts
	// for every org; registered only when server.notify_service_key is set.
	if s.config.Server.NotifyServiceKey != "" {
		api.Post("/notifications/ingest", docsLimiter, handlers.IngestNotification(s.config))
	}

	// Apply unified auth middleware (product JWT + API keys + legacy JWT).
	// Always applied. In NoAuth (debug) mode, requests without a token get a
	// synthetic super_admin context so role guards on engine routes pass.
	api.Use(product.UnifiedAuth(s.config, s.options.NoAuth))

	api.Use(limiter.New(limiter.Config{
		Max:               120,
		Expiration:        60 * time.Second,
		LimiterMiddleware: limiter.SlidingWindow{},
		KeyGenerator: func(c *fiber.Ctx) string {
			if claims := product.GetProductClaims(c); claims != nil {
				if claims.UserUUID != "" {
					return claims.UserUUID
				}
				if claims.Email != "" {
					return claims.Email
				}
			}
			return c.IP()
		},
		LimitReached: func(c *fiber.Ctx) error {
			return c.Status(fiber.StatusTooManyRequests).JSON(fiber.Map{
				"error": "rate limit exceeded, try again later",
			})
		},
	}))

	// Current user and admin-only maintenance
	api.Get("/auth/me", handlers.GetCurrentUser(s.options.NoAuth))
	api.Post("/admin/clear-scan-data", product.RequireMinRole(product.RoleSuperAdmin), handlers.ClearScanData(s.options.NoAuth))

	// Product layer routes (multi-user auth, user management, audit, plans)
	productAPI := api.Group("/product")
	productAPI.Post("/logout", product.Logout())
	productAPI.Get("/me", product.GetMe())
	productAPI.Post("/refresh", product.RefreshToken(s.config))
	productAPI.Post("/change-password", product.ChangePassword(s.config))
	productAPI.Get("/users", product.RequireMinRole(product.RoleAdmin), handlers.ListProductUsers(s.config))
	productAPI.Post("/users", product.RequireMinRole(product.RoleAdmin), handlers.CreateProductUser(s.config))
	productAPI.Get("/users/:uuid", product.RequireMinRole(product.RoleAdmin), handlers.GetProductUser(s.config))
	productAPI.Put("/users/:uuid", product.RequireMinRole(product.RoleAdmin), handlers.UpdateProductUser(s.config))
	productAPI.Delete("/users/:uuid", product.RequireRole(product.RoleSuperAdmin), handlers.DeleteProductUser(s.config))
	productAPI.Post("/users/:uuid/reset-password", product.RequireMinRole(product.RoleAdmin), handlers.ResetUserPassword(s.config))
	productAPI.Get("/audit-logs", product.RequireMinRole(product.RoleAdmin), handlers.ListAuditLogs(s.config))
	productAPI.Get("/plan", handlers.GetPlanConfig(s.config))
	productAPI.Put("/plan", product.RequireRole(product.RoleSuperAdmin), handlers.UpdatePlanConfig(s.config))
	productAPI.Get("/api-keys", product.RequireMinRole(product.RoleAnalyst), handlers.ListAPIKeys(s.config))
	productAPI.Post("/api-keys", product.RequireMinRole(product.RoleAdmin), handlers.CreateAPIKey(s.config))
	productAPI.Delete("/api-keys/:uuid", product.RequireMinRole(product.RoleAdmin), handlers.RevokeAPIKey(s.config))

	// Notifications: every signed-in user reads their own; super_admin broadcasts
	productAPI.Get("/notifications", handlers.ListNotifications(s.config))
	productAPI.Get("/notifications/unread-count", handlers.NotificationsUnreadCount(s.config))
	productAPI.Get("/notifications/stream", handlers.StreamNotifications(s.config))
	productAPI.Post("/notifications/read-all", handlers.MarkAllNotificationsRead(s.config))
	productAPI.Post("/notifications/dismiss-all", handlers.DismissAllNotifications(s.config))
	productAPI.Post("/notifications/broadcast", product.RequireRole(product.RoleSuperAdmin), handlers.BroadcastNotification(s.config))
	productAPI.Post("/notifications/:uuid/read", handlers.MarkNotificationRead(s.config))
	productAPI.Post("/notifications/:uuid/dismiss", handlers.DismissNotification(s.config))
	productAPI.Get("/notification-preferences", handlers.GetNotificationPreferences(s.config))
	productAPI.Put("/notification-preferences", handlers.PutNotificationPreferences(s.config))

	// Reports (analyst can list/create/get; admin can delete)
	productAPI.Get("/reports", product.RequireMinRole(product.RoleAnalyst), handlers.ListReports(s.config))
	productAPI.Post("/reports", product.RequireMinRole(product.RoleAnalyst), handlers.CreateReport(s.config))
	productAPI.Get("/reports/:uuid", product.RequireMinRole(product.RoleAnalyst), handlers.GetReport(s.config))
	productAPI.Delete("/reports/:uuid", product.RequireMinRole(product.RoleAdmin), handlers.DeleteReport(s.config))

	// Plan limit checks (analyst+ can check, analyst+ can increment on deep scan start)
	productAPI.Get("/plan/deep-scan-limit", product.RequireMinRole(product.RoleAnalyst), handlers.CheckDeepScanLimit(s.config))
	productAPI.Post("/plan/deep-scan-usage", product.RequireMinRole(product.RoleAnalyst), handlers.IncrementDeepScanUsage(s.config))

	// Triage endpoints (require analyst or above)
	productAPI.Put("/assets/:id/triage", product.RequireMinRole(product.RoleAnalyst), handlers.TriageAsset(s.config))
	productAPI.Put("/vulnerabilities/:id/triage", product.RequireMinRole(product.RoleAnalyst), handlers.TriageVulnerability(s.config))
	productAPI.Put("/assets/triage-by-value", product.RequireMinRole(product.RoleAnalyst), handlers.TriageAssetByValue(s.config))
	productAPI.Post("/assets/bulk-triage", product.RequireMinRole(product.RoleAnalyst), handlers.BulkTriageAssets(s.config))
	productAPI.Post("/vulnerabilities/bulk-triage", product.RequireMinRole(product.RoleAnalyst), handlers.BulkTriageVulnerabilities(s.config))

	// Webhook management (authenticated)
	api.Get("/webhook-runs/list", handlers.ListWebhookRuns(s.config))

	// Role guard helpers (viewer can read, analyst can scan, admin manages)
	analyst := product.RequireMinRole(product.RoleAnalyst)
	admin := product.RequireMinRole(product.RoleAdmin)
	superAdmin := product.RequireMinRole(product.RoleSuperAdmin)

	// Docs page administration: visibility window, draft, publish, versions
	docsAdmin := api.Group("/docs/admin", admin)
	docsAdmin.Get("/", handlers.GetDocsAdmin(s.config))
	docsAdmin.Get("/preview", handlers.PreviewDocs(s.config, docsRoutes))
	docsAdmin.Put("/settings", handlers.UpdateDocsSettings(s.config))
	docsAdmin.Put("/draft", handlers.SaveDocsDraft(s.config))
	docsAdmin.Post("/publish", handlers.PublishDocs(s.config))
	docsAdmin.Get("/revisions", handlers.ListDocsRevisions(s.config))
	docsAdmin.Post("/revisions/:version/restore", handlers.RestoreDocsRevision(s.config))

	// Workflows (read: any user; refresh index: admin)
	api.Get("/workflows", handlers.ListWorkflowsVerbose(s.config))
	api.Get("/workflows/tags", handlers.GetAllWorkflowTags(s.config))
	api.Post("/workflows/refresh", admin, handlers.RefreshWorkflowIndex(s.config))
	api.Get("/workflows/:name", handlers.GetWorkflowVerbose(s.config))

	// Scan profiles (read: any user) — powers the UI profile picker; shares the
	// profile loader with the CLI and POST /runs so the list never drifts.
	api.Get("/profiles", handlers.ListScanProfiles)

	// Runs (create/cancel/control: analyst; read: any user)
	api.Post("/runs", analyst, handlers.CreateRun(s.config, s.options.Master))
	api.Post("/runs/dry-run", analyst, handlers.DryRunPreview(s.config))
	api.Get("/runs", handlers.ListRuns(s.config))
	api.Get("/runs/:id", handlers.GetRun(s.config))
	api.Delete("/runs/:id", analyst, handlers.CancelRun(s.config))
	api.Post("/runs/:id/duplicate", analyst, handlers.DuplicateRun(s.config))
	api.Post("/runs/:id/start", analyst, handlers.StartRun(s.config))
	api.Get("/runs/:id/steps", handlers.GetRunSteps)
	api.Get("/runs/:id/artifacts", handlers.GetRunArtifacts)
	api.Post("/runs/:id/pause", analyst, handlers.PauseRun(s.config))
	api.Post("/runs/:id/resume", analyst, handlers.ResumeRun(s.config))
	api.Post("/runs/:id/deepen", analyst, handlers.DeepenRun(s.config))
	api.Get("/runs/:id/stream", handlers.StreamRunProgress(s.config))
	api.Get("/runs/:id/logs", handlers.StreamRunLogs(s.config))

	// Jobs (group of runs from same request)
	api.Get("/jobs/:id", handlers.GetJobStatus(s.config))

	// File uploads (analyst can upload targets; workflow upload: admin)
	api.Post("/upload-file", analyst, handlers.UploadFile(s.config))
	api.Post("/workflow-upload", admin, handlers.UploadWorkflow(s.config))

	// Snapshots (legacy endpoint for backward compatibility)
	api.Get("/snapshot-download/:workspace_name", admin, handlers.SnapshotDownload(s.config))

	// Snapshots (admin-only: import/export/delete workspace data)
	api.Get("/snapshots", admin, handlers.ListSnapshots(s.config))
	api.Post("/snapshots/export", admin, handlers.SnapshotExport(s.config))
	api.Post("/snapshots/import", admin, handlers.SnapshotImport(s.config))
	api.Delete("/snapshots/:name", admin, handlers.DeleteSnapshot(s.config))

	// Workspaces
	api.Get("/workspaces", handlers.ListWorkspaces(s.config))
	api.Get("/workspace-names", handlers.ListWorkspaceNames(s.config))
	api.Get("/workspaces/:name/files", handlers.ListWorkspaceFiles(s.config))
	api.Get("/workspaces/:name/files/content", handlers.GetWorkspaceFileContent(s.config))
	api.Get("/workspaces/:name/files/summary", handlers.GetWorkspaceFilesSummary(s.config))
	api.Post("/workspaces/:name/files/sync", admin, handlers.SyncWorkspaceFilesNow(s.config))
	api.Get("/workspaces/:name/screenshots", handlers.ListWorkspaceScreenshots(s.config))

	// Artifacts
	api.Get("/artifacts", handlers.ListArtifacts(s.config))
	api.Get("/artifacts/:workspace_name", handlers.DownloadWorkspaceArtifact(s.config))

	// Step Results (global listing)
	api.Get("/step-results", handlers.ListStepResults(s.config))

	// Assets
	api.Get("/assets", handlers.ListAssets(s.config))
	api.Get("/assets/scored", handlers.ListScoredAssets(s.config))
	api.Get("/assets/diff", handlers.GetAssetDiff(s.config))
	api.Get("/assets/diffs", handlers.ListAssetDiffSnapshots(s.config))
	api.Get("/assets/:id", handlers.GetAsset(s.config))

	// Orgs (read: any user; create/update: admin; delete: super_admin)
	api.Get("/orgs", handlers.ListOrgs(s.config))
	api.Post("/orgs", admin, handlers.CreateOrg(s.config))
	api.Get("/orgs/:uuid", handlers.GetOrg(s.config))
	api.Get("/orgs/:uuid/stats", handlers.GetOrgStats(s.config))
	api.Put("/orgs/:uuid", admin, handlers.UpdateOrg(s.config))
	api.Delete("/orgs/:uuid", superAdmin, handlers.DeleteOrg(s.config))

	// Auth Profiles (credentials: admin-only)
	api.Get("/auth-profiles", analyst, handlers.ListAuthProfiles(s.config))
	api.Post("/auth-profiles", admin, handlers.CreateAuthProfile(s.config))
	api.Get("/auth-profiles/:id", analyst, handlers.GetAuthProfile(s.config))
	api.Put("/auth-profiles/:id", admin, handlers.UpdateAuthProfile(s.config))
	api.Delete("/auth-profiles/:id", admin, handlers.DeleteAuthProfile(s.config))
	api.Post("/auth-profiles/:id/test", analyst, handlers.TestAuthProfile(s.config))
	api.Get("/auth-profiles/:id/headers", analyst, handlers.GetAuthProfileHeaders(s.config))

	// Deep scan context (serialize asset intelligence for deep scan workflow)
	api.Post("/deep-scan/context", analyst, handlers.GenerateDeepScanContext(s.config))

	// Scans (create/scope/cancel: analyst; read: any user)
	api.Post("/scans", analyst, handlers.CreateScan(s.config))
	api.Get("/scans", handlers.ListScans(s.config))
	api.Get("/scans/:id", handlers.GetScan(s.config))
	api.Put("/scans/:id/phase", analyst, handlers.UpdateScanPhase(s.config))
	api.Post("/scans/:id/scope", analyst, handlers.ScopeScan(s.config))
	api.Post("/scans/:id/triage", analyst, handlers.TriageScan(s.config))
	api.Post("/scans/:id/link-run", analyst, handlers.LinkRunToScan(s.config))
	api.Post("/scans/:id/retry-phase", analyst, handlers.RetryPhase(s.config))
	api.Delete("/scans/:id", analyst, handlers.CancelScan(s.config))

	// Vulnerabilities (read: any user; write/delete: analyst)
	api.Get("/vulnerabilities", handlers.ListVulnerabilities(s.config))
	api.Get("/vulnerabilities/diff", handlers.GetVulnerabilityDiff(s.config))
	api.Get("/vulnerabilities/diffs", handlers.ListVulnDiffSnapshots(s.config))
	api.Get("/vulnerabilities/summary", handlers.GetVulnerabilitySummary(s.config))
	api.Get("/vulnerabilities/:id", handlers.GetVulnerability(s.config))
	api.Post("/vulnerabilities", analyst, handlers.CreateVulnerability(s.config))
	api.Delete("/vulnerabilities/:id", analyst, handlers.DeleteVulnerability(s.config))

	// Stats
	api.Get("/stats", handlers.GetSystemStats(s.config))
	api.Get("/asset-stats", handlers.GetAssetStats(s.config))

	// Install (read registry info: any user; install binaries: super_admin)
	api.Get("/registry-info", handlers.GetRegistryInfo(s.config))
	api.Post("/registry-install", superAdmin, handlers.RegistryInstall(s.config))

	// Schedules (read: any user; CRUD: admin; trigger: analyst)
	api.Get("/schedules", handlers.ListSchedules(s.config))
	api.Post("/schedules", admin, handlers.CreateSchedule(s.config, s.eventReceiver))
	api.Get("/schedules/:id", handlers.GetSchedule(s.config))
	api.Put("/schedules/:id", admin, handlers.UpdateSchedule(s.config))
	api.Delete("/schedules/:id", admin, handlers.DeleteSchedule(s.config))
	api.Post("/schedules/:id/enable", admin, handlers.EnableSchedule(s.config))
	api.Post("/schedules/:id/disable", admin, handlers.DisableSchedule(s.config))
	api.Post("/schedules/:id/trigger", analyst, handlers.TriggerSchedule(s.config))

	// Event logs (admin+)
	api.Get("/event-logs", admin, handlers.ListEventLogs(s.config))

	// Database management (admin: list tables; super_admin: clear)
	api.Get("/database/tables", admin, handlers.ListDatabaseTables(s.config))
	api.Post("/database/tables/:table/clear", superAdmin, handlers.ClearDatabaseTable(s.config))

	// Functions (eval: super_admin only; list: any user)
	api.Post("/functions/eval", superAdmin, handlers.FunctionEval(s.config))
	api.Get("/functions/list", handlers.FunctionList(s.config))

	// Settings API (read: admin; reload: super_admin)
	api.Get("/settings/yaml", admin, handlers.GetSettingsYAML(s.config))
	api.Get("/settings/yaml/", admin, handlers.GetSettingsYAML(s.config))
	api.Post("/settings/reload", superAdmin, handlers.ReloadConfig(s.hotConfig))
	api.Get("/settings/status", admin, handlers.GetConfigStatus(s.hotConfig))

	// LLM endpoints (OpenAI-compatible, analyst+)
	api.Post("/llm/v1/chat/completions", analyst, handlers.LLMChat(s.config))
	api.Post("/llm/v1/embeddings", analyst, handlers.LLMEmbedding(s.config))

	// Agent ACP endpoints (OpenAI-compatible, analyst+)
	api.Post("/agent/chat/completions", analyst, handlers.AgentChat(s.config))

	// Distributed endpoints (only available when running in master mode)
	if s.options.Master != nil {
		api.Get("/workers", admin, handlers.ListWorkers(s.options.Master))
		api.Get("/workers/:id", admin, handlers.GetWorker(s.options.Master))
		api.Get("/tasks", admin, handlers.ListTasks(s.options.Master))
		api.Get("/tasks/:id", admin, handlers.GetTask(s.options.Master))
		api.Post("/tasks", analyst, handlers.SubmitTask(s.options.Master))
	}

	// Cloud infrastructure endpoints (super_admin only: provisions real infra)
	api.Get("/cloud/providers", admin, handlers.ListCloudProviders(s.config))
	api.Post("/cloud/providers/:name/validate", superAdmin, handlers.ValidateCloudProvider(s.config))
	api.Post("/cloud/instances", superAdmin, handlers.CreateCloudInstances(s.config))
	api.Get("/cloud/instances", admin, handlers.ListCloudInstances(s.config))
	api.Get("/cloud/instances/:id", admin, handlers.GetCloudInstance(s.config))
	api.Get("/cloud/instances/:id/status", admin, handlers.GetCloudInstanceStatus(s.config))
	api.Delete("/cloud/instances/:id", superAdmin, handlers.DestroyCloudInstance(s.config))
	api.Post("/cloud/estimate", admin, handlers.EstimateCloudCost(s.config))

	// Event receiver endpoints (only available when event receiver is enabled)
	if s.eventReceiver != nil {
		api.Get("/event-receiver/status", handlers.GetEventReceiverStatus(s.eventReceiver))
		api.Get("/event-receiver/workflows", handlers.ListEventReceiverWorkflows(s.eventReceiver))
		api.Post("/events/emit", analyst, handlers.EmitEvent(s.eventReceiver))
	}

	if s.config.Server.WorkspacePrefixKey != "" && s.config.WorkspacesPath != "" {
		wsPath := fmt.Sprintf("/ws/%s", s.config.Server.WorkspacePrefixKey)
		wsGroup := s.app.Group(wsPath)
		if !s.options.NoAuth {
			wsGroup.Use(product.UnifiedAuth(s.config))
		}
		wsGroup.Static("/", s.config.WorkspacesPath, fiber.Static{
			Browse: true,
		})
	}
}

// StartEventReceiver starts the event receiver and scheduler.
// This should be called before PrintStartupInfo to ensure triggers are registered.
func (s *Server) StartEventReceiver() {
	if s.eventReceiver != nil {
		if err := s.eventReceiver.Start(handlers.ServerContext()); err != nil {
			oslogger.Get().Warn("Failed to start event receiver", zap.Error(err))
		}
	}
}

// StartListener starts only the HTTP listener (event receiver already started).
func (s *Server) StartListener(addr string) error {
	// Store any output folders not yet in the database (scans run before file
	// storage existed, or imported workspaces). Incremental, so cheap on restart.
	go func() {
		if s.config.WorkspacesPath == "" || database.GetDB() == nil {
			return
		}
		if _, err := database.SyncAllWorkspaceFiles(handlers.ServerContext(), s.config.WorkspacesPath, nil); err != nil {
			oslogger.Get().Warn("Failed to store workspace files in database", zap.Error(err))
		}
	}()
	return s.app.Listen(addr)
}

// Start starts the server (event receiver + HTTP listener).
// For finer control, use StartEventReceiver() + StartListener() instead.
func (s *Server) Start(addr string) error {
	s.StartEventReceiver()
	return s.StartListener(addr)
}

// Shutdown gracefully shuts down the server
func (s *Server) Shutdown() error {
	// Cancel all running workflow goroutines
	if s.cancelRuns != nil {
		s.cancelRuns()
	}
	// Stop event receiver if running
	if s.eventReceiver != nil {
		_ = s.eventReceiver.Stop()
	}
	// Stop hot config watcher if enabled
	if s.hotConfig != nil {
		_ = s.hotConfig.Stop()
	}
	return s.app.Shutdown()
}

// ShutdownWithContext gracefully shuts down the server with a context for timeout
func (s *Server) ShutdownWithContext(ctx context.Context) error {
	// Cancel all running workflow goroutines
	if s.cancelRuns != nil {
		s.cancelRuns()
	}
	// Stop event receiver if running
	if s.eventReceiver != nil {
		_ = s.eventReceiver.Stop()
	}
	// Stop hot config watcher if enabled
	if s.hotConfig != nil {
		_ = s.hotConfig.Stop()
	}
	return s.app.ShutdownWithContext(ctx)
}

// GetConfigProvider returns the config provider used by this server.
// This can be used by handlers that need access to fresh configuration.
func (s *Server) GetConfigProvider() handlers.ConfigProvider {
	return s.configProvider
}

// GetHotConfig returns the hot reloadable config, or nil if hot reload is disabled.
func (s *Server) GetHotConfig() *config.HotReloadableConfig {
	return s.hotConfig
}

// IsHotReloadEnabled returns true if config hot reload is enabled.
func (s *Server) IsHotReloadEnabled() bool {
	return s.hotConfig != nil
}

// errorHandler handles errors globally
func errorHandler(c *fiber.Ctx, err error) error {
	code := fiber.StatusInternalServerError

	if e, ok := err.(*fiber.Error); ok {
		code = e.Code
	}

	// Custom handling for 403 Forbidden
	if code == fiber.StatusForbidden {
		path := c.Path()
		// Redirect to root for UI routes that return 403
		if path == "/login" ||
			strings.HasPrefix(path, "/events") ||
			strings.HasPrefix(path, "/inventory") ||
			strings.HasPrefix(path, "/llm") ||
			strings.HasPrefix(path, "/registry") ||
			strings.HasPrefix(path, "/scans") ||
			strings.HasPrefix(path, "/schedules") ||
			strings.HasPrefix(path, "/utilities") ||
			strings.HasPrefix(path, "/vuln") ||
			strings.HasPrefix(path, "/workflow") {
			return c.Redirect("/", fiber.StatusFound)
		}
		return c.Status(code).JSON(fiber.Map{
			"error":   true,
			"message": "Oh dear! It seems you've wandered off the path. If you'd like to see the UI page, please pop back root route at /",
		})
	}

	return c.Status(code).JSON(fiber.Map{
		"error":   true,
		"message": err.Error(),
	})
}

// startMemoryMetricsCollector starts a background goroutine that periodically
// collects memory statistics and updates the Prometheus metrics.
func startMemoryMetricsCollector(ctx context.Context, interval time.Duration) {
	go func() {
		ticker := time.NewTicker(interval)
		defer ticker.Stop()

		var m runtime.MemStats
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				runtime.ReadMemStats(&m)
				metrics.UpdateMemoryMetrics(&m)
			}
		}
	}()
}

// PrintStartupInfo prints colorized server startup information to stdout.
// This replaces Fiber's default banner with custom messaging.
func (s *Server) PrintStartupInfo(addr string) {
	p := terminal.NewPrinter()

	// Banner line
	fmt.Printf("%s Initiating Tango %s - Crafted with %s by %s\n",
		terminal.Yellow(terminal.SymbolLightning),
		terminal.Cyan(core.VERSION),
		terminal.Red("<3"),
		terminal.Yellow(core.AUTHOR))

	// Starting server - show both addresses when binding to 0.0.0.0
	if port, found := strings.CutPrefix(addr, "0.0.0.0:"); found {
		p.Info("Starting Tango server %s and %s",
			terminal.Cyan("http://"+addr),
			terminal.Cyan("http://localhost:"+port))
	} else {
		p.Info("Starting Tango server %s", terminal.Cyan("http://"+addr))
	}

	// Master mode info
	if s.options.Master != nil {
		p.Info("Master mode %s", terminal.Cyan("enabled"))
		p.Info("Redis connected at %s",
			terminal.Cyan(fmt.Sprintf("%s:%d", s.config.Redis.Host, s.config.Redis.Port)))
	}

	// Database info
	p.Info("Database initialized %s", terminal.Cyan(s.config.Database.DBEngine))

	// Hot reload status
	if s.hotConfig != nil {
		p.Info("Started config hot reload watcher %s", terminal.Yellow(s.hotConfig.GetConfigPath()))
	}

	// Workflows path (always show, in yellow)
	p.Info("Workflows loaded from %s", terminal.Yellow(s.config.GetWorkflowsDir()))

	// Event receiver info with detailed triggers
	if s.eventReceiver != nil {
		triggers := s.eventReceiver.GetRegisteredTriggersInfo()

		if len(triggers) > 0 {
			p.Info("Event receiver initialized")

			// Show each registered trigger with tree formatting
			for i, t := range triggers {
				prefix := "├─"
				if i == len(triggers)-1 {
					prefix = "└─"
				}

				// Format trigger details based on type
				var detail string
				if t.Topic != "" {
					detail = fmt.Sprintf("%s: %s", terminal.Blue("event"), terminal.Blue(t.Topic))
				} else {
					detail = terminal.Blue(t.Type)
				}

				fmt.Printf("  %s Registered trigger: %s (%s)\n",
					prefix,
					terminal.Yellow(t.WorkflowName),
					detail)
			}

			// Scheduler started message
			p.Info("Scheduler started with %s triggers", terminal.Cyan(fmt.Sprintf("%d", len(triggers))))
		} else {
			p.Info("Event receiver initialized %s", terminal.Gray("(no event triggers)"))
			p.Info("Scheduler started")
		}
	} else if !s.options.EnableScheduler {
		// Scheduler explicitly disabled
		p.Info("Scheduler %s", terminal.Gray("(disabled)"))
	} else {
		// Event receiver disabled but scheduler not explicitly disabled
		p.Info("Scheduler started")
	}

	// The superadmin is the only login, so say plainly when it is missing
	fmt.Println()
	if s.options.NoAuth {
		return
	}
	if username, _, ok := config.SuperadminCredentials(); ok {
		fmt.Printf("💡 %s %s\n", terminal.Gray("Log in as superadmin:"), terminal.Cyan(username))
	} else {
		p.Warning("Login disabled: set %s and %s to enable the superadmin",
			config.SuperadminUsernameEnv, config.SuperadminPasswordEnv)
	}
}
