//go:build cloud

package cloud

import "strings"

// GenerateCloudInit generates the cloud-init user data script for worker VMs.
// The script installs tango, sets up SSH access, and joins the worker to the master.
func GenerateCloudInit(redisURL, sshPublicKey string, setupCommands []string) string {
	var sb strings.Builder

	sb.WriteString(`#!/bin/bash
set -e

# Install tango
# TODO: replace with actual install URL once tango.dev or a GitHub release install script is available
echo "[tango] WARNING: automatic install script not yet configured  - install tango manually or set TANGO_INSTALL_URL"
if [ -n "$TANGO_INSTALL_URL" ]; then
  curl -fsSL "$TANGO_INSTALL_URL" | bash
fi

# Setup SSH keys
mkdir -p ~/.ssh
`)
	sb.WriteString(`echo "`)
	sb.WriteString(sshPublicKey)
	sb.WriteString(`" >> ~/.ssh/authorized_keys
chmod 700 ~/.ssh
chmod 600 ~/.ssh/authorized_keys
`)

	if redisURL != "" {
		sb.WriteString("\n# Join as worker\ntango worker join --redis-url ")
		sb.WriteString(redisURL)
		sb.WriteString(" --get-public-ip\n")
	}

	if len(setupCommands) > 0 {
		sb.WriteString("\n# Custom setup commands\n")
		for _, cmd := range setupCommands {
			sb.WriteString(cmd)
			sb.WriteString("\n")
		}
	}

	return sb.String()
}
