package database

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/uptrace/bun"
)

// WorkspaceFileChunkSize is how many bytes of file content one chunk row holds.
// Chunking keeps rows small, so a large output file never has to fit in memory
// or in a single column value.
const WorkspaceFileChunkSize = 4 << 20

// File kinds, decided from the extension and the first bytes of content.
const (
	FileKindText   = "text"
	FileKindJSON   = "json"
	FileKindJSONL  = "jsonl"
	FileKindHTML   = "html"
	FileKindImage  = "image"
	FileKindBinary = "binary"
)

// WorkspaceFile is one file from a workspace's output folder, stored in the
// database so the UI never has to read the scan host's disk. Content lives in
// WorkspaceFileChunk rows.
type WorkspaceFile struct {
	bun.BaseModel `bun:"table:workspace_files,alias:wf"`

	ID          int64     `bun:"id,pk,autoincrement" json:"id"`
	Workspace   string    `bun:"workspace,notnull" json:"workspace"`
	Path        string    `bun:"path,notnull" json:"path"` // relative, "/" separated
	Dir         string    `bun:"dir,notnull,default:''" json:"dir"`
	Name        string    `bun:"name,notnull" json:"name"`
	Ext         string    `bun:"ext" json:"ext,omitempty"`
	Category    string    `bun:"category" json:"category,omitempty"` // top-level folder: probing, vulnscan, screenshots...
	Kind        string    `bun:"kind" json:"kind"`
	ContentType string    `bun:"content_type" json:"content_type"`
	SizeBytes   int64     `bun:"size_bytes" json:"size_bytes"`
	LineCount   int64     `bun:"line_count" json:"line_count"`
	SHA256      string    `bun:"sha256" json:"sha256"`
	Chunks      int       `bun:"chunks" json:"chunks"`
	ModTime     time.Time `bun:"mod_time" json:"mod_time"`
	RunUUID     string    `bun:"run_uuid" json:"run_uuid,omitempty"`

	// Page metadata for screenshots, from the httpx capture index
	PageURL    string `bun:"page_url" json:"page_url,omitempty"`
	PageHost   string `bun:"page_host" json:"page_host,omitempty"`
	PageTitle  string `bun:"page_title" json:"page_title,omitempty"`
	PageStatus int    `bun:"page_status" json:"page_status,omitempty"`

	CreatedAt time.Time `bun:"created_at,notnull,default:current_timestamp" json:"created_at"`
	UpdatedAt time.Time `bun:"updated_at,notnull,default:current_timestamp" json:"updated_at"`
}

// WorkspaceFileChunk is one slice of a WorkspaceFile's content.
type WorkspaceFileChunk struct {
	bun.BaseModel `bun:"table:workspace_file_chunks,alias:wfc"`

	ID        int64  `bun:"id,pk,autoincrement" json:"id"`
	FileID    int64  `bun:"file_id,notnull" json:"file_id"`
	Workspace string `bun:"workspace,notnull" json:"workspace"`
	Seq       int    `bun:"seq,notnull" json:"seq"`
	Data      []byte `bun:"data" json:"-"`
}

func createWorkspaceFileIndexesOn(ctx context.Context, db *bun.DB) error {
	return execIndexes(ctx, db, []string{
		"CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_files_ws_path ON workspace_files(workspace, path)",
		"CREATE INDEX IF NOT EXISTS idx_workspace_files_ws_dir ON workspace_files(workspace, dir)",
		"CREATE INDEX IF NOT EXISTS idx_workspace_files_ws_kind ON workspace_files(workspace, kind)",
		"CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_file_chunks_file_seq ON workspace_file_chunks(file_id, seq)",
		"CREATE INDEX IF NOT EXISTS idx_workspace_file_chunks_ws ON workspace_file_chunks(workspace)",
	})
}

// FileSyncResult reports what one SyncWorkspaceFiles call did.
type FileSyncResult struct {
	Workspace string `json:"workspace"`
	Scanned   int    `json:"scanned"`
	Stored    int    `json:"stored"`    // new or changed files written
	Unchanged int    `json:"unchanged"` // already up to date
	Failed    int    `json:"failed"`
	Bytes     int64  `json:"bytes"` // content bytes written
}

