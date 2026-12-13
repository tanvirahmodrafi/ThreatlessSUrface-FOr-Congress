package handlers

import (
	"path"

	"github.com/ThreatlessHQ/tango/v5/internal/intelligence"
	"github.com/ThreatlessHQ/tango/v5/pkg/product"
	"github.com/gofiber/fiber/v2"
)

func RegisterIntelligence(router fiber.Router, service *intelligence.Service) {
	service.Routes(router, product.RequireIntel, func(c *fiber.Ctx) intelligence.Account {
		u := product.GetProductUser(c)
		return intelligence.Account{Org: u.OrgUUID, User: u.UUID, Since: u.CreatedAt.Unix()}
	}, func(c *fiber.Ctx, detail string) {
		writeAuditLog(c, product.GetProductClaims(c), "intelligence."+path.Base(c.Route().Path), "intel_jobs", "", detail)
	})
}
