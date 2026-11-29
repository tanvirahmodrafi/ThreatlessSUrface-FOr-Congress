package database

import (
	"context"
	"fmt"
	"sort"

	"github.com/ThreatlessHQ/tango/v5/internal/parser"
	"github.com/uptrace/bun"
)

// SystemStats contains aggregated system statistics
type SystemStats struct {
	Workflows       WorkflowStats      `json:"workflows"`
	Runs            RunStats           `json:"runs"`
	Workspaces      WorkspaceStats     `json:"workspaces"`
	Assets          AssetStats         `json:"assets"`
	Vulnerabilities VulnerabilityStats `json:"vulnerabilities"`
	Schedules       ScheduleStats      `json:"schedules"`
}

// WorkflowStats contains workflow counts
type WorkflowStats struct {
	Total   int `json:"total"`
	Flows   int `json:"flows"`
	Modules int `json:"modules"`
}

// RunStats contains run counts by status
type RunStats struct {
	Total     int `json:"total"`
	Completed int `json:"completed"`
	Running   int `json:"running"`
	Failed    int `json:"failed"`
	Pending   int `json:"pending"`
}

// WorkspaceStats contains workspace counts
type WorkspaceStats struct {
	Total int `json:"total"`
}

// AssetStats contains asset counts. Subdomains counts distinct domain assets,
// unlike the workspaces.total_subdomains counter, which workflows increment by
// raw line counts of their output files on every run.
type AssetStats struct {
	Total      int `json:"total"`
	Subdomains int `json:"subdomains"`
	HTTP       int `json:"http"`
}

// VulnerabilityStats contains vulnerability counts by severity.
// Total includes all severities. SecurityTotal excludes info-level
// detections (technology fingerprints) that are not security findings.
type VulnerabilityStats struct {
	Total         int `json:"total"`
	SecurityTotal int `json:"security_total"`
	Critical      int `json:"critical"`
	High          int `json:"high"`
	Medium        int `json:"medium"`
	Low           int `json:"low"`
	Info          int `json:"info"`
}

// ScheduleStats contains schedule counts
type ScheduleStats struct {
	Total   int `json:"total"`
	Enabled int `json:"enabled"`
}

// GetSystemStats retrieves aggregated system statistics from the database and workflows
func GetSystemStats(ctx context.Context, workflowsPath string) (*SystemStats, error) {
	db := GetDB()
	stats := &SystemStats{}

	// Get workflow stats from loader
	if workflowsPath != "" {
		loader := parser.NewLoader(workflowsPath)
		flows, modules, err := loader.ListAllWorkflows()
		if err == nil {
			stats.Workflows = WorkflowStats{
				Total:   len(flows) + len(modules),
				Flows:   len(flows),
				Modules: len(modules),
			}
		}
	}

	// Get run stats
	runStats, err := getRunStats(ctx, db)
	if err == nil {
		stats.Runs = runStats
	}

	// Get workspace stats
	workspaceCount, err := db.NewSelect().Model((*Workspace)(nil)).Count(ctx)
	if err == nil {
		stats.Workspaces = WorkspaceStats{Total: workspaceCount}
	}

	// Get asset stats
	type assetRow struct {
		Total      int `bun:"total"`
		Subdomains int `bun:"subdomains"`
		HTTP       int `bun:"http"`
	}
	assetRows, err := FanOutAllWorkspaces[assetRow](ctx, func(ctx context.Context, workspace string, wsDB *bun.DB) ([]assetRow, error) {
		var row assetRow
		q := wsDB.NewSelect().Model((*Asset)(nil)).
			ColumnExpr("COUNT(*) AS total").
			ColumnExpr("COUNT(DISTINCT CASE WHEN asset_type = 'domain' THEN LOWER(asset_value) END) AS subdomains").
			ColumnExpr("COALESCE(SUM(CASE WHEN asset_type = 'http' THEN 1 ELSE 0 END), 0) AS http")
		if ScanDBShared() {
			// Every workspace sees the same shared DB; count only its own rows.
			q = q.Where("workspace = ?", workspace)
		}
		if err := q.Scan(ctx, &row); err != nil {
			return nil, err
		}
		return []assetRow{row}, nil
	})
	if err == nil {
		for _, r := range assetRows {
			stats.Assets.Total += r.Total
			stats.Assets.Subdomains += r.Subdomains
			stats.Assets.HTTP += r.HTTP
		}
	}

	// Get vulnerability stats (aggregated from workspaces)
	vulnStats, err := getVulnerabilityStats(ctx, db)
	if err == nil {
		stats.Vulnerabilities = vulnStats
	}

	// Get schedule stats
	scheduleStats, err := getScheduleStats(ctx, db)
	if err == nil {
		stats.Schedules = scheduleStats
	}

	return stats, nil
}