// One sync per workspace at a time: module and flow completion can overlap.
var workspaceSyncLocks sync.Map

func lockWorkspaceSync(workspace string) func() {
	v, _ := workspaceSyncLocks.LoadOrStore(workspace, &sync.Mutex{})
	mu := v.(*sync.Mutex)
	mu.Lock()
	return mu.Unlock
}

// skipFile leaves out the workspace's own SQLite database and its journals,
// which are the database itself rather than scan output.
func skipFile(rel string) bool {
	base := path.Base(rel)
	return base == "scan.db" || strings.HasPrefix(base, "scan.db-") || base == ".DS_Store"
}

// SyncWorkspaceFiles copies every file under root (a workspace's output folder)
// into the database. Files whose size and modification time match the stored
// copy are skipped, so repeated calls only write what changed. Rows are never
// deleted here: the database keeps a file even after the disk copy is removed.
func SyncWorkspaceFiles(ctx context.Context, workspace, root, runUUID string) (*FileSyncResult, error) {
	if workspace == "" || root == "" {
		return nil, fmt.Errorf("workspace and root are required")
	}
	info, err := os.Stat(root)
	if err != nil {
		return nil, fmt.Errorf("workspace folder: %w", err)
	}
	if !info.IsDir() {
		return nil, fmt.Errorf("workspace folder %s is not a directory", root)
	}

	conn := GetScanDB(workspace)
	if conn == nil {
		return nil, fmt.Errorf("database not connected")
	}

	unlock := lockWorkspaceSync(workspace)
	defer unlock()

	type stored struct {
		id    int64
		size  int64
		mtime time.Time
	}
	var rows []WorkspaceFile
	if err := conn.NewSelect().Model(&rows).
		Column("id", "path", "size_bytes", "mod_time").
		Where("workspace = ?", workspace).Scan(ctx); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("load stored files: %w", err)
	}
	known := make(map[string]stored, len(rows))
	for _, r := range rows {
		known[r.Path] = stored{r.ID, r.SizeBytes, r.ModTime}
	}

	res := &FileSyncResult{Workspace: workspace}
	screenshotsChanged := false

	walkErr := filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if d.IsDir() || d.Type()&fs.ModeSymlink != 0 || !d.Type().IsRegular() {
			return nil
		}
		relOS, err := filepath.Rel(root, p)
		if err != nil {
			return nil
		}
		rel := filepath.ToSlash(relOS)
		if skipFile(rel) {
			return nil
		}
		fi, err := d.Info()
		if err != nil {
			return nil
		}
		res.Scanned++

		if prev, ok := known[rel]; ok && prev.size == fi.Size() && prev.mtime.Equal(fi.ModTime().UTC().Truncate(time.Microsecond)) {
			res.Unchanged++
			return nil
		}

		n, kind, err := storeWorkspaceFile(ctx, conn, workspace, rel, p, fi, runUUID, known[rel].id)
		if err != nil {
			res.Failed++
			return nil
		}
		res.Stored++
		res.Bytes += n
		if kind == FileKindImage || isScreenshotIndex(rel) {
			screenshotsChanged = true
		}
		return nil
	})
	if walkErr != nil && !errors.Is(walkErr, context.Canceled) {
		return res, walkErr
	}

	if screenshotsChanged {
		if err := linkScreenshotPages(ctx, conn, workspace); err != nil {
			return res, fmt.Errorf("link screenshot pages: %w", err)
		}
	}
	return res, ctx.Err()
}

