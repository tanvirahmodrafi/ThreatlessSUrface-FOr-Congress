package product

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/uptrace/bun"
)

// Notifications: one table serves every producer (threat intel, admin
// broadcasts, saved searches, system), and every producer goes through
// Notify. Read state is per user (notification_recipients rows are created on
// read or dismiss), and per-user preferences can hide kinds below a level.

const (
	NotifyKindEmergingIssue  = "emerging_issue"
	NotifyKindCVEMatch       = "cve_match"
	NotifyKindAdminBroadcast = "admin_broadcast"
	NotifyKindSavedSearch    = "saved_search"
	NotifyKindSystem         = "system"

	NotifyLevelInfo     = "info"
	NotifyLevelWarning  = "warning"
	NotifyLevelCritical = "critical"

	NotifyChannelInApp = "in_app"
	NotifyChannelEmail = "email"
)

var (
	notifyKinds    = map[string]bool{NotifyKindEmergingIssue: true, NotifyKindCVEMatch: true, NotifyKindAdminBroadcast: true, NotifyKindSavedSearch: true, NotifyKindSystem: true}
	notifyLevels   = map[string]int{NotifyLevelInfo: 1, NotifyLevelWarning: 2, NotifyLevelCritical: 3}
	notifyChannels = map[string]bool{NotifyChannelInApp: true, NotifyChannelEmail: true}

	ErrNotificationNotFound = errors.New("notification not found")
)

// Notification is one message. An empty OrgUUID means every org.
type Notification struct {
	bun.BaseModel `bun:"table:notifications,alias:nt"`

	ID         int64      `bun:"id,pk,autoincrement" json:"-"`
	UUID       string     `bun:"uuid,unique,notnull" json:"uuid"`
	OrgUUID    string     `bun:"org_uuid,nullzero" json:"org_uuid,omitempty"`
	Kind       string     `bun:"kind,notnull" json:"kind"`
	Level      string     `bun:"level,notnull" json:"level"`
	Title      string     `bun:"title,notnull" json:"title"`
	Body       string     `bun:"body" json:"body,omitempty"`
	Link       string     `bun:"link" json:"link,omitempty"`
	SourceType string     `bun:"source_type" json:"source_type,omitempty"`
	SourceID   string     `bun:"source_id" json:"source_id,omitempty"`
	DedupeKey  string     `bun:"dedupe_key,unique,nullzero" json:"-"`
	CreatedBy  string     `bun:"created_by" json:"created_by,omitempty"`
	CreatedAt  time.Time  `bun:"created_at,notnull,default:current_timestamp" json:"created_at"`
	ExpiresAt  *time.Time `bun:"expires_at" json:"expires_at,omitempty"`
}

// NotificationRecipient holds one user's read state for one notification.
type NotificationRecipient struct {
	bun.BaseModel `bun:"table:notification_recipients,alias:nr"`

	NotificationID int64      `bun:"notification_id,pk" json:"-"`
	UserUUID       string     `bun:"user_uuid,pk" json:"-"`
	ReadAt         *time.Time `bun:"read_at" json:"read_at,omitempty"`
	DismissedAt    *time.Time `bun:"dismissed_at" json:"dismissed_at,omitempty"`
}

// NotificationPreference lets a user hide a kind below a level, per channel.
// Email is stored now so turning it on later needs no schema change.
type NotificationPreference struct {
	bun.BaseModel `bun:"table:notification_preferences,alias:np"`

	UserUUID string `bun:"user_uuid,pk" json:"-"`
	Kind     string `bun:"kind,pk" json:"kind"`
	Channel  string `bun:"channel,pk" json:"channel"`
	MinLevel string `bun:"min_level,notnull" json:"min_level"`
	// No bun default: with one, bun writes DEFAULT (true) for an explicit false.
	Enabled bool `bun:"enabled,notnull" json:"enabled"`
}

// NotificationView is a notification as one user sees it.
type NotificationView struct {
	Notification `bun:",extend"`
	ReadAt       *time.Time `bun:"read_at" json:"read_at,omitempty"`
}

