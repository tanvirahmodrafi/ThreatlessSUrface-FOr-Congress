package cli

import (
	"net/http"
	"os"

	"github.com/ThreatlessHQ/tango/v5/internal/intelligence"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/spf13/cobra"
)

func intelligenceCommand() *cobra.Command {
	parent := &cobra.Command{Use: "intelligence", Short: "Query public CVE advisories"}
	parent.AddCommand(&cobra.Command{Use: "mcp", Short: "Start the read-only intelligence MCP server over stdio", Args: cobra.NoArgs,
		RunE: func(cmd *cobra.Command, args []string) error {
			server, err := intelligence.MCP(os.Getenv("TANGO_INTEL_ORIGIN"), os.Getenv("TANGO_INTEL_READ_KEY"), http.DefaultClient)
			if err != nil {
				return err
			}
			return server.Run(cmd.Context(), &mcp.StdioTransport{})
		}})
	return parent
}
