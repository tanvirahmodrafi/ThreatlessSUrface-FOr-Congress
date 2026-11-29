package cli

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/ThreatlessHQ/tango/v5/public"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// resetSkillsFlags restores the package-level flag vars that the skills
// commands bind to, so tests do not leak state into each other.
func resetSkillsFlags(t *testing.T) {
	t.Helper()
	reset := func() {
		skillsAll, skillsAgent, skillsScope, skillsDir, skillsRepo, globalForce = false, "claude", "project", "", "", false
	}
	reset()
	t.Cleanup(reset)
}

func TestLoadBundledSkills(t *testing.T) {
	skills, err := loadBundledSkills()
	require.NoError(t, err)
	require.NotEmpty(t, skills, "expected at least one embedded skill bundle")

	b, ok := findBundle(skills, defaultInstallSkill)
	require.True(t, ok, "default install skill %q must be bundled", defaultInstallSkill)

	assert.Equal(t, "skills/"+defaultInstallSkill, b.EmbedDir)
	assert.NotEmpty(t, b.Description, "description should be parsed from SKILL.md frontmatter")
	assert.NotEmpty(t, b.References, "tango-expert ships reference files")
	for _, ref := range b.References {
		assert.True(t, filepath.Ext(ref) == ".md", "unexpected reference file: %s", ref)
	}
}

func TestFindBundleIsCaseInsensitive(t *testing.T) {
	skills := []bundledSkill{{Name: "tango-expert"}}

	_, ok := findBundle(skills, "TANGO-EXPERT")
	assert.True(t, ok)

	_, ok = findBundle(skills, "nope")
	assert.False(t, ok)
}

func TestParseSkillDescription(t *testing.T) {
	tests := []struct {
		name string
		raw  string
		want string
	}{
		{
			name: "standard frontmatter",
			raw:  "---\nname: demo\ndescription: A demo skill\n---\n\n# Body\n",
			want: "A demo skill",
		},
		{
			name: "quoted description with colons",
			raw:  "---\nname: demo\ndescription: \"Use when: (1) a thing, (2) another\"\n---\nbody",
			want: "Use when: (1) a thing, (2) another",
		},
		{
			name: "leading BOM is tolerated",
			raw:  "\ufeff---\nname: demo\ndescription: bom skill\n---\nbody",
			want: "bom skill",
		},
		{
			name: "no frontmatter",
			raw:  "# Just a heading\n",
			want: "",
		},
		{
			name: "unterminated frontmatter",
			raw:  "---\nname: demo\ndescription: never closed\n",
			want: "",
		},
		{
			name: "malformed yaml degrades to empty",
			raw:  "---\n\tname: [unclosed\n---\nbody",
			want: "",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Equal(t, tt.want, parseSkillDescription([]byte(tt.raw)))
		})
	}
}

func TestResolveNamedTargetsUnknownName(t *testing.T) {
	skills := []bundledSkill{{Name: "tango-expert"}}

	_, err := resolveNamedTargets(skills, []string{"tango-expert", "ghost"})
	require.Error(t, err)
	assert.Contains(t, err.Error(), `unknown skill "ghost"`)
	assert.Contains(t, err.Error(), "available: tango-expert")
}

func TestSkillsInstallBaseDir(t *testing.T) {
	cwd, err := os.Getwd()
	require.NoError(t, err)
	home, err := os.UserHomeDir()
	require.NoError(t, err)

	tests := []struct {
		agent, scope string
		want         string
		wantErr      string
	}{
		{agent: "claude", scope: "project", want: filepath.Join(cwd, ".claude", "skills")},
		{agent: "claude", scope: "global", want: filepath.Join(home, ".claude", "skills")},
		{agent: "codex", scope: "project", want: filepath.Join(cwd, ".agents", "skills")},
		{agent: "agents", scope: "global", want: filepath.Join(home, ".agents", "skills")},
		{agent: "CLAUDE", scope: "PROJECT", want: filepath.Join(cwd, ".claude", "skills")},
		{agent: "vim", scope: "project", wantErr: `unknown --agent "vim"`},
		{agent: "claude", scope: "everywhere", wantErr: `unknown --scope "everywhere"`},
	}

	for _, tt := range tests {
		t.Run(tt.agent+"/"+tt.scope, func(t *testing.T) {
			got, dirErr := skillsInstallBaseDir(tt.agent, tt.scope)
			if tt.wantErr != "" {
				require.Error(t, dirErr)
				assert.Contains(t, dirErr.Error(), tt.wantErr)
				return
			}
			require.NoError(t, dirErr)
			assert.Equal(t, tt.want, got)
		})
	}
}