// NotifyInput is what a producer hands to Notify.
type NotifyInput struct {
	OrgUUID    string     `json:"org_uuid"`
	Kind       string     `json:"kind"`
	Level      string     `json:"level"`
	Title      string     `json:"title"`
	Body       string     `json:"body"`
	Link       string     `json:"link"`
	SourceType string     `json:"source_type"`
	SourceID   string     `json:"source_id"`
	DedupeKey  string     `json:"dedupe_key"`
	CreatedBy  string     `json:"-"`
	ExpiresAt  *time.Time `json:"expires_at"`
}

// Viewer is who is reading: their user, org, and whether they see every org.
type Viewer struct {
	UserUUID string
	OrgUUID  string
	AllOrgs  bool
}

// ViewerFromClaims maps auth claims to a Viewer. super_admin sees every org.
func ViewerFromClaims(c *ProductClaims) Viewer {
	if c == nil {
		return Viewer{UserUUID: "anonymous"}
	}
	user := c.UserUUID
	if user == "" {
		user = "local:" + c.Email
	}
	return Viewer{UserUUID: user, OrgUUID: c.OrgUUID, AllOrgs: c.Role == RoleSuperAdmin}
}

func validateNotify(in *NotifyInput) error {
	in.Title = strings.TrimSpace(in.Title)
	in.Kind = strings.TrimSpace(in.Kind)
	in.Level = strings.TrimSpace(in.Level)
	switch {
	case !notifyKinds[in.Kind]:
		return fmt.Errorf("invalid kind %q", in.Kind)
	case notifyLevels[in.Level] == 0:
		return fmt.Errorf("invalid level %q (info, warning, critical)", in.Level)
	case in.Title == "" || len(in.Title) > 300:
		return errors.New("title is required and at most 300 characters")
	case len(in.Body) > 4000:
		return errors.New("body is at most 4000 characters")
	case len(in.DedupeKey) > 200:
		return errors.New("dedupe_key is at most 200 characters")
	}
	// The UI renders the link: only an in-app path or an https URL, never
	// javascript: or another scheme.
	if in.Link != "" {
		ok := (strings.HasPrefix(in.Link, "/") && !strings.HasPrefix(in.Link, "//")) ||
			strings.HasPrefix(in.Link, "https://")
		if !ok {
			return errors.New("link must be an app path (/...) or an https URL")
		}
	}
	return nil
}

// Notify validates and stores a notification, then pushes it to live
// subscribers. With a DedupeKey, a repeat returns the stored one and
// created=false, so producers can retry safely.
func Notify(ctx context.Context, db bun.IDB, in NotifyInput) (*Notification, bool, error) {
	if err := validateNotify(&in); err != nil {
		return nil, false, err
	}
	if in.DedupeKey != "" {
		existing := new(Notification)
		err := db.NewSelect().Model(existing).Where("dedupe_key = ?", in.DedupeKey).Scan(ctx)
		if err == nil {
			return existing, false, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return nil, false, err
		}
	}
	if in.OrgUUID != "" {
		n, err := db.NewSelect().Table("orgs").Where("uuid = ?", in.OrgUUID).Count(ctx)
		if err != nil {
			return nil, false, err
		}
		if n == 0 {
			return nil, false, fmt.Errorf("unknown org %q", in.OrgUUID)
		}
	}
	n := &Notification{
		UUID:       uuid.New().String(),
		OrgUUID:    in.OrgUUID,
		Kind:       in.Kind,
		Level:      in.Level,
		Title:      in.Title,
		Body:       in.Body,
		Link:       in.Link,
		SourceType: in.SourceType,
		SourceID:   in.SourceID,
		DedupeKey:  in.DedupeKey,
		CreatedBy:  in.CreatedBy,
		CreatedAt:  time.Now().UTC(),
		ExpiresAt:  in.ExpiresAt,
	}
	if _, err := db.NewInsert().Model(n).Exec(ctx); err != nil {
		return nil, false, err
	}
	notificationHub.publish(n)
	return n, true, nil
}

const levelRankSQL = "CASE nt.level WHEN 'info' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END"

