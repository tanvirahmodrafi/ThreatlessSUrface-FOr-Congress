package handlers

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/core"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/ThreatlessHQ/tango/v5/pkg/product"
	"github.com/gofiber/fiber/v2"
	"github.com/uptrace/bun"
)

// RouteLister returns the server's registered routes. The docs page lists the
// live API from it rather than from a hand-maintained table.
type RouteLister func() []fiber.Route

type docsWindow struct {
	StartAt *time.Time `json:"start_at"`
	EndAt   *time.Time `json:"end_at"`
}

type docsDocument struct {
	Content     product.DocsContent `json:"content"`
	Version     int                 `json:"version"`
	PublishedAt *time.Time          `json:"published_at"`
}

type docsChangelogEntry struct {
	Version   int       `json:"version"`
	Note      string    `json:"note"`
	CreatedAt time.Time `json:"created_at"`
}

type docsPayload struct {
	Available  bool                 `json:"available"`
	Preview    bool                 `json:"preview,omitempty"`
	Reason     string               `json:"reason,omitempty"`
	ServerTime time.Time            `json:"server_time"`
	Window     docsWindow           `json:"window"`
	Document   *docsDocument        `json:"document,omitempty"`
	Changelog  []docsChangelogEntry `json:"changelog,omitempty"`
	Live       *docsLive            `json:"live,omitempty"`
}

type docsRoute struct {
	Method string `json:"method"`
	Path   string `json:"path"`
}

type docsAPIGroup struct {
	Name   string      `json:"name"`
	Routes []docsRoute `json:"routes"`
}

type docsLiveStats struct {
	Workflows       database.WorkflowStats      `json:"workflows"`
	Runs            database.RunStats           `json:"runs"`
	Workspaces      int                         `json:"workspaces"`
	Assets          database.AssetStats         `json:"assets"`
	Vulnerabilities database.VulnerabilityStats `json:"vulnerabilities"`
	Schedules       database.ScheduleStats      `json:"schedules"`
	Orgs            int                         `json:"orgs"`
	Users           int                         `json:"users"`
	UsersByRole     map[string]int              `json:"users_by_role"`
	Events24h       int                         `json:"events_24h"`
}

type docsLive struct {
	GeneratedAt   time.Time `json:"generated_at"`
	EngineVersion string    `json:"engine_version"`
	StepTypes     []string  `json:"step_types"`
	Runners       []string  `json:"runners"`
	APITotal      int       `json:"api_total"`
	// APIGroups is the full route list. It is a reconnaissance map of the
	// server, so only admin previews get it; the public page shows the total.
	APIGroups []docsAPIGroup `json:"api_groups,omitempty"`
	// Stats holds platform counts. The public page gets them only when an
	// admin turns on show_live_stats; previews always do.
	Stats *docsLiveStats `json:"stats,omitempty"`
}

// The public page can be hit by anyone during a judging window, and the stats
// fan out across every workspace, so they are computed at most once per TTL.
const docsLiveTTL = 30 * time.Second

var docsLiveCache struct {
	sync.Mutex
	stats *docsLiveStats
	at    time.Time
}

func docsStats(ctx context.Context, cfg *config.Config) *docsLiveStats {
	docsLiveCache.Lock()
	defer docsLiveCache.Unlock()
	if docsLiveCache.stats != nil && time.Since(docsLiveCache.at) < docsLiveTTL {
		return docsLiveCache.stats
	}

	out := &docsLiveStats{UsersByRole: map[string]int{}}
	if sys, err := database.GetSystemStats(ctx, cfg.WorkflowsPath); err == nil {
		out.Workflows = sys.Workflows
		out.Runs = sys.Runs
		out.Workspaces = sys.Workspaces.Total
		out.Assets = sys.Assets
		out.Vulnerabilities = sys.Vulnerabilities
		out.Schedules = sys.Schedules
	}

	db := database.GetDB()
	if n, err := db.NewSelect().Model((*database.Org)(nil)).Count(ctx); err == nil {
		out.Orgs = n
	}
	var roles []struct {
		Role  string `bun:"role"`
		Count int    `bun:"count"`
	}
	if err := db.NewSelect().Model((*product.User)(nil)).
		Column("role").ColumnExpr("COUNT(*) AS count").
		Where("status = ?", product.UserStatusActive).
		Group("role").Scan(ctx, &roles); err == nil {
		for _, r := range roles {
			out.UsersByRole[r.Role] = r.Count
			out.Users += r.Count
		}
	}
	if n, err := db.NewSelect().Model((*database.EventLog)(nil)).
		Where("created_at >= ?", time.Now().Add(-24*time.Hour)).Count(ctx); err == nil {
		out.Events24h = n
	}

	docsLiveCache.stats = out
	docsLiveCache.at = time.Now()
	return out
}

