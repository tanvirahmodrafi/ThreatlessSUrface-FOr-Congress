package intelligence

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/neo4j/neo4j-go-driver/v6/neo4j"
	"github.com/uptrace/bun"
)

type Graph struct {
	writer, reader              neo4j.Driver
	endpoint, token, model      string
	initialized, trustedQueries bool
	dailyQueries                int
}

func configuredSources(db *bun.DB, local bool) (*Service, error) {
	s := NewService(db)
	s.local = local
	s.NVDKey = os.Getenv("TANGO_INTEL_NVD_KEY")
	if local || os.Getenv("TANGO_INTEL_SEARCH_STORAGE_ALLOWED") == "true" {
		s.SearchURL = os.Getenv("TANGO_INTEL_SEARCH_URL")
		s.SearchKey = os.Getenv("TANGO_INTEL_SEARCH_KEY")
		s.DailySearch = 300
		if v := os.Getenv("TANGO_INTEL_DAILY_SEARCH"); v != "" {
			n, e := strconv.Atoi(v)
			if e != nil || n < 0 || n > 100000 {
				return nil, errors.New("invalid daily search quota")
			}
			s.DailySearch = n
		}
		if local && os.Getenv("TANGO_INTEL_SEARCH_STORAGE_ALLOWED") != "true" {
			s.SearchURL, s.SearchKey = githubAdvisoriesURL, ""
		} else if !safeURL(s.SearchURL) || s.SearchKey == "" {
			return nil, errors.New("configured search requires HTTPS URL and key")
		}
	}
	return s, nil
}

func FromEnv(db *bun.DB) (*Service, error) {
	s, err := configuredSources(db, false)
	if err != nil {
		return nil, err
	}
	uri := os.Getenv("TANGO_INTEL_NEO4J_URI")
	if uri == "" {
		return s, nil
	}
	g := &Graph{trustedQueries: os.Getenv("TANGO_INTEL_EMBED_PRIVATE") == "true", endpoint: os.Getenv("TANGO_INTEL_EMBED_URL"), model: os.Getenv("TANGO_INTEL_EMBED_MODEL"), token: os.Getenv("TANGO_INTEL_EMBED_KEY")}
	if g.trustedQueries {
		n, err := strconv.Atoi(os.Getenv("TANGO_INTEL_DAILY_QUERY_EMBEDS"))
		if err != nil || n < 1 || n > 100000 || g.endpoint == "" {
			return nil, errors.New("private query embedding requires a trusted endpoint and daily quota of 1 to 100000")
		}
		g.dailyQueries = n
	}
	if g.endpoint == "" {
		g.model = ""
	}
	if g.endpoint != "" && (!safeURL(g.endpoint) || g.model == "") {
		return nil, errors.New("configure trusted HTTPS embedding endpoint and model")
	}
	if os.Getenv("TANGO_INTEL_NEO4J_USER") == os.Getenv("TANGO_INTEL_NEO4J_READ_USER") {
		return nil, errors.New("separate Neo4j read credentials required")
	}
	open := func(prefix string) (neo4j.Driver, error) {
		u, p := os.Getenv(prefix+"USER"), os.Getenv(prefix+"PASSWORD")
		if u == "" || p == "" {
			return nil, errors.New("Neo4j credentials required")
		}
		return neo4j.NewDriver(uri, neo4j.BasicAuth(u, p, ""))
	}
	g.writer, err = open("TANGO_INTEL_NEO4J_")
	if err != nil {
		return nil, err
	}
	g.reader, err = open("TANGO_INTEL_NEO4J_READ_")
	if err != nil {
		return nil, errors.Join(err, g.writer.Close(context.Background()))
	}
	s.Graph = g
	return s, nil
}
func (s *Service) Close(ctx context.Context) {
	if s.Graph != nil {
		err := s.Graph.reader.Close(ctx)
		if s.Graph.writer != s.Graph.reader {
			err = errors.Join(err, s.Graph.writer.Close(ctx))
		}
		if err != nil {
			log.Printf("Close intelligence graph: %v", err)
		}
	}
	s.Client.CloseIdleConnections()
}

