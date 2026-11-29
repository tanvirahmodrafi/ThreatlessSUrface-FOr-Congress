package functions

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/dop251/goja"
	"go.uber.org/zap"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/core"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/ThreatlessHQ/tango/v5/internal/logger"
	"github.com/ThreatlessHQ/tango/v5/internal/terminal"
)

// SubdomainContext is the per-subdomain context file produced by the ASM pipeline (Phase 1).
// Serves as the data contract between attack surface management and AI-powered
// vulnerability scanning (Phase 2).
type SubdomainContext struct {
	Version         string               `json:"version"`
	Meta            ContextMeta          `json:"meta"`
	DNS             ContextDNS           `json:"dns"`
	Network         ContextNetwork       `json:"network"`
	Technology      ContextTechnology    `json:"technology"`
	Web             ContextWeb           `json:"web"`
	Crawl           ContextCrawl         `json:"crawl"`
	Fuzzing         ContextFuzzing       `json:"fuzzing"`
	AttackSurface   ContextAttackSurface `json:"attack_surface"`
	OSINT           ContextOSINT         `json:"osint"`
	InitialFindings ContextFindings      `json:"initial_findings"`
	ScanCoverage    ContextScanCoverage  `json:"scan_coverage"`
}

type ContextMeta struct {
	Subdomain        string   `json:"subdomain"`
	RootDomain       string   `json:"root_domain"`
	CreatedAt        string   `json:"created_at"`
	PipelineVersion  string   `json:"pipeline_version"`
	DiscoverySources []string `json:"discovery_sources"`
}

type ContextDNS struct {
	Resolved bool     `json:"resolved"`
	A        []string `json:"a"`
	AAAA     []string `json:"aaaa"`
	CNAME    []string `json:"cname"`
}

type ContextIPAddress struct {
	IP      string  `json:"ip"`
	Version string  `json:"version"`
	ASN     *int    `json:"asn,omitempty"`
	Org     *string `json:"org,omitempty"`
}

type ContextPort struct {
	Port     int    `json:"port"`
	State    string `json:"state"`
	Protocol string `json:"protocol"`
	Service  string `json:"service,omitempty"`
}

type ContextOriginIP struct {
	IP         string `json:"ip"`
	Method     string `json:"method"`
	Confidence string `json:"confidence"`
	Validated  bool   `json:"validated"`
}

type ContextTLSInfo struct {
	Port            int      `json:"port"`
	SubjectCN       string   `json:"subject_cn,omitempty"`
	Issuer          string   `json:"issuer,omitempty"`
	SAN             []string `json:"san,omitempty"`
	Expired         *bool    `json:"expired,omitempty"`
	SelfSigned      *bool    `json:"self_signed,omitempty"`
	ProtocolVersion string   `json:"protocol_version,omitempty"`
	CipherSuite     string   `json:"cipher_suite,omitempty"`
}

type ContextNetwork struct {
	IPAddresses []ContextIPAddress `json:"ip_addresses"`
	Ports       []ContextPort      `json:"ports"`
	OriginIPs   []ContextOriginIP  `json:"origin_ips"`
	TLS         []ContextTLSInfo   `json:"tls"`
}

type ContextWAFDetails struct {
	Product        string          `json:"product,omitempty"`
	EvasionProfile *ContextEvasion `json:"evasion_profile,omitempty"`
}

type ContextEvasion struct {
	NucleiFlags string `json:"nuclei_flags,omitempty"`
}

type ContextHeaders struct {
	Server                  *string `json:"server"`
	XPoweredBy              *string `json:"x_powered_by"`
	XFrameOptions           *string `json:"x_frame_options"`
	ContentSecurityPolicy   *string `json:"content_security_policy"`
	StrictTransportSecurity *string `json:"strict_transport_security"`
	XContentTypeOptions     *string `json:"x_content_type_options"`
}

type ContextTechnology struct {
	WAF             *string            `json:"waf"`
	WAFDetails      *ContextWAFDetails `json:"waf_details,omitempty"`
	CDN             *string            `json:"cdn"`
	WebServer       *string            `json:"web_server"`
	Frameworks      []string           `json:"frameworks"`
	Languages       []string           `json:"languages"`
	CMS             *string            `json:"cms"`
	RawFingerprints []string           `json:"raw_fingerprints"`
	Headers         ContextHeaders     `json:"headers"`
}

type ContextWeb struct {
	Reachable      bool    `json:"reachable"`
	URL            *string `json:"url"`
	StatusCode     *int    `json:"status_code"`
	Title          *string `json:"title"`
	ContentLength  *int    `json:"content_length"`
	ContentType    *string `json:"content_type"`
	FaviconHash    *string `json:"favicon_hash"`
	ScreenshotPath *string `json:"screenshot_path,omitempty"`
}

type ContextEndpoint struct {
	URL    string   `json:"url"`
	Method string   `json:"method,omitempty"`
	Params []string `json:"params,omitempty"`
}

type ContextCrawl struct {
	URLsDiscovered int               `json:"urls_discovered"`
	Endpoints      []ContextEndpoint `json:"endpoints"`
	JSFiles        []string          `json:"js_files"`
}

type ContextFuzzing struct {
	Directories    []ContextFuzzResult `json:"directories"`
	SensitiveFiles []string            `json:"sensitive_files"`
}

type ContextFuzzResult struct {
	URL        string `json:"url"`
	StatusCode int    `json:"status_code,omitempty"`
}

type ContextInjectableParam struct {
	URL              string   `json:"url"`
	Param            string   `json:"param"`
	CandidateAttacks []string `json:"candidate_attacks,omitempty"`
}

type ContextOSINT struct {
	APILeaks      []string              `json:"api_leaks"`
	OSINTFindings []ContextNucleiResult `json:"findings"`
}

type ContextURLPatterns struct {
	XSSCandidates      int `json:"xss_candidates"`
	SQLiCandidates     int `json:"sqli_candidates"`
	SSRFCandidates     int `json:"ssrf_candidates"`
	LFICandidates      int `json:"lfi_candidates"`
	RedirectCandidates int `json:"redirect_candidates"`
	IDORCandidates     int `json:"idor_candidates"`
	RCECandidates      int `json:"rce_candidates"`
	SSTICandidates     int `json:"ssti_candidates"`
	InterestingParams  int `json:"interesting_params"`
}

