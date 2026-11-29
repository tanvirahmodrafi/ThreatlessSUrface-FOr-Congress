//go:build !cloud

package handlers

import (
	"fmt"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/core"
	"github.com/ThreatlessHQ/tango/v5/internal/parser"
)

func handleCloudRunMode(
	_ *config.Config,
	_ *config.Config,
	_ *CreateRunRequest,
	_ *core.Workflow,
	_ *parser.Loader,
	_ []string,
	_ map[string]string,
	_ bool,
	_ string,
	_ string,
	_ string,
) ([]string, string, error) {
	return nil, "", fmt.Errorf("cloud run mode not available (build without cloud tag)")
}
