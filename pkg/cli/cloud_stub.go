//go:build !cloud

package cli

import (
	"fmt"

	"github.com/spf13/cobra"
)

var cloudCmd = &cobra.Command{
	Use:   "cloud",
	Short: "Cloud infrastructure management (not compiled)",
	Long:  "Cloud provider support is not included in this build.\nRebuild with: make build-cloud",
	RunE: func(cmd *cobra.Command, args []string) error {
		return fmt.Errorf("cloud support not available: binary built without cloud providers\nRebuild with: make build-cloud")
	},
}
