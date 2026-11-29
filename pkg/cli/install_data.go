package cli

import (
	"fmt"
	"os"
	"path/filepath"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/installer"
	"github.com/ThreatlessHQ/tango/v5/internal/terminal"
	"github.com/spf13/cobra"
)

const DefaultDataRepo = "https://github.com/ThreatlessHQ/tango-data.git"

var (
	dataPreset bool
	dataRepo   string
)

var installDataCmd = &cobra.Command{
	Use:   "data [source]",
	Short: "Install data files (wordlists, resolvers, dork patterns)",
	Long: `Install data files from a git repo, zip URL, local archive, or local folder.

Data files include wordlists for DNS enumeration and content discovery,
resolver lists, OSINT dork patterns, and other scan-time resources.

By default data is installed from the ThreatlessHQ/tango-data repository.
Set TANGO_DATA_URL to override the source.`,
	Example: `  tango install data --preset
  tango install data --repo https://github.com/ThreatlessHQ/tango-data.git
  tango install data /path/to/local/data`,
	Args: func(cmd *cobra.Command, args []string) error {
		if dataPreset || dataRepo != "" {
			if len(args) != 0 {
				return fmt.Errorf("no source argument is allowed with --preset or --repo")
			}
			return nil
		}
		return cobra.ExactArgs(1)(cmd, args)
	},
	RunE: runInstallData,
}

func runInstallData(cmd *cobra.Command, args []string) error {
	cfg := config.Get()
	if cfg == nil {
		return fmt.Errorf("configuration not loaded")
	}

	printer := terminal.NewPrinter()
	headers := parseCustomHeaders(customHeaders)

	dataFolder := cfg.DataPath
	if dataFolder == "" {
		dataFolder = filepath.Join(cfg.BaseFolder, "data")
	}

	if dataRepo != "" {
		repoURL := dataRepo
		if repoURL == "default" || repoURL == "true" {
			repoURL = DefaultDataRepo
		}
		return installDataFromSource(repoURL, dataFolder, headers, printer)
	}

	if dataPreset {
		dataURL := os.Getenv("TANGO_DATA_URL")
		if dataURL != "" {
			printer.Info("Using data URL from TANGO_DATA_URL environment variable")
			printer.Println("  %s %s", terminal.SymbolBullet, terminal.Gray(dataURL))
			return installDataFromSource(dataURL, dataFolder, headers, printer)
		}

		printer.Info("Installing data files from default repository...")
		return installDataFromSource(DefaultDataRepo, dataFolder, headers, printer)
	}

	return installDataFromSource(args[0], dataFolder, headers, printer)
}

func installDataFromSource(source, dataFolder string, headers map[string]string, printer *terminal.Printer) error {
	printer.Info("Installing data files from: %s", terminal.Gray(source))

	tempDir, err := installer.FetchToTemp(source, headers)
	if err != nil {
		return fmt.Errorf("failed to fetch data source: %w", err)
	}
	defer installer.CleanupTempParent(tempDir)

	_ = os.RemoveAll(filepath.Join(tempDir, ".git"))

	if _, err := os.Stat(dataFolder); err == nil {
		if !globalForce {
			printer.Warning("Existing data folder detected!")
			printer.Warning("Path: %s", dataFolder)
			printer.Warning("This operation will REMOVE the existing data folder and all its contents.")
			fmt.Println()

			if !confirmPrompt("Do you want to continue?") {
				printer.Info("Operation cancelled. Use --force to skip this confirmation.")
				return nil
			}
		}

		printer.Info("Removing existing data folder...")
		if err := os.RemoveAll(dataFolder); err != nil {
			return fmt.Errorf("failed to remove existing data folder: %w", err)
		}
	}

	if err := os.MkdirAll(filepath.Dir(dataFolder), 0755); err != nil {
		return fmt.Errorf("failed to create parent directory: %w", err)
	}

	if err := os.Rename(tempDir, dataFolder); err != nil {
		if err := installer.CopyDir(tempDir, dataFolder); err != nil {
			return fmt.Errorf("failed to install data files: %w", err)
		}
	}

	printDataSummary(printer, dataFolder)
	return nil
}

func printDataSummary(printer *terminal.Printer, dataFolder string) {
	var fileCount int
	_ = filepath.Walk(dataFolder, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return nil
		}
		if !info.IsDir() && filepath.Ext(path) == ".txt" {
			fileCount++
		}
		return nil
	})

	printer.Success("Data files installed to: %s", terminal.Cyan(dataFolder))
	if fileCount > 0 {
		printer.Info("Loaded %s data files", terminal.Green(fmt.Sprintf("%d", fileCount)))
	}
}

// InstallDataQuiet installs data files without interactive prompts (for use in install base --preset).
// Returns nil if data is already present and not stale.
func InstallDataQuiet(cfg *config.Config, printer *terminal.Printer) error {
	dataFolder := cfg.DataPath
	if dataFolder == "" {
		dataFolder = filepath.Join(cfg.BaseFolder, "data")
	}

	if isDataFolderPopulated(dataFolder) {
		printer.Info("Data files already present at %s", terminal.Gray(dataFolder))
		return nil
	}

	dataURL := os.Getenv("TANGO_DATA_URL")
	source := DefaultDataRepo
	if dataURL != "" {
		source = dataURL
		printer.Info("Using data URL from TANGO_DATA_URL")
	}

	printer.Info("Downloading data files from %s...", terminal.Gray(source))

	headers := make(map[string]string)
	tempDir, err := installer.FetchToTemp(source, headers)
	if err != nil {
		printer.Warning("Failed to download data files: %s", err)
		printer.Warning("Scan wordlists will use minimal seed files. Run 'tango install data --preset' to get full data.")
		return nil
	}
	defer installer.CleanupTempParent(tempDir)

	_ = os.RemoveAll(filepath.Join(tempDir, ".git"))

	// Remove existing seed data before replacing with full data
	if _, err := os.Stat(dataFolder); err == nil {
		if err := os.RemoveAll(dataFolder); err != nil {
			printer.Warning("Failed to remove seed data: %s", err)
			return nil
		}
	}

	if err := os.MkdirAll(filepath.Dir(dataFolder), 0755); err != nil {
		printer.Warning("Failed to create data directory: %s", err)
		return nil
	}

	if err := os.Rename(tempDir, dataFolder); err != nil {
		if err := installer.CopyDir(tempDir, dataFolder); err != nil {
			printer.Warning("Failed to install data files: %s", err)
			return nil
		}
	}

	printDataSummary(printer, dataFolder)
	return nil
}

func isDataFolderPopulated(dataFolder string) bool {
	// Check if the dns wordlist has more than seed-level content (seed is ~50 lines).
	// If the file has fewer than 200 lines, it's still just the embedded seed
	// and the full data needs to be downloaded.
	dnsWordlist := filepath.Join(dataFolder, "wordlists", "dns", "small.txt")
	info, err := os.Stat(dnsWordlist)
	if err != nil {
		return false
	}
	return info.Size() > 4096
}