// visible narrows a query over "notifications AS nt" to what a viewer may
// see: their org's and every-org ones (super_admin: all), not expired, not
// dismissed, and not hidden by an in-app preference.
func visible(q *bun.SelectQuery, v Viewer, now time.Time) *bun.SelectQuery {
	q = q.
		Join("LEFT JOIN notification_recipients AS nr ON nr.notification_id = nt.id AND nr.user_uuid = ?", v.UserUUID).
		Where("nr.dismissed_at IS NULL").
		Where("(nt.expires_at IS NULL OR nt.expires_at > ?)", now).
		Where(`NOT EXISTS (SELECT 1 FROM notification_preferences np
			WHERE np.user_uuid = ? AND np.kind = nt.kind AND np.channel = 'in_app'
			AND (np.enabled = ? OR `+levelRankSQL+` < CASE np.min_level
				WHEN 'info' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END))`, v.UserUUID, false)
	if !v.AllOrgs {
		q = q.Where("(nt.org_uuid IS NULL OR nt.org_uuid = ?)", v.OrgUUID)
	}
	return q
}

func visibleQuery(db bun.IDB, v Viewer, now time.Time) *bun.SelectQuery {
	q := db.NewSelect().Model((*NotificationView)(nil)).ColumnExpr("nt.*").ColumnExpr("nr.read_at")
	return visible(q, v, now)
}

func visibleIDs(db bun.IDB, v Viewer, now time.Time) *bun.SelectQuery {
	return visible(db.NewSelect().TableExpr("notifications AS nt").Column("nt.id"), v, now)
}

// ListNotifications returns the newest notifications a viewer can see.
func ListNotifications(ctx context.Context, db bun.IDB, v Viewer, unreadOnly bool, limit, offset int) ([]NotificationView, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	var out []NotificationView
	q := visibleQuery(db, v, time.Now().UTC())
	if unreadOnly {
		q = q.Where("nr.read_at IS NULL")
	}
	err := q.OrderExpr("nt.created_at DESC, nt.id DESC").Limit(limit).Offset(offset).Scan(ctx, &out)
	if out == nil {
		out = []NotificationView{}
	}
	return out, err
}

// UnreadCount is the number behind the bell.
func UnreadCount(ctx context.Context, db bun.IDB, v Viewer) (int, error) {
	return visibleIDs(db, v, time.Now().UTC()).Where("nr.read_at IS NULL").Count(ctx)
}

func visibleID(ctx context.Context, db bun.IDB, v Viewer, notificationUUID string) (int64, error) {
	var id int64
	err := visibleIDs(db, v, time.Now().UTC()).Where("nt.uuid = ?", notificationUUID).Limit(1).Scan(ctx, &id)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotificationNotFound
	}
	return id, err
}

func setState(ctx context.Context, db bun.IDB, v Viewer, ids []int64, column string) error {
	if len(ids) == 0 {
		return nil
	}
	now := time.Now().UTC()
	rows := make([]NotificationRecipient, 0, len(ids))
	for _, id := range ids {
		r := NotificationRecipient{NotificationID: id, UserUUID: v.UserUUID, ReadAt: &now}
		if column == "dismissed_at" {
			r.DismissedAt = &now
		}
		rows = append(rows, r)
	}
	q := db.NewInsert().Model(&rows).On("CONFLICT (notification_id, user_uuid) DO UPDATE")
	q = q.Set("read_at = COALESCE(nr.read_at, EXCLUDED.read_at)")
	if column == "dismissed_at" {
		q = q.Set("dismissed_at = EXCLUDED.dismissed_at")
	}
	_, err := q.Exec(ctx)
	return err
}

// MarkRead marks one visible notification read for the viewer.
func MarkRead(ctx context.Context, db bun.IDB, v Viewer, notificationUUID string) error {
	id, err := visibleID(ctx, db, v, notificationUUID)
	if err != nil {
		return err
	}
	return setState(ctx, db, v, []int64{id}, "read_at")
}

