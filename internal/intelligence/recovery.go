package intelligence

import (
	"archive/zip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"path"
	"strings"
	"time"

	"github.com/uptrace/bun"
)

// Recover from a trusted, complete cvelistV5 repository snapshot. Never extract
// paths. Each record is independently replayable if interrupted mid-archive.
func (s *Service) recoverSnapshot(ctx context.Context, file string) (retErr error) {
	cp, err := s.checkpoint(ctx, "cve", time.Now().Unix())
	if err != nil {
		return err
	}
	z, err := zip.OpenReader(file)
	if err != nil {
		return err
	}
	defer func() { retErr = errors.Join(retErr, z.Close()) }()
	if len(z.File) > 1500000 {
		return errInvalid
	}
	var cutoff time.Time
	var prefix string
	for _, f := range z.File {
		if f.Name != "cves/deltaLog.json" && !strings.HasSuffix(f.Name, "/cves/deltaLog.json") {
			continue
		}
		stream, err := f.Open()
		if err != nil {
			return err
		}
		d := json.NewDecoder(io.LimitReader(stream, 4<<20))
		token, e := d.Token()
		var head batch
		ok := e == nil && token == json.Delim('[') && d.Decode(&head) == nil
		closeErr := stream.Close()
		if !ok || prefix != "" || len(head.Error) > 0 {
			return errors.Join(errInvalid, closeErr)
		}
		if closeErr != nil {
			return closeErr
		}
		cutoff = head.FetchTime
		prefix = path.Dir(f.Name) + "/"
	}
	if cutoff.IsZero() || cutoff.After(time.Now().Add(5*time.Minute)) || cutoff.Before(time.Now().Add(-24*time.Hour)) {
		return errInvalid
	}
	return s.importRecords(ctx, cp, cutoff, prefix, z.File)
}

func (s *Service) importRecords(ctx context.Context, cp checkpoint, cutoff time.Time, prefix string, archives ...[]*zip.File) error {
	since := time.Unix(cp.Activated, 0).Add(-24 * time.Hour)
	if cp.Watermark != "" {
		last, err := time.Parse(time.RFC3339Nano, cp.Watermark)
		if err != nil {
			return errInvalid
		}
		since = last.Add(-30 * time.Minute)
	}

	if cutoff.Before(since.Add(30 * time.Minute)) {
		return errInvalid
	}
	// The hourly delta supersedes the baseline before any alerts are published.
	manifest := map[string]*zip.File{}
	var size uint64
	for index, files := range archives {
		if len(files) > 1500000 {
			return errInvalid
		}
		for _, f := range files {
			name := path.Base(f.Name)
			if !strings.HasPrefix(f.Name, prefix) || !strings.HasPrefix(name, "CVE-") || !strings.HasSuffix(name, ".json") {
				continue
			}
			id := strings.TrimSuffix(name, ".json")
			if !ValidID(id) || f.UncompressedSize64 > 4<<20 {
				return errInvalid
			}
			size += f.UncompressedSize64
			if size > 16<<30 {
				return errInvalid
			}
			manifest[id] = f
		}
		if index == 0 && len(manifest) == 0 {
			return errInvalid
		}
	}
	count := 0
	for id, f := range manifest {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		stream, err := f.Open()
		if err != nil {
			return err
		}
		data, err := io.ReadAll(io.LimitReader(stream, (4<<20)+1))
		closeErr := stream.Close()
		if err != nil || len(data) > 4<<20 {
			return errors.Join(errInvalid, closeErr)
		}
		if closeErr != nil {
			return closeErr
		}
		var header struct {
			CVEMetadata struct{ CVEID, DateUpdated string }
		}
		if json.Unmarshal(data, &header) != nil || header.CVEMetadata.CVEID != id {
			return errInvalid
		}
		at, err := sourceTime(header.CVEMetadata.DateUpdated)
		if err != nil {
			return fmt.Errorf("%s update time: %w", id, errInvalid)
		}
		if at.Before(since) {
			continue
		}
		r, err := parseRecord(id, data)
		if err != nil {
			return fmt.Errorf("%s: %w", id, err)
		}
		if err = s.DB.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error { return publish(ctx, tx, r, data, cp.Activated) }); err != nil {
			return err
		}
		count++
	}
	if count == 0 && len(archives) == 1 {
		return errInvalid
	}
	return s.DB.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error {
		if err := advance(ctx, tx, "cve", cp, cutoff.UTC().Format(time.RFC3339Nano), ""); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, "UPDATE intel_jobs SET status='done',error_class='' WHERE stage='discover' AND error_class='feed_gap'")
		return err
	})
}
