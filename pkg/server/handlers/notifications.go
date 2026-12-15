package handlers

import (
	"bufio"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/ThreatlessHQ/tango/v5/pkg/product"
	"github.com/gofiber/fiber/v2"
)

// Notification endpoints. Users read their own (org + every-org broadcasts;
// super_admin sees all orgs); producers write through product.Notify, either
// in-process or via POST /notifications/ingest with the service key.

func notifyDBError(c *fiber.Ctx) error {
	return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": true, "message": "Database not available"})
}

// ListNotifications godoc
// @Summary List notifications for the current user
// @Tags notifications
// @Param unread query bool false "Only unread"
// @Param limit query int false "Max items (default 50, max 200)"
// @Param offset query int false "Offset"
// @Router /product/notifications [get]
func ListNotifications(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		db := database.GetDB()
		if db == nil {
			return notifyDBError(c)
		}
		v := product.ViewerFromClaims(product.GetProductClaims(c))
		items, err := product.ListNotifications(c.Context(), db, v, c.QueryBool("unread"), c.QueryInt("limit", 50), c.QueryInt("offset", 0))
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": true, "message": err.Error()})
		}
		unread, err := product.UnreadCount(c.Context(), db, v)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": true, "message": err.Error()})
		}
		return c.JSON(fiber.Map{"data": items, "unread": unread})
	}
}

// NotificationsUnreadCount godoc
// @Summary Unread notification count (the bell)
// @Tags notifications
// @Router /product/notifications/unread-count [get]
func NotificationsUnreadCount(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		db := database.GetDB()
		if db == nil {
			return notifyDBError(c)
		}
		n, err := product.UnreadCount(c.Context(), db, product.ViewerFromClaims(product.GetProductClaims(c)))
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": true, "message": err.Error()})
		}
		return c.JSON(fiber.Map{"unread": n})
	}
}

func notificationState(dismiss bool) fiber.Handler {
	return func(c *fiber.Ctx) error {
		db := database.GetDB()
		if db == nil {
			return notifyDBError(c)
		}
		v := product.ViewerFromClaims(product.GetProductClaims(c))
		var err error
		if dismiss {
			err = product.Dismiss(c.Context(), db, v, c.Params("uuid"))
		} else {
			err = product.MarkRead(c.Context(), db, v, c.Params("uuid"))
		}
		if errors.Is(err, product.ErrNotificationNotFound) {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": true, "message": "notification not found"})
		}
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": true, "message": err.Error()})
		}
		return c.JSON(fiber.Map{"ok": true})
	}
}

// MarkNotificationRead godoc
// @Summary Mark one notification read
// @Tags notifications
// @Router /product/notifications/{uuid}/read [post]
func MarkNotificationRead(cfg *config.Config) fiber.Handler { return notificationState(false) }

// DismissNotification godoc
// @Summary Dismiss one notification (hide it for the current user)
// @Tags notifications
// @Router /product/notifications/{uuid}/dismiss [post]
func DismissNotification(cfg *config.Config) fiber.Handler { return notificationState(true) }

// MarkAllNotificationsRead godoc
// @Summary Mark every visible notification read
// @Tags notifications
// @Router /product/notifications/read-all [post]
func MarkAllNotificationsRead(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		db := database.GetDB()
		if db == nil {
			return notifyDBError(c)
		}
		n, err := product.MarkAllRead(c.Context(), db, product.ViewerFromClaims(product.GetProductClaims(c)))
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": true, "message": err.Error()})
		}
		return c.JSON(fiber.Map{"marked": n})
	}
}

// DismissAllNotifications godoc
// @Summary Dismiss every visible notification for the current user
// @Tags notifications
// @Router /product/notifications/dismiss-all [post]
func DismissAllNotifications(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		db := database.GetDB()
		if db == nil {
			return notifyDBError(c)
		}
		n, err := product.DismissAll(c.Context(), db, product.ViewerFromClaims(product.GetProductClaims(c)))
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": true, "message": err.Error()})
		}
		return c.JSON(fiber.Map{"dismissed": n})
	}
}

// StreamNotifications godoc
// @Summary Live notification push (SSE); clients refetch on each event
// @Tags notifications
// @Router /product/notifications/stream [get]
func StreamNotifications(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		v := product.ViewerFromClaims(product.GetProductClaims(c))
		ch, stop, err := product.SubscribeNotifications(v)
		if err != nil {
			return c.Status(fiber.StatusTooManyRequests).JSON(fiber.Map{"error": true, "message": err.Error()})
		}
		c.Set("Content-Type", "text/event-stream")
		c.Set("Cache-Control", "no-cache")
		c.Set("Connection", "keep-alive")
		c.Set("X-Accel-Buffering", "no")

		conn := c.Context().Conn()
		c.Context().SetBodyStreamWriter(func(w *bufio.Writer) {
			defer stop()
			heartbeat := time.NewTicker(30 * time.Second)
			defer heartbeat.Stop()
			maxDuration := time.NewTimer(4 * time.Hour)
			defer maxDuration.Stop()

			keepStreamWritable(conn)
			_, _ = w.WriteString("data: {\"type\":\"connected\"}\n\n")
			_ = w.Flush()
			for {
				select {
				case ev, ok := <-ch:
					if !ok {
						return
					}
					payload, _ := json.Marshal(ev)
					keepStreamWritable(conn)
					if _, err := fmt.Fprintf(w, "event: notification\ndata: %s\n\n", payload); err != nil {
						return
					}
					if err := w.Flush(); err != nil {
						return
					}
				case <-heartbeat.C:
					keepStreamWritable(conn)
					if _, err := w.WriteString(": heartbeat\n\n"); err != nil {
						return
					}
					if err := w.Flush(); err != nil {
						return
					}
				case <-maxDuration.C:
					return
				}
			}
		})
		return nil
	}
}