// storeWorkspaceFile writes one file and its content chunks in a single
// transaction, replacing any earlier copy. It returns the bytes written.
func storeWorkspaceFile(ctx context.Context, conn *bun.DB, workspace, rel, full string, fi fs.FileInfo, runUUID string, existingID int64) (int64, string, error) {
	f, err := os.Open(full)
	if err != nil {
		return 0, "", err
	}
	defer func() { _ = f.Close() }()

	dir := path.Dir(rel)
	if dir == "." {
		dir = ""
	}
	category := ""
	if i := strings.IndexByte(rel, '/'); i > 0 {
		category = rel[:i]
	}
	now := time.Now().UTC()
	row := &WorkspaceFile{
		ID:        existingID,
		Workspace: workspace,
		Path:      rel,
		Dir:       dir,
		Name:      path.Base(rel),
		Ext:       strings.ToLower(strings.TrimPrefix(path.Ext(rel), ".")),
		Category:  category,
		ModTime:   fi.ModTime().UTC().Truncate(time.Microsecond),
		RunUUID:   runUUID,
		CreatedAt: now,
		UpdatedAt: now,
	}

	var written int64
	err = conn.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error {
		if row.ID != 0 {
			if _, err := tx.NewDelete().Model((*WorkspaceFileChunk)(nil)).Where("file_id = ?", row.ID).Exec(ctx); err != nil {
				return err
			}
		} else {
			if _, err := tx.NewInsert().Model(row).Exec(ctx); err != nil {
				return err
			}
		}

		h := sha256.New()
		r := bufio.NewReaderSize(f, 64<<10)
		buf := make([]byte, WorkspaceFileChunkSize)
		var lines int64
		var lastByte byte
		seq := 0
		for {
			n, readErr := io.ReadFull(r, buf)
			if n > 0 {
				chunk := buf[:n]
				if seq == 0 {
					row.Kind, row.ContentType = detectFileKind(row.Ext, chunk)
				}
				h.Write(chunk)
				lines += int64(bytes.Count(chunk, []byte{'\n'}))
				lastByte = chunk[n-1]
				data := make([]byte, n)
				copy(data, chunk)
				if _, err := tx.NewInsert().Model(&WorkspaceFileChunk{
					FileID: row.ID, Workspace: workspace, Seq: seq, Data: data,
				}).Exec(ctx); err != nil {
					return err
				}
				written += int64(n)
				seq++
			}
			if readErr == io.EOF || readErr == io.ErrUnexpectedEOF {
				break
			}
			if readErr != nil {
				return readErr
			}
		}
		if seq == 0 {
			row.Kind, row.ContentType = detectFileKind(row.Ext, nil)
		}
		if written > 0 && lastByte != '\n' {
			lines++
		}
		row.SizeBytes = written
		row.LineCount = lines
		row.SHA256 = hex.EncodeToString(h.Sum(nil))
		row.Chunks = seq
		_, err := tx.NewUpdate().Model(row).
			Column("dir", "name", "ext", "category", "kind", "content_type", "size_bytes", "line_count",
				"sha256", "chunks", "mod_time", "run_uuid", "updated_at").
			WherePK().Exec(ctx)
		return err
	})
	return written, row.Kind, err
}

var extContentTypes = map[string]string{
	"json": "application/json", "jsonl": "application/x-ndjson", "ndjson": "application/x-ndjson",
	"txt": "text/plain; charset=utf-8", "log": "text/plain; charset=utf-8", "md": "text/markdown; charset=utf-8",
	"csv": "text/csv; charset=utf-8", "tsv": "text/tab-separated-values; charset=utf-8",
	"yaml": "application/yaml", "yml": "application/yaml", "xml": "application/xml",
	"html": "text/html; charset=utf-8", "htm": "text/html; charset=utf-8",
	"png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "gif": "image/gif", "webp": "image/webp",
	"svg": "image/svg+xml", "pdf": "application/pdf", "zip": "application/zip", "gz": "application/gzip",
	"sarif": "application/sarif+json", "js": "text/javascript; charset=utf-8",
}

// detectFileKind classifies a file from its extension and leading bytes.
func detectFileKind(ext string, head []byte) (kind, contentType string) {
	ct := extContentTypes[ext]
	if ct == "" && len(head) > 0 {
		ct = http.DetectContentType(head)
	}
	if ct == "" {
		ct = "text/plain; charset=utf-8"
	}
	switch {
	case strings.HasPrefix(ct, "image/") && ext != "svg":
		return FileKindImage, ct
	case ext == "jsonl" || ext == "ndjson":
		return FileKindJSONL, ct
	case ext == "json" || ext == "sarif":
		return FileKindJSON, ct
	case ext == "html" || ext == "htm":
		return FileKindHTML, ct
	}
	if looksLikeText(head) {
		if !strings.HasPrefix(ct, "text/") && !strings.Contains(ct, "json") && !strings.Contains(ct, "xml") && !strings.Contains(ct, "yaml") && !strings.Contains(ct, "javascript") {
			ct = "text/plain; charset=utf-8"
		}
		return FileKindText, ct
	}
	if strings.HasPrefix(ct, "text/plain") {
		ct = "application/octet-stream"
	}
	return FileKindBinary, ct
}

