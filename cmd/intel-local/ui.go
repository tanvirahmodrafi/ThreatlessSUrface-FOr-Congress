package main

import (
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
)

// mountUI serves the built frontend and the small account bootstrap it needs
// for the local CVE alert view. API authorization is supplied by the caller.
func mountUI(app *fiber.App, dist string) {
	app.Get("/tango/api/product/me", func(c *fiber.Ctx) error {
		return c.JSON(fiber.Map{"user": localReader()})
	})
	app.Get("/tango/api/*", func(c *fiber.Ctx) error {
		return c.Status(fiber.StatusNotImplemented).JSON(fiber.Map{"message": "feature unavailable in local CVE reader"})
	})

	app.Static("/", dist, fiber.Static{Browse: false})
	app.Get("/*", func(c *fiber.Ctx) error {
		index, err := os.ReadFile(filepath.Join(dist, "index.html"))
		if err != nil {
			return fiber.NewError(fiber.StatusNotFound, "built frontend unavailable")
		}
		// The browser's local marker is not a credential. The local server's
		// loopback-only HttpOnly cookie is the actual session boundary.
		bootstrap := `<meta name="tango-local-reader" content="true"><script>localStorage.setItem("tango_token","local-reader")</script>`
		html := strings.Replace(string(index), "<head>", "<head>"+bootstrap, 1)
		c.Type("html", "utf-8")
		return c.SendString(html)
	})
}

func localReader() fiber.Map {
	now := time.Now().UTC().Format(time.RFC3339)
	return fiber.Map{
		"uuid": "local-reader", "email": "reader@localhost.invalid", "username": "Local reader",
		"role": "viewer", "org_uuid": "local", "status": "active",
		"must_change_password": false, "last_login_at": nil, "created_at": now, "updated_at": now,
	}
}