type RiskScoreBreakdown struct {
	BusinessCriticality float64 `json:"business_criticality"`
	ExposureFindings    float64 `json:"exposure_findings"`
	Accessibility       float64 `json:"accessibility"`
	Freshness           float64 `json:"freshness"`
	TechRisk            float64 `json:"tech_risk"`
}

type ContextAttackSurface struct {
	InjectableParams   []ContextInjectableParam `json:"injectable_parameters"`
	AuthEndpoints      []string                 `json:"auth_endpoints"`
	APIRoutes          []string                 `json:"api_routes"`
	BrokenLinks        []string                 `json:"broken_links"`
	URLPatterns        ContextURLPatterns       `json:"url_patterns"`
	RiskScore          int                      `json:"risk_score"`
	RiskScoreBreakdown *RiskScoreBreakdown      `json:"risk_score_breakdown,omitempty"`
}

type ContextNucleiResult struct {
	TemplateID     string                `json:"template_id"`
	Name           string                `json:"name,omitempty"`
	Severity       string                `json:"severity"`
	Type           string                `json:"type"`
	MatchedAt      string                `json:"matched_at"`
	Tags           []string              `json:"tags,omitempty"`
	Reference      []string              `json:"reference,omitempty"`
	Classification ContextClassification `json:"classification"`
}

type ContextClassification struct {
	CVEID     *string  `json:"cve_id"`
	CWEID     *string  `json:"cwe_id"`
	CVSSScore *float64 `json:"cvss_score"`
}

type ContextFindings struct {
	Nuclei []ContextNucleiResult `json:"nuclei"`
}

type ContextScanCoverage struct {
	StagesCompleted []string `json:"stages_completed"`
}

// --- Data source record types ---

type httpxRecord struct {
	URL           string      `json:"url"`
	Input         string      `json:"input"`
	Host          string      `json:"host"`
	Port          string      `json:"port"`
	Scheme        string      `json:"scheme"`
	StatusCode    int         `json:"status_code"`
	Title         string      `json:"title"`
	WebServer     string      `json:"webserver"`
	Tech          []string    `json:"tech"`
	CDNName       string      `json:"cdn_name"`
	CDNType       string      `json:"cdn_type"`
	ContentLength int         `json:"content_length"`
	ContentType   string      `json:"content_type"`
	A             interface{} `json:"a"`
	AAAA          interface{} `json:"aaaa"`
	CNAME         interface{} `json:"cname"`
	TLS           *httpxTLS   `json:"tls"`
	Hash          *httpxHash  `json:"hash"`
}

type httpxTLS struct {
	SubjectCN  string   `json:"subject_cn"`
	IssuerCN   string   `json:"issuer_cn"`
	SubjectAN  []string `json:"subject_an"`
	NotAfter   string   `json:"not_after"`
	NotBefore  string   `json:"not_before"`
	Version    string   `json:"version"`
	Cipher     string   `json:"cipher"`
	SelfSigned bool     `json:"self_signed"`
}

type httpxHash struct {
	BodyMMH3 string `json:"body_mmh3"`
}

type nucleiRecord struct {
	TemplateID       string      `json:"template-id"`
	Host             string      `json:"host"`
	MatchedAt        string      `json:"matched-at"`
	Type             string      `json:"type"`
	ExtractedResults []string    `json:"extracted-results"`
	Info             *nucleiInfo `json:"info"`
}

type nucleiInfo struct {
	Name           string           `json:"name"`
	Severity       string           `json:"severity"`
	Tags           []string         `json:"tags"`
	Reference      interface{}      `json:"reference"`
	Classification *nucleiClassInfo `json:"classification"`
}

type nucleiClassInfo struct {
	CWEID     interface{} `json:"cwe-id"`
	CVEID     interface{} `json:"cve-id"`
	CVSSScore interface{} `json:"cvss-score"`
}

type wafMapRecord struct {
	URL            string `json:"url"`
	WAFProduct     string `json:"waf_product"`
	EvasionProfile string `json:"evasion_profile"`
}

// --- Data loading ---

func readJSONLFile[T any](path string) ([]T, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer func() { _ = f.Close() }()

	var records []T
	scanner := bufio.NewScanner(f)
	scanner.Buffer(make([]byte, 1024*1024), 1024*1024)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var rec T
		if err := json.Unmarshal([]byte(line), &rec); err != nil {
			continue
		}
		records = append(records, rec)
	}
	return records, scanner.Err()
}

func readLines(path string) []string {
	f, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer func() { _ = f.Close() }()

	var lines []string
	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line != "" {
			lines = append(lines, line)
		}
	}
	return lines
}

func countSubdomainInFile(path, subdomain string) int {
	f, err := os.Open(path)
	if err != nil {
		return 0
	}
	defer func() { _ = f.Close() }()

	count := 0
	lower := strings.ToLower(subdomain)
	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		if strings.Contains(strings.ToLower(scanner.Text()), lower) {
			count++
		}
	}
	return count
}

func extractSubdomainHost(input string) string {
	input = strings.TrimSpace(input)
	if !strings.Contains(input, "://") {
		input = "http://" + input
	}
	u, err := url.Parse(input)
	if err != nil {
		return input
	}
	return strings.ToLower(u.Hostname())
}

func coerceToStringSlice(v interface{}) []string {
	if v == nil {
		return nil
	}
	switch val := v.(type) {
	case string:
		if val != "" {
			return []string{val}
		}
		return nil
	case []interface{}:
		var result []string
		for _, item := range val {
			if s, ok := item.(string); ok && s != "" {
				result = append(result, s)
			}
		}
		return result
	case []string:
		return val
	}
	return nil
}

func strPtr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func intPtr(i int) *int {
	if i == 0 {
		return nil
	}
	return &i
}

// --- Context builder ---

type contextBuilder struct {
	outputDir   string
	targetSpace string
	target      string
	scanDate    string

	httpxIndex       map[string][]httpxRecord
	vulnIndex        map[string][]nucleiRecord
	wafIndex         map[string]wafMapRecord
	linksIndex       map[string][]string
	jsURLsIndex      map[string][]string
	jsEndpoints      []string
	apiDocsIndex     map[string][]string
	metaPaths        []string
	headerVulnIndex  map[string][]nucleiRecord
	osintVulnIndex   map[string][]nucleiRecord
	apiLeaks         []string
	brokenLinksIndex map[string][]string
	gfIndex          map[string]map[string][]string
}

