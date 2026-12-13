package intelligence

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
)

type Account struct {
	Org, User string
	Since     int64
}
type Filter struct {
	Summary, Yesterday                           bool
	Limit                                        int
	Cursor, Severity, Status, Unread, Digest, ID string
}
type Alert struct {
	ID        string   `json:"id"`
	Published int64    `json:"published"`
	EventID   *string  `json:"event_id"`
	State     string   `json:"state"`
	Summary   string   `json:"summary"`
	Severity  string   `json:"severity"`
	Unread    bool     `json:"unread"`
	Pending   []string `json:"pending"`
}
type Page struct {
	Day    string         `json:"day,omitempty"`
	Counts map[string]int `json:"counts,omitempty"`
	Items  []Alert        `json:"items"`
	Unread int            `json:"unread"`
	Next   *string        `json:"next"`
}

var ErrFilter = errors.New("invalid alert filters")

func (s *Service) Preference(ctx context.Context, a Account, enabled *bool) (bool, error) {
	var on int
	if enabled != nil {
		now := time.Now().Unix()
		_, err := s.DB.ExecContext(ctx, `INSERT INTO intel_preferences(org,account,active_from,email_from,email_on) VALUES(?,?,?,?,?)
 ON CONFLICT(org,account) DO UPDATE SET email_from=CASE WHEN intel_preferences.email_on=0 AND excluded.email_on=1 THEN excluded.email_from ELSE intel_preferences.email_from END,email_on=excluded.email_on`, a.Org, a.User, a.Since, now, bit(*enabled))
		if err != nil {
			return false, err
		}
	}
	err := s.DB.NewRaw("SELECT email_on FROM intel_preferences WHERE org=? AND account=?", a.Org, a.User).Scan(ctx, &on)
	if errors.Is(err, sql.ErrNoRows) {
		return true, nil
	}
	return on == 1, err
}

