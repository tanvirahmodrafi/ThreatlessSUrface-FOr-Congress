package profiles

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestLoadProfile_EmptyName(t *testing.T) {
	_, err := LoadProfile("")
	assert.Error(t, err)
	assert.Contains(t, err.Error(), "empty profile name")
}

func TestLoadProfile_NotFound(t *testing.T) {
	_, err := LoadProfile("nonexistent-profile-xyz")
	assert.Error(t, err)
	assert.Contains(t, err.Error(), "profile not found")
}

func TestLoadProfile_DirectPath(t *testing.T) {
	dir := t.TempDir()
	profilePath := filepath.Join(dir, "test.yaml")
	err := os.WriteFile(profilePath, []byte(`
threads: "5"
spiderLimit: "1000"
fullCapabilities: "true"
`), 0644)
	require.NoError(t, err)

	params, err := LoadProfile(profilePath)
	require.NoError(t, err)
	assert.Equal(t, "5", params["threads"])
	assert.Equal(t, "1000", params["spiderLimit"])
	assert.Equal(t, "true", params["fullCapabilities"])
}

func TestLoadParamsFromFile_JSON(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "params.json")
	err := os.WriteFile(path, []byte(`{"key1": "value1", "key2": 42, "key3": true}`), 0644)
	require.NoError(t, err)

	params, err := loadParamsFromFile(path)
	require.NoError(t, err)
	assert.Equal(t, "value1", params["key1"])
	assert.Equal(t, "42", params["key2"])
	assert.Equal(t, "true", params["key3"])
}

func TestListProfiles(t *testing.T) {
	names := ListProfiles()
	for _, n := range names {
		assert.NotEmpty(t, n)
	}
}

func TestBuildProfileInfo(t *testing.T) {
	full := buildProfileInfo("full", map[string]string{
		"description":      "Complete scan with balanced speed",
		"threads":          "10",
		"flowConcurrency":  "3",
		"concurrency":      "1",
		"fullCapabilities": "true",
		"reducedScope":     "false",
		"deltaMode":        "false",
		"evasiveMode":      "false",
	})
	assert.Equal(t, "full", full.Name)
	assert.True(t, full.Default, "full is the default profile")
	assert.Equal(t, "Complete scan with balanced speed", full.Description)
	assert.Equal(t, "10", full.Threads)
	assert.Equal(t, "3", full.FlowConcurrency)
	assert.True(t, full.FullCapabilities)
	assert.False(t, full.ReducedScope)
	assert.False(t, full.EvasiveMode)

	stealthMax := buildProfileInfo("stealth-max", map[string]string{
		"fullCapabilities": "false",
		"evasiveMode":      "true",
	})
	assert.False(t, stealthMax.Default)
	assert.False(t, stealthMax.FullCapabilities)
	assert.True(t, stealthMax.EvasiveMode)

	// A profile that failed to load still surfaces by name, with empty tuning.
	broken := buildProfileInfo("broken", nil)
	assert.Equal(t, "broken", broken.Name)
	assert.Empty(t, broken.Threads)
	assert.False(t, broken.FullCapabilities)
}

func TestOrderProfileInfos(t *testing.T) {
	byName := map[string]ProfileInfo{
		"continuous": {Name: "continuous"},
		"full":       {Name: "full"},
		"quick":      {Name: "quick"},
		"zcustom":    {Name: "zcustom"}, // not in the curated order
	}
	out := orderProfileInfos(byName)
	require.Len(t, out, 4)
	// Curated order first: quick, full, ... continuous ...
	assert.Equal(t, "quick", out[0].Name)
	assert.Equal(t, "full", out[1].Name)
	assert.Equal(t, "continuous", out[2].Name)
	// Custom profiles appended last, alphabetically.
	assert.Equal(t, "zcustom", out[3].Name)
}