func TestRunSkillsInstallToExplicitDir(t *testing.T) {
	resetSkillsFlags(t)
	dest := t.TempDir()
	skillsDir = dest

	require.NoError(t, RunSkillsInstall(skillsInstallCmd, nil))

	bundleDir := filepath.Join(dest, defaultInstallSkill)
	assert.FileExists(t, filepath.Join(bundleDir, "SKILL.md"))

	// References must be copied too, not just the top-level SKILL.md.
	refs, err := os.ReadDir(filepath.Join(bundleDir, "references"))
	require.NoError(t, err)
	assert.NotEmpty(t, refs)

	// Installed content must match what is embedded.
	onDisk, err := os.ReadFile(filepath.Join(bundleDir, "SKILL.md"))
	require.NoError(t, err)
	embedded, err := readEmbeddedSkillMD(defaultInstallSkill)
	require.NoError(t, err)
	assert.Equal(t, embedded, onDisk)
}

func TestRunSkillsInstallSkipsWithoutForce(t *testing.T) {
	resetSkillsFlags(t)
	dest := t.TempDir()
	skillsDir = dest

	require.NoError(t, RunSkillsInstall(skillsInstallCmd, nil))

	// Mark the installed copy so we can tell whether it was overwritten.
	installed := filepath.Join(dest, defaultInstallSkill, "SKILL.md")
	require.NoError(t, os.WriteFile(installed, []byte("stale"), 0644))

	// Without --force the existing bundle is left alone.
	require.NoError(t, RunSkillsInstall(skillsInstallCmd, nil))
	body, err := os.ReadFile(installed)
	require.NoError(t, err)
	assert.Equal(t, "stale", string(body), "expected install to skip an existing bundle")

	// With --force it is overwritten from the embedded copy.
	globalForce = true
	require.NoError(t, RunSkillsInstall(skillsInstallCmd, nil))
	body, err = os.ReadFile(installed)
	require.NoError(t, err)
	assert.NotEqual(t, "stale", string(body), "expected --force to overwrite")
}

func TestRunSkillsInstallUnknownName(t *testing.T) {
	resetSkillsFlags(t)
	skillsDir = t.TempDir()

	err := RunSkillsInstall(skillsInstallCmd, []string{"not-a-skill"})
	require.Error(t, err)
	assert.Contains(t, err.Error(), `unknown skill "not-a-skill"`)
}

func TestRunSkillsInstallAll(t *testing.T) {
	resetSkillsFlags(t)
	dest := t.TempDir()
	skillsDir = dest
	skillsAll = true

	require.NoError(t, RunSkillsInstall(skillsInstallCmd, nil))

	skills, err := loadBundledSkills()
	require.NoError(t, err)
	for _, s := range skills {
		assert.FileExists(t, filepath.Join(dest, s.Name, "SKILL.md"))
	}
}

// readEmbeddedSkillMD is a test helper mirroring how install reads a bundle.
func readEmbeddedSkillMD(name string) ([]byte, error) {
	skills, err := loadBundledSkills()
	if err != nil {
		return nil, err
	}
	b, ok := findBundle(skills, name)
	if !ok {
		return nil, os.ErrNotExist
	}
	return public.EmbedFS.ReadFile(b.EmbedDir + "/SKILL.md")
}