func (s *Service) Read(ctx context.Context, a Account, id, event string) error {
	n, err := strconv.ParseInt(event, 10, 64)
	if err != nil || n < 1 || !ValidID(id) {
		return ErrFilter
	}
	result, err := s.DB.ExecContext(ctx, `INSERT INTO intel_user_state(org,account,cve,read_id)
 SELECT ?,?,e.cve,e.id FROM intel_events e JOIN intel_events orig ON orig.cve=e.cve AND orig.kind='new'
 WHERE e.id=? AND e.cve=? AND orig.occurred>=COALESCE((SELECT active_from FROM intel_preferences WHERE org=? AND account=?),?)
 ON CONFLICT(org,account,cve) DO UPDATE SET read_id=CASE WHEN excluded.read_id>intel_user_state.read_id THEN excluded.read_id ELSE intel_user_state.read_id END`, a.Org, a.User, n, id, a.Org, a.User, a.Since)
	if err != nil {
		return err
	}
	if n, e := result.RowsAffected(); e != nil || n == 0 {
		return sql.ErrNoRows
	}
	return nil
}
func (s *Service) Alerts(ctx context.Context, a Account, f Filter) (Page, error) {
	page := Page{Items: []Alert{}}
	if f.Limit < 1 || f.Limit > 50 {
		return page, ErrFilter
	}
	base := ` FROM intel_cves c
 LEFT JOIN intel_events original ON original.cve=c.id AND original.kind='new'
 LEFT JOIN intel_events latest ON latest.id=(SELECT MAX(id) FROM intel_events WHERE cve=c.id)
 LEFT JOIN intel_user_state u ON u.cve=c.id AND u.org=? AND u.account=?
 LEFT JOIN intel_preferences p ON p.org=? AND p.account=? `
	args := []any{a.Org, a.User, a.Org, a.User}
	visible := "(c.state='PUBLISHED' OR original.id IS NOT NULL)"
	if s.local && f.ID == "" && f.Digest == "" {
		start := localDay(time.Now())
		if f.Yesterday {
			start -= 86400
		}
		page.Day = time.Unix(start+6*3600, 0).UTC().Format(time.DateOnly)
		visible += fmt.Sprintf(" AND c.published>=%d AND c.published<%d", start, start+86400)
	}
	unread := `(original.occurred>=COALESCE(p.active_from,?) AND latest.id>COALESCE(u.read_id,0))`
	// Count the full visible catalog before filtering or paging. Only the dashboard
	// needs a severity breakdown, so keep the lightweight bell query separate.
	switch {
	case a.User == "":
		unread = "(1=0)"
	case (page.Day != "" || f.Summary) && f.ID == "" && f.Digest == "":
		var counts []struct {
			Severity      string
			Total, Unread int
		}
		query := "SELECT c.severity, COUNT(*) AS total, COUNT(*) FILTER (WHERE " + unread + ") AS unread" + base + "WHERE " + visible + " GROUP BY c.severity"
		if err := s.DB.NewRaw(query, append([]any{a.Since}, args...)...).Scan(ctx, &counts); err != nil {
			return page, err
		}
		page.Counts = map[string]int{"all": 0}
		for _, row := range counts {
			page.Counts[row.Severity] = row.Total
			page.Counts["all"] += row.Total
			page.Unread += row.Unread
		}
	default:
		if err := s.DB.NewRaw("SELECT COUNT(*)"+base+"WHERE "+visible+" AND "+unread, append(args, a.Since)...).Scan(ctx, &page.Unread); err != nil {
			return page, err
		}
	}
	where := []string{visible}
	if f.Digest != "" {
		var found int
		err := s.DB.NewRaw("SELECT 1 FROM intel_deliveries WHERE delivery_key=? AND org=? AND account=?", f.Digest, a.Org, a.User).Scan(ctx, &found)
		if err != nil {
			return page, err
		}
		where = append(where, `EXISTS(SELECT 1 FROM intel_digest_items i JOIN intel_events e ON i.event_id=e.id WHERE i.org=? AND i.account=? AND i.delivery_key=? AND e.cve=c.id)`)
		args = append(args, a.Org, a.User, f.Digest)
	}
	if f.ID != "" {
		if !ValidID(f.ID) {
			return page, ErrFilter
		}
		where = append(where, "c.id=?")
		args = append(args, f.ID)
	}
	if f.Severity != "" {
		switch f.Severity {
		case "Critical", "High", "Medium", "Low", "unknown":
		default:
			return page, ErrFilter
		}
		where = append(where, "c.severity=?")
		args = append(args, f.Severity)
	}
	if f.Status != "" {
		if f.Status != "PUBLISHED" && f.Status != "REJECTED" {
			return page, ErrFilter
		}
		where = append(where, "c.state=?")
		args = append(args, f.Status)
	}
	if f.Unread != "" {
		if f.Unread != "true" && f.Unread != "false" || a.User == "" {
			return page, ErrFilter
		}
		where = append(where, "COALESCE("+unread+",FALSE)=?")
		args = append(args, a.Since, f.Unread == "true")
	}
	if f.Cursor != "" {
		b, err := base64.RawURLEncoding.DecodeString(f.Cursor)
		v, id, ok := strings.Cut(string(b), ":")
		at, e := strconv.ParseInt(v, 10, 64)
		if err != nil || e != nil || !ok || !ValidID(id) || at < 0 {
			return page, ErrFilter
		}
		where = append(where, "(c.published<? OR (c.published=? AND c.id<?))")
		args = append(args, at, at, id)
	}
	if a.User != "" {
		args = append([]any{a.Since, a.Since}, args...)
	}
	event := "NULL"
	if a.User != "" {
		event = "CASE WHEN original.occurred>=COALESCE(p.active_from,?) THEN latest.id END"
	}
	var rows []struct {
		Data    string
		EventID *int64
		Unread  bool
	}
	err := s.DB.NewRaw("SELECT c.data,"+event+" AS event_id,COALESCE("+unread+",FALSE) AS unread"+base+"WHERE "+strings.Join(where, " AND ")+" ORDER BY c.published DESC,c.id DESC LIMIT ?", append(args, f.Limit+1)...).Scan(ctx, &rows)
	if err != nil {
		return page, err
	}
	for _, row := range rows {
		if len(page.Items) == f.Limit {
			last := page.Items[len(page.Items)-1]
			cursor := base64.RawURLEncoding.EncodeToString([]byte(fmt.Sprintf("%d:%s", last.Published, last.ID)))
			page.Next = &cursor
			break
		}
		var r Record
		if err := json.Unmarshal([]byte(row.Data), &r); err != nil {
			return page, err
		}
		item := Alert{ID: r.ID, Published: r.Published, State: r.State, Summary: r.Summary, Severity: r.Severity, Unread: row.Unread, Pending: r.Pending}
		if row.EventID != nil && a.User != "" {
			v := strconv.FormatInt(*row.EventID, 10)
			item.EventID = &v
		}
		page.Items = append(page.Items, item)
	}
	return page, nil
}
