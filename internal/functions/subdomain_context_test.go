package functions

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func setupTestWorkspace(t *testing.T) string {
	t.Helper()
	base := t.TempDir()

	dirs := []string{
		"subdomain",
		"fingerprint",
		"vulnscan/dedup",
		"waf-deep",
		"probing",
		"links",
		"url-intel",
		"cdn-bypass",
		"js-api",
		"content-discovery",
		"osint",
		"security-headers",
		"broken-links",
	}
	for _, d := range dirs {
		require.NoError(t, os.MkdirAll(filepath.Join(base, d), 0o755))
	}

	writeFile(t, base, "subdomain/subdomain-example.com.txt",
		"www.example.com\napi.example.com\nmail.example.com\n")

	httpxRecords := []string{
		`{"url":"https://www.example.com","input":"https://www.example.com","host":"93.184.216.34","port":"443","scheme":"https","status_code":200,"title":"Example Domain","webserver":"nginx","tech":["jQuery","WordPress","PHP"],"cdn_name":"Cloudflare","cdn_type":"cdn","content_length":1256,"content_type":"text/html","a":["93.184.216.34"],"aaaa":[],"cname":["www.example.com.cdn.cloudflare.net"],"tls":{"subject_cn":"www.example.com","issuer_cn":"DigiCert","subject_an":["www.example.com","example.com"],"not_after":"2027-01-01T00:00:00Z","not_before":"2025-01-01T00:00:00Z","version":"tls13","cipher":"TLS_AES_256_GCM_SHA384","self_signed":false},"hash":{"body_mmh3":"abc123"}}`,
		`{"url":"http://api.example.com","input":"http://api.example.com","host":"93.184.216.35","port":"80","scheme":"http","status_code":200,"title":"API Gateway","webserver":"gunicorn","tech":["Python","Flask"],"content_length":512,"content_type":"application/json","a":["93.184.216.35"]}`,
	}
	writeFile(t, base, "fingerprint/http-fingerprint-example.com.jsonl",
		httpxRecords[0]+"\n"+httpxRecords[1]+"\n")

	nucleiRecords := []string{
		`{"template-id":"CVE-2021-12345","host":"www.example.com","matched-at":"https://www.example.com/wp-admin","type":"http","info":{"name":"WordPress RCE","severity":"high","tags":["cve","rce","wordpress"],"reference":["https://nvd.nist.gov/vuln/detail/CVE-2021-12345"],"classification":{"cve-id":"CVE-2021-12345","cwe-id":"CWE-94","cvss-score":9.8}}}`,
		`{"template-id":"missing-hsts","host":"api.example.com","matched-at":"http://api.example.com","type":"http","info":{"name":"Missing HSTS","severity":"info","tags":["misconfig"]}}`,
	}
	writeFile(t, base, "vulnscan/dedup/unified-vulns-example.com.jsonl",
		nucleiRecords[0]+"\n"+nucleiRecords[1]+"\n")

	wafRecords := `{"url":"http://www.example.com","waf_product":"cloudflare","evasion_profile":"cloudflare"}` + "\n"
	writeFile(t, base, "waf-deep/host-evasion-map-example.com.jsonl", wafRecords)

	writeFile(t, base, "probing/http-example.com.txt",
		"https://www.example.com\nhttp://api.example.com\n")

	writeFile(t, base, "links/links-example.com.txt",
		"https://www.example.com/page1\nhttps://www.example.com/page2?sort=asc&page=1\nhttps://www.example.com/about\nhttps://www.example.com/wp-login.php\nhttps://www.example.com/.env\nhttp://api.example.com/v1/users\nhttp://api.example.com/api/auth/login\n")

	writeFile(t, base, "url-intel/gf-xss-example.com.txt",
		"https://www.example.com/search?q=test\nhttps://www.example.com/page?id=1&name=foo\n")
	writeFile(t, base, "url-intel/gf-sqli-example.com.txt",
		"https://www.example.com/page?id=1\n")

	writeFile(t, base, "js-api/js-urls-example.com.txt",
		"https://www.example.com/wp-includes/js/jquery.min.js\nhttps://www.example.com/wp-content/themes/app.js\n")
	writeFile(t, base, "js-api/js-endpoints-example.com.txt",
		"/api/v1/users\n/api/v1/posts\n")
	writeFile(t, base, "js-api/api-docs-example.com.txt",
		"http://api.example.com/api-docs (HTTP 200)\nhttp://api.example.com/swagger.json (HTTP 200)\n")

	writeFile(t, base, "content-discovery/meta-paths-example.com.txt",
		"/?s=\n/wp-admin/\n/backup/\n/.git/config\n")

	writeFile(t, base, "security-headers/header-vulns-example.com.jsonl",
		`{"template-id":"missing-csp","host":"https://www.example.com","matched-at":"https://www.example.com","type":"http","info":{"name":"Missing CSP","severity":"info","tags":["headers","compliance"]}}`+"\n")

	writeFile(t, base, "osint/osint-vulns-example.com.jsonl",
		`{"template-id":"api-key-leak","host":"example.com","matched-at":"","type":"http","info":{"name":"API Key Leak","severity":"high","tags":["api","leak","osint"]}}`+"\n")
	writeFile(t, base, "osint/api-leaks-example.com.txt",
		"api_key=sk_test_abc123\naws_secret=AKIA...\n")

	writeFile(t, base, "broken-links/external-refs-example.com.txt",
		"https://www.example.com/dead-link\n")

	return base
}