// getRunStats retrieves run counts grouped by status in a single query
func getRunStats(ctx context.Context, db *bun.DB) (RunStats, error) {
	var result struct {
		Total     int `bun:"total"`
		Completed int `bun:"completed"`
		Running   int `bun:"running"`
		Failed    int `bun:"failed"`
		Pending   int `bun:"pending"`
	}

	err := db.NewSelect().
		Model((*Run)(nil)).
		ColumnExpr("COUNT(*) AS total").
		ColumnExpr("SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed").
		ColumnExpr("SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END) AS running").
		ColumnExpr("SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed").
		ColumnExpr("SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending").
		Scan(ctx, &result)

	if err != nil {
		return RunStats{}, err
	}

	return RunStats{
		Total:     result.Total,
		Completed: result.Completed,
		Running:   result.Running,
		Failed:    result.Failed,
		Pending:   result.Pending,
	}, nil
}

// getVulnerabilityStats counts vulnerabilities by severity directly from
// scan databases, bypassing the workspace table's cached counters which are
// often stale (only updated during SARIF imports, not by all importers).
func getVulnerabilityStats(ctx context.Context, _ *bun.DB) (VulnerabilityStats, error) {
	type vulnRow struct {
		Critical int `bun:"critical"`
		High     int `bun:"high"`
		Medium   int `bun:"medium"`
		Low      int `bun:"low"`
		Info     int `bun:"info"`
	}
	rows, err := FanOutAllWorkspaces[vulnRow](ctx, func(ctx context.Context, workspace string, wsDB *bun.DB) ([]vulnRow, error) {
		var row vulnRow
		q := wsDB.NewSelect().Model((*Vulnerability)(nil)).
			ColumnExpr("COALESCE(SUM(CASE WHEN LOWER(severity) = 'critical' THEN 1 ELSE 0 END), 0) AS critical").
			ColumnExpr("COALESCE(SUM(CASE WHEN LOWER(severity) = 'high' THEN 1 ELSE 0 END), 0) AS high").
			ColumnExpr("COALESCE(SUM(CASE WHEN LOWER(severity) = 'medium' THEN 1 ELSE 0 END), 0) AS medium").
			ColumnExpr("COALESCE(SUM(CASE WHEN LOWER(severity) = 'low' THEN 1 ELSE 0 END), 0) AS low").
			ColumnExpr("COALESCE(SUM(CASE WHEN LOWER(severity) = 'info' THEN 1 ELSE 0 END), 0) AS info")
		if ScanDBShared() {
			q = q.Where("workspace = ?", workspace)
		}
		if err := q.Scan(ctx, &row); err != nil {
			return nil, err
		}
		return []vulnRow{row}, nil
	})
	if err != nil {
		return VulnerabilityStats{}, err
	}

	var stats VulnerabilityStats
	for _, r := range rows {
		stats.Critical += r.Critical
		stats.High += r.High
		stats.Medium += r.Medium
		stats.Low += r.Low
		stats.Info += r.Info
	}
	stats.SecurityTotal = stats.Critical + stats.High + stats.Medium + stats.Low
	stats.Total = stats.SecurityTotal + stats.Info
	return stats, nil
}

// getScheduleStats retrieves schedule counts in a single query
func getScheduleStats(ctx context.Context, db *bun.DB) (ScheduleStats, error) {
	var result struct {
		Total   int `bun:"total"`
		Enabled int `bun:"enabled"`
	}

	err := db.NewSelect().
		Model((*Schedule)(nil)).
		ColumnExpr("COUNT(*) AS total").
		ColumnExpr("SUM(CASE WHEN is_enabled = true THEN 1 ELSE 0 END) AS enabled").
		Scan(ctx, &result)

	if err != nil {
		return ScheduleStats{}, err
	}

	return ScheduleStats{
		Total:   result.Total,
		Enabled: result.Enabled,
	}, nil
}