// docsAPIGroups groups the public API surface by its first path segment.
func docsAPIGroups(routes RouteLister) ([]docsAPIGroup, int) {
	if routes == nil {
		return nil, 0
	}
	const prefix = "/tango/api/"
	seen := map[string]bool{}
	byGroup := map[string][]docsRoute{}
	total := 0
	for _, r := range routes() {
		if r.Method == fiber.MethodHead || r.Method == fiber.MethodOptions || !strings.HasPrefix(r.Path, prefix) {
			continue
		}
		key := r.Method + " " + r.Path
		if seen[key] {
			continue
		}
		seen[key] = true
		group, _, _ := strings.Cut(strings.TrimPrefix(r.Path, prefix), "/")
		byGroup[group] = append(byGroup[group], docsRoute{Method: r.Method, Path: r.Path})
		total++
	}
	groups := make([]docsAPIGroup, 0, len(byGroup))
	for name, rs := range byGroup {
		sort.Slice(rs, func(i, j int) bool {
			if rs[i].Path != rs[j].Path {
				return rs[i].Path < rs[j].Path
			}
			return rs[i].Method < rs[j].Method
		})
		groups = append(groups, docsAPIGroup{Name: name, Routes: rs})
	}
	sort.Slice(groups, func(i, j int) bool { return groups[i].Name < groups[j].Name })
	return groups, total
}

func buildDocsLive(ctx context.Context, cfg *config.Config, routes RouteLister, withStats, withRoutes bool) *docsLive {
	groups, total := docsAPIGroups(routes)
	live := &docsLive{
		GeneratedAt:   time.Now().UTC(),
		EngineVersion: core.VERSION,
		StepTypes: []string{
			string(core.StepTypeBash), string(core.StepTypeFunction), string(core.StepTypeParallel),
			string(core.StepTypeForeach), string(core.StepTypeRemoteBash), string(core.StepTypeHTTP),
			string(core.StepTypeLLM), string(core.StepTypeAgent), string(core.StepTypeAgentACP),
			string(core.StepTypeAgentSDK),
		},
		Runners:  []string{string(core.RunnerTypeHost), string(core.RunnerTypeDocker), string(core.RunnerTypeSSH)},
		APITotal: total,
	}
	if withRoutes {
		live.APIGroups = groups
	}
	if withStats {
		live.Stats = docsStats(ctx, cfg)
	}
	return live
}

// loadDocsSettings returns the settings row, seeding the default window on first use.
func loadDocsSettings(ctx context.Context, db *bun.DB) (product.DocsSettings, error) {
	var s product.DocsSettings
	err := db.NewSelect().Model(&s).Where("id = ?", product.DocsSettingsID).Scan(ctx)
	if err == nil {
		return s, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return s, err
	}
	s = product.DefaultDocsSettings(time.Now())
	if _, err := db.NewInsert().Model(&s).On("CONFLICT (id) DO NOTHING").Exec(ctx); err != nil {
		return s, err
	}
	// Another request may have seeded concurrently; read back whichever row won.
	err = db.NewSelect().Model(&s).Where("id = ?", product.DocsSettingsID).Scan(ctx)
	return s, err
}

func latestDocsRevision(ctx context.Context, db *bun.DB, status string) (*product.DocsRevision, error) {
	var rev product.DocsRevision
	err := db.NewSelect().Model(&rev).
		Where("status = ?", status).
		Order("version DESC", "id DESC").
		Limit(1).Scan(ctx)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &rev, nil
}

func docsChangelog(ctx context.Context, db *bun.DB) []docsChangelogEntry {
	var revs []product.DocsRevision
	_ = db.NewSelect().Model(&revs).
		Column("version", "note", "created_at").
		Where("status = ?", product.DocsStatusPublished).
		Order("version DESC").Limit(50).Scan(ctx)
	out := make([]docsChangelogEntry, 0, len(revs))
	for _, r := range revs {
		out = append(out, docsChangelogEntry{Version: r.Version, Note: r.Note, CreatedAt: r.CreatedAt})
	}
	return out
}

