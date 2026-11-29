package handlers

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/ThreatlessHQ/tango/v5/pkg/product"
	"github.com/gofiber/fiber/v2"
)

// workspaceDir resolves a workspace's output folder on this host: the recorded
// local path if it exists here, otherwise <workspaces dir>/<name>.
func workspaceDir(cfg *config.Config, name string) string {
	ws, err := database.GetWorkspaceByName(context.Background(), name)
	if err == nil && ws != nil && ws.LocalPath != "" {
		if info, statErr := os.Stat(ws.LocalPath); statErr == nil && info.IsDir() {
			return ws.LocalPath
		}
	}
	return filepath.Join(resolveWorkspacesDirForListing(cfg), name)
}

// cleanRelPath validates a client-supplied relative path and returns it "/"
// separated. "" means the workspace root.
func cleanRelPath(p string) (string, bool) {
	p = strings.TrimSpace(strings.ReplaceAll(p, "\\", "/"))
	p = strings.Trim(p, "/")
	if p == "" {
		return "", true
	}
	clean := filepath.ToSlash(filepath.Clean(filepath.FromSlash(p)))
	if clean == "." {
		return "", true
	}
	if strings.HasPrefix(clean, "/") || clean == ".." || strings.HasPrefix(clean, "../") {
		return "", false
	}
	return clean, true
}

func badWorkspace(c *fiber.Ctx) error {
	return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": true, "message": "Invalid workspace name"})
}

func verifyWorkspaceOrgAccess(c *fiber.Ctx, name string) error {
	claims := product.GetProductClaims(c)
	if claims == nil || claims.Role == product.RoleSuperAdmin {
		return nil
	}
	db := database.GetDB()
	if db == nil {
		return nil
	}
	var ws database.Workspace
	err := db.NewSelect().Model(&ws).Where("name = ?", name).Scan(c.Context())
	if err != nil {
		return nil
	}
	if ws.OrgUUID != claims.OrgUUID {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": true, "message": "Access denied"})
	}
	return nil
}

// ListWorkspaceFiles lists one folder of a workspace's stored output files
// @Summary List workspace output files
// @Description List the files and folders a scan wrote for this workspace, as stored in the database.
// @Tags Workspaces
// @Produce json
// @Param name path string true "Workspace name"
// @Param path query string false "Folder relative to the workspace root"
// @Success 200 {object} map[string]interface{} "Folder entries"
// @Failure 400 {object} map[string]interface{} "Invalid workspace or path"
// @Security BearerAuth
// @Router /tango/api/workspaces/{name}/files [get]
func ListWorkspaceFiles(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		name := c.Params("name")
		if !isValidWorkspaceName(name) {
			return badWorkspace(c)
		}
		if err := verifyWorkspaceOrgAccess(c, name); err != nil {
			return nil
		}
		rel, ok := cleanRelPath(c.Query("path"))
		if !ok {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": true, "message": "Invalid path"})
		}

		entries, err := database.ListWorkspaceDir(c.Context(), name, rel)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": true, "message": err.Error()})
		}
		sort.Slice(entries, func(i, j int) bool {
			if entries[i].IsDir != entries[j].IsDir {
				return entries[i].IsDir
			}
			return strings.ToLower(entries[i].Name) < strings.ToLower(entries[j].Name)
		})
		if entries == nil {
			entries = []database.WorkspaceDirEntry{}
		}
		return c.JSON(fiber.Map{"workspace": name, "path": rel, "data": entries})
	}
}

// GetWorkspaceFileContent streams one stored output file
// @Summary Get workspace file content
// @Description Stream a stored output file. HTML is sandboxed. Use download=true to save it.
// @Tags Workspaces
// @Produce application/octet-stream
// @Param name path string true "Workspace name"
// @Param path query string true "File path relative to the workspace root"
// @Param download query bool false "Send as an attachment"
// @Success 200 {file} binary "File content"
// @Failure 404 {object} map[string]interface{} "File not stored"
// @Security BearerAuth
// @Router /tango/api/workspaces/{name}/files/content [get]
func GetWorkspaceFileContent(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		name := c.Params("name")
		if !isValidWorkspaceName(name) {
			return badWorkspace(c)
		}
		if err := verifyWorkspaceOrgAccess(c, name); err != nil {
			return nil
		}
		rel, ok := cleanRelPath(c.Query("path"))
		if !ok || rel == "" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": true, "message": "Invalid path"})
		}
		served, err := sendStoredFile(c, name, rel, c.QueryBool("download"))
		if served {
			return err
		}
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": true, "message": "File not found"})
	}
}

