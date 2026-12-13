// Package intelligence stores public advisories separately from scan findings.
package intelligence

import (
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
	"time"

	"github.com/uptrace/bun"
	"github.com/uptrace/bun/dialect"
)

func Migrate(ctx context.Context, db *bun.DB) error {
	serial := "INTEGER PRIMARY KEY"
	if db.Dialect().Name() == dialect.PG {
		serial = "BIGSERIAL PRIMARY KEY"
	}
	statements := []string{
		`CREATE TABLE IF NOT EXISTS intel_jobs (
 job_key TEXT PRIMARY KEY,stage TEXT NOT NULL,payload TEXT NOT NULL,due BIGINT NOT NULL,
 lease_until BIGINT NOT NULL DEFAULT 0,fence BIGINT NOT NULL DEFAULT 0,attempts INTEGER NOT NULL DEFAULT 0,
 status TEXT NOT NULL DEFAULT 'ready',error_class TEXT NOT NULL DEFAULT '')`,
		`CREATE INDEX IF NOT EXISTS intel_due ON intel_jobs(stage,status,due,lease_until)`,
		`CREATE TABLE IF NOT EXISTS intel_checkpoints (
 source TEXT PRIMARY KEY, watermark TEXT NOT NULL DEFAULT '',etag TEXT NOT NULL DEFAULT '',
 activated BIGINT NOT NULL,generation BIGINT NOT NULL DEFAULT 0)`,
		`CREATE TABLE IF NOT EXISTS intel_seen (cve TEXT PRIMARY KEY,available BIGINT NOT NULL)`,
		`CREATE TABLE IF NOT EXISTS intel_cves (
 id TEXT PRIMARY KEY,state TEXT NOT NULL,published BIGINT NOT NULL,updated BIGINT NOT NULL,
 version BIGINT NOT NULL,summary TEXT NOT NULL,severity TEXT NOT NULL,live INTEGER NOT NULL,
 data TEXT NOT NULL DEFAULT '{}',projected BIGINT NOT NULL DEFAULT 0)`,
		`CREATE INDEX IF NOT EXISTS intel_publication ON intel_cves(published,id)`,
		`CREATE TABLE IF NOT EXISTS intel_revisions (
 cve TEXT NOT NULL REFERENCES intel_cves(id),source TEXT NOT NULL,source_version TEXT NOT NULL,
 hash TEXT NOT NULL,observed BIGINT NOT NULL,payload TEXT NOT NULL,aggregate_version BIGINT NOT NULL,
 PRIMARY KEY(cve,source,source_version,hash),UNIQUE(cve,aggregate_version))`,
		fmt.Sprintf(`CREATE TABLE IF NOT EXISTS intel_events (
 id %s,cve TEXT NOT NULL REFERENCES intel_cves(id),kind TEXT NOT NULL,product TEXT NOT NULL DEFAULT '',
 occurred BIGINT NOT NULL,UNIQUE(cve,kind,product))`, serial),
		`CREATE INDEX IF NOT EXISTS intel_history ON intel_events(cve,id)`,
		`CREATE INDEX IF NOT EXISTS intel_time ON intel_events(occurred,id)`,
		`CREATE TABLE IF NOT EXISTS intel_user_state (
 org TEXT NOT NULL,account TEXT NOT NULL,cve TEXT NOT NULL,read_id BIGINT NOT NULL,
 PRIMARY KEY(org,account,cve))`,
		`CREATE TABLE IF NOT EXISTS intel_preferences (
 org TEXT NOT NULL,account TEXT NOT NULL,active_from BIGINT NOT NULL,email_from BIGINT NOT NULL,
 email_on INTEGER NOT NULL DEFAULT 1,suppressed INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(org,account))`,
		`CREATE TABLE IF NOT EXISTS intel_deliveries (
 delivery_key TEXT PRIMARY KEY,org TEXT NOT NULL,account TEXT NOT NULL,cutoff BIGINT NOT NULL,
 address_hash TEXT NOT NULL,status TEXT NOT NULL,provider_id TEXT NOT NULL DEFAULT '',attempts INTEGER NOT NULL DEFAULT 0,
 frozen_body TEXT NOT NULL DEFAULT '',UNIQUE(org,account,cutoff),UNIQUE(org,account,delivery_key))`,
		`CREATE TABLE IF NOT EXISTS intel_digest_items (
 org TEXT NOT NULL,account TEXT NOT NULL,event_id BIGINT NOT NULL REFERENCES intel_events(id),
 delivery_key TEXT NOT NULL,FOREIGN KEY(org,account,delivery_key) REFERENCES intel_deliveries(org,account,delivery_key),
 PRIMARY KEY(org,account,event_id))`,
		`CREATE INDEX IF NOT EXISTS intel_delivery_items ON intel_digest_items(delivery_key)`,
	}
	for _, q := range statements {
		if _, err := db.ExecContext(ctx, q); err != nil {
			return fmt.Errorf("intelligence migration: %w", err)
		}
	}
	return nil
}

type Job struct {
	Key      string `bun:"job_key"`
	Payload  string
	Fence    int64
	Attempts int
}

var errLease = errors.New("job lease expired")
var errInvalid = errors.New("invalid upstream record")

type deferred struct{ until int64 }

func (deferred) Error() string { return "provider deferred" }

const insertJob = `INSERT INTO intel_jobs(job_key,stage,payload,due) VALUES(?,?,?,?) ON CONFLICT(job_key) DO NOTHING`

func enqueue(ctx context.Context, db bun.IDB, stage, key, payload string, due int64) error {
	_, err := db.ExecContext(ctx, insertJob, key, stage, payload, due)
	return err
}

// Competing processes may select the same keys. Only accept rows updated under the lease predicate.
func claim(ctx context.Context, db *bun.DB, stage string, now int64, n int) ([]Job, error) {
	var jobs []Job
	err := db.NewRaw(`UPDATE intel_jobs SET fence=fence+1, attempts=attempts+1, lease_until=?
 WHERE job_key IN (SELECT job_key FROM intel_jobs WHERE stage=? AND status='ready' AND due<=? AND lease_until<=?
 ORDER BY due,job_key LIMIT ?) AND lease_until<=? AND status='ready' AND due<=?
 RETURNING job_key,payload,fence,attempts`, now+60, stage, now, now, n, now, now).Scan(ctx, &jobs)
	return jobs, err
}

func finish(ctx context.Context, db bun.IDB, j Job, cause error) error {
	now := time.Now().Unix()
	status, class, due, attempts := "done", "", now, j.Attempts
	if cause != nil {
		status, class = "ready", "upstream"
		var later deferred
		switch {
		case errors.As(cause, &later):
			due, attempts, class = later.until, attempts-1, "waiting"
		case errors.Is(cause, errGap):
			status, class = "failed", "feed_gap"
		case errors.Is(cause, errInvalid):
			status, class = "failed", "invalid"
		case attempts >= 8:
			status = "failed"
		default:
			due = now + int64(15<<min(attempts, 7)) + rand.Int64N(15)
		}
	}
	res, err := db.ExecContext(ctx, `UPDATE intel_jobs SET lease_until=0,status=?,error_class=?,due=?,attempts=?
 WHERE job_key=? AND fence=? AND lease_until>? AND status='ready'`, status, class, due, attempts, j.Key, j.Fence, now)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n != 1 {
		return errLease
	}
	return nil
}