func writeFile(t *testing.T, base, rel, content string) {
	t.Helper()
	require.NoError(t, os.WriteFile(filepath.Join(base, rel), []byte(content), 0o644))
}

func TestGenerateSubdomainContext(t *testing.T) {
	base := setupTestWorkspace(t)
	contextDir := filepath.Join(base, "subdomain-context")

	count, err := GenerateSubdomainContext(base, "example.com", "example.com", contextDir)
	require.NoError(t, err)
	assert.Equal(t, 3, count)

	entries, err := os.ReadDir(contextDir)
	require.NoError(t, err)
	assert.Len(t, entries, 3)

	expectedFiles := map[string]bool{
		"www.example.com.json":  true,
		"api.example.com.json":  true,
		"mail.example.com.json": true,
	}
	for _, e := range entries {
		assert.True(t, expectedFiles[e.Name()], "unexpected file: %s", e.Name())
	}
}

func TestContextBuilderWWW(t *testing.T) {
	base := setupTestWorkspace(t)

	builder := newContextBuilder(base, "example.com", "example.com")
	builder.loadDataSources()

	ctx := builder.buildContext("www.example.com")

	assert.Equal(t, "1.0", ctx.Version)
	assert.Equal(t, "www.example.com", ctx.Meta.Subdomain)
	assert.Equal(t, "example.com", ctx.Meta.RootDomain)

	// DNS
	assert.True(t, ctx.DNS.Resolved)
	assert.Contains(t, ctx.DNS.A, "93.184.216.34")
	assert.Contains(t, ctx.DNS.CNAME, "www.example.com.cdn.cloudflare.net")

	// Network
	assert.NotEmpty(t, ctx.Network.IPAddresses)
	assert.Equal(t, "93.184.216.34", ctx.Network.IPAddresses[0].IP)
	assert.NotEmpty(t, ctx.Network.TLS)
	assert.Equal(t, "www.example.com", ctx.Network.TLS[0].SubjectCN)
	assert.False(t, *ctx.Network.TLS[0].Expired)
	assert.False(t, *ctx.Network.TLS[0].SelfSigned)

	// Technology
	assert.NotNil(t, ctx.Technology.WAF)
	assert.Equal(t, "cloudflare", *ctx.Technology.WAF)
	assert.NotNil(t, ctx.Technology.WAFDetails)
	assert.Equal(t, "cloudflare", ctx.Technology.WAFDetails.Product)
	assert.NotNil(t, ctx.Technology.CDN)
	assert.Equal(t, "Cloudflare", *ctx.Technology.CDN)
	assert.NotNil(t, ctx.Technology.WebServer)
	assert.Equal(t, "nginx", *ctx.Technology.WebServer)
	assert.Contains(t, ctx.Technology.Frameworks, "jQuery")
	assert.Contains(t, ctx.Technology.Languages, "PHP")
	assert.NotNil(t, ctx.Technology.CMS)
	assert.Equal(t, "WordPress", *ctx.Technology.CMS)

	// Web
	assert.True(t, ctx.Web.Reachable)
	assert.NotNil(t, ctx.Web.URL)
	assert.Equal(t, "https://www.example.com", *ctx.Web.URL)
	assert.Equal(t, 200, *ctx.Web.StatusCode)
	assert.Equal(t, "Example Domain", *ctx.Web.Title)
	assert.Equal(t, "abc123", *ctx.Web.FaviconHash)

	// Crawl — now includes endpoints and JS files
	assert.Equal(t, 5, ctx.Crawl.URLsDiscovered)
	assert.NotEmpty(t, ctx.Crawl.Endpoints, "should extract endpoints with params")
	foundParamEndpoint := false
	for _, ep := range ctx.Crawl.Endpoints {
		if strings.Contains(ep.URL, "sort=") {
			foundParamEndpoint = true
			assert.Contains(t, ep.Params, "sort")
			assert.Contains(t, ep.Params, "page")
		}
	}
	assert.True(t, foundParamEndpoint, "should find page2?sort=asc&page=1 endpoint")
	assert.Len(t, ctx.Crawl.JSFiles, 2)

	// Fuzzing
	assert.NotEmpty(t, ctx.Fuzzing.Directories, "should have discovered directories from meta-paths")
	assert.NotEmpty(t, ctx.Fuzzing.SensitiveFiles, "should detect .env as sensitive")

	// Attack Surface — expanded fields
	assert.Equal(t, 2, ctx.AttackSurface.URLPatterns.XSSCandidates)
	assert.Equal(t, 1, ctx.AttackSurface.URLPatterns.SQLiCandidates)
	assert.Greater(t, ctx.AttackSurface.RiskScore, 0)
	assert.NotEmpty(t, ctx.AttackSurface.InjectableParams, "should extract injectable params from gf files")
	assert.NotEmpty(t, ctx.AttackSurface.AuthEndpoints, "should detect wp-login.php as auth endpoint")

	// OSINT
	assert.NotEmpty(t, ctx.OSINT.APILeaks, "should load api-leaks")
	assert.Len(t, ctx.OSINT.APILeaks, 2)

	// Initial Findings — now merges vulnscan + header vulns
	assert.GreaterOrEqual(t, len(ctx.InitialFindings.Nuclei), 2, "should include both vulnscan and header findings")
	templateIDs := make(map[string]bool)
	for _, f := range ctx.InitialFindings.Nuclei {
		templateIDs[f.TemplateID] = true
	}
	assert.True(t, templateIDs["CVE-2021-12345"], "should include vulnscan finding")
	assert.True(t, templateIDs["missing-csp"], "should include header vuln finding")

	// Scan Coverage
	assert.Contains(t, ctx.ScanCoverage.StagesCompleted, "subdomain_enum")
	assert.Contains(t, ctx.ScanCoverage.StagesCompleted, "http_probe")
}