// docsDocumentFrom decodes a revision, or the built-in default when there is none.
func docsDocumentFrom(rev *product.DocsRevision) (docsDocument, error) {
	if rev == nil {
		return docsDocument{Content: product.DefaultDocsContent()}, nil
	}
	content, err := product.ParseDocsContent([]byte(rev.Content))
	if err != nil {
		return docsDocument{}, fmt.Errorf("stored docs revision %d is invalid: %w", rev.Version, err)
	}
	doc := docsDocument{Content: content, Version: rev.Version}
	if rev.Status == product.DocsStatusPublished {
		at := rev.CreatedAt
		doc.PublishedAt = &at
	}
	return doc, nil
}

func docsError(c *fiber.Ctx, status int, msg string) error {
	return c.Status(status).JSON(fiber.Map{"error": true, "message": msg})
}

// docsGate loads settings and, when the page is closed, writes the 403 the
// public endpoints share. It returns ok=false when the response is written.
func docsGate(c *fiber.Ctx, db *bun.DB) (product.DocsSettings, bool, error) {
	settings, err := loadDocsSettings(c.Context(), db)
	if err != nil {
		return settings, false, docsError(c, fiber.StatusInternalServerError, "Failed to load docs settings")
	}
	now := time.Now()
	if ok, reason := settings.Availability(now); !ok {
		return settings, false, c.Status(fiber.StatusForbidden).JSON(docsPayload{
			Available:  false,
			Reason:     reason,
			ServerTime: now.UTC(),
			Window:     docsWindow{StartAt: settings.StartAt, EndAt: settings.EndAt},
		})
	}
	return settings, true, nil
}

// GetPublicDocs serves the published document to anyone while the admin-set
// window is open, and a 403 naming the reason otherwise.
// @Summary Get the public docs page
// @Tags Docs
// @Produce json
// @Success 200 {object} map[string]interface{}
// @Failure 403 {object} map[string]interface{} "Docs are disabled or outside the publishing window"
// @Router /tango/api/docs [get]
func GetPublicDocs(cfg *config.Config, routes RouteLister) fiber.Handler {
	return func(c *fiber.Ctx) error {
		db := database.GetDB()
		settings, ok, err := docsGate(c, db)
		if !ok {
			return err
		}
		rev, err := latestDocsRevision(c.Context(), db, product.DocsStatusPublished)
		if err != nil {
			return docsError(c, fiber.StatusInternalServerError, "Failed to load docs")
		}
		doc, err := docsDocumentFrom(rev)
		if err != nil {
			return docsError(c, fiber.StatusInternalServerError, err.Error())
		}
		c.Set(fiber.HeaderCacheControl, "no-store")
		return c.JSON(docsPayload{
			Available:  true,
			ServerTime: time.Now().UTC(),
			Window:     docsWindow{StartAt: settings.StartAt, EndAt: settings.EndAt},
			Document:   &doc,
			Changelog:  docsChangelog(c.Context(), db),
			Live:       buildDocsLive(c.Context(), cfg, routes, settings.ShowLiveStats, false),
		})
	}
}

// GetPublicDocsLive returns only the live block, for the page to poll.
// @Summary Get live system data for the docs page
// @Tags Docs
// @Produce json
// @Success 200 {object} map[string]interface{}
// @Failure 403 {object} map[string]interface{} "Docs are disabled or outside the publishing window"
// @Router /tango/api/docs/live [get]
func GetPublicDocsLive(cfg *config.Config, routes RouteLister) fiber.Handler {
	return func(c *fiber.Ctx) error {
		settings, ok, err := docsGate(c, database.GetDB())
		if !ok {
			return err
		}
		c.Set(fiber.HeaderCacheControl, "no-store")
		return c.JSON(buildDocsLive(c.Context(), cfg, routes, settings.ShowLiveStats, false))
	}
}