func looksLikeText(head []byte) bool {
	if len(head) == 0 {
		return true
	}
	sample := head
	if len(sample) > 8192 {
		sample = sample[:8192]
	}
	if bytes.IndexByte(sample, 0) >= 0 {
		return false
	}
	// A chunk boundary may split a rune; drop up to 3 trailing bytes before checking.
	for i := 0; i < 4 && len(sample) > 0; i++ {
		if utf8.Valid(sample) {
			return true
		}
		sample = sample[:len(sample)-1]
	}
	return false
}

func isScreenshotIndex(rel string) bool {
	return strings.HasSuffix(rel, ".jsonl") && strings.Contains(strings.ToLower(rel), "screenshot")
}

// screenshotIndexLine is the part of an httpx JSON line that describes a screenshot.
type screenshotIndexLine struct {
	URL            string `json:"url"`
	Input          string `json:"input"`
	Host           string `json:"host"`
	Title          string `json:"title"`
	StatusCode     int    `json:"status_code"`
	ScreenshotPath string `json:"screenshot_path"`
}

// linkScreenshotPages fills page_url/host/title/status on stored screenshots
// from the stored httpx capture index, matching on the image file name (the
// index may hold absolute paths from another machine).
func linkScreenshotPages(ctx context.Context, conn *bun.DB, workspace string) error {
	var indexes []WorkspaceFile
	if err := conn.NewSelect().Model(&indexes).Column("id", "path").
		Where("workspace = ? AND kind = ? AND path LIKE ?", workspace, FileKindJSONL, "%screenshot%").
		Scan(ctx); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	pages := map[string]screenshotIndexLine{}
	for _, idx := range indexes {
		rc := OpenWorkspaceFile(ctx, conn, idx.ID)
		sc := bufio.NewScanner(rc)
		sc.Buffer(make([]byte, 0, 1<<20), 64<<20)
		for sc.Scan() {
			var l screenshotIndexLine
			if json.Unmarshal(sc.Bytes(), &l) != nil || l.ScreenshotPath == "" {
				continue
			}
			if l.URL == "" {
				l.URL = l.Input
			}
			pages[path.Base(filepath.ToSlash(l.ScreenshotPath))] = l
		}
		_ = rc.Close()
	}

	var images []WorkspaceFile
	if err := conn.NewSelect().Model(&images).Column("id", "path").
		Where("workspace = ? AND kind = ?", workspace, FileKindImage).Scan(ctx); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	for _, img := range images {
		l, ok := pages[path.Base(img.Path)]
		host := ""
		if ok {
			host = l.Host
			if u, err := url.Parse(l.URL); err == nil && u.Hostname() != "" {
				host = u.Hostname()
			}
		} else {
			// httpx stores screenshots as .../screenshot/<host>/<hash>.png
			host = path.Base(path.Dir(img.Path))
		}
		if _, err := conn.NewUpdate().Model((*WorkspaceFile)(nil)).
			Set("page_url = ?", l.URL).
			Set("page_host = ?", host).
			Set("page_title = ?", l.Title).
			Set("page_status = ?", l.StatusCode).
			Where("id = ?", img.ID).Exec(ctx); err != nil {
			return err
		}
	}
	return nil
}

// GetWorkspaceFile returns one stored file's metadata.
func GetWorkspaceFile(ctx context.Context, workspace, rel string) (*WorkspaceFile, error) {
	conn := GetScanDB(workspace)
	if conn == nil {
		return nil, fmt.Errorf("database not connected")
	}
	f := new(WorkspaceFile)
	err := conn.NewSelect().Model(f).Where("workspace = ? AND path = ?", workspace, rel).Limit(1).Scan(ctx)
	if err != nil {
		return nil, err
	}
	return f, nil
}

