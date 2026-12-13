package intelligence

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
	"github.com/uptrace/bun"
)

// An error closing a response after the provider acknowledged the message
// must not cause the next worker attempt to send the same digest again.
type receiptBody struct {
	io.Reader
	closed bool
}

func (b *receiptBody) Close() error {
	b.closed = true
	return io.ErrUnexpectedEOF
}

func TestMailReservationAndRetry(t *testing.T) {
	ctx := context.Background()
	db := testDB(t)
	s := NewService(db)
	for _, q := range []string{
		"CREATE TABLE users (org_uuid TEXT,uuid TEXT,email TEXT,created_at TIMESTAMP,status TEXT)",
		"CREATE TABLE orgs (uuid TEXT)",
		"INSERT INTO orgs VALUES('org')",
		"INSERT INTO users VALUES('org','u','recipient@example.invalid',CURRENT_TIMESTAMP,'active')",
	} {
		_, err := db.Exec(q)
		require.NoError(t, err)
	}
	now := time.Now().Unix()
	for i := range 25 {
		id := fmt.Sprintf("CVE-2099-%04d", 1000+i)
		data := fixture(id, stamp(now-20), stamp(now-20), "PUBLISHED")
		r, err := parseRecord(id, data)
		require.NoError(t, err)
		require.NoError(t, db.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error { return publish(ctx, tx, r, data, now-100) }))
	}
	m := &Mailer{S: s, Audience: "all", From: "alerts@example.invalid", Origin: "https://example.invalid"}
	user := recipient{Org: "org", Account: "u", Email: "recipient@example.invalid"}
	_, err := db.Exec("INSERT INTO intel_events(cve,kind,product,occurred) VALUES('CVE-2099-1000','fix','Widget',?)", now)
	require.NoError(t, err)
	for range 2 {
		require.NoError(t, m.reserve(ctx, user, now-100, now+10))
	}
	jobs, err := claim(ctx, db, "email", now+10, 10)
	require.NoError(t, err)
	require.Len(t, jobs, 1)
	job := jobs[0]
	_, err = uuid.Parse(job.Payload)
	require.NoError(t, err)
	attachError := func(org, account string) string {
		t.Helper()
		_, err := db.Exec("INSERT INTO intel_digest_items(org,account,event_id,delivery_key) VALUES(?,?,1,?)", org, account, job.Payload)
		require.Error(t, err)
		return strings.ToLower(err.Error())
	}
	// Reservation already inserted the valid owner. Reject both mismatches and the duplicate.
	require.Contains(t, attachError("other", "u"), "foreign key")
	require.Contains(t, attachError("org", "other"), "foreign key")
	require.Contains(t, attachError("org", "u"), "unique")
	attempts := 0
	receipt := &receiptBody{Reader: strings.NewReader(`{"id":"receipt"}`)}
	var frozen string
	s.Client.Transport = testTransport(func(req *http.Request) (*http.Response, error) {
		attempts++
		require.Equal(t, job.Payload, req.Header.Get("Idempotency-Key"))
		data, e := io.ReadAll(req.Body)
		require.NoError(t, e)
		var msg struct {
			To, Text, Subject string
		}
		require.NoError(t, json.Unmarshal(data, &msg))
		require.Equal(t, user.Email, msg.To)
		require.Equal(t, 10, strings.Count(msg.Text, "https://www.cve.org"))
		require.Contains(t, msg.Subject, "25")
		if attempts == 1 {
			frozen = string(data)
			return &http.Response{StatusCode: 429, Body: io.NopCloser(strings.NewReader(`{"error":"rate limited"}`))}, nil
		}
		require.Equal(t, frozen, string(data))
		return &http.Response{StatusCode: 200, Body: receipt}, nil
	})
	var deferredErr deferred
	require.ErrorAs(t, m.dispatch(ctx, job), &deferredErr)
	require.NoError(t, m.dispatch(ctx, job))
	require.True(t, receipt.closed)
	require.NoError(t, m.dispatch(ctx, job))
	require.Equal(t, 2, attempts)
	require.NoError(t, m.reserve(ctx, user, now-100, now+3610))
	var num int
	require.NoError(t, db.NewRaw("SELECT COUNT(*) FROM intel_deliveries").Scan(ctx, &num))
	require.Equal(t, 1, num, "an already-previewed fix must not queue a second digest")
	testReceipt(t, m)
	p, err := s.Alerts(ctx, Account{"org", "u", 0}, Filter{Digest: job.Payload, Limit: 50})
	require.NoError(t, err)
	require.Len(t, p.Items, 25)
	_, err = s.Alerts(ctx, Account{"org", "wrong", 0}, Filter{Digest: job.Payload, Limit: 50})
	require.Error(t, err)
}