// PreviewDocs lets an admin see the page whatever the window, from the draft
// (default) or the published version.
// @Summary Preview the docs page (admin)
// @Tags Docs
// @Produce json
// @Param source query string false "draft or published"
// @Success 200 {object} map[string]interface{}
// @Security BearerAuth
// @Router /tango/api/docs/admin/preview [get]
func PreviewDocs(cfg *config.Config, routes RouteLister) fiber.Handler {
	return func(c *fiber.Ctx) error {
		db := database.GetDB()
		ctx := c.Context()
		settings, err := loadDocsSettings(ctx, db)
		if err != nil {
			return docsError(c, fiber.StatusInternalServerError, "Failed to load docs settings")
		}
		var rev *product.DocsRevision
		if c.Query("source") != product.DocsStatusPublished {
			rev, err = latestDocsRevision(ctx, db, product.DocsStatusDraft)
		}
		if err == nil && rev == nil {
			rev, err = latestDocsRevision(ctx, db, product.DocsStatusPublished)
		}
		if err != nil {
			return docsError(c, fiber.StatusInternalServerError, "Failed to load docs")
		}
		doc, err := docsDocumentFrom(rev)
		if err != nil {
			return docsError(c, fiber.StatusInternalServerError, err.Error())
		}
		now := time.Now()
		available, reason := settings.Availability(now)
		return c.JSON(docsPayload{
			Available:  available,
			Preview:    true,
			Reason:     reason,
			ServerTime: now.UTC(),
			Window:     docsWindow{StartAt: settings.StartAt, EndAt: settings.EndAt},
			Document:   &doc,
			Changelog:  docsChangelog(ctx, db),
			Live:       buildDocsLive(ctx, cfg, routes, true, true),
		})
	}
}

// GetDocsAdmin returns everything the editor needs: settings, the editable
// content (draft, else published, else default) and what is live now.
// @Summary Get docs admin state
// @Tags Docs
// @Produce json
// @Success 200 {object} map[string]interface{}
// @Security BearerAuth
// @Router /tango/api/docs/admin [get]
func GetDocsAdmin(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		db := database.GetDB()
		ctx := c.Context()
		settings, err := loadDocsSettings(ctx, db)
		if err != nil {
			return docsError(c, fiber.StatusInternalServerError, "Failed to load docs settings")
		}
		draft, err := latestDocsRevision(ctx, db, product.DocsStatusDraft)
		if err != nil {
			return docsError(c, fiber.StatusInternalServerError, "Failed to load docs draft")
		}
		published, err := latestDocsRevision(ctx, db, product.DocsStatusPublished)
		if err != nil {
			return docsError(c, fiber.StatusInternalServerError, "Failed to load published docs")
		}
		editable := draft
		if editable == nil {
			editable = published
		}
		doc, err := docsDocumentFrom(editable)
		if err != nil {
			return docsError(c, fiber.StatusInternalServerError, err.Error())
		}
		now := time.Now()
		available, reason := settings.Availability(now)
		resp := fiber.Map{
			"settings":    settings,
			"available":   available,
			"reason":      reason,
			"server_time": now.UTC(),
			"content":     doc.Content,
			"has_draft":   draft != nil,
			"draft":       draft,
			"published":   published,
			"is_default":  editable == nil,
		}
		return c.JSON(resp)
	}
}

type docsSettingsRequest struct {
	Enabled       bool       `json:"enabled"`
	StartAt       *time.Time `json:"start_at"`
	EndAt         *time.Time `json:"end_at"`
	ShowLiveStats bool       `json:"show_live_stats"`
}

// UpdateDocsSettings replaces the visibility settings. The client sends the
// whole object; a null bound leaves that side of the window open.
// @Summary Update docs visibility and schedule
// @Tags Docs
// @Accept json
// @Produce json
// @Success 200 {object} map[string]interface{}
// @Security BearerAuth
// @Router /tango/api/docs/admin/settings [put]
func UpdateDocsSettings(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		var req docsSettingsRequest
		if err := json.Unmarshal(c.Body(), &req); err != nil {
			return docsError(c, fiber.StatusBadRequest, "Invalid request body; times must be RFC 3339")
		}
		if req.StartAt != nil && req.EndAt != nil && !req.EndAt.After(*req.StartAt) {
			return docsError(c, fiber.StatusBadRequest, "The end of the window must be after its start")
		}

		db := database.GetDB()
		if _, err := loadDocsSettings(c.Context(), db); err != nil {
			return docsError(c, fiber.StatusInternalServerError, "Failed to load docs settings")
		}
		s := product.DocsSettings{
			ID:            product.DocsSettingsID,
			Enabled:       req.Enabled,
			StartAt:       utcPtr(req.StartAt),
			EndAt:         utcPtr(req.EndAt),
			ShowLiveStats: req.ShowLiveStats,
			UpdatedAt:     time.Now(),
		}
		if claims != nil {
			s.UpdatedByEmail = claims.Email
		}
		if _, err := db.NewUpdate().Model(&s).WherePK().Exec(c.Context()); err != nil {
			return docsError(c, fiber.StatusInternalServerError, "Failed to save docs settings")
		}

		writeAuditLog(c, claims, "docs.settings_updated", "docs", "settings", fmt.Sprintf(
			"enabled=%t start=%s end=%s show_live_stats=%t", s.Enabled, docsTimeOrOpen(s.StartAt), docsTimeOrOpen(s.EndAt), s.ShowLiveStats))

		available, reason := s.Availability(time.Now())
		return c.JSON(fiber.Map{"settings": s, "available": available, "reason": reason})
	}
}

