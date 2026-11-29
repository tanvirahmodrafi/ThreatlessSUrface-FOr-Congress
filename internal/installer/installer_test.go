package installer

import (
	"archive/tar"
	"compress/gzip"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestIsSubPath(t *testing.T) {
	tests := []struct {
		name     string
		parent   string
		child    string
		expected bool
	}{
		{
			name:     "child inside parent",
			parent:   "/home/user/tango-core",
			child:    "/home/user/tango-core/workflows",
			expected: true,
		},
		{
			name:     "child is parent",
			parent:   "/home/user/tango-core",
			child:    "/home/user/tango-core",
			expected: true,
		},
		{
			name:     "child outside parent",
			parent:   "/home/user/tango-core",
			child:    "/opt/workflows",
			expected: false,
		},
		{
			name:     "child is sibling",
			parent:   "/home/user/tango-core",
			child:    "/home/user/other-folder",
			expected: false,
		},
		{
			name:     "empty parent",
			parent:   "",
			child:    "/home/user/workflows",
			expected: false,
		},
		{
			name:     "empty child",
			parent:   "/home/user/tango-core",
			child:    "",
			expected: false,
		},
		{
			name:     "relative paths - child inside",
			parent:   "tango-core",
			child:    "tango-core/workflows",
			expected: true,
		},
		{
			name:     "relative paths - child outside",
			parent:   "tango-core",
			child:    "other-folder",
			expected: false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			result := isSubPath(tt.parent, tt.child)
			assert.Equal(t, tt.expected, result)
		})
	}
}

func TestMaybePrependSudo(t *testing.T) {
	// On darwin/windows, maybePrependSudo is a no-op
	if runtime.GOOS == "darwin" || runtime.GOOS == "windows" {
		assert.Equal(t, "apt install coreutils", maybePrependSudo("apt install coreutils"),
			"should be no-op on darwin/windows")
		return
	}

	tests := []struct {
		name   string
		input  string
		expect string
	}{
		{"apt install", "apt install coreutils", "sudo apt install coreutils"},
		{"apt-get install", "apt-get install -y curl", "sudo apt-get install -y curl"},
		{"dnf install", "dnf install nmap", "sudo dnf install nmap"},
		{"yum install", "yum install git", "sudo yum install git"},
		{"pacman install", "pacman -S nmap", "sudo pacman -S nmap"},
		{"already has sudo", "sudo apt install coreutils", "sudo apt install coreutils"},
		{"go install unchanged", "go install github.com/projectdiscovery/nuclei/v3/cmd/nuclei@latest", "go install github.com/projectdiscovery/nuclei/v3/cmd/nuclei@latest"},
		{"pip unchanged", "pip install semgrep", "pip install semgrep"},
		{"git clone unchanged", "git clone https://github.com/example/repo", "git clone https://github.com/example/repo"},
		{"curl unchanged", "curl -fsSL https://example.com | bash", "curl -fsSL https://example.com | bash"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			result := maybePrependSudo(tt.input)
			assert.Equal(t, tt.expect, result)
		})
	}
}

func TestIsGitHubURL(t *testing.T) {
	tests := []struct {
		name   string
		url    string
		expect bool
	}{
		{"github repo", "https://github.com/owner/repo", true},
		{"raw content", "https://raw.githubusercontent.com/owner/repo/main/f.json", true},
		{"api subdomain", "https://api.github.com/repos/owner/repo/releases", true},
		{"release objects", "https://objects.githubusercontent.com/foo", true},
		{"uppercase host", "https://GitHub.com/owner/repo", true},
		{"with port", "https://github.com:443/owner/repo", true},
		{"lookalike suffix host", "https://github.com.evil.tld/owner/repo", false},
		{"host as query param", "https://evil.tld/?x=github.com", false},
		{"host in path", "https://evil.tld/github.com/owner/repo", false},
		{"userinfo trick", "https://github.com@evil.tld/repo", false},
		{"unrelated host", "https://gitlab.com/owner/repo", false},
		{"empty", "", false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Equal(t, tt.expect, IsGitHubURL(tt.url),
				"the GitHub token is attached based on this check")
		})
	}
}

func TestIsBinaryInstalledNoExec(t *testing.T) {
	marker := filepath.Join(t.TempDir(), "executed.txt")
	entry := &BinaryEntry{ValidateCommand: "touch " + marker}

	assert.False(t, IsBinaryInstalledNoExec("definitely-not-a-real-binary-xyz", entry))
	_, err := os.Stat(marker)
	assert.True(t, os.IsNotExist(err), "no-exec variant must not run the validate command")

	// The trusted variant still executes it
	assert.True(t, IsBinaryInstalled("definitely-not-a-real-binary-xyz", entry))
	_, err = os.Stat(marker)
	assert.NoError(t, err, "trusted variant should still run the validate command")
}

func TestSubstituteBinariesPath(t *testing.T) {
	commands := []string{
		"git clone https://example.com/tool.git {{binaries_path}}/.src/tool",
		"ln -sf {{binaries_path}}/.src/tool/tool.py {{binaries_path}}/tool",
		"echo untouched",
	}
	got := SubstituteBinariesPath(commands, "/opt/arsenal")

	assert.Equal(t, []string{
		"git clone https://example.com/tool.git /opt/arsenal/.src/tool",
		"ln -sf /opt/arsenal/.src/tool/tool.py /opt/arsenal/tool",
		"echo untouched",
	}, got)
	assert.Contains(t, commands[0], BinariesPathPlaceholder, "input must not be modified")
}

func TestSymlinkInstalledBinaryUsesValidateCommandName(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlink semantics differ on windows")
	}
	pathDir := t.TempDir()
	src := filepath.Join(pathDir, "mytool")
	assert.NoError(t, os.WriteFile(src, []byte("#!/bin/sh\n"), 0755))
	t.Setenv("PATH", pathDir)

	dest := t.TempDir()
	// A validate command with arguments must still resolve the binary by its first word
	entry := &BinaryEntry{ValidateCommand: "mytool --version"}
	assert.NoError(t, SymlinkInstalledBinaryToFolder("mytool", entry, dest))

	_, err := os.Stat(filepath.Join(dest, "mytool"))
	assert.NoError(t, err)
}

func TestExtractNestedTarballs(t *testing.T) {
	dir := t.TempDir()
	tarball := filepath.Join(dir, "x86_64-linux-tool.tar.gz")

	f, err := os.Create(tarball)
	assert.NoError(t, err)
	gz := gzip.NewWriter(f)
	tw := tar.NewWriter(gz)
	body := []byte("#!/bin/sh\n")
	assert.NoError(t, tw.WriteHeader(&tar.Header{Name: "tool", Mode: 0755, Size: int64(len(body))}))
	_, err = tw.Write(body)
	assert.NoError(t, err)
	assert.NoError(t, tw.Close())
	assert.NoError(t, gz.Close())
	assert.NoError(t, f.Close())

	assert.NoError(t, extractNestedTarballs(dir))

	dest := t.TempDir()
	assert.NoError(t, copyBinaryFromExtracted("tool", dir, dest))
	_, err = os.Stat(filepath.Join(dest, "tool"))
	assert.NoError(t, err)
}