// Dismiss hides one visible notification for the viewer (and marks it read).
func Dismiss(ctx context.Context, db bun.IDB, v Viewer, notificationUUID string) error {
	id, err := visibleID(ctx, db, v, notificationUUID)
	if err != nil {
		return err
	}
	return setState(ctx, db, v, []int64{id}, "dismissed_at")
}

// MarkAllRead marks every visible unread notification read; returns how many.
func MarkAllRead(ctx context.Context, db bun.IDB, v Viewer) (int, error) {
	var ids []int64
	err := visibleIDs(db, v, time.Now().UTC()).Where("nr.read_at IS NULL").Scan(ctx, &ids)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return 0, err
	}
	return len(ids), setState(ctx, db, v, ids, "read_at")
}

// DismissAll hides every visible notification for the viewer; returns how many.
func DismissAll(ctx context.Context, db bun.IDB, v Viewer) (int, error) {
	var ids []int64
	err := visibleIDs(db, v, time.Now().UTC()).Scan(ctx, &ids)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return 0, err
	}
	return len(ids), setState(ctx, db, v, ids, "dismissed_at")
}

// GetPreferences returns the viewer's stored preferences (none = see everything).
func GetPreferences(ctx context.Context, db bun.IDB, userUUID string) ([]NotificationPreference, error) {
	var out []NotificationPreference
	err := db.NewSelect().Model(&out).Where("user_uuid = ?", userUUID).Order("kind", "channel").Scan(ctx)
	if out == nil {
		out = []NotificationPreference{}
	}
	return out, err
}

// SetPreferences upserts the viewer's preferences.
func SetPreferences(ctx context.Context, db bun.IDB, userUUID string, prefs []NotificationPreference) error {
	for i := range prefs {
		p := &prefs[i]
		if !notifyKinds[p.Kind] || !notifyChannels[p.Channel] || notifyLevels[p.MinLevel] == 0 {
			return fmt.Errorf("invalid preference %q/%q/%q", p.Kind, p.Channel, p.MinLevel)
		}
		p.UserUUID = userUUID
	}
	if len(prefs) == 0 {
		return nil
	}
	_, err := db.NewInsert().Model(&prefs).
		On("CONFLICT (user_uuid, kind, channel) DO UPDATE").
		Set("min_level = EXCLUDED.min_level").
		Set("enabled = EXCLUDED.enabled").
		Exec(ctx)
	return err
}

// --- Live push ---------------------------------------------------------------

// NotificationEvent is what the SSE stream sends; the client refetches.
type NotificationEvent struct {
	UUID  string `json:"uuid"`
	Kind  string `json:"kind"`
	Level string `json:"level"`
	Title string `json:"title"`
	org   string
}

type hub struct {
	mu   sync.Mutex
	subs map[chan NotificationEvent]Viewer
}

var notificationHub = &hub{subs: map[chan NotificationEvent]Viewer{}}

const maxNotificationSubscribers = 2000

// SubscribeNotifications registers a live listener for a viewer; call the
// returned function to stop.
func SubscribeNotifications(v Viewer) (<-chan NotificationEvent, func(), error) {
	notificationHub.mu.Lock()
	defer notificationHub.mu.Unlock()
	if len(notificationHub.subs) >= maxNotificationSubscribers {
		return nil, nil, errors.New("too many notification streams")
	}
	ch := make(chan NotificationEvent, 16)
	notificationHub.subs[ch] = v
	return ch, func() {
		notificationHub.mu.Lock()
		defer notificationHub.mu.Unlock()
		if _, ok := notificationHub.subs[ch]; ok {
			delete(notificationHub.subs, ch)
			close(ch)
		}
	}, nil
}

func (h *hub) publish(n *Notification) {
	ev := NotificationEvent{UUID: n.UUID, Kind: n.Kind, Level: n.Level, Title: n.Title, org: n.OrgUUID}
	h.mu.Lock()
	defer h.mu.Unlock()
	for ch, v := range h.subs {
		if ev.org != "" && !v.AllOrgs && v.OrgUUID != ev.org {
			continue
		}
		select {
		case ch <- ev:
		default: // a slow client misses the push and catches up on its next poll
		}
	}
}
