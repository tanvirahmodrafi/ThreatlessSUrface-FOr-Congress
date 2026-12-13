package intelligence

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/mail"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"github.com/uptrace/bun"
)

type Mailer struct {
	S                           *Service
	From, Origin, Key, Audience string
	Signing                     []byte
}

func (s *Service) EnableMail() (*Mailer, error) {
	if os.Getenv("TANGO_INTEL_MAIL_ENABLED") != "true" {
		return nil, nil
	}
	m := &Mailer{S: s, From: os.Getenv("TANGO_INTEL_MAIL_FROM"), Origin: strings.TrimRight(os.Getenv("TANGO_INTEL_FRONTEND"), "/"), Key: os.Getenv("TANGO_INTEL_RESEND_KEY"), Audience: os.Getenv("TANGO_INTEL_MAIL_USERS")}
	u, err := url.Parse(m.Origin)
	if err != nil || !safeURL(m.Origin) || u.Path != "" || u.RawQuery != "" || u.Fragment != "" {
		return nil, errors.New("configure a trusted HTTPS frontend origin")
	}
	m.Signing, err = base64.StdEncoding.DecodeString(strings.TrimPrefix(os.Getenv("TANGO_INTEL_WEBHOOK_SECRET"), "whsec_"))
	if err != nil || len(m.Signing) < 16 || m.Key == "" || m.Audience == "" {
		return nil, errors.New("mail requires API key, webhook secret and explicit pilot user UUIDs or all")
	}
	if m.Audience != "all" {
		for _, id := range strings.Split(m.Audience, ",") {
			if _, err := uuid.Parse(strings.TrimSpace(id)); err != nil {
				return nil, errors.New("invalid mail pilot UUID")
			}
		}
	}
	if _, err = mail.ParseAddress(m.From); err != nil {
		return nil, errors.New("invalid sender")
	}
	s.Mail = m.Tick
	return m, nil
}

type recipient struct {
	Org, Account, Email string
	CreatedAt           time.Time
	EmailFrom           int64
}

func (m *Mailer) allowed(u recipient) bool {
	parsed, err := mail.ParseAddress(u.Email)
	if err != nil || parsed.Address != u.Email || u.Org == "" || u.Account == "" {
		return false
	}
	if m.Audience == "all" {
		return true
	}
	for _, id := range strings.Split(m.Audience, ",") {
		if strings.TrimSpace(id) == u.Account {
			return true
		}
	}
	return false
}

const recipients = `SELECT u.org_uuid AS org,u.uuid AS account,u.email,u.created_at,COALESCE(p.email_from,0) AS email_from
 FROM users u JOIN orgs o ON o.uuid=u.org_uuid
 LEFT JOIN intel_preferences p ON p.org=u.org_uuid AND p.account=u.uuid
 WHERE u.status='active' AND COALESCE(p.email_on,1)=1 AND COALESCE(p.suppressed,0)=0`

func (m *Mailer) Tick(ctx context.Context) error {
	now := time.Now().Unix()
	db := m.S.DB
	cp, err := m.S.checkpoint(ctx, "mail:"+digest([]byte(m.Audience)), now)
	if err != nil {
		return err
	}
	hour := now - now%3600
	if hour > cp.Activated {
		key := fmt.Sprintf("digest:%s:%d", digest([]byte(m.Audience)), hour)
		if err := enqueue(ctx, db, "digest", key, strconv.FormatInt(hour, 10), now); err != nil {
			return err
		}
	}
	jobs, err := claim(ctx, db, "digest", now, 1)
	if err != nil {
		return err
	}
	for _, j := range jobs {
		cutoff, e := strconv.ParseInt(j.Payload, 10, 64)
		if e != nil {
			return errInvalid
		}
		var users []recipient
		if err := db.NewRaw(recipients).Scan(ctx, &users); err != nil {
			return err
		}
		for _, u := range users {
			if m.allowed(u) {
				if err := m.reserve(ctx, u, max(cp.Activated, u.CreatedAt.Unix(), u.EmailFrom), cutoff); err != nil {
					return err
				}
			}
		}
		if err := finish(ctx, db, j, nil); err != nil {
			return err
		}
	}
	// Claim just before sending. One slow request must not consume other jobs' leases.
	for range 30 {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		batch, err := claim(ctx, db, "email", time.Now().Unix(), 1)
		if err != nil {
			return err
		}
		if len(batch) == 0 {
			return nil
		}
		j := batch[0]
		cause := m.dispatch(ctx, j)
		if err := finish(ctx, db, j, cause); err != nil {
			return err
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(550 * time.Millisecond):
		}
	}
	return nil
}