func TestUncertainMailIsHeldAndReconciledBySignedTag(t *testing.T) {
	ctx := context.Background()
	db := testDB(t)
	s := NewService(db)
	for _, q := range []string{
		"CREATE TABLE users (org_uuid TEXT,uuid TEXT,email TEXT,created_at TIMESTAMP,status TEXT)",
		"CREATE TABLE orgs (uuid TEXT)",
		"INSERT INTO orgs VALUES('org')",
		"INSERT INTO users VALUES('org','u','recipient@example.invalid',CURRENT_TIMESTAMP,'active')",
		"INSERT INTO users VALUES('org','u2','other@example.invalid',CURRENT_TIMESTAMP,'active')",
	} {
		_, err := db.Exec(q)
		require.NoError(t, err)
	}
	now := time.Now().Unix()
	id := "CVE-2099-7001"
	data := fixture(id, stamp(now-20), stamp(now-20), "PUBLISHED")
	r, err := parseRecord(id, data)
	require.NoError(t, err)
	require.NoError(t, db.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error { return publish(ctx, tx, r, data, now-100) }))
	m := &Mailer{S: s, Audience: "all", From: "alerts@example.invalid", Origin: "https://example.invalid", Signing: []byte("synthetic signing key")}
	require.NoError(t, m.reserve(ctx, recipient{Org: "org", Account: "u", Email: "recipient@example.invalid"}, now-100, now+10))
	require.NoError(t, m.reserve(ctx, recipient{Org: "org", Account: "u2", Email: "other@example.invalid"}, now-100, now+10))
	jobs, err := claim(ctx, db, "email", now+10, 2)
	require.NoError(t, err)
	require.Len(t, jobs, 2)
	var job, failedJob Job
	for _, candidate := range jobs {
		var account string
		require.NoError(t, db.NewRaw("SELECT account FROM intel_deliveries WHERE delivery_key=?", candidate.Payload).Scan(ctx, &account))
		if account == "u" {
			job = candidate
		} else {
			failedJob = candidate
		}
	}
	s.Client.Transport = testTransport(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 400, Body: io.NopCloser(strings.NewReader(`{"error":"invalid request"}`))}, nil
	})
	require.NoError(t, m.dispatch(ctx, failedJob))
	var failedState string
	require.NoError(t, db.NewRaw("SELECT status FROM intel_deliveries WHERE delivery_key=?", failedJob.Payload).Scan(ctx, &failedState))
	require.Equal(t, "failed", failedState)
	s.Client.Transport = testTransport(func(req *http.Request) (*http.Response, error) {
		var msg struct {
			Tags []struct{ Name, Value string }
		}
		require.NoError(t, json.NewDecoder(req.Body).Decode(&msg))
		require.Equal(t, []struct{ Name, Value string }{{Name: "intel_delivery", Value: job.Payload}}, msg.Tags)
		return nil, context.DeadlineExceeded
	})
	require.NoError(t, m.dispatch(ctx, job))
	var state string
	require.NoError(t, db.NewRaw("SELECT status FROM intel_deliveries WHERE delivery_key=?", job.Payload).Scan(ctx, &state))
	require.Equal(t, "held", state)
	_, err = db.Exec("UPDATE intel_deliveries SET status='submitting' WHERE delivery_key=?", job.Payload)
	require.NoError(t, err)
	s.Client.Transport = testTransport(func(*http.Request) (*http.Response, error) {
		t.Fatal("recovered uncertain submissions must wait for a receipt")
		return nil, nil
	})
	require.NoError(t, m.dispatch(ctx, job))
	require.NoError(t, db.NewRaw("SELECT status FROM intel_deliveries WHERE delivery_key=?", job.Payload).Scan(ctx, &state))
	require.Equal(t, "held", state)

	event := fmt.Sprintf(`{"type":"email.sent","data":{"email_id":"receipt","tags":{"intel_delivery":%q}}}`, job.Payload)
	postSignedMailEvent(t, m, "callback-sent", event)
	var providerID string
	require.NoError(t, db.NewRaw("SELECT status FROM intel_deliveries WHERE delivery_key=?", job.Payload).Scan(ctx, &state))
	require.Equal(t, "sent", state)
	require.NoError(t, db.NewRaw("SELECT provider_id FROM intel_deliveries WHERE delivery_key=?", job.Payload).Scan(ctx, &providerID))
	require.Equal(t, "receipt", providerID)
	postSignedMailEvent(t, m, "callback-transient", fmt.Sprintf(`{"type":"email.bounced","data":{"email_id":"receipt","bounce":{"type":"Transient"},"tags":{"intel_delivery":%q}}}`, job.Payload))
	var suppressed int
	require.NoError(t, db.NewRaw("SELECT COALESCE(MAX(suppressed),0) FROM intel_preferences WHERE org='org' AND account='u'").Scan(ctx, &suppressed))
	require.Zero(t, suppressed)
	postSignedMailEvent(t, m, "callback-permanent", fmt.Sprintf(`{"type":"email.bounced","data":{"email_id":"receipt","bounce":{"type":"Permanent"},"tags":{"intel_delivery":%q}}}`, job.Payload))
	require.NoError(t, db.NewRaw("SELECT suppressed FROM intel_preferences WHERE org='org' AND account='u'").Scan(ctx, &suppressed))
	require.Equal(t, 1, suppressed)
}

func postSignedMailEvent(t *testing.T, m *Mailer, id, body string) {
	t.Helper()
	at := strconv.FormatInt(time.Now().Unix(), 10)
	mac := hmac.New(sha256.New, m.Signing)
	mac.Write([]byte(id + "." + at + "." + body))
	app := fiber.New()
	app.Post("/receipt", m.Webhook)
	req := httptest.NewRequest("POST", "/receipt", strings.NewReader(body))
	req.Header.Set("svix-id", id)
	req.Header.Set("svix-timestamp", at)
	req.Header.Set("svix-signature", "v1,"+base64.StdEncoding.EncodeToString(mac.Sum(nil)))
	resp, err := app.Test(req)
	require.NoError(t, err)
	require.NoError(t, resp.Body.Close())
	require.Equal(t, 204, resp.StatusCode)
}
