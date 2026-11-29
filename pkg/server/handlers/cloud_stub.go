//go:build !cloud

package handlers

import (
	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/gofiber/fiber/v2"
)

func ListCloudProviders(_ *config.Config) fiber.Handler {
	return cloudNotCompiled
}

func ValidateCloudProvider(_ *config.Config) fiber.Handler {
	return cloudNotCompiled
}

func CreateCloudInstances(_ *config.Config) fiber.Handler {
	return cloudNotCompiled
}

func ListCloudInstances(_ *config.Config) fiber.Handler {
	return cloudNotCompiled
}

func GetCloudInstance(_ *config.Config) fiber.Handler {
	return cloudNotCompiled
}

func GetCloudInstanceStatus(_ *config.Config) fiber.Handler {
	return cloudNotCompiled
}

func DestroyCloudInstance(_ *config.Config) fiber.Handler {
	return cloudNotCompiled
}

func EstimateCloudCost(_ *config.Config) fiber.Handler {
	return cloudNotCompiled
}

func cloudNotCompiled(c *fiber.Ctx) error {
	return c.Status(fiber.StatusNotImplemented).JSON(fiber.Map{
		"error":   true,
		"message": "Cloud support not available: binary built without cloud providers. Rebuild with: make build-cloud",
	})
}