func (s *Service) embed(ctx context.Context, input []string) ([][]float64, error) {
	g := s.Graph
	b, err := json.Marshal(map[string]any{"input": input, "model": g.model, "dimensions": 1536})
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, "POST", g.endpoint, bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	if g.token != "" {
		req.Header.Set("Authorization", "Bearer "+g.token)
	}
	data, _, err := s.request(req, 8<<20)
	if err != nil {
		return nil, err
	}
	var response struct {
		Data []struct {
			Index     int
			Embedding []float64
		}
	}
	if err = json.Unmarshal(data, &response); err != nil || len(response.Data) != len(input) {
		return nil, errors.New("embedding result count")
	}
	out := make([][]float64, len(input))
	for _, row := range response.Data {
		if row.Index < 0 || row.Index >= len(out) || out[row.Index] != nil || len(row.Embedding) != 1536 {
			return nil, errors.New("invalid vector")
		}
		out[row.Index] = row.Embedding
	}
	return out, nil
}

const projectQuery = `MERGE (c:CVE {id:$id})
 SET c.lock=coalesce(c.lock,0)+1
 WITH c WHERE coalesce(c.version,-1) <= $version
 SET c.version=$version,c.state=$state,c.summary=$summary,c.severity=$severity,c.published=$published,c.updated=$updated
 FOREACH (h IN $history |
  MERGE (rev:Revision {key:h.key})
  ON CREATE SET rev.hash=h.hash,rev.version=h.version,rev.source=h.source,rev.observed=h.observed
  MERGE (c)-[:HAS_REVISION]->(rev))
 WITH c MATCH (r:Revision {key:$key}) SET r.data=$data
 FOREACH (a IN $assertions |
  MERGE (v:Vendor {name:a.vendor})
  MERGE (p:Product {identity:a.productKey}) ON CREATE SET p.name=a.product
  MERGE (p)-[:MADE_BY]->(v)
  MERGE (fact:Assertion {key:a.key})
  ON CREATE SET fact.versions=a.versions,fact.platforms=a.platforms,fact.defaultStatus=a.defaultStatus,fact.fix=a.fix,fact.source=a.source,fact.confidence='reported',fact.validFrom=$updated
  MERGE (r)-[:ASSERTS]->(fact)
  MERGE (fact)-[:ABOUT]->(p)
  MERGE (support:Document {key:a.document})
  MERGE (fact)-[:SUPPORTED_BY]->(support))
 FOREACH (m IN $scores |
  MERGE (score:Score {key:m.key}) ON CREATE SET score.source=m.source,score.metrics=m.metrics,score.severity=m.severity
  MERGE (c)-[:HAS_SCORE {version:$version}]->(score))
 FOREACH (id IN $weaknesses |
  MERGE (w:CWE {id:id})
  MERGE (c)-[:HAS_WEAKNESS {version:$version}]->(w))
 FOREACH (m IN $fixes | MERGE (f:Remediation {text:m}) MERGE (r)-[:HAS_REMEDIATION]->(f))
 WITH c,r UNWIND $docs AS item
 MERGE (d:Document {key:item.key})
 SET d.title=item.title,d.text=item.text,d.url=item.url
 FOREACH (run IN CASE WHEN item.source='search' AND $search IS NOT NULL THEN [$search] ELSE [] END |
  MERGE (sr:SearchRun {key:run.key})
  ON CREATE SET sr.provider=run.provider,sr.query=run.query,sr.retrieved=run.retrieved
  MERGE (r)-[:HAS_SEARCH]->(sr)
  MERGE (sr)-[result:RETURNED]->(d) SET result.rank=item.rank)
 MERGE (r)-[:SUPPORTED_BY {source:item.source}]->(d)
 MERGE (c)-[e:HAS_EVIDENCE {source:item.source,version:$version}]->(d)
 SET e.retrieved=item.date, e.snippet=item.snippet
 MERGE (k:Chunk:MODEL_LABEL {key:item.chunk})
 ON CREATE SET k.text=item.text,k.model=$model,k.embedding=item.vector
 MERGE (d)-[:HAS_CHUNK]->(k)`