// OpenWorkspaceFile streams a stored file's content chunk by chunk.
func OpenWorkspaceFile(ctx context.Context, conn bun.IDB, fileID int64) io.ReadCloser {
	pr, pw := io.Pipe()
	go func() {
		for seq := 0; ; seq++ {
			var c WorkspaceFileChunk
			err := conn.NewSelect().Model(&c).Where("file_id = ? AND seq = ?", fileID, seq).Limit(1).Scan(ctx)
			if errors.Is(err, sql.ErrNoRows) {
				_ = pw.Close()
				return
			}
			if err != nil {
				_ = pw.CloseWithError(err)
				return
			}
			if _, err := pw.Write(c.Data); err != nil {
				return
			}
		}
	}()
	return pr
}

// ReadWorkspaceFileHead returns up to limit bytes from the start of a stored file.
func ReadWorkspaceFileHead(ctx context.Context, workspace string, fileID int64, limit int64) ([]byte, error) {
	rc := OpenWorkspaceFile(ctx, GetScanDB(workspace), fileID)
	defer func() { _ = rc.Close() }()
	return io.ReadAll(io.LimitReader(rc, limit))
}

// WorkspaceDirEntry is one child of a folder in the stored file tree.
type WorkspaceDirEntry struct {
	Name     string    `json:"name"`
	Path     string    `json:"path"`
	IsDir    bool      `json:"is_dir"`
	Size     int64     `json:"size"`
	Files    int       `json:"files,omitempty"` // files below a folder
	Kind     string    `json:"kind,omitempty"`
	Modified time.Time `json:"modified"`
}

// ListWorkspaceDir lists the folders and files directly under dir ("" = root).
func ListWorkspaceDir(ctx context.Context, workspace, dir string) ([]WorkspaceDirEntry, error) {
	conn := GetScanDB(workspace)
	if conn == nil {
		return nil, fmt.Errorf("database not connected")
	}
	dir = strings.Trim(dir, "/")

	var files []WorkspaceFile
	q := conn.NewSelect().Model(&files).Column("path", "dir", "name", "kind", "size_bytes", "mod_time").
		Where("workspace = ?", workspace)
	if dir != "" {
		q = q.Where("(dir = ? OR dir LIKE ? ESCAPE '\\')", dir, escapeLike(dir)+"/%")
	}
	if err := q.Scan(ctx); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}

	folders := map[string]*WorkspaceDirEntry{}
	var out []WorkspaceDirEntry
	for _, f := range files {
		if f.Dir == dir {
			out = append(out, WorkspaceDirEntry{
				Name: f.Name, Path: f.Path, Size: f.SizeBytes, Kind: f.Kind, Modified: f.ModTime,
			})
			continue
		}
		rest := f.Dir
		if dir != "" {
			rest = strings.TrimPrefix(f.Dir, dir+"/")
		}
		child := rest
		if i := strings.IndexByte(rest, '/'); i >= 0 {
			child = rest[:i]
		}
		e, ok := folders[child]
		if !ok {
			p := child
			if dir != "" {
				p = dir + "/" + child
			}
			e = &WorkspaceDirEntry{Name: child, Path: p, IsDir: true}
			folders[child] = e
		}
		e.Files++
		e.Size += f.SizeBytes
		if f.ModTime.After(e.Modified) {
			e.Modified = f.ModTime
		}
	}
	for _, e := range folders {
		out = append(out, *e)
	}
	return out, nil
}

// WorkspaceScreenshotQuery filters ListWorkspaceScreenshots.
type WorkspaceScreenshotQuery struct {
	Search string
	Host   string
	Offset int
	Limit  int
}

