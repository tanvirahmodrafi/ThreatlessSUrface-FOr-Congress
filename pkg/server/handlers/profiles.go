package handlers

import (
	"github.com/gofiber/fiber/v2"

	"github.com/ThreatlessHQ/tango/v5/internal/profiles"
)

// ListScanProfiles returns the installed scan profiles with their capability
// flags and tuning values, for the UI profile picker. It shares the profile
// loader with the CLI and POST /runs, so the list can never drift from what a
// scan actually runs. Readable by any authenticated user.
func ListScanProfiles(c *fiber.Ctx) error {
	return c.JSON(fiber.Map{
		"data": profiles.ListProfileDetails(),
	})
}