func (m *Mailer) reserve(ctx context.Context, u recipient, since, cutoff int64) error {
	if cutoff <= since {
		return nil
	}
	return m.S.DB.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error {
		key := uuid.NewString()
		hash := digest([]byte(u.Email))
		var events []int64
		err := tx.NewRaw(`SELECT e.id FROM intel_events e JOIN intel_cves c ON c.id=e.cve
 WHERE e.occurred>=? AND e.occurred<? AND NOT EXISTS
 (SELECT 1 FROM intel_digest_items i WHERE i.org=? AND i.account=? AND i.event_id=e.id)
 AND (e.kind='new' AND c.state='PUBLISHED' OR
 ((e.kind='fix' AND c.state='PUBLISHED' OR e.kind='withdrawn' AND c.state='REJECTED') AND EXISTS
 (SELECT 1 FROM intel_digest_items i JOIN intel_events orig ON orig.id=i.event_id
 JOIN intel_deliveries d ON d.delivery_key=i.delivery_key
 WHERE i.org=? AND i.account=? AND orig.cve=e.cve AND orig.kind='new' AND d.status='sent' AND d.address_hash=?)))
 ORDER BY e.id`, since, cutoff, u.Org, u.Account, u.Org, u.Account, hash).Scan(ctx, &events)
		if err != nil || len(events) == 0 {
			return err
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO intel_deliveries(delivery_key,org,account,cutoff,address_hash,status) VALUES(?,?,?,?,?,'pending') ON CONFLICT DO NOTHING`, key, u.Org, u.Account, cutoff, hash)
		if err != nil {
			return err
		}
		if n, e := res.RowsAffected(); e != nil || n == 0 {
			return e
		}
		for _, id := range events {
			if _, err = tx.ExecContext(ctx, "INSERT INTO intel_digest_items(org,account,event_id,delivery_key) VALUES(?,?,?,?)", u.Org, u.Account, id, key); err != nil {
				return err
			}
		}
		return enqueue(ctx, tx, "email", "email:"+key, key, time.Now().Unix())
	})
}

type delivery struct {
	Key         string `bun:"delivery_key"`
	Org         string
	Account     string
	Status      string
	AddressHash string
	FrozenBody  string
	Cutoff      int64
}

func (m *Mailer) render(ctx context.Context, d delivery, key string) (string, error) {
	var items []struct{ ID, Severity, Data, Kind string }
	err := m.S.DB.NewRaw(`SELECT c.id,c.severity,c.data,
 CASE WHEN e.kind='fix' AND EXISTS(
 SELECT 1 FROM intel_digest_items x JOIN intel_events n ON n.id=x.event_id
 WHERE x.delivery_key=i.delivery_key AND n.cve=e.cve AND n.kind='new') THEN 'new' ELSE e.kind END AS kind
 FROM intel_cves c JOIN intel_events e ON c.id=e.cve
 JOIN intel_digest_items i ON i.event_id=e.id WHERE i.delivery_key=? AND i.org=? AND i.account=?
 AND ((e.kind='withdrawn' AND c.state='REJECTED') OR (e.kind<>'withdrawn' AND c.state='PUBLISHED'))
 ORDER BY e.id DESC`, key, d.Org, d.Account).Scan(ctx, &items)
	if err != nil {
		return "", err
	}
	var text, rich strings.Builder
	seen := map[string]bool{}
	for _, item := range items {
		if seen[item.ID] {
			continue
		}
		seen[item.ID] = true
		if len(seen) > 10 {
			continue
		}
		var r Record
		if err := json.Unmarshal([]byte(item.Data), &r); err != nil {
			return "", err
		}
		line := fmt.Sprintf("%s · %s · %s — %s", item.ID, item.Severity, item.Kind, clean(r.Summary, 220))
		if len(r.Remediation) > 0 && r.State == "PUBLISHED" {
			line += " · " + clean(r.Remediation[0], 140)
		}
		source := "https://www.cve.org/CVERecord?id=" + item.ID
		fmt.Fprintf(&text, "%s\n%s\n\n", line, source)
		fmt.Fprintf(&rich, `<p>%s<br><a href="%s">CVE record</a></p>`, html.EscapeString(line), html.EscapeString(source))
	}
	if len(seen) == 0 {
		return "", nil
	}
	link := m.Origin + "/alerts/digests/" + key
	fmt.Fprintf(&text, "All %d advisories: %s\nEmail preferences: %s/alerts", len(seen), link, m.Origin)
	fmt.Fprintf(&rich, `<p><a href="%s">View all %d advisories</a> · <a href="%s/alerts">Email preferences</a></p>`, html.EscapeString(link), len(seen), html.EscapeString(m.Origin))
	b, err := json.Marshal(map[string]string{"from": m.From, "subject": fmt.Sprintf("Threatless Surface · %d vulnerability alerts", len(seen)), "text": text.String(), "html": rich.String()})
	return string(b), err
}
func (m *Mailer) dispatch(ctx context.Context, j Job) error {
	db := m.S.DB
	var d delivery
	if err := db.NewRaw("SELECT org,account,status,address_hash,frozen_body,cutoff FROM intel_deliveries WHERE delivery_key=?", j.Payload).Scan(ctx, &d); err != nil {
		return err
	}
	if d.Status != "pending" && d.Status != "submitting" && d.Status != "retryable" {
		return nil
	}
	state := func(status, providerID string) error {
		_, err := db.ExecContext(ctx, "UPDATE intel_deliveries SET status=?,provider_id=? WHERE delivery_key=? AND status IN ('pending','submitting','retryable')", status, providerID, j.Payload)
		return err
	}
	if time.Now().Unix()-d.Cutoff >= 23*3600 {
		return state("held", "")
	}
	var u recipient
	err := db.NewRaw(recipients+" AND u.uuid=? AND u.org_uuid=?", d.Account, d.Org).Scan(ctx, &u)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if !m.allowed(u) || digest([]byte(u.Email)) != d.AddressHash || u.EmailFrom >= d.Cutoff {
		return state("cancelled", "")
	}
	if d.Status == "submitting" {
		return state("held", "")
	}
	if d.Status == "retryable" {
		// A frozen retry must never announce a subsequently withdrawn advisory.
		var changed int
		err := db.NewRaw(`SELECT COUNT(*) FROM intel_digest_items i JOIN intel_events e ON e.id=i.event_id
 JOIN intel_cves c ON c.id=e.cve WHERE i.delivery_key=? AND e.kind<>'withdrawn' AND c.state='REJECTED'`, j.Payload).Scan(ctx, &changed)
		if err != nil {
			return err
		}
		if changed > 0 {
			return state("cancelled", "")
		}
	}
	if d.Status == "pending" {
		// A fix already visible in a new-advisory preview belongs to that same
		// digest. Reserve its event too so it cannot be mailed again next hour.
		_, err = db.ExecContext(ctx, `INSERT INTO intel_digest_items(org,account,event_id,delivery_key)
 SELECT i.org,i.account,f.id,i.delivery_key FROM intel_digest_items i
 JOIN intel_events n ON n.id=i.event_id AND n.kind='new'
 JOIN intel_events f ON f.cve=n.cve AND f.kind='fix'
 JOIN intel_deliveries d ON d.delivery_key=i.delivery_key
 WHERE i.delivery_key=? AND d.status='pending'
 ON CONFLICT DO NOTHING`, j.Payload)
		if err != nil {
			return err
		}
		d.FrozenBody, err = m.render(ctx, d, j.Payload)
		if err != nil {
			return err
		}
		if d.FrozenBody == "" {
			return state("cancelled", "")
		}
	}
	var payload map[string]any
	if err = json.Unmarshal([]byte(d.FrozenBody), &payload); err != nil {
		return err
	}
	payload["to"] = u.Email
	payload["tags"] = []map[string]string{{"name": "intel_delivery", "value": j.Payload}}
	b, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	res, err := db.ExecContext(ctx, `UPDATE intel_deliveries SET frozen_body=?,status='submitting',attempts=attempts+1 WHERE delivery_key=? AND status=?
 AND EXISTS(SELECT 1 FROM intel_jobs WHERE job_key=? AND fence=? AND lease_until>? AND status='ready')`, d.FrozenBody, j.Payload, d.Status, j.Key, j.Fence, time.Now().Unix())
	if err != nil {
		return err
	}
	if n, e := res.RowsAffected(); e != nil || n != 1 {
		return errLease
	}
	req, err := http.NewRequestWithContext(ctx, "POST", "https://api.resend.com/emails", bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+m.Key)
	req.Header.Set("Idempotency-Key", j.Payload)
	req.Header.Set("Content-Type", "application/json")
	resp, err := m.S.Client.Do(req)
	if err != nil {
		return state("held", "")
	}
	defer closeResponse(resp.Body)
	if resp.StatusCode == 429 {
		if err := state("retryable", ""); err != nil {
			return err
		}
		return deferred{time.Now().Unix() + 60}
	}
	if resp.StatusCode >= 500 || resp.StatusCode == 409 {
		return state("held", "")
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return state("failed", "")
	}
	var ack struct{ ID string }
	if json.NewDecoder(io.LimitReader(resp.Body, 16384)).Decode(&ack) != nil || ack.ID == "" {
		return state("held", "")
	}
	return state("sent", ack.ID)
}

func (m *Mailer) Webhook(c *fiber.Ctx) error {
	id, stamp := c.Get("svix-id"), c.Get("svix-timestamp")
	at, e := strconv.ParseInt(stamp, 10, 64)
	now := time.Now().Unix()
	if e != nil || id == "" || at < now-300 || at > now+300 || len(c.Body()) > 65536 {
		return fiber.ErrUnauthorized
	}
	mac := hmac.New(sha256.New, m.Signing)
	mac.Write([]byte(id + "." + stamp + "."))
	mac.Write(c.Body())
	valid := false
	for _, v := range strings.Fields(c.Get("svix-signature")) {
		if !strings.HasPrefix(v, "v1,") {
			continue
		}
		b, e := base64.StdEncoding.DecodeString(v[3:])
		if e == nil && hmac.Equal(b, mac.Sum(nil)) {
			valid = true
			break
		}
	}
	if !valid {
		return fiber.ErrUnauthorized
	}
	var event struct {
		Type string
		Data struct {
			ID     string            `json:"email_id"`
			Tags   map[string]string `json:"tags"`
			Bounce struct {
				Type string `json:"type"`
			} `json:"bounce"`
		}
	}
	if json.Unmarshal(c.Body(), &event) != nil || event.Data.ID == "" {
		return fiber.ErrBadRequest
	}
	if event.Type != "email.sent" && event.Type != "email.delivered" && event.Type != "email.bounced" && event.Type != "email.complained" && event.Type != "email.failed" && event.Type != "email.delivery_delayed" {
		return c.SendStatus(204)
	}
	deliveryKey := event.Data.Tags["intel_delivery"]
	ctx := c.UserContext()
	err := m.S.DB.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error {
		res, err := tx.ExecContext(ctx, `INSERT INTO intel_jobs(job_key,stage,payload,due,status) VALUES(?,'receipt','',?,'done') ON CONFLICT DO NOTHING`, "receipt:"+id, now)
		if err != nil {
			return err
		}
		if n, e := res.RowsAffected(); e != nil || n == 0 {
			return e
		}
		var d delivery
		lookup := "SELECT delivery_key,org,account,address_hash FROM intel_deliveries WHERE provider_id=?"
		value := event.Data.ID
		if deliveryKey != "" {
			lookup = "SELECT delivery_key,org,account,address_hash FROM intel_deliveries WHERE delivery_key=?"
			value = deliveryKey
		}
		if err := tx.NewRaw(lookup, value).Scan(ctx, &d); err != nil {
			return fmt.Errorf("lookup %q: %w", value, err)
		}
		if event.Type == "email.sent" || event.Type == "email.delivered" {
			_, err = tx.ExecContext(ctx, `UPDATE intel_deliveries SET status='sent',provider_id=? WHERE delivery_key=? AND status IN ('held','submitting','retryable')`, event.Data.ID, d.Key)
			return err
		}
		if event.Type == "email.failed" {
			_, err = tx.ExecContext(ctx, `UPDATE intel_deliveries SET status='failed' WHERE delivery_key=? AND status IN ('held','submitting','retryable')`, d.Key)
			return err
		}
		if event.Type == "email.delivery_delayed" {
			return nil
		}
		if event.Type == "email.bounced" && event.Data.Bounce.Type != "Permanent" {
			return nil
		}
		var owner recipient
		if err := tx.NewRaw("SELECT email,created_at FROM users WHERE uuid=? AND org_uuid=?", d.Account, d.Org).Scan(ctx, &owner); err != nil {
			return err
		}
		if digest([]byte(owner.Email)) != d.AddressHash {
			return nil
		}
		_, err = tx.ExecContext(ctx, `UPDATE intel_deliveries SET status=? WHERE delivery_key=? AND status IN ('sent','held','submitting')`, event.Type, d.Key)
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO intel_preferences(org,account,active_from,email_from,suppressed) VALUES(?,?,?,?,1) ON CONFLICT(org,account) DO UPDATE SET suppressed=1`, d.Org, d.Account, owner.CreatedAt.Unix(), now)
		return err
	})
	if err != nil {
		return fiber.ErrServiceUnavailable
	}
	return c.SendStatus(204)
}