func newContextBuilder(outputDir, targetSpace, target string) *contextBuilder {
	return &contextBuilder{
		outputDir:        outputDir,
		targetSpace:      targetSpace,
		target:           target,
		scanDate:         time.Now().UTC().Format(time.RFC3339),
		httpxIndex:       make(map[string][]httpxRecord),
		vulnIndex:        make(map[string][]nucleiRecord),
		wafIndex:         make(map[string]wafMapRecord),
		linksIndex:       make(map[string][]string),
		jsURLsIndex:      make(map[string][]string),
		apiDocsIndex:     make(map[string][]string),
		headerVulnIndex:  make(map[string][]nucleiRecord),
		osintVulnIndex:   make(map[string][]nucleiRecord),
		brokenLinksIndex: make(map[string][]string),
		gfIndex:          make(map[string]map[string][]string),
	}
}

func (cb *contextBuilder) loadDataSources() {
	ts := cb.targetSpace

	fpFile := filepath.Join(cb.outputDir, "fingerprint", "http-fingerprint-"+ts+".jsonl")
	if records, err := readJSONLFile[httpxRecord](fpFile); err == nil {
		for _, rec := range records {
			hostname := extractSubdomainHost(rec.Input)
			if hostname == "" {
				hostname = extractSubdomainHost(rec.URL)
			}
			cb.httpxIndex[hostname] = append(cb.httpxIndex[hostname], rec)
		}
	}

	vulnFile := filepath.Join(cb.outputDir, "vulnscan", "dedup", "unified-vulns-"+ts+".jsonl")
	if records, err := readJSONLFile[nucleiRecord](vulnFile); err == nil {
		for _, rec := range records {
			host := extractSubdomainHost(rec.Host)
			cb.vulnIndex[host] = append(cb.vulnIndex[host], rec)
		}
	}

	wafFile := filepath.Join(cb.outputDir, "waf-deep", "host-evasion-map-"+ts+".jsonl")
	if records, err := readJSONLFile[wafMapRecord](wafFile); err == nil {
		for _, rec := range records {
			hostname := extractSubdomainHost(rec.URL)
			cb.wafIndex[hostname] = rec
		}
	}

	linksFile := filepath.Join(cb.outputDir, "links", "links-"+ts+".txt")
	for _, line := range readLines(linksFile) {
		hostname := extractSubdomainHost(line)
		if hostname != "" {
			cb.linksIndex[hostname] = append(cb.linksIndex[hostname], line)
		}
	}

	jsURLsFile := filepath.Join(cb.outputDir, "js-api", "js-urls-"+ts+".txt")
	for _, line := range readLines(jsURLsFile) {
		hostname := extractSubdomainHost(line)
		if hostname != "" {
			cb.jsURLsIndex[hostname] = append(cb.jsURLsIndex[hostname], line)
		}
	}

	cb.jsEndpoints = readLines(filepath.Join(cb.outputDir, "js-api", "js-endpoints-"+ts+".txt"))

	apiDocsFile := filepath.Join(cb.outputDir, "js-api", "api-docs-"+ts+".txt")
	for _, line := range readLines(apiDocsFile) {
		clean := line
		if idx := strings.Index(clean, " (HTTP"); idx > 0 {
			clean = clean[:idx]
		}
		hostname := extractSubdomainHost(clean)
		if hostname != "" {
			cb.apiDocsIndex[hostname] = append(cb.apiDocsIndex[hostname], clean)
		}
	}

	cb.metaPaths = readLines(filepath.Join(cb.outputDir, "content-discovery", "meta-paths-"+ts+".txt"))

	headerFile := filepath.Join(cb.outputDir, "security-headers", "header-vulns-"+ts+".jsonl")
	if records, err := readJSONLFile[nucleiRecord](headerFile); err == nil {
		for _, rec := range records {
			host := extractSubdomainHost(rec.Host)
			cb.headerVulnIndex[host] = append(cb.headerVulnIndex[host], rec)
		}
	}

	osintFile := filepath.Join(cb.outputDir, "osint", "osint-vulns-"+ts+".jsonl")
	if records, err := readJSONLFile[nucleiRecord](osintFile); err == nil {
		for _, rec := range records {
			host := extractSubdomainHost(rec.Host)
			cb.osintVulnIndex[host] = append(cb.osintVulnIndex[host], rec)
		}
	}

	for _, line := range readLines(filepath.Join(cb.outputDir, "osint", "api-leaks-"+ts+".txt")) {
		if !strings.Contains(line, "\033") && !strings.Contains(line, "[0m") && len(line) > 3 {
			cb.apiLeaks = append(cb.apiLeaks, line)
		}
	}

	brokenFile := filepath.Join(cb.outputDir, "broken-links", "external-refs-"+ts+".txt")
	for _, line := range readLines(brokenFile) {
		hostname := extractSubdomainHost(line)
		if hostname != "" {
			cb.brokenLinksIndex[hostname] = append(cb.brokenLinksIndex[hostname], line)
		}
	}

	gfTypes := []string{"xss", "sqli", "ssrf", "lfi", "redirect", "idor", "rce", "ssti"}
	for _, gfType := range gfTypes {
		gfFile := filepath.Join(cb.outputDir, "url-intel", "gf-"+gfType+"-"+ts+".txt")
		for _, line := range readLines(gfFile) {
			hostname := extractSubdomainHost(line)
			if hostname == "" {
				continue
			}
			if cb.gfIndex[hostname] == nil {
				cb.gfIndex[hostname] = make(map[string][]string)
			}
			cb.gfIndex[hostname][gfType] = append(cb.gfIndex[hostname][gfType], line)
		}
	}
}

