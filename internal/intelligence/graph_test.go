package intelligence

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/neo4j/neo4j-go-driver/v6/neo4j"
	"github.com/stretchr/testify/require"
	"github.com/uptrace/bun"
)

// Use only a fresh disposable Neo4j database dedicated to this test.
func TestGraphProjection(t *testing.T) {
	uri := os.Getenv("TANGO_INTEL_TEST_NEO4J")
	if uri == "" {
		t.Skip("set TANGO_INTEL_TEST_NEO4J to a disposable local database")
	}
	require.True(t, strings.HasPrefix(uri, "bolt://127.0.0.1:"))
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	d, err := neo4j.NewDriver(uri, neo4j.NoAuth())
	require.NoError(t, err)
	defer func() { require.NoError(t, d.Close(ctx)) }()
	query := func(q string) int64 {
		rows, e := neo4j.ExecuteQuery(ctx, d, q, nil, neo4j.EagerResultTransformer)
		require.NoError(t, e)
		return rows.Records[0].Values[0].(int64)
	}
	require.Zero(t, query("MATCH (n) RETURN count(n)"))
	s := NewService(testDB(t))
	s.Graph = &Graph{reader: d, writer: d, endpoint: "https://embed.example", model: "test-v1", trustedQueries: true, dailyQueries: 5}
	requests := 0
	s.Client.Transport = testTransport(func(req *http.Request) (*http.Response, error) {
		requests++
		var b struct{ Input []string }
		if err := json.NewDecoder(req.Body).Decode(&b); err != nil {
			t.Errorf("decode embedding request: %v", err)
			return nil, err
		}
		data := []map[string]any{}
		for i := range b.Input {
			v := make([]float64, 1536)
			v[0] = 1
			data = append(data, map[string]any{"index": i, "embedding": v})
		}
		raw, err := json.Marshal(map[string]any{"data": data})
		if err != nil {
			return nil, err
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(string(raw)))}, nil
	})
	id := "CVE-2099-1001"
	raw := fixture(id, stamp(1), stamp(2), "PUBLISHED")
	r, err := parseRecord(id, raw)
	require.NoError(t, err)
	err = s.DB.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error {
		if err := publish(ctx, tx, r, raw, 1); err != nil {
			return err
		}
		if err := applyNVD(ctx, tx, nvdRecord{ID: id, LastModified: stamp(3), Metrics: json.RawMessage(`{"cvssMetricV31":[{"cvssData":{"baseScore":7.5,"baseSeverity":"HIGH"}}]}`), Weaknesses: json.RawMessage(`[{"description":[{"value":"CWE-20"}]}]`)}); err != nil {
			return err
		}
		cur, err := Get(ctx, tx, id)
		if err != nil {
			return err
		}
		removeSource(&cur, "search")
		ev := evidence("search", "Publisher", "https://publisher.example/fix", "Synthetic review", stamp(4))
		cur.Evidence = append(cur.Evidence, ev)
		observation, err := json.Marshal(map[string]any{"provider": "test", "query": id, "retrieved": 4, "results": []Evidence{ev}})
		if err != nil {
			return err
		}
		return save(ctx, tx, &cur, "search", "run", observation, false)
	})
	require.NoError(t, err)
	project := func() {
		jobs, err := claim(ctx, s.DB, "graph", time.Now().Unix()+1, 1)
		require.NoError(t, err)
		require.Len(t, jobs, 1)
		require.NoError(t, s.project(ctx, jobs[0]))
	}
	project()
	require.Equal(t, int64(3), query("MATCH (:CVE)-[:HAS_REVISION]->(r:Revision) WHERE r.hash IS NOT NULL RETURN count(r)"))
	require.Equal(t, int64(1), query("MATCH (r:Revision)-[:ASSERTS]->(a:Assertion)-[:ABOUT]->(:Product)-[:MADE_BY]->(:Vendor) MATCH (a)-[:SUPPORTED_BY]->(:Document) RETURN count(a)"))
	require.Equal(t, int64(1), query("MATCH (:CVE)-[:HAS_SCORE]->(:Score {source:'nvd'}) RETURN count(*)"))
	require.Equal(t, int64(1), query("MATCH (:CVE)-[:HAS_WEAKNESS]->(:CWE {id:'CWE-20'}) RETURN count(*)"))
	require.Equal(t, int64(1), query("MATCH (:SearchRun)-[e:RETURNED]->(d:Document) WHERE e.rank=1 AND d.text CONTAINS 'Synthetic review' RETURN count(*)"))
	n := query("MATCH (n) RETURN count(n)")
	s.Graph.initialized = false
	_, err = s.DB.Exec("UPDATE intel_cves SET projected=0")
	require.NoError(t, err)
	project()
	require.Equal(t, n, query("MATCH (n) RETURN count(n)"))
	require.Equal(t, 1, requests)
	got, status := s.Search(ctx, "Widget")
	require.Equal(t, "ok", status)
	require.NotEmpty(t, got)
	cur, err := Get(ctx, s.DB, id)
	require.NoError(t, err)
	status, _, refs := s.answer(ctx, cur)
	require.Equal(t, "ok", status)
	require.Len(t, refs, 3)
	require.Equal(t, int64(1), query("MATCH (:CVE {state:'PUBLISHED'}) RETURN count(*)"))
	b := fixture(id, stamp(1), stamp(5), "REJECTED")
	rejected, err := parseRecord(id, b)
	require.NoError(t, err)
	require.NoError(t, s.DB.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error { return publish(ctx, tx, rejected, b, 1) }))
	got, _ = s.Search(ctx, "Widget")
	require.Empty(t, got)
	project()
	require.Zero(t, query("MATCH (c:CVE)-[e:HAS_EVIDENCE]->() WHERE c.version=e.version RETURN count(*)"))
	var events int
	require.NoError(t, s.DB.NewRaw("SELECT COUNT(*) FROM intel_events").Scan(ctx, &events))
	require.Equal(t, 2, events)
	t.Logf("projection, replay, retrieval and withdrawal verified with %d nodes", n)

}