func TestContextBuilderAPI(t *testing.T) {
	base := setupTestWorkspace(t)

	builder := newContextBuilder(base, "example.com", "example.com")
	builder.loadDataSources()

	ctx := builder.buildContext("api.example.com")

	assert.True(t, ctx.Web.Reachable)
	assert.Equal(t, "API Gateway", *ctx.Web.Title)
	assert.Nil(t, ctx.Technology.WAF)
	assert.Contains(t, ctx.Technology.Languages, "Python")
	assert.Contains(t, ctx.Technology.Frameworks, "Flask")
	assert.Empty(t, ctx.Network.TLS)

	assert.GreaterOrEqual(t, len(ctx.InitialFindings.Nuclei), 1)

	// API routes from api-docs and crawled links
	assert.NotEmpty(t, ctx.AttackSurface.APIRoutes, "should detect API routes for api.example.com")
	assert.NotEmpty(t, ctx.AttackSurface.AuthEndpoints, "should detect /api/auth/login")

	// Crawl should show api subdomain URLs
	assert.Equal(t, 2, ctx.Crawl.URLsDiscovered)

	// No WAF = higher risk
	assert.GreaterOrEqual(t, ctx.AttackSurface.RiskScore, 20)
}

func TestContextBuilderNoData(t *testing.T) {
	base := setupTestWorkspace(t)

	builder := newContextBuilder(base, "example.com", "example.com")
	builder.loadDataSources()

	ctx := builder.buildContext("mail.example.com")

	assert.False(t, ctx.Web.Reachable)
	assert.Nil(t, ctx.Web.URL)
	assert.Empty(t, ctx.InitialFindings.Nuclei)
	assert.Empty(t, ctx.Network.IPAddresses)
	assert.Equal(t, 0, ctx.Crawl.URLsDiscovered)
	assert.Empty(t, ctx.Crawl.Endpoints)
	assert.Empty(t, ctx.Crawl.JSFiles)
	assert.NotEmpty(t, ctx.Fuzzing.Directories, "meta-paths are workspace-wide, included for all subdomains")
	assert.Empty(t, ctx.AttackSurface.InjectableParams)
	assert.Empty(t, ctx.AttackSurface.AuthEndpoints)
	assert.Empty(t, ctx.AttackSurface.BrokenLinks)
}