func (cb *contextBuilder) buildContext(subdomain string) *SubdomainContext {
	lower := strings.ToLower(subdomain)

	primary := cb.pickPrimary(lower)
	vulns := cb.vulnIndex[lower]
	waf, hasWAF := cb.wafIndex[lower]

	ctx := &SubdomainContext{
		Version: "1.0",
		Meta: ContextMeta{
			Subdomain:        subdomain,
			RootDomain:       cb.target,
			CreatedAt:        cb.scanDate,
			PipelineVersion:  core.VERSION,
			DiscoverySources: cb.discoverySources(subdomain),
		},
	}

	// DNS
	ctx.DNS = cb.buildDNS(primary)

	// Network
	ctx.Network = cb.buildNetwork(primary)

	// Technology
	ctx.Technology = cb.buildTechnology(primary, waf, hasWAF)

	// Web
	ctx.Web = cb.buildWeb(primary)

	// Crawl
	ctx.Crawl = cb.buildCrawl(lower)

	// Fuzzing
	ctx.Fuzzing = cb.buildFuzzing(lower)

	// Attack surface
	ctx.AttackSurface = cb.buildAttackSurface(subdomain, vulns, hasWAF, primary, lower)

	// OSINT
	ctx.OSINT = cb.buildOSINT(lower)

	// Initial findings  - merge vulnscan + header vulns + osint vulns
	allVulns := append([]nucleiRecord{}, vulns...)
	allVulns = append(allVulns, cb.headerVulnIndex[lower]...)
	allVulns = append(allVulns, cb.osintVulnIndex[lower]...)
	ctx.InitialFindings = cb.buildFindings(allVulns)

	// Scan coverage
	ctx.ScanCoverage.StagesCompleted = cb.detectStages()

	return ctx
}

func (cb *contextBuilder) pickPrimary(hostname string) *httpxRecord {
	records := cb.httpxIndex[hostname]
	if len(records) == 0 {
		return nil
	}

	// prefer HTTPS record
	for i := range records {
		if records[i].Scheme == "https" {
			return &records[i]
		}
	}
	return &records[0]
}

func (cb *contextBuilder) buildDNS(primary *httpxRecord) ContextDNS {
	dns := ContextDNS{
		A:     []string{},
		AAAA:  []string{},
		CNAME: []string{},
	}

	if primary == nil {
		return dns
	}

	dns.Resolved = primary.Host != ""

	aRecords := coerceToStringSlice(primary.A)
	if len(aRecords) > 0 {
		dns.A = aRecords
	} else if primary.Host != "" {
		dns.A = []string{primary.Host}
	}

	if aaaa := coerceToStringSlice(primary.AAAA); len(aaaa) > 0 {
		dns.AAAA = aaaa
	}

	if cname := coerceToStringSlice(primary.CNAME); len(cname) > 0 {
		dns.CNAME = cname
	}

	return dns
}

func (cb *contextBuilder) buildNetwork(primary *httpxRecord) ContextNetwork {
	net := ContextNetwork{
		IPAddresses: []ContextIPAddress{},
		Ports:       []ContextPort{},
		OriginIPs:   []ContextOriginIP{},
		TLS:         []ContextTLSInfo{},
	}

	if primary == nil {
		return net
	}

	// IP addresses from A records or host
	seen := make(map[string]bool)
	for _, ip := range coerceToStringSlice(primary.A) {
		if !seen[ip] {
			net.IPAddresses = append(net.IPAddresses, ContextIPAddress{IP: ip, Version: "v4"})
			seen[ip] = true
		}
	}
	if primary.Host != "" && !seen[primary.Host] {
		net.IPAddresses = append(net.IPAddresses, ContextIPAddress{IP: primary.Host, Version: "v4"})
	}

	// TLS info
	if primary.TLS != nil {
		expired := primary.TLS.NotAfter != "" && primary.TLS.NotAfter < cb.scanDate
		tls := ContextTLSInfo{
			Port:            443,
			SubjectCN:       primary.TLS.SubjectCN,
			Issuer:          primary.TLS.IssuerCN,
			SAN:             primary.TLS.SubjectAN,
			Expired:         &expired,
			SelfSigned:      &primary.TLS.SelfSigned,
			ProtocolVersion: primary.TLS.Version,
			CipherSuite:     primary.TLS.Cipher,
		}
		if len(tls.SAN) == 0 {
			tls.SAN = []string{}
		}
		net.TLS = append(net.TLS, tls)
	}

	// Origin IPs from CDN bypass
	originFile := filepath.Join(cb.outputDir, "cdn-bypass", "origin-ips-"+cb.targetSpace+".txt")
	for _, line := range readLines(originFile) {
		if strings.Contains(strings.ToLower(line), strings.ToLower(cb.target)) {
			net.OriginIPs = append(net.OriginIPs, ContextOriginIP{
				IP:         strings.TrimSpace(line),
				Method:     "cdn-bypass",
				Confidence: "medium",
				Validated:  false,
			})
		}
	}

	return net
}

var frameworkPatterns = []string{
	"React", "Angular", "Vue", "Next", "Nuxt", "Django", "Flask",
	"Laravel", "Rails", "Spring", "Express", "Svelte", "jQuery",
	"Bootstrap", "Tailwind",
}

var languagePatterns = []string{
	"PHP", "Python", "Java", "Ruby", "Node.js", "Go", "C#", "ASP.NET", "Perl",
}

var cmsPatterns = []string{
	"WordPress", "Drupal", "Joomla", "Magento", "Shopify", "Wix",
	"Squarespace", "Ghost", "Strapi",
}

func matchTech(tech []string, patterns []string) []string {
	var matched []string
	for _, t := range tech {
		tLower := strings.ToLower(t)
		for _, p := range patterns {
			if strings.Contains(tLower, strings.ToLower(p)) {
				matched = append(matched, t)
				break
			}
		}
	}
	return matched
}