// GetNotificationPreferences godoc
// @Summary The current user's notification preferences
// @Tags notifications
// @Router /product/notification-preferences [get]
func GetNotificationPreferences(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		db := database.GetDB()
		if db == nil {
			return notifyDBError(c)
		}
		v := product.ViewerFromClaims(product.GetProductClaims(c))
		prefs, err := product.GetPreferences(c.Context(), db, v.UserUUID)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": true, "message": err.Error()})
		}
		return c.JSON(fiber.Map{"data": prefs})
	}
}

// PutNotificationPreferences godoc
// @Summary Upsert the current user's notification preferences
// @Tags notifications
// @Router /product/notification-preferences [put]
func PutNotificationPreferences(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		db := database.GetDB()
		if db == nil {
			return notifyDBError(c)
		}
		var prefs []product.NotificationPreference
		if err := c.BodyParser(&prefs); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": true, "message": "body must be a JSON array of preferences"})
		}
		v := product.ViewerFromClaims(product.GetProductClaims(c))
		if err := product.SetPreferences(c.Context(), db, v.UserUUID, prefs); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": true, "message": err.Error()})
		}
		return c.JSON(fiber.Map{"ok": true})
	}
}

type broadcastRequest struct {
	OrgUUID        string `json:"org_uuid"`
	Level          string `json:"level"`
	Title          string `json:"title"`
	Body           string `json:"body"`
	Link           string `json:"link"`
	ExpiresInHours int    `json:"expires_in_hours"`
}

// BroadcastNotification godoc
// @Summary Send an admin broadcast to one org or every org (super_admin)
// @Tags notifications
// @Router /product/notifications/broadcast [post]
func BroadcastNotification(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		db := database.GetDB()
		if db == nil {
			return notifyDBError(c)
		}
		var req broadcastRequest
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": true, "message": "invalid request body"})
		}
		claims := product.GetProductClaims(c)
		in := product.NotifyInput{
			OrgUUID: strings.TrimSpace(req.OrgUUID),
			Kind:    product.NotifyKindAdminBroadcast,
			Level:   req.Level,
			Title:   req.Title,
			Body:    req.Body,
			Link:    req.Link,
		}
		if claims != nil {
			in.CreatedBy = claims.Email
		}
		if req.ExpiresInHours > 0 {
			exp := time.Now().UTC().Add(time.Duration(req.ExpiresInHours) * time.Hour)
			in.ExpiresAt = &exp
		}
		n, _, err := product.Notify(c.Context(), db, in)
		if err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": true, "message": err.Error()})
		}
		if claims != nil {
			product.WriteAuditLog(c, claims.UserUUID, claims.Email, claims.Role, "notification.broadcast", "notification", n.UUID, n.Title, "success")
		}
		return c.Status(fiber.StatusCreated).JSON(fiber.Map{"data": n})
	}
}

// IngestNotification godoc
// @Summary Create a notification from an internal producer (service key)
// @Description Authenticated by the X-Service-Key header matching
// @Description server.notify_service_key; registered only when that key is set.
// @Tags notifications
// @Router /notifications/ingest [post]
func IngestNotification(cfg *config.Config) fiber.Handler {
	return func(c *fiber.Ctx) error {
		want := cfg.Server.NotifyServiceKey
		got := c.Get("X-Service-Key")
		if want == "" || subtle.ConstantTimeCompare([]byte(got), []byte(want)) != 1 {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": true, "message": "invalid service key"})
		}
		db := database.GetDB()
		if db == nil {
			return notifyDBError(c)
		}
		var in product.NotifyInput
		if err := c.BodyParser(&in); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": true, "message": "invalid request body"})
		}
		if in.Kind == product.NotifyKindAdminBroadcast {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": true, "message": "admin broadcasts are sent by a super_admin"})
		}
		in.CreatedBy = "service"
		n, created, err := product.Notify(c.Context(), db, in)
		if err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": true, "message": err.Error()})
		}
		status := fiber.StatusCreated
		if !created {
			status = fiber.StatusOK
		}
		return c.Status(status).JSON(fiber.Map{"uuid": n.UUID, "created": created})
	}
}
