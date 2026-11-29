//go:build !cloud

package cloud

import (
	"fmt"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
)

// CreateProvider returns an error when built without the cloud tag.
// Build with -tags cloud to enable cloud provider support.
func CreateProvider(_ *config.CloudConfigs, providerType ProviderType) (Provider, error) {
	return nil, fmt.Errorf("cloud provider %q not available: binary built without cloud support (build with -tags cloud)", providerType)
}