func TestContextJSON(t *testing.T) {
	base := setupTestWorkspace(t)

	builder := newContextBuilder(base, "example.com", "example.com")
	builder.loadDataSources()

	ctx := builder.buildContext("www.example.com")

	data, err := json.MarshalIndent(ctx, "", "  ")
	require.NoError(t, err)

	var parsed SubdomainContext
	require.NoError(t, json.Unmarshal(data, &parsed))

	assert.Equal(t, ctx.Meta.Subdomain, parsed.Meta.Subdomain)
	assert.Equal(t, ctx.Version, parsed.Version)
	assert.Equal(t, len(ctx.InitialFindings.Nuclei), len(parsed.InitialFindings.Nuclei))
}

func TestNoSubdomains(t *testing.T) {
	base := t.TempDir()
	require.NoError(t, os.MkdirAll(filepath.Join(base, "subdomain"), 0o755))
	writeFile(t, base, "subdomain/subdomain-empty.com.txt", "")

	contextDir := filepath.Join(base, "subdomain-context")
	_, err := GenerateSubdomainContext(base, "empty.com", "empty.com", contextDir)
	assert.Error(t, err)
	assert.Contains(t, err.Error(), "no subdomains found")
}

func TestExtractSubdomainHost(t *testing.T) {
	tests := []struct {
		input    string
		expected string
	}{
		{"https://www.example.com/path", "www.example.com"},
		{"http://api.example.com:8080", "api.example.com"},
		{"www.example.com", "www.example.com"},
		{"https://UPPER.example.com", "upper.example.com"},
		{"  https://trimmed.example.com  ", "trimmed.example.com"},
	}

	for _, tt := range tests {
		t.Run(tt.input, func(t *testing.T) {
			assert.Equal(t, tt.expected, extractSubdomainHost(tt.input))
		})
	}
}

func TestReadJSONLFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "test.jsonl")

	content := `{"url":"https://a.com","host":"1.2.3.4","status_code":200}
{"url":"https://b.com","host":"5.6.7.8","status_code":301}
invalid json line
{"url":"https://c.com","host":"9.0.1.2","status_code":404}
`
	require.NoError(t, os.WriteFile(path, []byte(content), 0o644))

	records, err := readJSONLFile[httpxRecord](path)
	require.NoError(t, err)
	assert.Len(t, records, 3)
	assert.Equal(t, "https://a.com", records[0].URL)
	assert.Equal(t, 301, records[1].StatusCode)
}

func TestNucleiHostMatching(t *testing.T) {
	base := setupTestWorkspace(t)
	builder := newContextBuilder(base, "example.com", "example.com")
	builder.loadDataSources()

	wwwVulns := builder.vulnIndex["www.example.com"]
	apiVulns := builder.vulnIndex["api.example.com"]

	assert.Len(t, wwwVulns, 1)
	assert.Equal(t, "CVE-2021-12345", wwwVulns[0].TemplateID)
	assert.Len(t, apiVulns, 1)
	assert.Equal(t, "missing-hsts", apiVulns[0].TemplateID)
}
