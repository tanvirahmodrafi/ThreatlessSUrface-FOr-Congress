package intelligence

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestReleaseRepair(t *testing.T) {
	ctx := context.Background()
	s := NewService(testDB(t))
	at := time.Now().UTC().Truncate(time.Hour).Add(-time.Hour)
	tag := at.Format("cve_2006-01-02_1504Z")
	day := at.Format(time.DateOnly)
	id := "CVE-2099-1001"
	makeZip := func(name string, body []byte) []byte {
		var b bytes.Buffer
		z := zip.NewWriter(&b)
		f, e := z.Create(name)
		require.NoError(t, e)
		_, e = f.Write(body)
		require.NoError(t, e)
		require.NoError(t, z.Close())
		return b.Bytes()
	}
	old := stamp(at.Unix() - 7200)
	base := makeZip("all.zip", makeZip("cves/2099/1xxx/"+id+".json", fixture(id, old, old, "PUBLISHED")))
	delta := makeZip("deltaCves/"+id+".json", fixture(id, old, stamp(at.Unix()-100), "REJECTED"))
	daily := day + "_all_CVEs_at_midnight.zip.zip"
	hourly := at.Format("2006-01-02_delta_CVEs_at_1504Z.zip")
	assets := map[string][]byte{daily: base, hourly: delta}
	var items []map[string]any
	for name, b := range assets {
		items = append(items, map[string]any{"name": name, "digest": "sha256:" + digest(b), "size": len(b)})
	}
	meta, _ := json.Marshal([]any{map[string]any{"tag_name": tag, "assets": items}})
	s.Client.Transport = testTransport(func(req *http.Request) (*http.Response, error) {
		data := meta
		if req.URL.Host == "github.com" {
			data = assets[req.URL.Path[strings.LastIndex(req.URL.Path, "/")+1:]]
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(data))}, nil
	})
	cp, err := s.checkpoint(ctx, "cve", at.Unix()-10000)
	require.NoError(t, err)
	assets[hourly] = []byte("corrupt")
	require.Error(t, s.recoverRelease(ctx))
	same, err := s.checkpoint(ctx, "cve", at.Unix())
	require.NoError(t, err)
	require.Equal(t, cp, same)
	assets[hourly] = delta
	_, err = s.DB.Exec("DELETE FROM intel_checkpoints WHERE source='repair-rate'")
	require.NoError(t, err)
	require.NoError(t, s.recoverRelease(ctx))
	got, err := Get(ctx, s.DB, id)
	require.NoError(t, err)
	require.Equal(t, "REJECTED", got.State)
	var count int
	require.NoError(t, s.DB.NewRaw("SELECT COUNT(*) FROM intel_events").Scan(ctx, &count))
	require.Zero(t, count)
	cp, err = s.checkpoint(ctx, "cve", at.Unix())
	require.NoError(t, err)
	require.Equal(t, at.Format(time.RFC3339), cp.Watermark)
}
