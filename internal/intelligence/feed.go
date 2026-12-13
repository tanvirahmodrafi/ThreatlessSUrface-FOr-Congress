package intelligence

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math/rand/v2"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/uptrace/bun"
)

const changesURL = "https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/deltaLog.json"
const cveURL = "https://cveawg.mitre.org/api/cve/"

type Service struct {
	local                        bool
	DB                           *bun.DB
	Client                       *http.Client
	Graph                        *Graph
	SearchURL, SearchKey, NVDKey string
	DailySearch                  int
	Mail                         func(context.Context) error
}

type providerError struct {
	status  int
	details string
}

func (e providerError) Error() string { return fmt.Sprintf("provider HTTP %d", e.status) }

func NewService(db *bun.DB) *Service {
	return &Service{DB: db, Client: &http.Client{Timeout: 20 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}

// A cleanup failure must not turn an acknowledged delivery or a committed
// checkpoint into a retry. Keep provider URLs and credentials out of logs.
func closeResponse(body io.Closer) {
	if err := body.Close(); err != nil {
		log.Print("intelligence: could not close HTTP response body")
	}
}

func (s *Service) open(req *http.Request) (*http.Response, error) {
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "ThreatlessSurface-CVE/1.0")
	resp, err := s.Client.Do(req)
	if err != nil {
		return nil, errors.New("provider unavailable")
	}
	if resp.StatusCode == 200 || resp.StatusCode == 304 {
		return resp, nil
	}
	defer closeResponse(resp.Body)

	if resp.StatusCode == 429 || resp.StatusCode == 503 {
		now := time.Now()
		until := now.Add(time.Minute)
		value := resp.Header.Get("Retry-After")
		if seconds, e := strconv.Atoi(value); e == nil && seconds > 0 && seconds <= 86400 {
			until = now.Add(time.Duration(seconds) * time.Second)
		} else if date, e := http.ParseTime(value); e == nil && date.After(now) {
			until = date
		}
		return nil, deferred{until.Unix()}
	}
	details, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	return nil, providerError{status: resp.StatusCode, details: strings.ToLower(string(details))}
}

func (s *Service) request(req *http.Request, limit int64) ([]byte, http.Header, error) {
	resp, err := s.open(req)
	if err != nil {
		return nil, nil, err
	}
	defer closeResponse(resp.Body)
	if resp.StatusCode != 200 {
		return nil, nil, errInvalid
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || len(data) == 0 {
		return nil, nil, errors.New("empty provider response")
	}
	if int64(len(data)) > limit {
		return nil, nil, errInvalid
	}
	return data, resp.Header, nil
}

type deltaItem struct{ CVEID, DateUpdated string }
type batch struct {
	FetchTime    time.Time
	New, Updated []deltaItem
	Error        []json.RawMessage
}
type checkpoint struct {
	Activated, Generation int64
	Watermark, Etag       string
}

func Window(cursor, oldest, now int64) (int64, bool) {
	if cursor == 0 {
		start := now - 86400
		return start, oldest > start
	}
	return cursor - 1800, oldest > cursor
}

func (s *Service) checkpoint(ctx context.Context, name string, now int64) (checkpoint, error) {
	var cp checkpoint
	_, err := s.DB.ExecContext(ctx, "INSERT INTO intel_checkpoints(source,activated) VALUES(?,?) ON CONFLICT DO NOTHING", name, now)
	if err != nil {
		return cp, err
	}
	err = s.DB.NewRaw("SELECT activated,generation,watermark,etag FROM intel_checkpoints WHERE source=?", name).Scan(ctx, &cp)
	return cp, err
}
func advance(ctx context.Context, tx bun.Tx, name string, cp checkpoint, watermark, etag string) error {
	res, err := tx.ExecContext(ctx, "UPDATE intel_checkpoints SET watermark=?,etag=?,generation=generation+1 WHERE source=? AND generation=?", watermark, etag, name, cp.Generation)
	if err != nil {
		return err
	}
	if n, e := res.RowsAffected(); e != nil || n != 1 {
		return errLease
	}
	return nil
}

// The public log is newest first. Read only through the overlap, with a hard
// limit even if a provider changes its format or sends compressed data.
func recentBatches(body io.Reader, cp checkpoint) ([]batch, error) {
	initial, _ := Window(0, 0, cp.Activated)
	start := time.Unix(initial, 0)
	var last time.Time
	if cp.Watermark != "" {
		var err error
		last, err = time.Parse(time.RFC3339Nano, cp.Watermark)
		if err != nil {
			return nil, errInvalid
		}
		start = last.Add(-30 * time.Minute)
	}
	d := json.NewDecoder(io.LimitReader(body, 64<<20))
	if tok, err := d.Token(); err != nil || tok != json.Delim('[') {
		return nil, errInvalid
	}
	var batches []batch
	covered := false
	for d.More() {
		var b batch
		if err := d.Decode(&b); err != nil || b.FetchTime.IsZero() {
			return nil, errInvalid
		}
		if len(batches) > 0 && b.FetchTime.After(batches[len(batches)-1].FetchTime) {
			return nil, errInvalid
		}
		if !b.FetchTime.After(last) || last.IsZero() && !b.FetchTime.After(start) {
			covered = true
		}
		if b.FetchTime.Before(start) {
			slices.Reverse(batches)
			if len(batches) == 0 || batches[len(batches)-1].FetchTime.Before(last) {
				return nil, errGap
			}
			return batches, nil
		}
		batches = append(batches, b)
	}
	if tok, err := d.Token(); err != nil || tok != json.Delim(']') {
		return nil, errInvalid
	}
	if !covered || len(batches) == 0 {
		return nil, errGap
	}
	if batches[0].FetchTime.Before(last) {
		return nil, errInvalid
	}
	slices.Reverse(batches)
	return batches, nil
}

func (s *Service) discover(ctx context.Context, j Job) error {
	now := time.Now().Unix()
	cp, err := s.checkpoint(ctx, "cve", now)
	if err != nil {
		return err
	}
	req, _ := http.NewRequestWithContext(ctx, "GET", changesURL, nil)
	if cp.Etag != "" {
		req.Header.Set("If-None-Match", cp.Etag)
	}
	resp, err := s.open(req)
	if err != nil {
		return err
	}
	defer closeResponse(resp.Body)
	if resp.StatusCode == http.StatusNotModified {
		if cp.Etag == "" || cp.Watermark == "" {
			return errInvalid
		}
		return finish(ctx, s.DB, j, nil)
	}
	batches, err := recentBatches(resp.Body, cp)
	if err != nil {
		return err
	}
	latest := batches[len(batches)-1].FetchTime
	if latest.IsZero() || latest.Unix() > now+300 {
		return errInvalid
	}
	return s.DB.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error {
		for _, b := range batches {
			if len(b.Error) > 0 {
				return errGap
			}
			for _, item := range append(b.New, b.Updated...) {
				if !ValidID(item.CVEID) {
					return errInvalid
				}
				t, e := time.Parse(time.RFC3339Nano, item.DateUpdated)
				if e != nil {
					return errInvalid
				}
				key := "fetch:" + item.CVEID + ":" + t.UTC().Format(time.RFC3339Nano)
				if err := enqueue(ctx, tx, "fetch", key, item.CVEID, now); err != nil {
					return err
				}
				if _, err := tx.ExecContext(ctx, `INSERT INTO intel_seen(cve,available) VALUES(?,?) ON CONFLICT(cve) DO NOTHING`, item.CVEID, b.FetchTime.Unix()); err != nil {
					return err
				}
			}
		}
		if err := advance(ctx, tx, "cve", cp, latest.UTC().Format(time.RFC3339Nano), resp.Header.Get("ETag")); err != nil {
			return err
		}
		return finish(ctx, tx, j, nil)
	})
}

var errGap = errors.New("feed history gap")

func (s *Service) fetch(ctx context.Context, j Job) error {
	if !ValidID(j.Payload) {
		return errInvalid
	}
	req, _ := http.NewRequestWithContext(ctx, "GET", cveURL+j.Payload, nil)
	raw, _, err := s.request(req, 4<<20)
	if err != nil {
		return err
	}
	r, err := parseRecord(j.Payload, raw)
	if errors.Is(err, errReserved) {
		return finish(ctx, s.DB, j, nil)
	}
	if err != nil {
		return err
	}
	if expected, e := time.Parse(time.RFC3339Nano, strings.TrimPrefix(j.Key, "fetch:"+j.Payload+":")); e == nil {
		got, _ := time.Parse(time.RFC3339Nano, r.Updated)
		if got.Before(expected) {
			return errors.New("stale upstream")
		}
	}
	cp, err := s.checkpoint(ctx, "cve", time.Now().Unix())
	if err != nil {
		return err
	}
	return s.DB.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error {
		if strings.HasPrefix(j.Key, "history:") {
			// A historical request must never claim a live publication or amend a tracked CVE.
			var known bool
			if err := tx.NewRaw("SELECT EXISTS(SELECT 1 FROM intel_cves WHERE id=?)", r.ID).Scan(ctx, &known); err != nil {
				return err
			}
			if known || r.Published >= cp.Activated {
				return finish(ctx, tx, j, nil)
			}
		}
		if strings.HasPrefix(j.Key, "recheck:") && strings.HasSuffix(j.Key, ":"+r.Updated) {
			var prev string
			if err := tx.NewRaw("SELECT hash FROM intel_revisions WHERE cve=? AND source='cve' AND source_version=? ORDER BY aggregate_version DESC LIMIT 1", r.ID, r.Updated).Scan(ctx, &prev); err != nil {
				return err
			}
			if prev != digest(raw) {
				return errInvalid
			}
		}
		if err := publish(ctx, tx, r, raw, cp.Activated); err != nil {
			return err
		}
		return finish(ctx, tx, j, nil)
	})
}

