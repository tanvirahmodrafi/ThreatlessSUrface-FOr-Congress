package intelligence

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
)

// Fetch immutable revision metadata through the selected SQL snapshot. Only
// the most recent payload from each source is needed for its active assertions.
func (s *Service) graphFacts(ctx context.Context, r Record, args map[string]any) error {
	var rows []struct {
		Source, Hash, Payload string
		Version, Observed     int64
	}
	err := s.DB.NewRaw(`SELECT source,hash,aggregate_version AS version,observed,
 CASE WHEN aggregate_version=MAX(aggregate_version) OVER (PARTITION BY source) THEN payload ELSE '' END AS payload
 FROM intel_revisions WHERE cve=? AND aggregate_version<=? ORDER BY aggregate_version`, r.ID, r.Version).Scan(ctx, &rows)
	if err != nil {
		return err
	}
	if int64(len(rows)) != r.Version {
		return fmt.Errorf("incomplete advisory history")
	}
	history := make([]map[string]any, 0, len(rows))
	assertions, scores := []map[string]any{}, []map[string]any{}
	weaknesses := []string{}
	for _, row := range rows {
		key := fmt.Sprintf("%s:%d:%s", r.ID, row.Version, row.Hash)
		history = append(history, map[string]any{"key": key, "hash": row.Hash, "source": row.Source, "version": row.Version, "observed": row.Observed})
		if row.Payload == "" || r.State != "PUBLISHED" {
			continue
		}
		if digest([]byte(row.Payload)) != row.Hash {
			return errInvalid
		}
		switch row.Source {
		case "cve":
			var raw struct {
				Containers struct {
					CNA json.RawMessage
					ADP []json.RawMessage
				}
			}
			if err := json.Unmarshal([]byte(row.Payload), &raw); err != nil {
				return err
			}
			for index, part := range append([]json.RawMessage{raw.Containers.CNA}, raw.Containers.ADP...) {
				var c struct {
					Affected []struct {
						Vendor, Product     string
						Versions, Platforms json.RawMessage
						DefaultStatus       string
					}
					Metrics      json.RawMessage
					ProblemTypes []struct{ Descriptions []struct{ CweID string } }
				}
				if err := json.Unmarshal(part, &c); err != nil {
					return err
				}
				source := "cna"
				if index > 0 {
					source = "adp"
				}
				if len(c.Metrics) > 0 {
					scores = append(scores, map[string]any{"key": fmt.Sprintf("%s:%d", key, index), "source": source, "metrics": string(c.Metrics), "severity": severity(c.Metrics)})
				}
				for _, pt := range c.ProblemTypes {
					for _, d := range pt.Descriptions {
						if strings.HasPrefix(d.CweID, "CWE-") {
							weaknesses = append(weaknesses, d.CweID)
						}
					}
				}
				for i, a := range c.Affected {
					if a.Product == "" || len(assertions) >= 60 {
						continue
					}
					product := digest([]byte(a.Vendor + "\x00" + a.Product))
					assertions = append(assertions, map[string]any{
						"key": fmt.Sprintf("%s:%d:%d", key, index, i), "source": source, "vendor": a.Vendor, "product": a.Product, "productKey": product, "versions": string(a.Versions), "platforms": string(a.Platforms), "defaultStatus": a.DefaultStatus,
						"fix": r.Fixes[clean(a.Vendor+" "+a.Product, 160)], "document": r.Evidence[0].Key,
					})
				}
			}
		case "nvd":
			if r.NVD == nil {
				continue
			}
			if len(r.NVD.Metrics) > 0 {
				scores = append(scores, map[string]any{"key": key, "source": "nvd", "metrics": string(r.NVD.Metrics), "severity": r.NVD.Severity})
			}
			var ws []struct{ Description []localized }
			if len(r.NVD.Weaknesses) > 0 {
				if err := json.Unmarshal(r.NVD.Weaknesses, &ws); err != nil {
					return err
				}
				for _, w := range ws {
					for _, d := range w.Description {
						if strings.HasPrefix(d.Value, "CWE-") {
							weaknesses = append(weaknesses, d.Value)
						}
					}
				}
			}
		case "search":
			var run struct {
				Provider, Query string
				Retrieved       int64
			}
			if err := json.Unmarshal([]byte(row.Payload), &run); err != nil {
				return err
			}
			args["search"] = map[string]any{"key": key, "provider": run.Provider, "query": run.Query, "retrieved": run.Retrieved}
		}
	}
	args["key"] = history[len(history)-1]["key"]
	args["history"], args["assertions"], args["scores"], args["weaknesses"] = history, assertions, scores, weaknesses
	return nil
}