// Only a fixed prefix and hexadecimal hash enter schema identifiers.
func (g *Graph) generation() string { return "Intel_" + digest([]byte(g.model))[:16] }

func (s *Service) project(ctx context.Context, j Job) error {
	g := s.Graph
	r, err := Get(ctx, s.DB, j.Payload)
	if err != nil {
		return err
	}
	if !g.initialized {
		for _, query := range []string{
			"CREATE CONSTRAINT intel_cve IF NOT EXISTS FOR (c:CVE) REQUIRE c.id IS UNIQUE",
			"CREATE CONSTRAINT intel_rev IF NOT EXISTS FOR (r:Revision) REQUIRE r.key IS UNIQUE",
			"CREATE CONSTRAINT intel_document IF NOT EXISTS FOR (d:Document) REQUIRE d.key IS UNIQUE",
			"CREATE CONSTRAINT intel_product_key IF NOT EXISTS FOR (p:Product) REQUIRE p.identity IS UNIQUE",
			"CREATE CONSTRAINT intel_vendor IF NOT EXISTS FOR (v:Vendor) REQUIRE v.name IS UNIQUE",
			"CREATE CONSTRAINT intel_fact IF NOT EXISTS FOR (a:Assertion) REQUIRE a.key IS UNIQUE",
			"CREATE CONSTRAINT intel_score IF NOT EXISTS FOR (s:Score) REQUIRE s.key IS UNIQUE",
			"CREATE CONSTRAINT intel_cwe IF NOT EXISTS FOR (w:CWE) REQUIRE w.id IS UNIQUE",
			"CREATE CONSTRAINT intel_run IF NOT EXISTS FOR (s:SearchRun) REQUIRE s.key IS UNIQUE",
			"CREATE CONSTRAINT intel_fix IF NOT EXISTS FOR (f:Remediation) REQUIRE f.text IS UNIQUE",
			"CREATE CONSTRAINT intel_chunk IF NOT EXISTS FOR (k:Chunk) REQUIRE k.key IS UNIQUE",
			"CREATE FULLTEXT INDEX intel_text_" + g.generation() + " IF NOT EXISTS FOR (k:" + g.generation() + ") ON EACH [k.text]",
			"CREATE VECTOR INDEX intel_vec_" + g.generation() + " IF NOT EXISTS FOR (k:" + g.generation() + ") ON k.embedding OPTIONS {indexConfig:{`vector.dimensions`:1536,`vector.similarity_function`:'cosine'}}",
		} {
			if _, err = neo4j.ExecuteQuery(ctx, g.writer, query, nil, neo4j.EagerResultTransformer); err != nil {
				return err
			}
		}
		for _, prefix := range []string{"intel_text_", "intel_vec_"} {
			if _, err := neo4j.ExecuteQuery(ctx, g.writer, "CALL db.awaitIndex($name,10)", map[string]any{"name": prefix + g.generation()}, neo4j.EagerResultTransformer); err != nil {
				return err
			}
		}
		g.initialized = true
	}
	// Coalesce pending versions before paying for embeddings.
	var projected int64
	if err = s.DB.NewRaw("SELECT projected FROM intel_cves WHERE id=?", r.ID).Scan(ctx, &projected); err != nil {
		return err
	}
	if projected >= r.Version {
		return finish(ctx, s.DB, j, nil)
	}
	var keys []string
	var docs []map[string]any
	if r.State == "PUBLISHED" {
		rank := 0
		for _, e := range r.Evidence {
			if e.Source == "search" {
				rank++
			}
			text := strings.TrimSpace(e.Title + " " + e.Excerpt)
			if text == "" {
				text = e.URL
			}
			chunk := e.Key + ":0:" + digest([]byte(text)) + ":" + g.model
			keys = append(keys, chunk)
			docs = append(docs, map[string]any{"key": e.Key, "title": e.Title, "text": text, "url": e.URL, "source": e.Source, "date": e.Date, "snippet": e.SnippetOnly, "rank": max(rank, e.Rank), "chunk": chunk, "vector": nil})
		}
	}
	if g.endpoint != "" && len(keys) > 0 {
		existing, err := neo4j.ExecuteQuery(ctx, g.writer, "UNWIND $keys AS id MATCH (k:Chunk {key:id}) WHERE k.embedding IS NOT NULL RETURN k.key", map[string]any{"keys": keys}, neo4j.EagerResultTransformer)
		if err != nil {
			return err
		}
		cached := map[string]bool{}
		for _, row := range existing.Records {
			key, _ := row.Values[0].(string)
			cached[key] = true
		}
		var texts []string
		var indices []int
		for i, key := range keys {
			if !cached[key] {
				texts = append(texts, docs[i]["text"].(string))
				indices = append(indices, i)
			}
		}
		if len(texts) > 0 {
			now := time.Now().UTC()
			key := "embeddings:" + now.Format(time.DateOnly)
			if _, err := s.checkpoint(ctx, key, now.Unix()); err != nil {
				return err
			}
			if _, err := s.DB.ExecContext(ctx, "UPDATE intel_checkpoints SET generation=generation+? WHERE source=?", len(texts), key); err != nil {
				return err
			}
			vectors, err := s.embed(ctx, texts)
			if err != nil {
				return err
			}
			for i, v := range vectors {
				docs[indices[i]]["vector"] = v
			}
		}
	}
	data, err := json.Marshal(r)
	if err != nil {
		return err
	}
	args := map[string]any{"id": r.ID, "version": r.Version, "search": nil, "state": r.State, "severity": r.Severity, "published": r.Published, "updated": r.Updated, "summary": r.Summary, "data": string(data), "fixes": r.Remediation, "docs": docs, "model": g.model}
	if err := s.graphFacts(ctx, r, args); err != nil {
		return err
	}
	query := strings.Replace(projectQuery, "MODEL_LABEL", g.generation(), 1)
	if _, err = neo4j.ExecuteQuery(ctx, g.writer, query, args, neo4j.EagerResultTransformer); err != nil {
		return err
	}
	return s.DB.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error {
		_, err := tx.ExecContext(ctx, "UPDATE intel_cves SET projected=? WHERE id=? AND projected<?", r.Version, r.ID, r.Version)
		if err != nil {
			return err
		}
		return finish(ctx, tx, j, nil)
	})
}

