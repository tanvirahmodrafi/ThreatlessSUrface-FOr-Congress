//go:build cloud

package cloud

import (
	"fmt"

	"github.com/pulumi/pulumi/sdk/v3/go/auto"
)

// buildResourcesFromOutputs constructs a Resource slice from Pulumi stack outputs.
func buildResourcesFromOutputs(infraID string, count int, outputs map[string]auto.OutputValue) []Resource {
	suffix := infraSuffix(infraID)
	resources := make([]Resource, 0, count)
	for i := 0; i < count; i++ {
		res := Resource{
			Type:       "vm",
			Name:       fmt.Sprintf("tangow-%s-%d", suffix, i),
			SSHEnabled: true,
			Status:     "active",
			Metadata:   map[string]interface{}{},
		}
		if ipOut, ok := outputs[fmt.Sprintf("worker-%d-ip", i)]; ok {
			res.PublicIP = fmt.Sprintf("%v", ipOut.Value)
		}
		if idOut, ok := outputs[fmt.Sprintf("worker-%d-id", i)]; ok {
			res.ID = fmt.Sprintf("%v", idOut.Value)
		}
		resources = append(resources, res)
	}
	return resources
}