// sendStoredFile writes a stored file to the response. served is false when the
// database has no copy of it.
func sendStoredFile(c *fiber.Ctx, workspace, rel string, download bool) (bool, error) {
	f, err := database.GetWorkspaceFile(context.Background(), workspace, rel)
	if err != nil {
		if !errors.Is(err, sql.ErrNoRows) && !strings.Contains(err.Error(), "no such table") {
			return true, c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": true, "message": err.Error()})
		}
		return false, nil
	}

	ct := f.ContentType
	if ct == "" {
		ct = "application/octet-stream"
	}
	c.Set(fiber.HeaderContentType, ct)
	c.Set("X-Content-Type-Options", "nosniff")
	// Scan output can hold hostile HTML or SVG; never let it run script on this origin
	c.Set("Content-Security-Policy", "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'")
	c.Set(fiber.HeaderContentLength, strconv.FormatInt(f.SizeBytes, 10))
	c.Set("Cache-Control", "private, max-age=300")
	c.Set("ETag", `"`+f.SHA256+`"`)
	if download {
		c.Attachment(f.Name)
	}
	if c.Get(fiber.HeaderIfNoneMatch) == `"`+f.SHA256+`"` {
		return true, c.SendStatus(fiber.StatusNotModified)
	}

	// Streamed chunk by chunk; fasthttp closes the reader when done
	rc := database.OpenWorkspaceFile(context.Background(), database.GetScanDB(workspace), f.ID)
	return true, c.SendStream(rc, int(f.SizeBytes))
}

// GetWorkspaceFilesSummary counts a workspace's stored files
// @Summary Workspace files summary
// @Description Count stored output files by top-level folder and kind.
// @Tags Workspaces
// @Produce json
// @Param name path string true "Workspace name"
// @Success 200 {object} map[string]interface{} "Summary"
// @Security BearerAuth
// @Router /tango/api/workspaces/{name}/files/summary [get]
func GetWorkspaceFilesSummary(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		name := c.Params("name")
		if !isValidWorkspaceName(name) {
			return badWorkspace(c)
		}
		if err := verifyWorkspaceOrgAccess(c, name); err != nil {
			return nil
		}
		s, err := database.SummarizeWorkspaceFiles(c.Context(), name)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": true, "message": err.Error()})
		}
		return c.JSON(fiber.Map{"workspace": name, "data": s})
	}
}

// SyncWorkspaceFilesNow stores a workspace's output folder in the database
// @Summary Sync workspace files from disk
// @Description Copy new or changed files from this host's workspace folder into the database. Runs do this on their own; use it after importing a workspace.
// @Tags Workspaces
// @Produce json
// @Param name path string true "Workspace name"
// @Success 200 {object} map[string]interface{} "Sync result"
// @Failure 404 {object} map[string]interface{} "No folder for this workspace on the server"
// @Security BearerAuth
// @Router /tango/api/workspaces/{name}/files/sync [post]
func SyncWorkspaceFilesNow(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		name := c.Params("name")
		if !isValidWorkspaceName(name) {
			return badWorkspace(c)
		}
		if err := verifyWorkspaceOrgAccess(c, name); err != nil {
			return nil
		}
		dir := workspaceDir(cfg, name)
		if info, err := os.Stat(dir); err != nil || !info.IsDir() {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": true, "message": "No output folder for this workspace on the server"})
		}
		res, err := database.SyncWorkspaceFiles(context.Background(), name, dir, "")
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": true, "message": err.Error(), "data": res})
		}
		return c.JSON(fiber.Map{"data": res})
	}
}

// ListWorkspaceScreenshots lists the page screenshots a scan captured
// @Summary List workspace screenshots
// @Description Stored page screenshots, newest first, with the page URL, host, title and status from the capture index. Fetch an image from /tango/api/workspaces/{name}/files/content?path=...
// @Tags Workspaces
// @Produce json
// @Param name path string true "Workspace name"
// @Param search query string false "Filter by URL, host, title or path"
// @Param host query string false "Only this host"
// @Param offset query int false "Number of records to skip" default(0)
// @Param limit query int false "Maximum number of records to return (max 500)" default(60)
// @Success 200 {object} map[string]interface{} "Screenshots with pagination"
// @Security BearerAuth
// @Router /tango/api/workspaces/{name}/screenshots [get]
func ListWorkspaceScreenshots(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		name := c.Params("name")
		if !isValidWorkspaceName(name) {
			return badWorkspace(c)
		}
		if err := verifyWorkspaceOrgAccess(c, name); err != nil {
			return nil
		}
		offset, _ := strconv.Atoi(c.Query("offset", "0"))
		limit, _ := strconv.Atoi(c.Query("limit", "60"))
		if offset < 0 {
			offset = 0
		}
		if limit <= 0 {
			limit = 60
		}
		if limit > 500 {
			limit = 500
		}
		shots, total, err := database.ListWorkspaceScreenshots(c.Context(), name, database.WorkspaceScreenshotQuery{
			Search: strings.TrimSpace(c.Query("search")),
			Host:   strings.TrimSpace(c.Query("host")),
			Offset: offset,
			Limit:  limit,
		})
		if err != nil && !strings.Contains(err.Error(), "no such table") {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": true, "message": err.Error()})
		}
		out := make([]fiber.Map, 0, len(shots))
		for _, s := range shots {
			out = append(out, fiber.Map{
				"path":        s.Path,
				"url":         s.PageURL,
				"host":        s.PageHost,
				"title":       s.PageTitle,
				"status_code": s.PageStatus,
				"size":        s.SizeBytes,
				"modified":    s.ModTime,
			})
		}
		return c.JSON(fiber.Map{
			"workspace":  name,
			"data":       out,
			"pagination": fiber.Map{"total": total, "offset": offset, "limit": limit},
		})
	}
}