func (cb *contextBuilder) buildTechnology(primary *httpxRecord, waf wafMapRecord, hasWAF bool) ContextTechnology {
	tech := ContextTechnology{
		Frameworks:      []string{},
		Languages:       []string{},
		RawFingerprints: []string{},
	}

	if primary == nil {
		return tech
	}

	tech.WebServer = strPtr(primary.WebServer)
	tech.CDN = strPtr(primary.CDNName)
	tech.RawFingerprints = primary.Tech
	if tech.RawFingerprints == nil {
		tech.RawFingerprints = []string{}
	}

	tech.Frameworks = matchTech(primary.Tech, frameworkPatterns)
	if tech.Frameworks == nil {
		tech.Frameworks = []string{}
	}
	tech.Languages = matchTech(primary.Tech, languagePatterns)
	if tech.Languages == nil {
		tech.Languages = []string{}
	}

	cmsList := matchTech(primary.Tech, cmsPatterns)
	if len(cmsList) > 0 {
		tech.CMS = &cmsList[0]
	}

	tech.Headers = ContextHeaders{
		Server: strPtr(primary.WebServer),
	}

	if hasWAF {
		tech.WAF = strPtr(waf.WAFProduct)
		tech.WAFDetails = &ContextWAFDetails{
			Product: waf.WAFProduct,
		}
		if waf.EvasionProfile != "" {
			tech.WAFDetails.EvasionProfile = &ContextEvasion{
				NucleiFlags: waf.EvasionProfile,
			}
		}
	} else if primary.CDNType == "waf" {
		wafName := primary.CDNName
		if wafName == "" {
			wafName = primary.WebServer
		}
		tech.WAF = strPtr(wafName)
	}

	return tech
}

func (cb *contextBuilder) buildWeb(primary *httpxRecord) ContextWeb {
	web := ContextWeb{}
	if primary == nil {
		return web
	}

	web.Reachable = primary.StatusCode > 0
	web.URL = strPtr(primary.URL)
	if primary.StatusCode > 0 {
		web.StatusCode = intPtr(primary.StatusCode)
	}
	web.Title = strPtr(primary.Title)
	if primary.ContentLength > 0 {
		web.ContentLength = intPtr(primary.ContentLength)
	}
	web.ContentType = strPtr(primary.ContentType)
	if primary.Hash != nil {
		web.FaviconHash = strPtr(primary.Hash.BodyMMH3)
	}

	return web
}

func parseURLEndpoint(rawURL string) *ContextEndpoint {
	u, err := url.Parse(rawURL)
	if err != nil {
		return nil
	}
	params := u.Query()
	if len(params) == 0 {
		return nil
	}
	var paramNames []string
	for k := range params {
		paramNames = append(paramNames, k)
	}
	return &ContextEndpoint{
		URL:    rawURL,
		Method: "GET",
		Params: paramNames,
	}
}

var authPatterns = []string{
	"/login", "/signin", "/sign-in", "/auth", "/signup", "/sign-up",
	"/register", "/password", "/oauth", "/sso", "/api/auth",
	"/wp-login", "/admin/login", "/user/login", "/account/login",
}

func isAuthEndpoint(rawURL string) bool {
	lower := strings.ToLower(rawURL)
	for _, p := range authPatterns {
		if strings.Contains(lower, p) {
			return true
		}
	}
	return false
}

func isAPIRoute(rawURL string) bool {
	lower := strings.ToLower(rawURL)
	patterns := []string{"/api/", "/v1/", "/v2/", "/v3/", "/graphql", "/rest/", "/json/"}
	for _, p := range patterns {
		if strings.Contains(lower, p) {
			return true
		}
	}
	return false
}

var sensitivePathPatterns = []string{
	".env", ".git/", ".htaccess", ".htpasswd", "wp-config", ".DS_Store",
	"config.php", "database.yml", ".svn/", "backup", ".bak",
	"phpinfo", "server-status", "server-info", "elmah.axd",
	".sql", "dump", "debug", "trace", "test",
}

func isSensitivePath(path string) bool {
	lower := strings.ToLower(path)
	for _, p := range sensitivePathPatterns {
		if strings.Contains(lower, p) {
			return true
		}
	}
	return false
}

func (cb *contextBuilder) buildCrawl(hostname string) ContextCrawl {
	links := cb.linksIndex[hostname]
	crawl := ContextCrawl{
		URLsDiscovered: len(links),
		Endpoints:      []ContextEndpoint{},
		JSFiles:        []string{},
	}

	seen := make(map[string]bool)
	for _, link := range links {
		ep := parseURLEndpoint(link)
		if ep != nil && !seen[ep.URL] && len(crawl.Endpoints) < 500 {
			crawl.Endpoints = append(crawl.Endpoints, *ep)
			seen[ep.URL] = true
		}
	}

	jsURLs := cb.jsURLsIndex[hostname]
	jsSeen := make(map[string]bool)
	for _, js := range jsURLs {
		if !jsSeen[js] {
			crawl.JSFiles = append(crawl.JSFiles, js)
			jsSeen[js] = true
		}
	}

	return crawl
}

func (cb *contextBuilder) buildFuzzing(hostname string) ContextFuzzing {
	fuzzing := ContextFuzzing{
		Directories:    []ContextFuzzResult{},
		SensitiveFiles: []string{},
	}

	for _, path := range cb.metaPaths {
		if len(fuzzing.Directories) >= 100 {
			break
		}
		fuzzing.Directories = append(fuzzing.Directories, ContextFuzzResult{
			URL: path,
		})
	}

	seen := make(map[string]bool)
	for _, link := range cb.linksIndex[hostname] {
		if isSensitivePath(link) && !seen[link] {
			fuzzing.SensitiveFiles = append(fuzzing.SensitiveFiles, link)
			seen[link] = true
		}
	}
	for _, path := range cb.metaPaths {
		if isSensitivePath(path) && !seen[path] {
			fuzzing.SensitiveFiles = append(fuzzing.SensitiveFiles, path)
			seen[path] = true
		}
	}

	return fuzzing
}

func (cb *contextBuilder) buildOSINT(hostname string) ContextOSINT {
	osint := ContextOSINT{
		APILeaks:      []string{},
		OSINTFindings: []ContextNucleiResult{},
	}

	osint.APILeaks = cb.apiLeaks
	if osint.APILeaks == nil {
		osint.APILeaks = []string{}
	}

	for _, rec := range cb.osintVulnIndex[hostname] {
		result := convertNucleiToContext(rec)
		osint.OSINTFindings = append(osint.OSINTFindings, result)
	}

	return osint
}