func TestLoadDiskSkills(t *testing.T) {
	root := t.TempDir()

	// Create two skill bundles on disk
	s1Dir := filepath.Join(root, "alpha-skill")
	require.NoError(t, os.MkdirAll(filepath.Join(s1Dir, "references"), 0755))
	require.NoError(t, os.WriteFile(filepath.Join(s1Dir, "SKILL.md"),
		[]byte("---\nname: alpha-skill\ndescription: Alpha test skill\n---\n\n# Alpha\n"), 0644))
	require.NoError(t, os.WriteFile(filepath.Join(s1Dir, "references", "ref1.md"),
		[]byte("# Reference 1\n"), 0644))

	s2Dir := filepath.Join(root, "beta-skill")
	require.NoError(t, os.MkdirAll(s2Dir, 0755))
	require.NoError(t, os.WriteFile(filepath.Join(s2Dir, "SKILL.md"),
		[]byte("---\nname: beta-skill\ndescription: Beta test skill\n---\n\n# Beta\n"), 0644))

	// A directory without SKILL.md should be skipped
	require.NoError(t, os.MkdirAll(filepath.Join(root, "not-a-skill"), 0755))
	require.NoError(t, os.WriteFile(filepath.Join(root, "not-a-skill", "README.md"),
		[]byte("# Not a skill\n"), 0644))

	skills, err := loadDiskSkills(root)
	require.NoError(t, err)
	assert.Len(t, skills, 2)

	assert.Equal(t, "alpha-skill", skills[0].Name)
	assert.Equal(t, "Alpha test skill", skills[0].Description)
	assert.Equal(t, []string{"references/ref1.md"}, skills[0].References)

	assert.Equal(t, "beta-skill", skills[1].Name)
	assert.Equal(t, "Beta test skill", skills[1].Description)
	assert.Empty(t, skills[1].References)
}

func TestCopyDiskTree(t *testing.T) {
	src := t.TempDir()
	require.NoError(t, os.MkdirAll(filepath.Join(src, "sub"), 0755))
	require.NoError(t, os.WriteFile(filepath.Join(src, "SKILL.md"), []byte("skill"), 0644))
	require.NoError(t, os.WriteFile(filepath.Join(src, "sub", "ref.md"), []byte("ref"), 0644))

	dest := filepath.Join(t.TempDir(), "out")
	require.NoError(t, copyDiskTree(src, dest))

	got, err := os.ReadFile(filepath.Join(dest, "SKILL.md"))
	require.NoError(t, err)
	assert.Equal(t, "skill", string(got))

	got, err = os.ReadFile(filepath.Join(dest, "sub", "ref.md"))
	require.NoError(t, err)
	assert.Equal(t, "ref", string(got))
}

func TestRunSkillsInstallFromDiskRepo(t *testing.T) {
	resetSkillsFlags(t)

	// Create a fake cloned repo with skill bundles
	repoDir := t.TempDir()
	s1Dir := filepath.Join(repoDir, "test-skill")
	require.NoError(t, os.MkdirAll(filepath.Join(s1Dir, "references"), 0755))
	require.NoError(t, os.WriteFile(filepath.Join(s1Dir, "SKILL.md"),
		[]byte("---\nname: test-skill\ndescription: Test remote skill\n---\n\n# Test\n"), 0644))
	require.NoError(t, os.WriteFile(filepath.Join(s1Dir, "references", "guide.md"),
		[]byte("# Guide\n"), 0644))

	dest := t.TempDir()
	skillsDir = dest
	skillsAll = true

	// Directly test loadDiskSkills + install path without git clone
	skills, err := loadDiskSkills(repoDir)
	require.NoError(t, err)
	require.Len(t, skills, 1)

	for _, b := range skills {
		installDest := filepath.Join(dest, b.Name)
		require.NoError(t, copyDiskTree(b.EmbedDir, installDest))
	}

	assert.FileExists(t, filepath.Join(dest, "test-skill", "SKILL.md"))
	assert.FileExists(t, filepath.Join(dest, "test-skill", "references", "guide.md"))

	body, err := os.ReadFile(filepath.Join(dest, "test-skill", "SKILL.md"))
	require.NoError(t, err)
	assert.Contains(t, string(body), "Test remote skill")
}

func TestDefaultRepoURLConstants(t *testing.T) {
	assert.Contains(t, DefaultWorkflowRepo, "ThreatlessHQ/tango-workflow")
	assert.Contains(t, DefaultSkillsRepo, "ThreatlessHQ/tango-skills")
	assert.True(t, strings.HasSuffix(DefaultWorkflowRepo, ".git"))
	assert.True(t, strings.HasSuffix(DefaultSkillsRepo, ".git"))
}