// ListWorkspaceScreenshots returns stored page screenshots, newest first.
func ListWorkspaceScreenshots(ctx context.Context, workspace string, q WorkspaceScreenshotQuery) ([]WorkspaceFile, int, error) {
	conn := GetScanDB(workspace)
	if conn == nil {
		return nil, 0, fmt.Errorf("database not connected")
	}
	var shots []WorkspaceFile
	sel := conn.NewSelect().Model(&shots).
		ExcludeColumn("sha256").
		Where("workspace = ? AND kind = ?", workspace, FileKindImage)
	if q.Host != "" {
		sel = sel.Where("LOWER(page_host) = ?", strings.ToLower(q.Host))
	}
	if q.Search != "" {
		like := "%" + escapeLike(strings.ToLower(q.Search)) + "%"
		sel = sel.Where("(LOWER(page_url) LIKE ? ESCAPE '\\' OR LOWER(page_host) LIKE ? ESCAPE '\\' OR LOWER(page_title) LIKE ? ESCAPE '\\' OR LOWER(path) LIKE ? ESCAPE '\\')", like, like, like, like)
	}
	total, err := sel.Count(ctx)
	if err != nil {
		return nil, 0, err
	}
	if q.Limit > 0 {
		sel = sel.Limit(q.Limit).Offset(q.Offset)
	}
	if err := sel.Order("mod_time DESC", "id DESC").Scan(ctx); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, 0, err
	}
	return shots, total, nil
}

// WorkspaceFileSummary counts stored files for a workspace by category and kind.
type WorkspaceFileSummary struct {
	Files       int            `json:"files"`
	Bytes       int64          `json:"bytes"`
	Screenshots int            `json:"screenshots"`
	ByCategory  map[string]int `json:"by_category"`
	ByKind      map[string]int `json:"by_kind"`
	LastUpdated *time.Time     `json:"last_updated,omitempty"`
}

// SummarizeWorkspaceFiles returns counts for a workspace's stored files.
func SummarizeWorkspaceFiles(ctx context.Context, workspace string) (*WorkspaceFileSummary, error) {
	conn := GetScanDB(workspace)
	if conn == nil {
		return nil, fmt.Errorf("database not connected")
	}
	var rows []struct {
		Category string    `bun:"category"`
		Kind     string    `bun:"kind"`
		N        int       `bun:"n"`
		Bytes    int64     `bun:"bytes"`
		Latest   time.Time `bun:"latest"`
	}
	err := conn.NewSelect().Model((*WorkspaceFile)(nil)).
		ColumnExpr("category, kind, COUNT(*) AS n, COALESCE(SUM(size_bytes), 0) AS bytes, MAX(updated_at) AS latest").
		Where("workspace = ?", workspace).
		GroupExpr("category, kind").
		Scan(ctx, &rows)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}
	s := &WorkspaceFileSummary{ByCategory: map[string]int{}, ByKind: map[string]int{}}
	for _, r := range rows {
		s.Files += r.N
		s.Bytes += r.Bytes
		cat := r.Category
		if cat == "" {
			cat = "(root)"
		}
		s.ByCategory[cat] += r.N
		s.ByKind[r.Kind] += r.N
		if r.Kind == FileKindImage {
			s.Screenshots += r.N
		}
		if !r.Latest.IsZero() && (s.LastUpdated == nil || r.Latest.After(*s.LastUpdated)) {
			t := r.Latest
			s.LastUpdated = &t
		}
	}
	return s, nil
}

func escapeLike(s string) string {
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return r.Replace(s)
}

// SyncAllWorkspaceFiles stores the output folders under workspacesDir. With no
// names it syncs every workspace folder found there.
func SyncAllWorkspaceFiles(ctx context.Context, workspacesDir string, names []string) ([]*FileSyncResult, error) {
	if len(names) == 0 {
		entries, err := os.ReadDir(workspacesDir)
		if err != nil {
			return nil, fmt.Errorf("read workspaces folder: %w", err)
		}
		for _, e := range entries {
			if e.IsDir() && !strings.HasPrefix(e.Name(), ".") {
				names = append(names, e.Name())
			}
		}
	}
	var results []*FileSyncResult
	for _, name := range names {
		if ctx.Err() != nil {
			return results, ctx.Err()
		}
		res, err := SyncWorkspaceFiles(ctx, name, filepath.Join(workspacesDir, name), "")
		if err != nil {
			if res == nil {
				res = &FileSyncResult{Workspace: name}
			}
			res.Failed++
		}
		results = append(results, res)
	}
	return results, nil
}
