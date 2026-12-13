package intelligence

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/limiter"
	"github.com/google/uuid"
	"github.com/uptrace/bun"
)

type Authorize func(string) fiber.Handler
type Audit func(*fiber.Ctx, string)

func respond(c *fiber.Ctx, v any, err error) error {
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return fiber.ErrNotFound
	case errors.Is(err, ErrFilter):
		return fiber.ErrBadRequest
	case err != nil:
		return fiber.ErrServiceUnavailable
	}
	return c.JSON(v)
}
func params(c *fiber.Ctx) Filter {
	n, _ := strconv.Atoi(c.Query("limit", "20"))
	return Filter{Limit: n, Cursor: c.Query("cursor"), Severity: c.Query("severity"), Status: c.Query("status"), Unread: c.Query("unread")}
}
func body(c *fiber.Ctx, dest any) error {
	if len(c.Body()) > 4096 {
		return fiber.ErrRequestEntityTooLarge
	}
	decoder := json.NewDecoder(strings.NewReader(string(c.Body())))
	decoder.DisallowUnknownFields()
	if !json.Valid(c.Body()) || decoder.Decode(dest) != nil {
		return fiber.ErrBadRequest
	}
	return nil
}
func (s *Service) Routes(parent fiber.Router, guard Authorize, who func(*fiber.Ctx) Account, audit Audit) {
	api := parent.Group("/intelligence", func(c *fiber.Ctx) error {
		c.Set("Cache-Control", "private, no-store")
		ctx, cancel := context.WithTimeout(c.UserContext(), 9*time.Second)
		defer cancel()
		c.SetUserContext(ctx)
		return c.Next()
	})
	private, shared, ops := guard("private"), guard("shared"), guard("ops")
	limit := limiter.New(limiter.Config{Max: 30, Expiration: time.Minute, KeyGenerator: func(c *fiber.Ctx) string { return who(c).User }})
	list := func(c *fiber.Ctx) error {
		f := params(c)
		f.Digest = c.Params("digest")
		f.Summary = c.Query("summary") == "true"
		f.Yesterday = s.local && c.Query("period") == "yesterday"
		if f.Digest != "" {
			if _, e := uuid.Parse(f.Digest); e != nil {
				return fiber.ErrNotFound
			}
		}
		p, err := s.Alerts(c.UserContext(), who(c), f)
		if f.Digest != "" {
			return respond(c, fiber.Map{"items": p.Items, "next": p.Next}, err)
		}
		return respond(c, p, err)
	}
	api.Get("/alerts", private, list)
	api.Get("/digests/:digest", private, list)
	api.Get("/alerts/:id", private, func(c *fiber.Ctx) error {
		ctx, id := c.UserContext(), c.Params("id")
		page, err := s.Alerts(ctx, who(c), Filter{ID: id, Limit: 1})
		if err != nil {
			return respond(c, nil, err)
		}
		if len(page.Items) == 0 {
			return fiber.ErrNotFound
		}
		r, err := Get(ctx, s.DB, id)
		if err != nil {
			return respond(c, nil, err)
		}
		type change struct {
			Source   string `json:"source"`
			Observed int64  `json:"-"`
			Date     string `json:"date" bun:"-"`
		}
		var changes []change
		err = s.DB.NewRaw("SELECT source,observed FROM intel_revisions WHERE cve=? ORDER BY aggregate_version DESC LIMIT 50", id).Scan(ctx, &changes)
		for i := range changes {
			changes[i].Date = stamp(changes[i].Observed)
		}
		var nvdMetrics json.RawMessage
		var nvdSeverity string
		if r.NVD != nil {
			nvdMetrics = r.NVD.Metrics
			nvdSeverity = r.NVD.Severity
		}
		return respond(c, struct {
			Alert
			Version     int64           `json:"version"`
			Updated     string          `json:"updated"`
			Metrics     json.RawMessage `json:"cve_metrics,omitempty"`
			NVDMetrics  json.RawMessage `json:"nvd_metrics,omitempty"`
			NVDSeverity string          `json:"nvd_severity,omitempty"`
			Affected    []string        `json:"affected"`
			Remediation []string        `json:"remediation"`
			Evidence    []Evidence      `json:"evidence"`
			Revisions   []change        `json:"revisions"`
		}{page.Items[0], r.Version, r.Updated, r.Metrics, nvdMetrics, nvdSeverity, r.Affected, r.Remediation, r.Evidence, changes}, err)
	})
	api.Put("/alerts/:id/read", private, func(c *fiber.Ctx) error {
		var b struct {
			Event string `json:"event_id"`
		}
		if err := body(c, &b); err != nil {
			return err
		}
		if err := s.Read(c.UserContext(), who(c), c.Params("id"), b.Event); err != nil {
			return respond(c, nil, err)
		}
		return c.SendStatus(204)
	})
	pref := func(c *fiber.Ctx) error {
		var b struct {
			On *bool `json:"email_on"`
		}
		if c.Method() == "PUT" {
			if body(c, &b) != nil || b.On == nil {
				return fiber.ErrBadRequest
			}
		}
		on, err := s.Preference(c.UserContext(), who(c), b.On)
		return respond(c, fiber.Map{"email_on": on, "mail_enabled": s.Mail != nil}, err)
	}
	api.Get("/preferences", private, pref)
	api.Put("/preferences", private, pref)
	api.Get("/cves", shared, limit, func(c *fiber.Ctx) error {
		p, err := s.Alerts(c.UserContext(), Account{}, params(c))
		if err != nil {
			return respond(c, nil, err)
		}
		return bounded(c, fiber.Map{"items": p.Items, "next": p.Next})
	})
	api.Get("/cves/:id", shared, limit, func(c *fiber.Ctx) error {
		if !ValidID(c.Params("id")) {
			return fiber.ErrBadRequest
		}
		r, e := Get(c.UserContext(), s.DB, c.Params("id"))
		if e != nil {
			return respond(c, nil, e)
		}
		// The full NVD configuration is stored for replay, not passed to a model.
		if r.NVD != nil {
			r.NVD.Configurations = nil
		}
		return bounded(c, r)
	})
	api.Post("/search", shared, limit, func(c *fiber.Ctx) error {
		var b struct {
			Query string `json:"query"`
		}
		if body(c, &b) != nil || !validSearch(b.Query) {
			return fiber.ErrBadRequest
		}
		if ValidID(b.Query) {
			r, e := Get(c.UserContext(), s.DB, b.Query)
			if e != nil {
				return respond(c, nil, e)
			}
			status := "ok"
			if r.State == "REJECTED" {
				status = "rejected"
			} else if len(r.Pending) > 0 {
				status = "pending"
			}
			return bounded(c, fiber.Map{"status": status, "state": r.State, "version": r.Version, "updated": r.Updated, "evidence": r.Evidence})
		}
		evidence, status := s.Search(c.UserContext(), b.Query)
		return bounded(c, fiber.Map{"status": status, "evidence": evidence})
	})
	api.Post("/answer", shared, limit, func(c *fiber.Ctx) error {
		var b struct {
			ID string `json:"id"`
		}
		if body(c, &b) != nil || !ValidID(b.ID) {
			return fiber.ErrBadRequest
		}
		r, err := Get(c.UserContext(), s.DB, b.ID)
		if err != nil {
			return respond(c, nil, err)
		}
		status, answer, refs := s.answer(c.UserContext(), r)
		return bounded(c, fiber.Map{"status": status, "answer": answer, "evidence": refs, "pending": r.Pending, "version": r.Version, "updated": r.Updated, "state": r.State})
	})
	queueIDs := func(historical bool) fiber.Handler {
		return func(c *fiber.Ctx) error {
			var b struct {
				IDs    []string `json:"ids"`
				Reason string   `json:"reason"`
			}
			if !historical && s.Graph == nil {
				return fiber.ErrServiceUnavailable
			}
			if body(c, &b) != nil || len(b.IDs) == 0 || len(b.IDs) > 50 || strings.TrimSpace(b.Reason) == "" || len(b.Reason) > 300 {
				return fiber.ErrBadRequest
			}
			for _, id := range b.IDs {
				if !ValidID(id) {
					return fiber.ErrBadRequest
				}
			}
			var queued int64
			err := s.DB.RunInTx(c.UserContext(), nil, func(ctx context.Context, tx bun.Tx) error {
				for _, id := range b.IDs {
					if historical {
						result, err := tx.ExecContext(ctx, insertJob, "history:"+id, "fetch", id, time.Now().Unix())
						if err != nil {
							return err
						}
						n, err := result.RowsAffected()
						if err != nil {
							return err
						}
						queued += n
						continue
					}
					result, err := tx.ExecContext(ctx, "UPDATE intel_cves SET projected=0 WHERE id=?", id)
					if err != nil {
						return err
					}
					if n, err := result.RowsAffected(); err != nil || n != 1 {
						return sql.ErrNoRows
					}
					if err = enqueue(ctx, tx, "graph", "reindex:"+uuid.NewString(), id, time.Now().Unix()); err != nil {
						return err
					}
					queued++
				}
				return nil
			})
			if err != nil {
				return respond(c, nil, err)
			}
			details, _ := json.Marshal(b)
			audit(c, string(details))
			return c.JSON(fiber.Map{"queued": queued})
		}
	}
	api.Post("/ops/import", ops, queueIDs(true))
	api.Post("/ops/reindex", ops, queueIDs(false))
	api.Get("/ops/health", ops, s.health)
	api.Post("/ops/replay", ops, func(c *fiber.Ctx) error {
		var b struct {
			Keys   []string `json:"keys"`
			Reason string   `json:"reason"`
		}
		if body(c, &b) != nil || len(b.Keys) < 1 || len(b.Keys) > 50 || strings.TrimSpace(b.Reason) == "" || len(b.Reason) > 300 {
			return fiber.ErrBadRequest
		}
		// An invalid key must not partially replay earlier keys.
		err := s.DB.RunInTx(c.UserContext(), nil, func(ctx context.Context, tx bun.Tx) error {
			for _, k := range b.Keys {
				res, err := tx.ExecContext(ctx, `UPDATE intel_jobs SET status='ready',attempts=0,due=?,error_class=''
 WHERE job_key=? AND status='failed' AND stage IN ('discover','fetch','changes','nvd','nvd-single','search','graph')`, time.Now().Unix(), k)
				if err != nil {
					return err
				}
				n, err := res.RowsAffected()
				if err != nil {
					return err
				}
				if n != 1 {
					return ErrFilter
				}
			}
			return nil
		})
		if err != nil {
			return respond(c, nil, err)
		}
		count := len(b.Keys)
		details, _ := json.Marshal(fiber.Map{"reason": b.Reason, "keys": b.Keys, "replayed": count})
		audit(c, string(details))
		return c.JSON(fiber.Map{"replayed": count})
	})
}
func bounded(c *fiber.Ctx, v any) error {
	data, err := json.Marshal(v)
	if err != nil {
		return fiber.ErrInternalServerError
	}
	if len(data) > 256<<10 {
		return fiber.ErrRequestEntityTooLarge
	}
	c.Type("json")
	return c.Send(data)
}
func (s *Service) health(c *fiber.Ctx) error {
	var queue []struct {
		Stage  string `json:"stage"`
		Status string `json:"status"`
		Count  int    `json:"count"`
		Oldest int64  `json:"oldest"`
	}
	if err := s.DB.NewRaw("SELECT stage,status,COUNT(*) AS count,MIN(due) AS oldest FROM intel_jobs WHERE status!='done' GROUP BY stage,status").Scan(c.UserContext(), &queue); err != nil {
		return fiber.ErrServiceUnavailable
	}
	var feeds []struct {
		Source    string `json:"source"`
		Watermark string `json:"watermark"`
	}
	if err := s.DB.NewRaw("SELECT source,watermark FROM intel_checkpoints WHERE source IN ('cve','nvd')").Scan(c.UserContext(), &feeds); err != nil {
		return fiber.ErrServiceUnavailable
	}
	var failures []struct {
		Key   string `json:"key" bun:"job_key"`
		Class string `json:"class" bun:"error_class"`
	}
	if err := s.DB.NewRaw("SELECT job_key,error_class FROM intel_jobs WHERE status='failed' ORDER BY due DESC LIMIT 50").Scan(c.UserContext(), &failures); err != nil {
		return fiber.ErrServiceUnavailable
	}
	ctx := c.UserContext()
	now := time.Now().UTC()
	var stats struct {
		LastPoll, OldestMail, GraphSince, GraphBacklog, Quarantined, Suppressed, ProviderFailures, SearchUsed, EmbedUsed, QueryUsed int64
	}
	err := s.DB.NewRaw(`SELECT
 (SELECT COALESCE(MAX(due),0) FROM intel_jobs WHERE stage='discover' AND status='done') AS last_poll,
 (SELECT COALESCE(MIN(due),0) FROM intel_jobs WHERE stage IN ('email','digest') AND status='ready' AND due<=?) AS oldest_mail,
 (SELECT COUNT(*) FROM intel_cves WHERE projected<version) AS graph_backlog,
 (SELECT COALESCE(MIN(r.observed),0) FROM intel_revisions r JOIN intel_cves c ON c.id=r.cve WHERE r.aggregate_version>c.projected) AS graph_since,
 (SELECT COUNT(*) FROM intel_jobs WHERE status='failed') AS quarantined,
 (SELECT COUNT(*) FROM intel_preferences WHERE suppressed=1) AS suppressed,
 (SELECT COUNT(*) FROM intel_deliveries WHERE status IN ('held','failed')) AS provider_failures,
 (SELECT COALESCE(MAX(generation),0) FROM intel_checkpoints WHERE source=?) AS search_used,
 (SELECT COALESCE(MAX(generation),0) FROM intel_checkpoints WHERE source=?) AS embed_used,
 (SELECT COALESCE(MAX(generation),0) FROM intel_checkpoints WHERE source=?) AS query_used`,
		now.Unix(), "search:"+now.Format(time.DateOnly), "embeddings:"+now.Format(time.DateOnly), "query-embeddings:"+now.Format(time.DateOnly)).Scan(ctx, &stats)
	if err != nil {
		return fiber.ErrServiceUnavailable
	}
	var gap int
	if err := s.DB.NewRaw("SELECT COUNT(*) FROM intel_jobs WHERE error_class='feed_gap' AND status='failed'").Scan(ctx, &gap); err != nil {
		return fiber.ErrServiceUnavailable
	}
	var pending []string
	if err := s.DB.NewRaw("SELECT DISTINCT payload FROM intel_jobs WHERE stage IN ('nvd','nvd-single','search','fetch') AND status='ready' ORDER BY payload LIMIT 50").Scan(ctx, &pending); err != nil {
		return fiber.ErrServiceUnavailable
	}
	var latency []int64
	if err := s.DB.NewRaw(`SELECT e.occurred-f.available AS delay FROM intel_seen f JOIN intel_events e ON e.cve=f.cve
 WHERE e.kind='new' AND e.occurred>=? ORDER BY delay`, now.Unix()-86400).Scan(ctx, &latency); err != nil {
		return fiber.ErrServiceUnavailable
	}
	percentile := func(p int) any {
		if len(latency) == 0 {
			return nil
		}
		return max(int64(0), latency[(len(latency)*p+99)/100-1])
	}
	age := func(n int64) int64 {
		if n == 0 {
			return 0
		}
		return max(int64(0), now.Unix()-n)
	}
	missed := age(stats.LastPoll) / 600
	dueAge := age(stats.OldestMail)
	return c.JSON(fiber.Map{
		"warning":   stats.LastPoll == 0 || missed >= 3 || gap != 0 || dueAge > 900,
		"last_poll": stats.LastPoll, "missed_polls": missed, "gap": gap != 0, "due_age_seconds": dueAge,
		"visibility_samples": len(latency), "visibility_p50_seconds": percentile(50), "visibility_p95_seconds": percentile(95),
		"pending_ids": pending, "quarantined": stats.Quarantined, "suppressed": stats.Suppressed, "provider_failures": stats.ProviderFailures,
		"graph_backlog": stats.GraphBacklog, "oldest_graph_lag_seconds": age(stats.GraphSince),
		"search_used": stats.SearchUsed, "embedded_chunks": stats.EmbedUsed, "query_embeddings": stats.QueryUsed,
		"failures": failures, "queues": queue, "feeds": feeds, "graph_enabled": s.Graph != nil, "email_enabled": s.Mail != nil, "daily_search_limit": s.DailySearch,
	})
}