func docsTimeOrOpen(t *time.Time) string {
	if t == nil {
		return "open"
	}
	return t.UTC().Format(time.RFC3339)
}

func utcPtr(t *time.Time) *time.Time {
	if t == nil {
		return nil
	}
	u := t.UTC()
	return &u
}

func parseDocsContentBody(c *fiber.Ctx) (product.DocsContent, string, error) {
	var req struct {
		Content json.RawMessage `json:"content"`
		Note    string          `json:"note"`
	}
	if err := json.Unmarshal(c.Body(), &req); err != nil {
		return product.DocsContent{}, "", fmt.Errorf("invalid request body")
	}
	if len(req.Content) == 0 || string(req.Content) == "null" {
		return product.DocsContent{}, req.Note, nil
	}
	content, err := product.ParseDocsContent(req.Content)
	return content, req.Note, err
}

// SaveDocsDraft stores the editor's work-in-progress without publishing it.
// @Summary Save the docs draft
// @Tags Docs
// @Accept json
// @Produce json
// @Success 200 {object} map[string]interface{}
// @Security BearerAuth
// @Router /tango/api/docs/admin/draft [put]
func SaveDocsDraft(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		content, _, err := parseDocsContentBody(c)
		if err != nil {
			return docsError(c, fiber.StatusBadRequest, err.Error())
		}
		if content.Product.Name == "" {
			return docsError(c, fiber.StatusBadRequest, "content is required")
		}
		raw, _ := json.Marshal(content)

		db := database.GetDB()
		ctx := c.Context()
		draft, err := latestDocsRevision(ctx, db, product.DocsStatusDraft)
		if err != nil {
			return docsError(c, fiber.StatusInternalServerError, "Failed to load docs draft")
		}
		if draft == nil {
			draft = &product.DocsRevision{Status: product.DocsStatusDraft}
		}
		draft.Content = string(raw)
		draft.CreatedAt = time.Now()
		if claims != nil {
			draft.AuthorEmail = claims.Email
		}
		if draft.ID == 0 {
			_, err = db.NewInsert().Model(draft).Exec(ctx)
		} else {
			_, err = db.NewUpdate().Model(draft).WherePK().Exec(ctx)
		}
		if err != nil {
			return docsError(c, fiber.StatusInternalServerError, "Failed to save docs draft")
		}
		return c.JSON(fiber.Map{"draft": draft})
	}
}