func convertNucleiToContext(v nucleiRecord) ContextNucleiResult {
	result := ContextNucleiResult{
		TemplateID: v.TemplateID,
		Type:       v.Type,
		MatchedAt:  v.MatchedAt,
		Severity:   "info",
		Tags:       []string{},
		Reference:  []string{},
	}

	if v.Info != nil {
		result.Name = v.Info.Name
		if v.Info.Severity != "" {
			result.Severity = v.Info.Severity
		}
		if len(v.Info.Tags) > 0 {
			result.Tags = v.Info.Tags
		}
		if refs := coerceToStringSlice(v.Info.Reference); len(refs) > 0 {
			result.Reference = refs
		}
		if v.Info.Classification != nil {
			if cveStr, ok := v.Info.Classification.CVEID.(string); ok && cveStr != "" {
				result.Classification.CVEID = &cveStr
			}
			if cweStr, ok := v.Info.Classification.CWEID.(string); ok && cweStr != "" {
				result.Classification.CWEID = &cweStr
			}
			switch score := v.Info.Classification.CVSSScore.(type) {
			case float64:
				if score > 0 {
					result.Classification.CVSSScore = &score
				}
			case json.Number:
				if f, err := score.Float64(); err == nil && f > 0 {
					result.Classification.CVSSScore = &f
				}
			}
		}
	}

	if result.Classification.CVEID == nil && strings.HasPrefix(v.TemplateID, "CVE-") {
		cve := v.TemplateID
		result.Classification.CVEID = &cve
	}

	return result
}

func (cb *contextBuilder) buildAttackSurface(subdomain string, vulns []nucleiRecord, hasWAF bool, primary *httpxRecord, hostname string) ContextAttackSurface {
	gfData := cb.gfIndex[hostname]

	patterns := ContextURLPatterns{
		XSSCandidates:      len(gfData["xss"]),
		SQLiCandidates:     len(gfData["sqli"]),
		SSRFCandidates:     len(gfData["ssrf"]),
		LFICandidates:      len(gfData["lfi"]),
		RedirectCandidates: len(gfData["redirect"]),
		IDORCandidates:     len(gfData["idor"]),
		RCECandidates:      len(gfData["rce"]),
		SSTICandidates:     len(gfData["ssti"]),
	}

	ts := cb.targetSpace
	patterns.InterestingParams = countSubdomainInFile(
		filepath.Join(cb.outputDir, "url-intel", "gf-interestingparams-"+ts+".txt"), subdomain)

	// Injectable parameters from gf pattern matches
	var injectableParams []ContextInjectableParam
	seen := make(map[string]bool)
	for attackType, urls := range gfData {
		for _, rawURL := range urls {
			u, err := url.Parse(rawURL)
			if err != nil {
				continue
			}
			for param := range u.Query() {
				key := param + "|" + rawURL
				if seen[key] || len(injectableParams) >= 200 {
					continue
				}
				seen[key] = true
				injectableParams = append(injectableParams, ContextInjectableParam{
					URL:              rawURL,
					Param:            param,
					CandidateAttacks: []string{attackType},
				})
			}
		}
	}

	// Auth endpoints from crawled links
	var authEndpoints []string
	authSeen := make(map[string]bool)
	for _, link := range cb.linksIndex[hostname] {
		if isAuthEndpoint(link) && !authSeen[link] {
			authEndpoints = append(authEndpoints, link)
			authSeen[link] = true
		}
	}

	// API routes from api-docs, js-endpoints, and crawled links
	var apiRoutes []string
	apiSeen := make(map[string]bool)
	for _, doc := range cb.apiDocsIndex[hostname] {
		if !apiSeen[doc] {
			apiRoutes = append(apiRoutes, doc)
			apiSeen[doc] = true
		}
	}
	for _, ep := range cb.jsEndpoints {
		if !apiSeen[ep] {
			apiRoutes = append(apiRoutes, ep)
			apiSeen[ep] = true
		}
	}
	for _, link := range cb.linksIndex[hostname] {
		if isAPIRoute(link) && !apiSeen[link] {
			apiRoutes = append(apiRoutes, link)
			apiSeen[link] = true
		}
	}

	brokenLinks := cb.brokenLinksIndex[hostname]
	if brokenLinks == nil {
		brokenLinks = []string{}
	}
	if injectableParams == nil {
		injectableParams = []ContextInjectableParam{}
	}
	if authEndpoints == nil {
		authEndpoints = []string{}
	}
	if apiRoutes == nil {
		apiRoutes = []string{}
	}

	// Weighted attack surface scoring (0-100 per factor, then combined)
	var businessCrit float64
	if len(authEndpoints) > 0 {
		businessCrit += 25
	}
	if len(apiRoutes) > 3 {
		businessCrit += 25
	} else if len(apiRoutes) > 0 {
		businessCrit += 15
	}
	if primary != nil {
		titleLower := strings.ToLower(primary.Title)
		urlLower := strings.ToLower(primary.URL)
		for _, kw := range []string{"admin", "dashboard", "portal", "manage", "console", "panel"} {
			if strings.Contains(titleLower, kw) || strings.Contains(urlLower, kw) {
				businessCrit += 30
				break
			}
		}
		for _, kw := range []string{"payment", "billing", "checkout", "stripe", "paypal"} {
			if strings.Contains(titleLower, kw) || strings.Contains(urlLower, kw) {
				businessCrit += 20
				break
			}
		}
	}
	if businessCrit > 100 {
		businessCrit = 100
	}

	injectionCandidates := patterns.XSSCandidates + patterns.SQLiCandidates +
		patterns.SSRFCandidates + patterns.LFICandidates +
		patterns.RCECandidates + patterns.SSTICandidates

	var exposure float64
	critVulns := 0
	highVulns := 0
	for _, v := range vulns {
		if v.Info != nil {
			switch strings.ToLower(v.Info.Severity) {
			case "critical":
				critVulns++
			case "high":
				highVulns++
			}
		}
	}
	if critVulns > 0 {
		exposure += 40
	}
	if highVulns > 0 {
		exposure += 20
	}
	if len(vulns) > 5 {
		exposure += 15
	} else if len(vulns) > 0 {
		exposure += 10
	}
	if injectionCandidates > 10 {
		exposure += 15
	} else if injectionCandidates > 0 {
		exposure += 10
	}
	if !hasWAF {
		exposure += 10
	}
	if exposure > 100 {
		exposure = 100
	}

	var accessibility float64
	if !hasWAF {
		accessibility += 30
	}
	hasCDN := primary != nil && primary.CDNName != ""
	if !hasCDN {
		accessibility += 20
	}
	if primary != nil && primary.TLS == nil {
		accessibility += 25
	}
	if primary != nil && primary.StatusCode >= 200 && primary.StatusCode < 300 {
		accessibility += 15
	}
	if len(injectableParams) > 0 {
		accessibility += 10
	}
	if accessibility > 100 {
		accessibility = 100
	}

	var freshness float64
	if primary != nil && primary.StatusCode > 0 {
		freshness = 70
	} else {
		freshness = 30
	}

	var techRisk float64
	if primary != nil {
		for _, t := range primary.Tech {
			tLower := strings.ToLower(t)
			for _, risky := range []string{"wordpress", "drupal", "joomla", "php/5", "php/7.0", "php/7.1", "apache/2.2", "nginx/1.1", "tomcat/7", "tomcat/8.0"} {
				if strings.Contains(tLower, risky) {
					techRisk += 30
					break
				}
			}
		}
		if primary.WebServer != "" {
			wsLower := strings.ToLower(primary.WebServer)
			for _, old := range []string{"iis/6", "iis/7", "apache/2.2"} {
				if strings.Contains(wsLower, old) {
					techRisk += 20
					break
				}
			}
		}
	}
	missingHeaders := 0
	if primary != nil && primary.StatusCode > 0 {
		headerVulns := cb.headerVulnIndex[hostname]
		if len(headerVulns) > 0 {
			secHeaders := map[string]bool{
				"missing-x-frame-options":           true,
				"missing-content-security-policy":   true,
				"missing-strict-transport-security": true,
				"missing-x-content-type-options":    true,
			}
			for _, v := range headerVulns {
				if secHeaders[strings.ToLower(v.TemplateID)] {
					missingHeaders++
				}
			}
		}
	}
	if techRisk > 0 || missingHeaders > 2 {
		techRisk += float64(missingHeaders) * 5
	}
	if techRisk > 100 {
		techRisk = 100
	}

	weightedScore := businessCrit*0.30 + exposure*0.30 + accessibility*0.20 + freshness*0.10 + techRisk*0.10
	risk := int(weightedScore)
	if risk > 100 {
		risk = 100
	}
	breakdown := &RiskScoreBreakdown{
		BusinessCriticality: businessCrit,
		ExposureFindings:    exposure,
		Accessibility:       accessibility,
		Freshness:           freshness,
		TechRisk:            techRisk,
	}

	return ContextAttackSurface{
		InjectableParams:   injectableParams,
		AuthEndpoints:      authEndpoints,
		APIRoutes:          apiRoutes,
		BrokenLinks:        brokenLinks,
		URLPatterns:        patterns,
		RiskScore:          risk,
		RiskScoreBreakdown: breakdown,
	}
}