// Each queue has its own serial lane. Slow enrichment cannot hold up publication.
func (s *Service) Run(ctx context.Context) {
	var workers sync.WaitGroup
	generalSlots := make(chan struct{}, 3)
	feedSlot := make(chan struct{}, 1)
	lane := func(stage string, n int, fn func(context.Context, []Job) error) {
		workers.Go(func() {
			timer := time.NewTimer(0)
			defer timer.Stop()
			for {
				select {
				case <-ctx.Done():
					return
				case <-timer.C:
				}
				if ctx.Err() != nil {
					return
				}
				var release func()
				if stage == "discover" || stage == "fetch" {
					select {
					case feedSlot <- struct{}{}:
						release = func() { <-feedSlot }
					default:
					}
				}
				if release == nil {
					select {
					case generalSlots <- struct{}{}:
						release = func() { <-generalSlots }
					case <-ctx.Done():
						return
					}
				}
				now := time.Now().Unix()
				var err error
				switch stage {
				case "discover":
					slot := now / 600
					err = enqueue(ctx, s.DB, stage, fmt.Sprintf("discover:%d", slot), "", slot*600+rand.Int64N(31))
				case "changes":
					if now%7200 < 15 {
						_, err = s.DB.ExecContext(ctx, "DELETE FROM intel_jobs WHERE status='done' AND due<?", now-35*86400)
						if err != nil {
							break
						}
					}
					err = enqueue(ctx, s.DB, stage, fmt.Sprintf("changes:%d", now/7200), "", now)
				}
				var jobs []Job
				if err == nil {
					jobs, err = claim(ctx, s.DB, stage, now, n)
				}
				if err != nil {
					log.Printf("intelligence %s: queue unavailable", stage)
				}
				if len(jobs) > 0 {
					work, cancel := context.WithTimeout(ctx, 45*time.Second)
					cause := fn(work, jobs)
					cancel()
					if cause != nil {
						for _, j := range jobs {
							if e := finish(ctx, s.DB, j, cause); e != nil && !errors.Is(e, errLease) && ctx.Err() == nil {
								log.Printf("intelligence %s: retry persistence failed", stage)
							}
						}
					}
				}
				release()
				delay := time.Second
				if stage == "discover" || stage == "changes" {
					delay = 15 * time.Second
				}
				if stage == "nvd" {
					delay = 7 * time.Second
				}
				if len(jobs) == 0 && stage != "discover" && stage != "changes" {
					delay = 5 * time.Second
				}
				if stage == "graph" && len(jobs) > 0 && s.local {
					// Drain a local backlog without a one-second wait per coalesced revision.
					delay = 40 * time.Millisecond
				}
				timer.Reset(delay)
			}
		})
	}
	one := func(stage string, fn func(context.Context, Job) error) {
		lane(stage, 1, func(c context.Context, j []Job) error { return fn(c, j[0]) })
	}
	if file := os.Getenv("TANGO_INTEL_RECOVERY_ZIP"); file != "" {
		workers.Go(func() {
			if err := s.recoverSnapshot(ctx, file); err != nil {
				log.Print("intelligence: snapshot recovery failed, checkpoint preserved")
			} else {
				log.Print("intelligence: snapshot recovery completed")
			}
		})
	}
	one("discover", func(work context.Context, j Job) error {
		err := s.discover(work, j)
		if !errors.Is(err, errGap) {
			return err
		}
		// Persist the gap before the long-running repair. Its own rate reservation
		// and checkpoint generation guard the work beyond this job's short lease.
		if err := finish(work, s.DB, j, errGap); err != nil {
			return err
		}
		repair, cancel := context.WithTimeout(ctx, 45*time.Minute)
		defer cancel()
		if err := s.recoverRelease(repair); err != nil && ctx.Err() == nil {
			log.Print("intelligence: release recovery pending, checkpoint retained")
		}
		return nil
	})
	one("fetch", s.fetch)
	lane("nvd", 100, s.nvd)
	one("nvd-single", func(c context.Context, j Job) error { return s.nvd(c, []Job{j}) })
	one("changes", s.changes)
	if s.SearchURL != "" && s.DailySearch > 0 {
		one("search", s.search)
	}
	if s.Graph != nil {
		one("graph", s.project)
	}
	if s.Mail != nil {
		workers.Go(func() {
			timer := time.NewTimer(0)
			defer timer.Stop()
			for {
				select {
				case <-ctx.Done():
					return
				case <-timer.C:
					if err := s.Mail(ctx); err != nil && ctx.Err() == nil {
						log.Print("intelligence: mail processing failed")
					}
					timer.Reset(time.Minute)
				}
			}
		})
	}
	workers.Wait()
}