// AssetStatsData contains unique lists of asset metadata
type AssetStatsData struct {
	Technologies []string `json:"technologies"`
	Sources      []string `json:"sources"`
	Remarks      []string `json:"remarks"`
	AssetTypes   []string `json:"asset_types"`
}

// GetAssetStats retrieves unique values for technologies, sources, remarks, and asset_types
// with optional workspace filtering
func GetAssetStats(ctx context.Context, workspace string) (*AssetStatsData, error) {
	if workspace == "" && dm != nil {
		return getAssetStatsAcrossWorkspaces(ctx)
	}

	scanDB := GetScanDB(workspace)
	if scanDB == nil {
		return nil, fmt.Errorf("database not connected")
	}

	return getAssetStatsFromDB(ctx, scanDB, workspace)
}

func getAssetStatsAcrossWorkspaces(ctx context.Context) (*AssetStatsData, error) {
	type partialStats struct {
		Technologies []string
		Sources      []string
		Remarks      []string
		AssetTypes   []string
	}
	results, err := FanOutAllWorkspaces(ctx, func(ctx context.Context, workspace string, scanDB *bun.DB) ([]partialStats, error) {
		stats, err := getAssetStatsFromDB(ctx, scanDB, workspace)
		if err != nil {
			return nil, err
		}
		return []partialStats{{
			Technologies: stats.Technologies,
			Sources:      stats.Sources,
			Remarks:      stats.Remarks,
			AssetTypes:   stats.AssetTypes,
		}}, nil
	})
	if err != nil {
		return nil, err
	}

	techSet := make(map[string]bool)
	sourceSet := make(map[string]bool)
	remarkSet := make(map[string]bool)
	assetTypeSet := make(map[string]bool)
	for _, r := range results {
		for _, t := range r.Technologies {
			techSet[t] = true
		}
		for _, s := range r.Sources {
			sourceSet[s] = true
		}
		for _, rm := range r.Remarks {
			remarkSet[rm] = true
		}
		for _, at := range r.AssetTypes {
			assetTypeSet[at] = true
		}
	}

	return &AssetStatsData{
		Technologies: mapKeysToSortedSlice(techSet),
		Sources:      mapKeysToSortedSlice(sourceSet),
		Remarks:      mapKeysToSortedSlice(remarkSet),
		AssetTypes:   mapKeysToSortedSlice(assetTypeSet),
	}, nil
}

func getAssetStatsFromDB(ctx context.Context, scanDB *bun.DB, workspace string) (*AssetStatsData, error) {
	var assets []Asset
	query := scanDB.NewSelect().
		Model(&assets).
		Column("technologies", "source", "remarks", "asset_type")

	if workspace != "" {
		query = query.Where("workspace = ?", workspace)
	}

	err := query.Scan(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to fetch assets: %w", err)
	}

	techSet := make(map[string]bool)
	sourceSet := make(map[string]bool)
	remarkSet := make(map[string]bool)
	assetTypeSet := make(map[string]bool)

	for _, asset := range assets {
		for _, tech := range asset.Technologies {
			if tech != "" {
				techSet[tech] = true
			}
		}
		if asset.Source != "" {
			sourceSet[asset.Source] = true
		}
		for _, remark := range asset.Remarks {
			if remark != "" {
				remarkSet[remark] = true
			}
		}
		if asset.AssetType != "" {
			assetTypeSet[asset.AssetType] = true
		}
	}

	return &AssetStatsData{
		Technologies: mapKeysToSortedSlice(techSet),
		Sources:      mapKeysToSortedSlice(sourceSet),
		Remarks:      mapKeysToSortedSlice(remarkSet),
		AssetTypes:   mapKeysToSortedSlice(assetTypeSet),
	}, nil
}

// mapKeysToSortedSlice converts map keys to sorted string slice
func mapKeysToSortedSlice(m map[string]bool) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

// VulnStatsData holds the distinct values and severity breakdown for a vulnerability listing.
type VulnStatsData struct {
	Severities  map[string]int `json:"severities"`
	Total       int            `json:"total"`
	Confidences []string       `json:"confidences"`
	AssetTypes  []string       `json:"asset_types"`
	Workspaces  []string       `json:"workspaces"`
	Templates   []string       `json:"templates"`
}