func (cb *contextBuilder) buildFindings(vulns []nucleiRecord) ContextFindings {
	findings := ContextFindings{
		Nuclei: []ContextNucleiResult{},
	}

	for _, v := range vulns {
		findings.Nuclei = append(findings.Nuclei, convertNucleiToContext(v))
	}

	return findings
}

func (cb *contextBuilder) discoverySources(subdomain string) []string {
	ts := cb.targetSpace
	var sources []string

	ctFile := filepath.Join(cb.outputDir, "subdomain", "ct-archive-"+ts+".txt")
	if countSubdomainInFile(ctFile, subdomain) > 0 {
		sources = append(sources, "certificate-transparency")
	}

	recursiveFile := filepath.Join(cb.outputDir, "recursive", "inscope-new-"+ts+".txt")
	if countSubdomainInFile(recursiveFile, subdomain) > 0 {
		sources = append(sources, "recursive-enum")
	}

	jsSubsFile := filepath.Join(cb.outputDir, "js-api", "js-subdomains-"+ts+".txt")
	if countSubdomainInFile(jsSubsFile, subdomain) > 0 {
		sources = append(sources, "js-analysis")
	}

	if len(sources) == 0 {
		sources = append(sources, "subfinder")
	}

	return sources
}

func (cb *contextBuilder) detectStages() []string {
	ts := cb.targetSpace
	var stages []string

	checks := []struct {
		stage string
		path  string
		isDir bool
	}{
		{"subdomain_enum", filepath.Join(cb.outputDir, "subdomain", "subdomain-"+ts+".txt"), false},
		{"subdomain_deep", filepath.Join(cb.outputDir, "subdomain-deep"), true},
		{"asn_cidr_enum", filepath.Join(cb.outputDir, "asn-cidr"), true},
		{"dns_resolution", filepath.Join(cb.outputDir, "probing", "dns-"+ts+".txt"), false},
		{"port_scan_passive", filepath.Join(cb.outputDir, "portscan-passive"), true},
		{"port_scan_active", filepath.Join(cb.outputDir, "portscan"), true},
		{"http_probe", filepath.Join(cb.outputDir, "fingerprint", "http-fingerprint-"+ts+".jsonl"), false},
		{"tech_detect", filepath.Join(cb.outputDir, "fingerprint", "http-fingerprint-"+ts+".jsonl"), false},
		{"waf_detect", filepath.Join(cb.outputDir, "waf-deep"), true},
		{"cdn_bypass", filepath.Join(cb.outputDir, "cdn-bypass"), true},
		{"cms_detect", filepath.Join(cb.outputDir, "cms-tech"), true},
		{"crawl", filepath.Join(cb.outputDir, "links", "links-"+ts+".txt"), false},
		{"js_analysis", filepath.Join(cb.outputDir, "js-api"), true},
		{"url_intelligence", filepath.Join(cb.outputDir, "url-intel"), true},
		{"dir_fuzzing", filepath.Join(cb.outputDir, "content-discovery"), true},
		{"nuclei_scan", filepath.Join(cb.outputDir, "vulnscan", "dedup", "unified-vulns-"+ts+".jsonl"), false},
		{"injection_scan", filepath.Join(cb.outputDir, "vulnscan", "injection"), true},
		{"access_bypass_scan", filepath.Join(cb.outputDir, "access-bypass"), true},
		{"ssl_deep_scan", filepath.Join(cb.outputDir, "vulnscan", "ssl-deep"), true},
		{"modern_vuln_scan", filepath.Join(cb.outputDir, "vulnscan", "modern"), true},
		{"broken_link_check", filepath.Join(cb.outputDir, "broken-links"), true},
		{"osint_scan", filepath.Join(cb.outputDir, "osint"), true},
	}

	seen := make(map[string]bool)
	for _, c := range checks {
		if seen[c.stage] {
			continue
		}
		var exists bool
		if c.isDir {
			info, err := os.Stat(c.path)
			exists = err == nil && info.IsDir()
		} else {
			info, err := os.Stat(c.path)
			exists = err == nil && !info.IsDir() && info.Size() > 0
		}
		if exists {
			stages = append(stages, c.stage)
			seen[c.stage] = true
		}
	}

	return stages
}

