package profiles

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"gopkg.in/yaml.v3"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/logger"
	"go.uber.org/zap"
)

func LoadProfile(name string) (map[string]string, error) {
	if name == "" {
		return nil, fmt.Errorf("empty profile name")
	}

	profilePath := resolveProfilePath(name)
	if profilePath == "" {
		return nil, fmt.Errorf("profile not found: %s (searched ~/tango-core/profiles/ and workflow directory)", name)
	}

	return loadParamsFromFile(profilePath)
}

func resolveProfilePath(name string) string {
	if strings.Contains(name, string(os.PathSeparator)) || strings.HasSuffix(name, ".yaml") || strings.HasSuffix(name, ".yml") {
		return name
	}

	cfg := config.Get()
	if cfg == nil {
		return ""
	}

	if cfg.BaseFolder != "" {
		userPath := filepath.Join(cfg.BaseFolder, "profiles", name+".yaml")
		if _, err := os.Stat(userPath); err == nil {
			return userPath
		}
	}

	if cfg.WorkflowsPath != "" {
		siblingPath := filepath.Join(filepath.Dir(cfg.WorkflowsPath), "profiles", name+".yaml")
		if _, err := os.Stat(siblingPath); err == nil {
			return siblingPath
		}
	}

	return ""
}

func loadParamsFromFile(path string) (map[string]string, error) {
	log := logger.Get()
	log.Debug("Loading profile params", zap.String("path", path))

	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("failed to read profile file: %w", err)
	}

	ext := strings.ToLower(filepath.Ext(path))

	var rawParams map[string]interface{}

	switch ext {
	case ".json":
		if err := json.Unmarshal(data, &rawParams); err != nil {
			return nil, fmt.Errorf("failed to parse JSON profile: %w", err)
		}
	case ".yaml", ".yml":
		if err := yaml.Unmarshal(data, &rawParams); err != nil {
			return nil, fmt.Errorf("failed to parse YAML profile: %w", err)
		}
	default:
		if err := json.Unmarshal(data, &rawParams); err != nil {
			if err := yaml.Unmarshal(data, &rawParams); err != nil {
				return nil, fmt.Errorf("failed to parse profile (tried JSON and YAML): %w", err)
			}
		}
	}

	params := make(map[string]string)
	for k, v := range rawParams {
		switch val := v.(type) {
		case string:
			params[k] = val
		case int, int64, float64:
			params[k] = fmt.Sprintf("%v", val)
		case bool:
			params[k] = fmt.Sprintf("%v", val)
		default:
			jsonBytes, err := json.Marshal(val)
			if err != nil {
				params[k] = fmt.Sprintf("%v", val)
			} else {
				params[k] = string(jsonBytes)
			}
		}
	}

	log.Debug("Profile loaded", zap.String("path", path), zap.Int("params", len(params)))
	return params, nil
}

func ListProfiles() []string {
	cfg := config.Get()
	if cfg == nil || cfg.BaseFolder == "" {
		return nil
	}
	profileDir := filepath.Join(cfg.BaseFolder, "profiles")
	entries, err := os.ReadDir(profileDir)
	if err != nil {
		return nil
	}

	var names []string
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		name := e.Name()
		if strings.HasSuffix(name, ".yaml") || strings.HasSuffix(name, ".yml") {
			names = append(names, strings.TrimSuffix(strings.TrimSuffix(name, ".yaml"), ".yml"))
		}
	}
	return names
}

// ProfileInfo is the picker-facing view of a scan profile: its identity plus the
// capability and tuning knobs the UI shows so an operator can choose a profile
// intentionally. It is derived from the same YAML the CLI and the server load.
type ProfileInfo struct {
	Name             string `json:"name"`
	Description      string `json:"description"`
	Default          bool   `json:"default"`
	Threads          string `json:"threads"`
	FlowConcurrency  string `json:"flow_concurrency"`
	Concurrency      string `json:"concurrency"`
	FullCapabilities bool   `json:"full_capabilities"`
	ReducedScope     bool   `json:"reduced_scope"`
	DeltaMode        bool   `json:"delta_mode"`
	EvasiveMode      bool   `json:"evasive_mode"`
}

// DefaultProfile is the profile used when none is specified, on both the CLI and
// the API. Keep this in sync with the --profile flag default in pkg/cli/run.go.
const DefaultProfile = "full"

// profileDisplayOrder is the curated order the picker shows built-in profiles in.
// Any installed profile not listed here (for example a custom one) is appended
// after, alphabetically, so new profiles still surface without a code change.
var profileDisplayOrder = []string{"quick", "full", "blast", "blast-max", "stealth", "stealth-max", "continuous"}

// ListProfileDetails returns every installed profile enriched with its description
// and the four capability flags plus tuning values, in a stable curated order. It
// is the data source for GET /tango/api/profiles and shares LoadProfile with the
// CLI, so the picker can never drift from what a scan actually runs.
func ListProfileDetails() []ProfileInfo {
	names := ListProfiles()
	if len(names) == 0 {
		return nil
	}

	byName := make(map[string]ProfileInfo, len(names))
	for _, name := range names {
		params, err := LoadProfile(name)
		if err != nil {
			// A profile that fails to load is still worth surfacing by name
			// rather than silently dropping it from the picker.
			byName[name] = buildProfileInfo(name, nil)
			continue
		}
		byName[name] = buildProfileInfo(name, params)
	}
	return orderProfileInfos(byName)
}

// buildProfileInfo projects a loaded profile's raw params onto ProfileInfo. It is
// pure (no filesystem or config access) so it is directly unit-testable.
func buildProfileInfo(name string, params map[string]string) ProfileInfo {
	info := ProfileInfo{Name: name, Default: name == DefaultProfile}
	if params == nil {
		return info
	}
	info.Description = params["description"]
	info.Threads = params["threads"]
	info.FlowConcurrency = params["flowConcurrency"]
	info.Concurrency = params["concurrency"]
	info.FullCapabilities = params["fullCapabilities"] == "true"
	info.ReducedScope = params["reducedScope"] == "true"
	info.DeltaMode = params["deltaMode"] == "true"
	info.EvasiveMode = params["evasiveMode"] == "true"
	return info
}

// orderProfileInfos returns the profiles in curated display order, with any that
// are not in profileDisplayOrder appended alphabetically. Pure and testable.
func orderProfileInfos(byName map[string]ProfileInfo) []ProfileInfo {
	out := make([]ProfileInfo, 0, len(byName))
	seen := make(map[string]bool, len(byName))
	for _, name := range profileDisplayOrder {
		if p, ok := byName[name]; ok {
			out = append(out, p)
			seen[name] = true
		}
	}
	extras := make([]string, 0, len(byName))
	for name := range byName {
		if !seen[name] {
			extras = append(extras, name)
		}
	}
	sort.Strings(extras)
	for _, name := range extras {
		out = append(out, byName[name])
	}
	return out
}