// PublishDocs makes a new published version from the submitted content, or
// from the saved draft when none is submitted, then clears the draft.
// @Summary Publish the docs page
// @Tags Docs
// @Accept json
// @Produce json
// @Success 200 {object} map[string]interface{}
// @Security BearerAuth
// @Router /tango/api/docs/admin/publish [post]
func PublishDocs(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		content, note, err := parseDocsContentBody(c)
		if err != nil {
			return docsError(c, fiber.StatusBadRequest, err.Error())
		}

		db := database.GetDB()
		var rev product.DocsRevision
		err = db.RunInTx(c.Context(), nil, func(ctx context.Context, tx bun.Tx) error {
			var draft product.DocsRevision
			draftErr := tx.NewSelect().Model(&draft).Where("status = ?", product.DocsStatusDraft).
				Order("id DESC").Limit(1).Scan(ctx)
			if draftErr != nil && !errors.Is(draftErr, sql.ErrNoRows) {
				return draftErr
			}

			var raw []byte
			switch {
			case content.Product.Name != "":
				raw, _ = json.Marshal(content)
			case draft.ID != 0:
				raw = []byte(draft.Content)
			default:
				return fiber.NewError(fiber.StatusBadRequest, "Nothing to publish: save a draft or send content")
			}

			var maxVersion int
			if err := tx.NewSelect().Model((*product.DocsRevision)(nil)).
				ColumnExpr("COALESCE(MAX(version), 0)").
				Where("status = ?", product.DocsStatusPublished).Scan(ctx, &maxVersion); err != nil {
				return err
			}
			rev = product.DocsRevision{
				Version:   maxVersion + 1,
				Status:    product.DocsStatusPublished,
				Content:   string(raw),
				Note:      strings.TrimSpace(note),
				CreatedAt: time.Now(),
			}
			if claims != nil {
				rev.AuthorEmail = claims.Email
			}
			if _, err := tx.NewInsert().Model(&rev).Exec(ctx); err != nil {
				return err
			}
			_, err := tx.NewDelete().Model((*product.DocsRevision)(nil)).
				Where("status = ?", product.DocsStatusDraft).Exec(ctx)
			return err
		})
		if err != nil {
			var fe *fiber.Error
			if errors.As(err, &fe) {
				return docsError(c, fe.Code, fe.Message)
			}
			return docsError(c, fiber.StatusInternalServerError, "Failed to publish docs")
		}

		writeAuditLog(c, claims, "docs.published", "docs", strconv.Itoa(rev.Version), rev.Note)
		return c.JSON(fiber.Map{"revision": rev})
	}
}

// ListDocsRevisions lists published versions, newest first, without content.
// @Summary List published docs versions
// @Tags Docs
// @Produce json
// @Success 200 {object} map[string]interface{}
// @Security BearerAuth
// @Router /tango/api/docs/admin/revisions [get]
func ListDocsRevisions(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		var revs []product.DocsRevision
		err := database.GetDB().NewSelect().Model(&revs).
			Column("id", "version", "status", "note", "author_email", "created_at").
			Where("status = ?", product.DocsStatusPublished).
			Order("version DESC").Limit(200).Scan(c.Context())
		if err != nil {
			return docsError(c, fiber.StatusInternalServerError, "Failed to list docs versions")
		}
		return c.JSON(fiber.Map{"revisions": revs})
	}
}

// RestoreDocsRevision copies a published version into the draft so it can be
// reviewed and republished; it does not change what is live.
// @Summary Restore a docs version into the draft
// @Tags Docs
// @Produce json
// @Param version path int true "Published version"
// @Success 200 {object} map[string]interface{}
// @Security BearerAuth
// @Router /tango/api/docs/admin/revisions/{version}/restore [post]
func RestoreDocsRevision(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims := product.GetProductClaims(c)
		version, err := strconv.Atoi(c.Params("version"))
		if err != nil || version < 1 {
			return docsError(c, fiber.StatusBadRequest, "Invalid version")
		}
		db := database.GetDB()
		ctx := c.Context()
		var src product.DocsRevision
		if err := db.NewSelect().Model(&src).
			Where("status = ? AND version = ?", product.DocsStatusPublished, version).Scan(ctx); err != nil {
			return docsError(c, fiber.StatusNotFound, "Version not found")
		}
		content, err := product.ParseDocsContent([]byte(src.Content))
		if err != nil {
			return docsError(c, fiber.StatusInternalServerError, err.Error())
		}

		err = db.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error {
			if _, err := tx.NewDelete().Model((*product.DocsRevision)(nil)).
				Where("status = ?", product.DocsStatusDraft).Exec(ctx); err != nil {
				return err
			}
			draft := &product.DocsRevision{Status: product.DocsStatusDraft, Content: src.Content, CreatedAt: time.Now()}
			if claims != nil {
				draft.AuthorEmail = claims.Email
			}
			_, err := tx.NewInsert().Model(draft).Exec(ctx)
			return err
		})
		if err != nil {
			return docsError(c, fiber.StatusInternalServerError, "Failed to restore version")
		}
		writeAuditLog(c, claims, "docs.restored", "docs", strconv.Itoa(version), "")
		return c.JSON(fiber.Map{"content": content})
	}
}