func Fuse(text, vector []string) []string {
	scores := map[string]float64{}
	for _, ranking := range [][]string{text, vector} {
		seen := map[string]bool{}
		for i, id := range ranking {
			if id != "" && !seen[id] {
				seen[id] = true
				scores[id] += 1 / float64(61+i)
			}
		}
	}
	var ids []string
	for k := range scores {
		ids = append(ids, k)
	}
	sort.Slice(ids, func(i, j int) bool {
		a, b := ids[i], ids[j]
		if scores[a] == scores[b] {
			return a < b
		}
		return scores[a] > scores[b]
	})
	return ids
}

var words = regexp.MustCompile(`[\pL\pN]+`)

func (s *Service) Search(ctx context.Context, q string) ([]Evidence, string) {
	out := []Evidence{}
	g := s.Graph
	if g == nil {
		return out, "degraded"
	}
	terms := words.FindAllString(q, 16)
	if len(terms) == 0 {
		return out, "insufficient_evidence"
	}
	for i, v := range terms {
		terms[i] = strconv.Quote(v)
	}
	args := map[string]any{"textIndex": "intel_text_" + g.generation(), "vecIndex": "intel_vec_" + g.generation(), "q": strings.Join(terms, " OR "), "model": g.model}
	status := "ok"
	valid := map[string]Evidence{}
	records := map[string]Record{}
	lookup := func(query string) []string {
		result, e := neo4j.ExecuteQuery(ctx, g.reader, query+`
 MATCH (node)<-[:HAS_CHUNK]-(d:Document)<-[edge:HAS_EVIDENCE]-(c:CVE)
 WHERE c.state='PUBLISHED' AND edge.version=c.version AND node.model=$model
 RETURN c.id,c.version,d.key ORDER BY score DESC LIMIT 20`, args, neo4j.EagerResultTransformer, neo4j.ExecuteQueryWithReadersRouting())
		if e != nil {
			status = "degraded"
			return nil
		}
		var ranking []string
		for _, hit := range result.Records {
			id, _ := hit.Values[0].(string)
			version, _ := hit.Values[1].(int64)
			key, _ := hit.Values[2].(string)
			rec, ok := records[id]
			if !ok {
				rec, e = Get(ctx, s.DB, id)
				if e != nil {
					continue
				}
				records[id] = rec
			}
			if rec.State != "PUBLISHED" || rec.Version != version {
				continue
			}
			for _, ev := range rec.Evidence {
				if ev.Key == key {
					valid[key] = ev
					ranking = append(ranking, key)
					break
				}
			}
		}
		return ranking
	}
	text := lookup("CALL db.index.fulltext.queryNodes($textIndex,$q,{limit:20}) YIELD node,score")
	var vec []string
	if g.endpoint != "" && g.trustedQueries {
		var v [][]float64
		e := s.spend(ctx, "query-embeddings", time.Now().UTC(), g.dailyQueries)
		if e == nil {
			v, e = s.embed(ctx, []string{q})
		}
		if e != nil {
			status = "degraded"
		} else {
			args["v"] = v[0]
			vec = lookup("CALL db.index.vector.queryNodes($vecIndex,20,$v) YIELD node,score")
		}
	}
	urls := []string{}
	size := 0
	for _, k := range Fuse(text, vec) {
		ev := valid[k]
		if slices.Contains(urls, ev.URL) {
			continue
		}
		b, _ := json.Marshal(ev)
		if size+len(b)+1 > 16382 {
			continue
		}
		size += len(b) + 1
		out = append(out, ev)
		urls = append(urls, ev.URL)
		if len(out) == 8 {
			break
		}
	}
	if len(out) == 0 && status == "ok" {
		status = "insufficient_evidence"
	}
	return out, status
}