// GenerateSubdomainContext produces per-subdomain context JSON files.
// Called from workflow YAML as: generate_subdomain_context("workspace", "output_dir")
func GenerateSubdomainContext(outputDir, targetSpace, target, contextDir string) (int, error) {
	subFile := filepath.Join(outputDir, "subdomain", "subdomain-"+targetSpace+".txt")
	subdomains := readLines(subFile)
	if len(subdomains) == 0 {
		return 0, fmt.Errorf("no subdomains found in %s", subFile)
	}

	if err := os.MkdirAll(contextDir, 0o755); err != nil {
		return 0, fmt.Errorf("failed to create context dir: %w", err)
	}

	builder := newContextBuilder(outputDir, targetSpace, target)
	builder.loadDataSources()

	count := 0
	for _, sub := range subdomains {
		ctx := builder.buildContext(sub)

		data, err := json.MarshalIndent(ctx, "", "  ")
		if err != nil {
			logger.Get().Error("Failed to marshal context for "+sub, zap.Error(err))
			continue
		}

		outPath := filepath.Join(contextDir, sub+".json")
		if err := os.WriteFile(outPath, data, 0o644); err != nil {
			logger.Get().Error("Failed to write context for "+sub, zap.Error(err))
			continue
		}

		count++
	}

	return count, nil
}

// ComputeAttackSurfaceScores reads generated context files and updates asset scores in the database.
func ComputeAttackSurfaceScores(workspace, contextDir string) (int, error) {
	entries, err := os.ReadDir(contextDir)
	if err != nil {
		return 0, fmt.Errorf("failed to read context dir: %w", err)
	}

	ctx := context.Background()
	count := 0
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}

		data, err := os.ReadFile(filepath.Join(contextDir, entry.Name()))
		if err != nil {
			continue
		}

		var subCtx SubdomainContext
		if err := json.Unmarshal(data, &subCtx); err != nil {
			continue
		}

		score := float64(subCtx.AttackSurface.RiskScore)
		if score <= 0 {
			continue
		}

		subdomain := strings.TrimSuffix(entry.Name(), ".json")
		if err := database.UpdateAssetScore(ctx, workspace, subdomain, score); err != nil {
			logger.Get().Warn("Failed to update score for "+subdomain, zap.Error(err))
			continue
		}
		count++
	}

	return count, nil
}

// --- Script engine binding ---

func (vf *vmFunc) generateSubdomainContext(call goja.FunctionCall) goja.Value {
	logger.Get().Debug("Calling " + terminal.HiGreen("generate_subdomain_context"))

	if len(call.Arguments) < 2 {
		return vf.errorValue("generate_subdomain_context requires 2 arguments: workspace, output_dir")
	}

	workspace := call.Argument(0).String()
	contextDir := call.Argument(1).String()

	if workspace == "" || workspace == "undefined" {
		return vf.errorValue("workspace cannot be empty")
	}
	if contextDir == "" || contextDir == "undefined" {
		return vf.errorValue("output_dir cannot be empty")
	}

	vmCtx := vf.getContext()
	target := workspace
	if vmCtx != nil && vmCtx.target != "" {
		target = vmCtx.target
	}

	outputDir := filepath.Dir(contextDir)

	count, err := GenerateSubdomainContext(outputDir, workspace, target, contextDir)
	if err != nil {
		return vf.errorValue(fmt.Sprintf("generate_subdomain_context failed: %v", err))
	}

	logger.Get().Info("Generated subdomain context files",
		zap.Int("count", count),
		zap.String("dir", contextDir))
	return vf.vm.ToValue(count)
}

func (vf *vmFunc) computeAttackSurfaceScores(call goja.FunctionCall) goja.Value {
	logger.Get().Debug("Calling " + terminal.HiGreen("compute_attack_surface_scores"))

	if len(call.Arguments) < 2 {
		return vf.errorValue("compute_attack_surface_scores requires 2 arguments: workspace, context_dir")
	}

	workspace := call.Argument(0).String()
	contextDir := call.Argument(1).String()

	if workspace == "" || workspace == "undefined" {
		return vf.errorValue("workspace cannot be empty")
	}
	if contextDir == "" || contextDir == "undefined" {
		return vf.errorValue("context_dir cannot be empty")
	}

	count, err := ComputeAttackSurfaceScores(workspace, contextDir)
	if err != nil {
		return vf.errorValue(fmt.Sprintf("compute_attack_surface_scores failed: %v", err))
	}

	logger.Get().Info("Computed attack surface scores",
		zap.Int("updated", count),
		zap.String("workspace", workspace))
	return vf.vm.ToValue(count)
}

func (vf *vmFunc) getAuthContext(call goja.FunctionCall) goja.Value {
	logger.Get().Debug("Calling " + terminal.HiGreen("get_auth_context"))

	if len(call.Arguments) < 1 {
		return vf.errorValue("get_auth_context requires 1 argument: profile_name")
	}

	profileName := call.Argument(0).String()
	if profileName == "" || profileName == "undefined" {
		return vf.errorValue("profile_name cannot be empty")
	}

	cfg := config.Get()
	secret := cfg.Server.JWT.SecretSigningKey
	if secret == "" {
		secret = "tango-default-encryption-key"
	}

	authCtx, err := GetAuthContext(profileName, secret)
	if err != nil {
		return vf.errorValue(fmt.Sprintf("get_auth_context failed: %v", err))
	}

	return vf.vm.ToValue(map[string]interface{}{
		"profile_name": authCtx.ProfileName,
		"auth_type":    authCtx.AuthType,
		"credentials":  authCtx.Credentials,
	})
}