// GetVulnStats retrieves the severity breakdown plus distinct confidences, asset types,
// workspaces and detection templates, with optional workspace and org filtering.
// An empty org means no filter, matching how every other org-scoped read behaves.
//
// Everything here is aggregated in SQL: the counts and the distinct lists are both
// bounded by cardinality (a handful of severities, tens of templates), so a database
// with a million findings costs the same as one with a thousand.
func GetVulnStats(ctx context.Context, workspace, orgUUID string) (*VulnStatsData, error) {
	if workspace == "" && dm != nil {
		return getVulnStatsAcrossWorkspaces(ctx, orgUUID)
	}

	scanDB := GetScanDB(workspace)
	if scanDB == nil {
		return nil, fmt.Errorf("database not connected")
	}

	return getVulnStatsFromDB(ctx, scanDB, workspace, orgUUID)
}

func getVulnStatsAcrossWorkspaces(ctx context.Context, orgUUID string) (*VulnStatsData, error) {
	results, err := FanOutAllWorkspaces(ctx, func(ctx context.Context, workspace string, scanDB *bun.DB) ([]*VulnStatsData, error) {
		stats, err := getVulnStatsFromDB(ctx, scanDB, workspace, orgUUID)
		if err != nil {
			return nil, err
		}
		return []*VulnStatsData{stats}, nil
	})
	if err != nil {
		return nil, err
	}

	merged := &VulnStatsData{Severities: make(map[string]int)}
	wsSet := make(map[string]bool)
	confSet := make(map[string]bool)
	atSet := make(map[string]bool)
	tmplSet := make(map[string]bool)

	for _, r := range results {
		for sev, count := range r.Severities {
			merged.Severities[sev] += count
		}
		merged.Total += r.Total
		for _, c := range r.Confidences {
			confSet[c] = true
		}
		for _, at := range r.AssetTypes {
			atSet[at] = true
		}
		for _, t := range r.Templates {
			tmplSet[t] = true
		}
		for _, ws := range r.Workspaces {
			wsSet[ws] = true
		}
	}

	merged.Confidences = mapKeysToSortedSlice(confSet)
	merged.AssetTypes = mapKeysToSortedSlice(atSet)
	merged.Templates = mapKeysToSortedSlice(tmplSet)
	merged.Workspaces = mapKeysToSortedSlice(wsSet)
	return merged, nil
}

func getVulnStatsFromDB(ctx context.Context, scanDB *bun.DB, workspace, orgUUID string) (*VulnStatsData, error) {
	scope := func(q *bun.SelectQuery) *bun.SelectQuery {
		q = q.Model((*Vulnerability)(nil))
		if workspace != "" {
			q = q.Where("workspace = ?", workspace)
		}
		if orgUUID != "" {
			q = q.Where("org_uuid = ?", orgUUID)
		}
		return q
	}

	var sevRows []struct {
		Severity string `bun:"severity"`
		Count    int    `bun:"count"`
	}
	err := scope(scanDB.NewSelect()).
		ColumnExpr("LOWER(TRIM(severity)) AS severity").
		ColumnExpr("COUNT(*) AS count").
		GroupExpr("LOWER(TRIM(severity))").
		Scan(ctx, &sevRows)
	if err != nil {
		return nil, fmt.Errorf("failed to count vulnerabilities by severity: %w", err)
	}

	severities := make(map[string]int, len(sevRows))
	total := 0
	for _, r := range sevRows {
		sev := r.Severity
		if sev == "" {
			sev = "unknown"
		}
		severities[sev] += r.Count
		total += r.Count
	}

	distinct := func(column string) ([]string, error) {
		var values []string
		err := scope(scanDB.NewSelect()).
			ColumnExpr("DISTINCT ?", bun.Ident(column)).
			Where("? != ''", bun.Ident(column)).
			Scan(ctx, &values)
		if err != nil {
			return nil, fmt.Errorf("failed to list distinct %s: %w", column, err)
		}
		sort.Strings(values)
		return values, nil
	}

	confidences, err := distinct("confidence")
	if err != nil {
		return nil, err
	}
	assetTypes, err := distinct("asset_type")
	if err != nil {
		return nil, err
	}
	templates, err := distinct("vuln_info")
	if err != nil {
		return nil, err
	}

	var workspaces []string
	if workspace != "" {
		workspaces = []string{workspace}
	} else {
		if workspaces, err = distinct("workspace"); err != nil {
			return nil, err
		}
	}

	return &VulnStatsData{
		Severities:  severities,
		Total:       total,
		Confidences: confidences,
		AssetTypes:  assetTypes,
		Workspaces:  workspaces,
		Templates:   templates,
	}, nil
}