// Only graph edges present on the current SQL revision can ground an answer.
// Never let a search snippet establish a fix or overwrite the official summary.
func (s *Service) answer(ctx context.Context, r Record) (string, string, []Evidence) {
	if r.State == "REJECTED" {
		return "rejected", "This advisory was withdrawn.", r.Evidence[:min(1, len(r.Evidence))]
	}
	if len(r.Evidence) == 0 || r.Evidence[0].Source != "cve" || r.Summary == "" {
		return "insufficient_evidence", "", []Evidence{}
	}
	answer := r.Summary
	if len(r.Remediation) > 0 {
		answer += "\n" + r.Remediation[0]
	}
	fallback := r.Evidence[:1]
	if s.Graph == nil {
		return "degraded", answer, fallback
	}
	rows, err := neo4j.ExecuteQuery(ctx, s.Graph.reader, `MATCH (c:CVE {id:$id,version:$version,state:'PUBLISHED'})-[e:HAS_EVIDENCE]->(d:Document)
 WHERE e.version=c.version RETURN d.key,e.source LIMIT 64`, map[string]any{"id": r.ID, "version": r.Version}, neo4j.EagerResultTransformer, neo4j.ExecuteQueryWithReadersRouting())
	if err != nil {
		return "degraded", answer, fallback
	}
	supported := map[string]bool{}
	for _, row := range rows.Records {
		key, _ := row.Values[0].(string)
		source, _ := row.Values[1].(string)
		supported[source+":"+key] = true
	}
	return grounded(r, answer, supported)
}

func grounded(r Record, answer string, supported map[string]bool) (string, string, []Evidence) {
	refs := r.Evidence[:1:1]
	if !supported["cve:"+refs[0].Key] {
		return "degraded", answer, refs
	}
	status := "ok"
	if len(r.Pending) > 0 {
		status = "pending"
	}
	for _, e := range r.Evidence[1:] {
		if !supported[e.Source+":"+e.Key] {
			continue
		}
		if e.Source == "nvd" && r.NVD != nil && e.URL == "https://nvd.nist.gov/vuln/detail/"+r.ID {
			answer += "\nNVD severity: " + r.NVD.Severity
			refs = append(refs, e)
			break
		}
	}
	for _, e := range r.Evidence[1:] {
		if len(refs) >= 8 {
			break
		}
		if e.Source == "search" && supported["search:"+e.Key] {
			refs = append(refs, e)
		}
	}
	return status, answer, refs
}
