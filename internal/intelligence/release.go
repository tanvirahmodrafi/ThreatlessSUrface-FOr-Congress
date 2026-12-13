package intelligence

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type releaseAsset struct {
	Name, Digest string
	Size         int64
}

// A complete baseline can be hundreds of MB. A database reservation prevents
// replicas or repeated 10-minute polls from downloading it concurrently.
func (s *Service) recoverRelease(ctx context.Context) (retErr error) {
	now := time.Now().UTC()
	if _, err := s.checkpoint(ctx, "repair-rate", now.Unix()); err != nil {
		return err
	}
	res, err := s.DB.ExecContext(ctx, "UPDATE intel_checkpoints SET generation=? WHERE source='repair-rate' AND generation<=?", now.Unix()+3600, now.Unix())
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil || n == 0 {
		return err
	}
	cp, err := s.checkpoint(ctx, "cve", now.Unix())
	if err != nil {
		return err
	}
	req, _ := http.NewRequestWithContext(ctx, "GET", "https://api.github.com/repos/CVEProject/cvelistV5/releases?per_page=1", nil)
	raw, _, err := s.request(req, 4<<20)
	if err != nil {
		return err
	}
	var releases []struct {
		Tag    string `json:"tag_name"`
		Assets []releaseAsset
	}
	if json.Unmarshal(raw, &releases) != nil || len(releases) != 1 {
		return errInvalid
	}
	release := releases[0]
	cutoff, err := time.Parse("cve_2006-01-02_1504Z", release.Tag)
	if err != nil || cutoff.After(now.Add(5*time.Minute)) || cutoff.Before(now.Add(-24*time.Hour)) {
		return errInvalid
	}
	if cp.Watermark != "" {
		last, err := sourceTime(cp.Watermark)
		if err != nil || !cutoff.After(last) {
			return errGap
		}
	}
	dir, err := os.MkdirTemp("", "tango-advisories-")
	if err != nil {
		return err
	}
	defer func() { retErr = errors.Join(retErr, os.RemoveAll(dir)) }()
	client := *s.Client
	client.Timeout = 15 * time.Minute
	client.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if len(via) > 2 || req.URL.Scheme != "https" || req.URL.Host != "release-assets.githubusercontent.com" || req.URL.User != nil {
			return http.ErrUseLastResponse
		}
		return nil
	}
	download := func(name string, maxSize int64) (*zip.ReadCloser, error) {
		for _, a := range release.Assets {
			if a.Name != name {
				continue
			}
			if a.Size <= 0 || a.Size > maxSize || !strings.HasPrefix(a.Digest, "sha256:") {
				return nil, errInvalid
			}
			req, err := http.NewRequestWithContext(ctx, "GET", "https://github.com/CVEProject/cvelistV5/releases/download/"+release.Tag+"/"+name, nil)
			if err != nil {
				return nil, err
			}
			resp, err := client.Do(req)
			if err != nil {
				return nil, err
			}
			if resp.StatusCode != 200 {
				return nil, errors.Join(fmt.Errorf("release HTTP %d", resp.StatusCode), resp.Body.Close())
			}
			file := filepath.Join(dir, name)
			hash := sha256.New()
			copyErr := copyArchive(file, io.TeeReader(resp.Body, hash), a.Size)
			closeErr := resp.Body.Close()
			if copyErr != nil || closeErr != nil {
				return nil, errors.Join(copyErr, closeErr)
			}
			if fmt.Sprintf("sha256:%x", hash.Sum(nil)) != a.Digest {
				return nil, errInvalid
			}
			return zip.OpenReader(file)
		}
		return nil, errGap
	}
	delta, err := download(cutoff.Format("2006-01-02_delta_CVEs_at_1504Z.zip"), 128<<20)
	if err != nil {
		return err
	}
	defer func() { retErr = errors.Join(retErr, delta.Close()) }()
	outer, err := download(cutoff.Format(time.DateOnly)+"_all_CVEs_at_midnight.zip.zip", 2<<30)
	if err != nil {
		return err
	}
	defer func() { retErr = errors.Join(retErr, outer.Close()) }()
	var nested *zip.File
	for _, f := range outer.File {
		if !strings.HasSuffix(f.Name, ".zip") {
			continue
		}
		if nested != nil || f.UncompressedSize64 > 2<<30 {
			return errInvalid
		}
		nested = f
	}
	if nested == nil {
		return errInvalid
	}
	stream, err := nested.Open()
	if err != nil {
		return err
	}
	defer func() { retErr = errors.Join(retErr, stream.Close()) }()
	file := filepath.Join(dir, "baseline.zip")
	if err := copyArchive(file, stream, int64(nested.UncompressedSize64)); err != nil {
		return err
	}
	base, err := zip.OpenReader(file)
	if err != nil {
		return err
	}
	defer func() { retErr = errors.Join(retErr, base.Close()) }()
	return s.importRecords(ctx, cp, cutoff, "", base.File, delta.File)
}

func copyArchive(name string, src io.Reader, size int64) error {
	f, err := os.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	n, err := io.Copy(f, io.LimitReader(src, size+1))
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if n != size {
		return errInvalid
	}
	return closeErr
}
