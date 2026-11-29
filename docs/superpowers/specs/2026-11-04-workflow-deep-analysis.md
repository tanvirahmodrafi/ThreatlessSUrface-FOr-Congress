# CTEM Workflow Deep Analysis

Complete end-to-end analysis of the Tango CTEM workflow engine. Covers the
execution model, every data flow path, every broken connection, every
methodology gap, and the exact changes needed to make this the best ASM
workflow in existence.

## 1. Execution Model

### 1.1 How the Flow Actually Runs

The CTEM flow runs **once per target invocation**, not once per subdomain.

```
User Input
  |
  v
ctem.yaml (45 modules, 9 phases)
  |
  +-- Phase 1-2: Discover all subdomains from root domain
  |     Output: subdomain-{TS}.txt (list of all subdomains)
  |
  +-- Phase 3: Resolve + Probe ALL subdomains at once
  |     Output: http-{TS}.txt (all alive HTTP hosts)
  |
  +-- Phase 4-6: Fingerprint/Recon ALL hosts in bulk
  |     Output: fingerprint JSONL, links, JS endpoints, etc.
  |
  +-- Phase 7: Scan ALL hosts in bulk
  |     Output: per-scanner JSONL files
  |
  +-- Phase 8: Aggregate, dedup, split per-subdomain
        Output: findings/{subdomain}.json (per-host findings)
```

This is correct and efficient. Tools like nuclei, dalfox, and httpx are
designed to process bulk URL lists. Running them once against 500 hosts is
better than 500 separate invocations. The per-subdomain split happens at
the reporting stage.

### 1.2 Two Modes

**Autopilot** (`tango run -f ctem -t example.com`):
- Target is a domain string
- `!file_exists("{{Target}}")` is true, so discovery modules run
- Subdomain enumeration produces subdomain list
- DNS probing + HTTP fingerprinting creates `http-{TS}.txt`
- All 45 modules execute end-to-end

**Guided** (3-step):
1. `tango run -f ctem-discovery -t example.com` (discovery only)
2. User selects subdomains in dashboard (scoping + prioritization)
3. `tango run -f ctem-easm -t selected-subdomains.txt` (full EASM)
   - Target is a file
   - `file_exists("{{Target}}")` is true, so `do-util-normalize.yaml` runs
   - Normalize converts subdomain list to `http-{TS}.txt` via httpx probing
   - Same scanning pipeline as autopilot (minus discovery)

**Deep Scan** (`tango run -f ctem-deep-scan -t high-value-targets.txt`):
- Subset of high-value targets for AI-powered thorough scanning
- Runs: normalize, http-fp, spider, vuln, vuln-thorough, injection, XSS,
  redirect, SSRF, access-bypass, SSL-deep, modern-vulns, service, aggregate

### 1.3 The Key Pivot File

`{{Output}}/probing/http-{{TargetSpace}}.txt` is the central data file.
Every scanning module checks this file exists and has content before running.
It contains one HTTP/HTTPS URL per line, one per alive subdomain.

### 1.4 Per-Subdomain vs Bulk

| Operation | Granularity | Why |
|-----------|-------------|-----|
| Subdomain enum | Root domain | By definition |
| DNS resolution | Bulk (all subs) | massdns processes all at once |
| HTTP probing | Bulk | httpx takes a list |
| Fingerprinting | Bulk | httpx JSONL per host |
| Spider/crawl | Per-host (serial) | Katana crawls one target at a time |
| URL classification | Bulk | gf processes merged URL list |
| Nuclei scanning | Bulk | One nuclei run against all hosts |
| XSS scanning | Bulk | dalfox takes a URL list |
| Injection scanning | Per-URL (loop) | ffuf/commix per URL |
| SQLi scanning | Per-URL (loop) | ghauri per URL |
| Report generation | Per-subdomain | Findings split by host |

## 2. Complete Data Flow Map

### 2.1 Intelligence Producers (Phase 3-5)

```
tango-recon-http-fp
  PRODUCES:
    http-{TS}.txt                    --> consumed by: ALL scanning modules
    http-fingerprint-{TS}.jsonl      --> consumed by: tech-matched scan, WAF classification
    tech-tags-{TS}.txt               --> consumed by: tango-scan-vuln (tech-matched scan)
    cdn-hosts-{TS}.txt               --> consumed by: tango-scan-vuln (evasive mode split)
    waf-hosts-{TS}.txt               --> consumed by: tango-scan-vuln (evasive mode split)
    direct-hosts-{TS}.txt            --> consumed by: tango-scan-vuln (evasive mode split)

tango-recon-waf-deep
  PRODUCES:
    waf-classification-{TS}.jsonl    --> consumed by: NOTHING
    evasion-profiles-{TS}.json       --> consumed by: NOTHING
    host-evasion-map-{TS}.jsonl      --> consumed by: NOTHING  <-- CHAIN-1 BROKEN
    hosts-no-waf-{TS}.txt            --> consumed by: NOTHING
    hosts-waf-protected-{TS}.txt     --> consumed by: NOTHING
    hosts-waf-advanced-{TS}.txt      --> consumed by: NOTHING

tango-recon-url-intelligence
  PRODUCES:
    gf-xss-{TS}.txt                  --> consumed by: NOTHING  <-- CHAIN-3 BROKEN
    gf-sqli-{TS}.txt                 --> consumed by: NOTHING  <-- CHAIN-3 BROKEN
    gf-ssrf-{TS}.txt                 --> consumed by: NOTHING  <-- CHAIN-3 BROKEN
    gf-redirect-{TS}.txt             --> consumed by: NOTHING  <-- CHAIN-3 BROKEN
    gf-lfi-{TS}.txt                  --> consumed by: NOTHING  <-- CHAIN-3 BROKEN
    gf-idor-{TS}.txt                 --> consumed by: NOTHING
    gf-rce-{TS}.txt                  --> consumed by: NOTHING  <-- CHAIN-3 BROKEN
    gf-ssti-{TS}.txt                 --> consumed by: NOTHING  <-- CHAIN-3 BROKEN
    arjun-params-{TS}.json           --> consumed by: NOTHING  <-- CHAIN-4 BROKEN

tango-recon-js-api
  PRODUCES:
    js-endpoints-{TS}.txt            --> consumed by: NOTHING  <-- CHAIN-2 BROKEN
    js-secrets-{TS}.txt              --> consumed by: convert-js-secrets-to-vulns (same module)
    js-subdomains-{TS}.txt           --> consumed by: subdomain-{TS}.txt (appended)
    api-docs-{TS}.txt                --> consumed by: graphql-introspection (same module)
    js-secrets-vulns-{TS}.jsonl      --> consumed by: aggregate-report dedup

tango-recon-api-deep
  PRODUCES:
    swagger-deep-{TS}.jsonl          --> consumed by: NOTHING  <-- CHAIN-5 BROKEN
    grpc-services-{TS}.txt           --> consumed by: NOTHING
    llm-endpoints-{TS}.jsonl         --> consumed by: aggregate-report dedup
    websocket-endpoints-{TS}.txt     --> consumed by: NOTHING
    api-deep-vulns-{TS}.jsonl        --> consumed by: aggregate-report dedup
```

### 2.2 Intelligence Consumers (Phase 7 Scanners)

```
tango-scan-xss
  CONSUMES:
    links-{TS}.txt + archive-urls-{TS}.txt  --> grep '?' --> param URLs
  DOES NOT CONSUME:
    gf-xss-{TS}.txt                  <-- should be primary XSS URL source
    host-evasion-map-{TS}.jsonl      <-- should control dalfox rate

tango-scan-injection (CRLF + LFI + SSTI + commix)
  CONSUMES:
    links-{TS}.txt + archive-urls-{TS}.txt  --> grep '?' --> param URLs
    http-{TS}.txt                    --> CRLF scans all HTTP hosts
  DOES NOT CONSUME:
    gf-lfi-{TS}.txt                  <-- should be primary LFI URL source
    gf-ssti-{TS}.txt                 <-- should be primary SSTI URL source
    gf-rce-{TS}.txt                  <-- should be primary commix URL source
    host-evasion-map-{TS}.jsonl      <-- should control commix delay

tango-scan-ssrf
  CONSUMES:
    links-{TS}.txt + archive-urls-{TS}.txt  --> grep URL-accepting params
  DOES NOT CONSUME:
    gf-ssrf-{TS}.txt                 <-- should be primary SSRF URL source
    host-evasion-map-{TS}.jsonl      <-- should control payload rate

tango-scan-open-redirect
  CONSUMES:
    links-{TS}.txt + archive-urls-{TS}.txt  --> grep redirect params
  DOES NOT CONSUME:
    gf-redirect-{TS}.txt             <-- should be primary redirect URL source

tango-scan-modern-vulns (nuclei DAST + ghauri + fray)
  CONSUMES:
    links-{TS}.txt + archive-urls-{TS}.txt  --> grep '?' --> param URLs (SQLi)
    http-{TS}.txt                    --> nuclei DAST, fray
    authHeadersFile                  --> nuclei DAST (GOOD: already uses auth)
  DOES NOT CONSUME:
    gf-sqli-{TS}.txt                 <-- should be primary SQLi URL source
    host-evasion-map-{TS}.jsonl      <-- should control ghauri delay

tango-scan-vuln (nuclei standard)
  CONSUMES:
    http-{TS}.txt                    --> main nuclei scan
    tech-tags-{TS}.txt               --> tech-matched scanning (GOOD)
    direct-hosts-{TS}.txt            --> evasive mode split (from httpx CDN heuristic)
    waf-hosts-{TS}.txt               --> evasive mode split (from httpx CDN heuristic)
  DOES NOT CONSUME:
    host-evasion-map-{TS}.jsonl      <-- should replace httpx CDN heuristic for WAF split
```

### 2.3 Duplicated Extraction (DUP-W1)

Five scanner modules independently extract parameterized URLs using the
same `grep -E '\?'` pattern from spider + archive output:

1. `tango-scan-xss.yaml:110-116` (extract-param-urls)
2. `tango-scan-injection.yaml:150-157` (extract-param-urls)
3. `tango-scan-modern-vulns.yaml:148-154` (extract-param-urls)
4. `tango-scan-ssrf.yaml` (extract-ssrf-candidates, similar grep)
5. `tango-scan-open-redirect.yaml` (extract-redirect-candidates, similar grep)

All five produce nearly identical URL lists. The gf-classified files already
have better-targeted subsets, but none of these scanners use them.

## 3. Structural Bugs

### BUG-W1: DNS Bruteforce Auto-Enable Missing Export

In `tango-probe-dns.yaml`, the auto-enable step checks wordcount and sets a
condition, but never exports the `enableDnsBruteFocing` variable. The
pre_condition on the brute step checks `"{{enableDnsBruteFocing}}" == "true"`
but the export never happened. The variable keeps its flow-level default
(`true`), so DNS brute always runs regardless of the auto-enable logic.

**Impact:** Low (brute runs anyway), but the auto-disable for large domains
never works, wasting time on domains with 10000+ known subdomains.

### BUG-W2: Content Discovery Dual-Engine

In `tango-scan-content.yaml`, both Continuum content discovery and ffuf
always run. ffuf should only run as a fallback when Continuum fails or
produces no output.

**Impact:** Medium. Wastes time running both engines, and their results
may conflict or duplicate.

### BUG-W3: Deep Scan Missing Port Data

`ctem-deep-scan.yaml` has no port scanning module. The `tango-scan-service`
module checks for `open-ports-{TS}.txt`, which won't exist. Service scanning
will silently skip.

**Impact:** High. Deep scan misses all service-level vulnerabilities (MySQL,
Redis, SSH, etc.) because it has no port data.

### BUG-W4: Deep Scan Missing URL Intelligence

`ctem-deep-scan.yaml` has spider but not `tango-recon-url-intelligence`. The
injection and modern-vulns modules depend on url-intelligence in the main
ctem.yaml flow, but in deep-scan they only depend on spider. Since gf
classification doesn't run, the scanners fall back to the generic grep
extraction, which is less targeted.

**Impact:** Medium. Deep scan injection/XSS/SQLi use generic URL extraction
instead of gf-classified targeting. Still works, just less precise.

### BUG-W5 (NEW): Normalize Fragment Input Handling

In `do-util-normalize.yaml`, lines 38-39 run BOTH:
- `echo {{Target}} | pd-httpx` (treats Target as a single URL)
- `cat {{Target}} | pd-httpx` (treats Target as a file)

Both results append to the same output file. When Target is a file (guided
mode), the `echo` line will print the file path as a URL and httpx will try
to probe it as a URL (which will fail silently). The `cat` line does the
real work. The `echo` line is harmless but produces a junk line in some
edge cases.

**Impact:** Low. The junk line (file path treated as URL) will fail httpx
probing and not appear in output. But it's imprecise.

## 4. Broken Intelligence Chains (Detailed)

### CHAIN-1: WAF Evasion Profiles Never Consumed

**Producer:** `tango-recon-waf-deep.yaml` (Phase 3g)
- Line 275: Generates `host-evasion-map-{TS}.jsonl`
  Format: `{"url":"...", "waf_product":"Cloudflare", "evasion_profile":"cloudflare"}`
- Line 205-258: Generates `evasion-profiles-{TS}.json` with per-WAF configs
  (rate_limit, delay_ms, encoding, nuclei_flags)

**Consumers that SHOULD use it:** Every Phase 7 scanner
- `tango-scan-vuln.yaml`: Uses httpx CDN heuristic (lines 143-154) instead
  of deep WAF classification. The httpx CDN detection is coarse (cdn=true/false),
  while waf-deep gives specific products and protection levels.
- `tango-scan-xss.yaml`: Zero WAF awareness. Dalfox runs at full speed
  regardless of WAF protection.
- `tango-scan-injection.yaml`: Zero WAF awareness. commix has `--delay`
  support but it's not used.
- `tango-scan-ssrf.yaml`: Zero WAF awareness.
- `tango-scan-modern-vulns.yaml`: ghauri has no delay.
- `tango-scan-open-redirect.yaml`: Zero WAF awareness.

**Impact:** CRITICAL. Scanners hitting WAF-protected hosts at full speed
get rate-limited/blocked, producing false negatives. Meanwhile the workflow
already has the intelligence to avoid this, but doesn't use it.

**Fix:** Create a utility module that reads the evasion map and generates
scanner-consumable files (rate limits per host). Each scanner reads these
files and adjusts thread count/delay accordingly.

### CHAIN-2: JS Endpoints Never Vulnerability-Tested

**Producer:** `tango-recon-js-api.yaml` (Phase 5)
- Line 153: Generates `js-endpoints-{TS}.txt`
  Format: `/api/users`, `/v1/auth/login`, etc. (relative paths)

**Consumers that SHOULD use it:** All scanners
- These are API endpoints that exist in the application but were never
  linked from HTML pages. They're invisible to spider output. If a scanner
  only tests spider URLs, it misses all JS-discovered endpoints.

**Impact:** HIGH. Hidden API endpoints are often the most valuable attack
surface (admin endpoints, debug endpoints, internal APIs), and they're
completely ignored by all scanners.

**Fix:** Create a utility module that combines JS endpoints with base URLs
from httpFile to create full URLs (e.g., `/api/users` + `https://target.com`
= `https://target.com/api/users`), then merge into the scanner input pipeline.

### CHAIN-3: gf-Classified URLs Never Fed to Scanners

**Producer:** `tango-recon-url-intelligence.yaml` (Phase 5f)
- Lines 170-258: Generates 10 classified URL files:
  `gf-xss-{TS}.txt`, `gf-sqli-{TS}.txt`, `gf-ssrf-{TS}.txt`,
  `gf-redirect-{TS}.txt`, `gf-lfi-{TS}.txt`, `gf-idor-{TS}.txt`,
  `gf-rce-{TS}.txt`, `gf-ssti-{TS}.txt`, `gf-debug-pages-{TS}.txt`,
  `gf-interestingparams-{TS}.txt`

**Consumers that SHOULD use each:**
- `gf-xss-{TS}.txt` -> `tango-scan-xss.yaml` (dalfox input)
- `gf-sqli-{TS}.txt` -> `tango-scan-modern-vulns.yaml` (ghauri input)
- `gf-ssrf-{TS}.txt` -> `tango-scan-ssrf.yaml` (SSRF candidate input)
- `gf-redirect-{TS}.txt` -> `tango-scan-open-redirect.yaml` (redirect input)
- `gf-lfi-{TS}.txt` -> `tango-scan-injection.yaml` (LFI input)
- `gf-rce-{TS}.txt` -> `tango-scan-injection.yaml` (commix input)
- `gf-ssti-{TS}.txt` -> `tango-scan-injection.yaml` (TInjA input)

**Impact:** HIGH. The gf patterns identify URLs with parameters that are
specifically likely to be vulnerable to each class. A URL with `?file=`
or `?path=` is much more likely to have LFI than a random parameterized
URL. By not using gf output, scanners waste time on irrelevant URLs and
miss the high-probability targets in large URL sets (where limits apply).

**Fix:** Each scanner's `extract-param-urls` step should prefer the matching
gf file as primary input, falling back to the generic grep extraction when
the gf file doesn't exist (e.g., url-intelligence didn't run).

### CHAIN-4: Arjun Hidden Parameters Never Used

**Producer:** `tango-recon-url-intelligence.yaml`
- Line 287: Generates `arjun-params-{TS}.json`
  Format: JSON mapping of URLs to discovered hidden parameters

**Impact:** MEDIUM. Arjun discovers parameters that aren't in any HTML or
JS source. These hidden parameters are often debug/admin functionality.
Without injecting them into scanner inputs, they're discovered but never
tested.

**Fix:** Parse arjun output, reconstruct URLs with hidden parameters
appended, merge into scanner input files.

### CHAIN-5: Swagger Routes Never Security-Tested

**Producer:** `tango-recon-api-deep.yaml`
- Generates `swagger-deep-{TS}.jsonl` with discovered API routes and methods

**Impact:** MEDIUM. Discovered API documentation reveals every endpoint the
application exposes. Testing these for auth bypass, method override, and
parameter confusion would find vulnerabilities invisible to generic scanning.

**Fix:** Create an API security testing module that parses Swagger specs and
tests each route for unauthenticated access and method override.

## 5. Tool Configuration Gaps

### OPT-1: LFI Scanning - 9 Payloads

`tango-scan-injection.yaml` lines 223-233 use only 9 inline LFI payloads.
This is extremely limited:
- No Windows paths (`..\..\windows\win.ini`)
- No null byte bypass (`../../../etc/passwd%00`)
- No double encoding (`..%252f..%252f`)
- No PHP wrappers (`php://filter/convert.base64-encode/resource=`)
- No path normalization bypass (`....//....//`)

A real-world LFI scanner needs 100+ payloads covering all encoding and
filter bypass techniques.

### OPT-2: SSRF Missing Cloud Metadata

`tango-scan-ssrf.yaml` only tests OOB (out-of-band) SSRF using interactsh
canary URLs. It completely misses response-based SSRF, which is the most
impactful type:
- `http://169.254.169.254/latest/meta-data/` (AWS)
- `http://metadata.google.internal/computeMetadata/v1/` (GCP)
- `http://169.254.169.254/metadata/instance` (Azure)

Cloud metadata SSRF = RCE-equivalent in cloud environments.

### OPT-3: Tech-Matched Nuclei - Limited Groups

`tango-scan-vuln.yaml` lines 117-123 scan only 12 technology groups:
`wordpress jira jenkins apache nginx spring php laravel drupal dotnet iis tomcat`

Missing: `nodejs express nextjs angular react python django flask ruby rails
graphql gitlab gitea bitbucket confluence sharepoint kubernetes docker kong
traefik envoy`.

### OPT-4: Trufflehog Commented Out

`tango-recon-spider.yaml` lines 206-213 have trufflehog secret scanning
commented out. This means HTTP responses from spidering are never scanned
for secrets, despite being downloaded.

### OPT-5: Auth Headers Not Passed to All Scanners

`tango-scan-modern-vulns.yaml` correctly reads `authHeadersFile` and passes
auth headers to nuclei DAST (lines 168-172). But `tango-scan-xss.yaml`,
`tango-scan-injection.yaml`, and `tango-scan-ssrf.yaml` do not read or pass
auth headers. This means authenticated application surfaces are only tested
by nuclei DAST and Continuum thorough, not by dalfox, commix, or the
injection scanners.

## 6. Deduplication Quality

### DEDUP-1: No URL Normalization

`tango-aggregate-report.yaml` lines 145-151 dedup by:
`template-id + "|" + host + "|" + matched-at`

The `matched-at` field is not normalized. These are treated as different:
- `https://example.com/page` vs `http://example.com/page`
- `https://example.com:443/page` vs `https://example.com/page`
- `https://example.com/page/` vs `https://example.com/page`

### DEDUP-2: No Cross-Scanner Dedup

Nuclei finds `xss-reflected` and dalfox finds `xss-reflected-dalfox` for
the same XSS on the same URL. Both appear in the final report as separate
findings because their template-ids differ.

## 7. Missing Vulnerability Categories

Compared to the best ASM tools (reconftw, ProjectDiscovery suite, manual
pentest methodology):

| Category | Status | Notes |
|----------|--------|-------|
| JWT testing | MISSING | alg:none, weak secrets, exp bypass |
| Blind XSS | MISSING | stored payload with callback |
| NoSQL injection | MISSING | MongoDB $gt/$ne operator bypass |
| HTTP request smuggling | PARTIAL | In access-bypass, but only basic |
| Race conditions | MISSING | TOCTOU, double-spend |
| GraphQL injection | PARTIAL | Introspection only, no mutation testing |
| Cache poisoning | PARTIAL | In access-bypass |
| API auth bypass | MISSING | Unauthenticated access to documented routes |
| Subdomain takeover verification | PARTIAL | nuclei templates + broken link check |
| Web cache deception | MISSING | Path confusion attacks |
| Prototype pollution | MISSING | JS prototype chain manipulation |
| CORS misconfiguration | PARTIAL | In security-headers, basic check |

## 8. Profile System Correctness

### Profile Flags in All Flows

| Flow | fullCapabilities | reducedScope | deltaMode | evasiveMode |
|------|-----------------|-------------|-----------|-------------|
| ctem.yaml | true (default) | false | false | false |
| ctem-easm.yaml | true | false | false | false |
| ctem-deep-scan.yaml | true | false | false | false |
| ctem-discovery.yaml | N/A | N/A | N/A | N/A |

All three scanning flows declare the same capability flag defaults. This is
correct. The UI/server cannot set profiles, so these defaults ensure guided
mode runs at full capability.

### Profile Flag Gating Consistency

| Module | fullCapabilities gate | reducedScope gate | deltaMode gate | evasiveMode gate |
|--------|----------------------|-------------------|----------------|------------------|
| scan-vuln | (tech-matched: none) | (mode-gate: none) | skip() | evasive split |
| scan-vuln-thorough | skip("reducedScope") | skip() | (none) | (none) |
| scan-xss | (none) | skip() | (none) | (none) |
| scan-injection | CRLF: none, LFI/SSTI/cmdi: fullCap | skip() | (none) | LFI: skip |
| scan-ssrf | (none) | skip() | (none) | (none) |
| scan-open-redirect | (none) | skip() | (none) | (none) |
| scan-modern-vulns | ghauri/fray: fullCap | skip() | (none) | (none) |
| scan-access-bypass | smuggling: fullCap | skip() | (none) | (none) |
| scan-ssl-deep | (none) | skip() | (none) | evasive: --fast |
| scan-service | (none) | skip() | (none) | (none) |
| scan-content | (none) | skip() | (none) | (none) |

### Profile Behavior: Workflows Always Run at Best Quality

Profiles control PERFORMANCE (threads, concurrency, rate limits), not
METHODOLOGY. The `quick` profile sets `reducedScope: true` which skips
heavy modules entirely, but the modules that DO run still use the same
methodology. The `stealth-max` profile adds delays and reduces threads
but keeps the same vulnerability checks.

This is the correct design. A profile should never silently downgrade
scan quality for modules that run.

## 9. Flow Synchronization Issues

### SYNC-W1: Recursive Hosts Missing Enrichment (CORRECTED)

`tango-recon-recursive.yaml` line 218 DOES properly append new live hosts
to the master HTTP file via `append_file("{{httpFile}}", "{{recursiveHttpFile}}")`.
Scanning modules in ctem.yaml depend on `tango-recon-recursive`, so they
wait for it and DO scan the newly discovered hosts.

However, the recursive hosts miss ALL enrichment that ran before them:
- No WAF detection (waf-deep runs before recursive)
- No URL intelligence / gf classification (url-intelligence runs before recursive)
- No HTTP fingerprinting beyond basic probing (http-fp runs before recursive)
- No port scanning (probe-port runs before recursive)
- No exposed asset detection (runs before recursive)

**Impact:** MEDIUM. Recursive hosts get vulnerability-scanned but without
the intelligence data that would make scanning more effective (WAF evasion,
tech-matched templates, gf-targeted URLs). The core scanning still works.

### SYNC-W2: ctem-easm Module Parity

`ctem-easm.yaml` mirrors ctem.yaml's post-discovery modules. Verified:
both flows have the same modules in the same order (excluding discovery
modules). The parity invariant is maintained.

### SYNC-W3: ctem-deep-scan Missing Modules

`ctem-deep-scan.yaml` is missing:
1. `tango-probe-port` / `tango-probe-port-passive` -- no port data
2. `tango-recon-url-intelligence` -- no gf classification
3. `tango-recon-waf-deep` -- no WAF awareness
4. `tango-recon-exposed-assets` -- no exposed asset detection
5. `tango-recon-api-deep` -- no API deep recon

The deep scan is supposed to be the MOST thorough scan, but it actually
has FEWER modules than the standard EASM scan. This is a significant gap.

## 10. Comparison with reconftw (Detailed)

### 10.1 reconftw Execution Model

reconftw runs as a single bash script with 8 sourced modules. The full
scan mode (`-a`) calls `recon()` then `vulns()` then `end()`.

**recon() execution order:**
1. OSINT: domain_info, ip_info, emails, google_dorks, github_repos/leaks,
   metadata, apileaks, third_party_misconfigs, zonetransfer, cloud_enum
2. Subdomains: subdomains_full, subtakeover, s3buckets
3. Web Detection: webprobe_full, screenshot, cdnprovider, portscan,
   favirecon_tech, geo_info, tls_ip_pivots, virtualhosts
4. Web Analysis: waf_checks, nuclei_check, graphql_scan, fuzz, iishortname,
   swagger_check, urlchecks, jschecks, sub_js_extract, well_known_pivots,
   websocket_checks, grpc_reflection, llm_probe, param_discovery
5. Finalization: cms_scanner, url_gf, wordlist_gen, password_dict, url_ext

**vulns() execution order:**
1. crlf_checks, xss, ssrf_checks, lfi (parallel group 1)
2. ssti, sqli, command_injection, smuggling (parallel group 2)
3. webcache, spraying, brokenLinks, fray_checks (parallel group 4)
4. fuzzparams, nuclei_dast, 4xxbypass, test_ssl (sequential)

### 10.2 Critical reconftw Intelligence Chain: gf -> Scanners

reconftw's key methodology advantage: gf-classified URL files feed
DIRECTLY into matching vulnerability scanners via file convention.

| gf output file | Consumer function | Scanner tool |
|---------------|-------------------|-------------|
| gf/xss.txt | xss() | Gxss -> dalfox |
| gf/sqli.txt | sqli() | sqlmap / ghauri |
| gf/ssrf.txt | ssrf_checks() | ffuf + interactsh |
| gf/lfi.txt | lfi() | ffuf |
| gf/ssti.txt | ssti() | TInjA / SSTImap |
| gf/rce.txt | command_injection() | commix |

Additionally, `nuclei_dast()` combines ALL gf files plus web URLs into
one deduplicated target list for maximum coverage.

**Our equivalent is completely broken.** We generate the same gf files
(`gf-xss-{TS}.txt`, `gf-sqli-{TS}.txt`, etc.) but NO scanner reads them.
Instead, each scanner independently runs `grep -E '\?'` to extract
parameterized URLs. This is the single biggest methodology gap.

### 10.3 reconftw WAF Handling

reconftw has NO WAF-aware scanning either. Its only WAF-related feature
is the `fray` tool for WAF bypass testing. Rate limiting is controlled by
static config values (`FFUF_RATELIMIT`, `NUCLEI_RATELIMIT`, etc.), not
adaptive per-host WAF intelligence.

**We actually have BETTER WAF intelligence** (wafw00f product detection,
per-host evasion profiles, rate/delay recommendations) but we don't
consume it. Wiring CHAIN-1 would give us a significant advantage over
reconftw in WAF-heavy environments.

### 10.4 Feature Comparison Table

| Feature | reconftw | Tango CTEM | Winner |
|---------|----------|------------|--------|
| gf -> scanner wiring | WORKING | BROKEN | reconftw |
| WAF detection intelligence | None | wafw00f deep profiles | Tango (if wired) |
| CDN origin bypass | cdn_ip (basic) | hakoriginfinder + DNS + validate | Tango |
| AI-powered scanning | AI reports only | Continuum full vuln scan | Tango |
| Per-subdomain findings | None (flat output) | Per-host JSON split | Tango |
| Service-specific scanning | nmap + nuclei | Nuclei by port + default creds | Tango |
| CMS/tech fingerprinting | CMSeeK only | CMSeeK + httpx tech-detect + favicon | Tango |
| API deep recon | swagger_check only | Swagger + gRPC + LLM + WebSocket | Tango |
| Exposed asset detection | None | .git/.env/sourcemap/actuator/phpinfo | Tango |
| Meta file mining | robots wordlist only | robots + sitemap + security.txt + paths | Tango |
| Headless spidering | None | Continuum headless browser | Tango |
| SSL/TLS deep analysis | testssl.sh | testssl.sh + dedup | Tie |
| SSRF testing | OOB + protocol payloads | OOB only, no cloud metadata | reconftw |
| LFI payloads | External wordlist | 9 inline payloads | reconftw |
| Blind XSS | XSS_SERVER support | None | reconftw |
| SQLi | sqlmap + ghauri | ghauri only | reconftw |
| Param discovery consumption | Used in scanning | Arjun output unused | reconftw |
| JS endpoint scanning | sub_js_extract into scanning | JS endpoints unused | reconftw |
| Reflected param detection | Gxss pre-filter | None | reconftw |
| Parallel vulnerability groups | 4 parallel groups | DAG-based module parallelism | Tango |
| Content discovery | ffuf only | Continuum AI + ffuf fallback | Tango |
| Subdomain takeover | nuclei + dnstake | nuclei + dangling CNAME | Tie |
| OSINT | Google/GitHub dorks, emails | Not in CTEM scope | reconftw |
| Cloud bucket scanning | S3Scanner + cloud_enum | recon-cloud module | Tie |
| Auth-header propagation | Not built-in | Partial (nuclei DAST only) | Tie |
| Scan resumption | Per-function checkpoints | Per-module DAG state | Tango |

### 10.5 What We Must Fix to Surpass reconftw

The gap is narrow and concentrated. reconftw does 5 things we don't:

1. **Wire gf output to scanners** (CHAIN-3) - the biggest single gap
2. **Use arjun output** (CHAIN-4) - reconftw uses param_discovery output
3. **SSRF cloud metadata** - reconftw's ssrf_payloads.txt has cloud URLs
4. **LFI proper wordlist** - reconftw uses an external wordlist, not 9 inline
5. **Reflected param pre-filter** - Gxss identifies actually-reflected params

Once those 5 are fixed, we exceed reconftw in every other dimension.

### 10.6 What reconftw Cannot Do That We Already Can

These are real competitive advantages:

1. **Continuum AI scanning** - no equivalent in any other tool
2. **Per-host WAF evasion profiles** - if wired, no other tool has this
3. **CDN origin IP discovery and validation** - most tools skip this entirely
4. **Per-subdomain findings split** - critical for CTEM reporting
5. **Exposed sensitive file detection** with soft-404 and content validation
6. **API deep recon** across Swagger, gRPC, LLM endpoints, WebSocket
7. **DAG-based module execution** - true dependency graph, not sequential
8. **Profile system** - configurable performance without methodology loss
9. **Headless browser spidering** via Continuum
10. **Two-mode execution** (autopilot + guided with scoping)

## 11. Priority-Ordered Fix List (Updated with Phase 2 findings)

### P0: Must fix before any real-world use

| # | Issue | Impact | Effort |
|---|-------|--------|--------|
| 1 | CHAIN-3: Wire gf URLs to scanners | Scanners miss targeted URLs, reconftw does this | Medium |
| 2 | CHAIN-1: Wire WAF evasion to scanners | Scanners get blocked by WAF, unique advantage wasted | Medium |
| 3 | OPT-1: Expand LFI to 100+ payloads | LFI scanner is ineffective with only 9 payloads | Low |
| 4 | OPT-3: Expand tech-matched nuclei groups | Missing nodejs/python/ruby/graphql/k8s/docker | Low |
| 5 | **BUG-W5 (NEW): Continuum findings excluded from dedup** | **AI scanner results missing from unified output** | **Low** |

### P1: Should fix for competitive quality

| # | Issue | Impact | Effort |
|---|-------|--------|--------|
| 6 | CHAIN-2: Wire JS endpoints to scanners | Hidden API endpoints untested | Medium |
| 7 | OPT-2: Add cloud metadata SSRF | Missing RCE-equivalent vulns in cloud | Low |
| 8 | OPT-4: Uncomment trufflehog | Secret scanning of HTTP responses disabled | Low |
| 9 | OPT-5: Auth headers to all scanners | Authenticated surfaces only tested by nuclei DAST | Low |
| 10 | CHAIN-4: Wire arjun params to scanners | Hidden params discovered but never tested | Medium |
| 11 | **SYNC-DS1 (NEW): Deep scan service wrong condition** | **Service module runs uselessly with no port data** | **Low** |
| 12 | **SYNC-DS2 (NEW): Deep scan missing url-intelligence** | **gf classification unavailable in deep scan** | **Low** |
| 13 | **SYNC-DS3 (NEW): Deep scan missing recursive** | **Vuln scanners miss enriched host data** | **Low** |

### P2: Important for best-in-class

| # | Issue | Impact | Effort |
|---|-------|--------|--------|
| 14 | CHAIN-5: Swagger routes to security testing | API auth bypass untested | High |
| 15 | DEDUP-1: URL normalization | Duplicate findings from scheme/port/slash variants | Low |
| 16 | DEDUP-2: Cross-scanner dedup | nuclei XSS + dalfox XSS = same finding x2 | Medium |
| 17 | BUG-W2: Content discovery dual-engine | Continuum + ffuf both always run | Low |
| 18 | BUG-W1: DNS brute export | Auto-disable never triggers | Low |
| 19 | **SYNC-DS4 (NEW): Deep scan missing archive+api-deep** | **"Deep" scan has fewer URLs than regular scan** | **Medium** |
| 20 | OPT-6: Add Gxss reflected param pre-filter | reconftw filters to actually-reflected params | Medium |
| 21 | OPT-7: Add sqlmap alongside ghauri | reconftw runs both; sqlmap has better tamper scripts | Low |

### P3: Future enhancements for maximum coverage

| # | Issue | Impact | Effort |
|---|-------|--------|--------|
| 22 | MISSING: JWT vulnerability testing | Auth bypass via alg:none, weak secrets | High |
| 23 | MISSING: NoSQL injection | MongoDB $gt/$ne operator bypass | Medium |
| 24 | MISSING: Blind XSS with callback server | Stored XSS detection | Medium |
| 25 | MISSING: Prototype pollution | JS prototype chain manipulation | Medium |
| 26 | MISSING: Web cache deception | Path confusion attacks | Medium |
| 27 | MISSING: Race condition testing | TOCTOU, double-spend patterns | High |

## 12. Additional Module-Level Findings (Complete Review)

### Modules Reviewed in Full (40 total)

Every workflow YAML module has been read line by line. These are additional
findings from the second pass:

**tango-scan-ssrf.yaml:**
- Canary generation has a race condition: starts interactsh, kills after 5s,
  reads output. If interactsh is slow to start, canary_domain is empty.
- Only OOB SSRF (interactsh canary), completely misses response-based SSRF.
- Does NOT consume `gf-ssrf-{TS}.txt` (uses own grep extraction).
- `fullCapabilities` gate is correct.

**tango-scan-open-redirect.yaml:**
- Only 3 payload variants (full URL, protocol-relative, double-encoded).
- Missing: JS-based redirect detection (window.location, meta refresh).
- Missing: path-based redirect payloads.
- Does NOT consume `gf-redirect-{TS}.txt`.

**tango-recon-spider.yaml:**
- Trufflehog is COMPLETELY commented out (lines 204-213).
- httpResponse directory path declared but never used (was for trufflehog).
- Typo: `spiderPrallel` should be `spiderParallel` (cosmetic).
- Katana + Continuum headless browser spidering (dual approach, good).

**tango-scan-access-bypass.yaml:**
- Well-structured: 403 bypass + HTTP smuggling + cache poisoning + nuclei.
- Properly gates smuggling/cache by `fullCapabilities`.
- Nuclei cache templates pass auth headers (good).

**tango-recon-recursive.yaml:**
- CORRECTLY appends new live hosts to master HTTP file (line 218).
- Scanning modules depend on recursive, so new hosts DO get scanned.
- But new hosts miss enrichment (WAF, fingerprint, gf, port data).
- Subdomain takeover detection with dangling CNAME check (good).

**tango-scan-service.yaml:**
- Nuclei by service type: network, database, remote access, mail, DNS.
- Default credential checks for Redis (PING), MongoDB, Elasticsearch.
- Default creds gated by `fullCapabilities` (correct).
- Depends on port scan data; deep scan has no port data (BUG-W3).

**tango-scan-content.yaml:**
- Both Continuum content discovery AND ffuf always run (BUG-W2 confirmed).
- ffuf should be a fallback when Continuum produces no output.
- HTTP fingerprinting on discovered URLs is a good secondary enrichment.

**tango-recon-exposed-assets.yaml:**
- Strong: soft-404 baseline per host (random path size comparison).
- Content validation per file type (.env needs KEY=, .git/HEAD needs "ref:").
- HTML catch-all filter prevents false positives from custom 404 pages.
- Source map detection via .js.map probing with JSON validation.
- Covers: .git, .env, .svn, wp-config, phpinfo, server-status, actuator,
  .htaccess, .htpasswd, web.config, elmah.axd, openid-configuration.
- This module exceeds anything reconftw has.

**tango-scan-ssl-deep.yaml:**
- testssl.sh with full mode (fullCapabilities) or fast mode (evasive).
- Deduplication against basic TLS findings from tango-recon-ssl-email (good).
- 50 host limit for deep SSL (reasonable, testssl.sh is slow).

**tango-scan-vuln-thorough.yaml:**
- Continuum AI-powered vulnerability scanning.
- Supports contextFile for deep scan context from product API.
- This is our unique competitive advantage: no other tool has this.

**tango-recon-cdn-bypass.yaml:**
- Strong multi-method approach: hakoriginfinder, DNS history fallback (MX,
  SPF, common prefixes like direct/origin/mail/ftp).
- cdncheck to filter CDN edge IPs.
- Validation via Host header probing on discovered IPs.
- Private IP filtering.
- HTTP probing of validated origins for fingerprinting.
- Exceeds reconftw's cdn_ip which is a simple check.

**tango-recon-meta-discovery.yaml:**
- robots.txt parsing: paths extracted, sitemap refs followed.
- Sitemap XML: URLs extracted, subdomains discovered.
- security.txt: contact/policy info captured.
- robots.txt paths feed content discovery wordlist.
- Sitemap subdomains appended to subdomain file.
- Good meta-intelligence gathering that reconftw only partially does.

## 13. Flow Orchestrator Cross-Validation (Phase 2 Deep Dive)

Verified all 4 flows module-by-module against each other.

### 13.1 ctem.yaml vs ctem-easm.yaml: GOOD PARITY

Both flows share the same modules from Phase 3 onward. The only
difference is ctem.yaml includes Phase 1-2 discovery modules (10 modules)
that ctem-easm.yaml skips (it starts from a file). Both declare all
4 capability flags with identical defaults. Module ordering, conditions,
and dependencies match.

### 13.2 ctem-deep-scan.yaml: CRITICAL SYNC ISSUES

**SYNC-DS1 (NEW, P1): tango-scan-service has WRONG condition in deep scan**
- ctem.yaml: `condition: file_exists("{{Output}}/portscan/open-ports-{TS}.txt")`
  depends on tango-probe-port
- ctem-deep-scan.yaml: `condition: file_exists("{{Output}}/probing/http-{TS}.txt")`
  depends on tango-recon-http-fp only
- Deep scan has NO port scanning module at all
- Result: Service module's condition passes (http file exists), but internal
  steps reference port data that doesn't exist. Module partially executes
  uselessly, wasting scan time on an impossible operation.
- Fix: Either add port scanning to deep scan OR change condition to match
  ctem.yaml (open-ports file, which won't exist, cleanly skipping).

**SYNC-DS2 (NEW, P1): Deep scan missing tango-recon-url-intelligence**
- ctem.yaml and ctem-easm.yaml include url-intelligence module
- ctem-deep-scan.yaml does NOT include it
- tango-scan-injection depends on url-intelligence in ctem.yaml
- Once CHAIN-3 is wired, deep scan injection/modern scanners lose gf URLs
- Fix: Add url-intelligence (with spider dependency) to deep scan flow.

**SYNC-DS3 (NEW, P1): Deep scan missing tango-recon-recursive**
- ctem.yaml and ctem-easm.yaml run recursive enrichment before scanning
- ctem-deep-scan.yaml skips it entirely
- Vuln scanners in ctem.yaml all depend on recursive for enriched host list
- Fix: Add recursive module or document why deep scan intentionally skips it.

**SYNC-DS4 (NEW, P2): Deep scan missing archive and url-intelligence modules**
- tango-util-archive not in deep scan (archive URLs unavailable)
- tango-recon-url-intelligence not in deep scan (gf classification unavailable)
- tango-recon-api-deep not in deep scan (Swagger/API routes not tested)
- These mean deep scan's injection scanners have FEWER URLs to test than
  the regular scan, which is backwards: the "deep" scan should be MORE
  thorough, not less.

### 13.3 ctem-discovery.yaml: OK

Discovery flow is correctly scoped: passive enum, active DNS, HTTP FP,
screenshots, OSINT, SSL/email. All capability flags declared.

### 13.4 Complete Flow Module Comparison

| Module | ctem | ctem-easm | ctem-deep-scan | Notes |
|--------|------|-----------|----------------|-------|
| setup-resolvers | Y | Y | - | Deep scan doesn't need resolvers |
| normalize | Y(file) | Y | Y | All file-input flows |
| 10 discovery modules | Y(domain) | - | - | Only autopilot |
| recon-http-fp | Y | Y | Y | All flows |
| probe-port-passive | Y | Y | - | MISSING from deep scan |
| probe-port | Y | Y | - | MISSING from deep scan |
| enum-ipspace | Y | Y | - | OK: IP enum not needed |
| recon-meta-discovery | Y | Y | - | OK: meta not needed |
| recon-cdn-bypass | Y | Y | - | OK: CDN bypass not needed |
| recon-waf-deep | Y | Y | - | MISSING: deep scan should use WAF |
| recon-screenshot | Y | Y | - | OK |
| recon-ssl-email | Y | Y | - | OK |
| recon-cloud | Y | Y | - | OK |
| recon-vhost | Y | Y | - | OK |
| recon-security-headers | Y | Y | - | OK |
| recon-cms-tech | Y | Y | - | OK |
| recon-spider | Y | Y | Y | All scanning flows |
| util-archive | Y | Y | - | MISSING from deep scan |
| scan-content | Y | Y | - | OK for deep scan |
| recon-js-api | Y | Y | - | MISSING from deep scan |
| recon-exposed-assets | Y | Y | - | OK for deep scan |
| recon-url-intelligence | Y | Y | - | MISSING from deep scan (CRITICAL) |
| recon-api-deep | Y | Y | - | MISSING from deep scan |
| recon-recursive | Y | Y | - | MISSING from deep scan |
| detect-broken-links | Y | Y | - | OK for deep scan |
| scan-vuln | Y | Y | Y | All scanning flows |
| scan-vuln-thorough | Y | Y | Y | All scanning flows |
| scan-service | Y | Y | Y(broken) | Wrong condition in deep scan |
| scan-xss | Y | Y | Y | All scanning flows |
| scan-open-redirect | Y | Y | Y | All scanning flows |
| scan-ssrf | Y | Y | Y | All scanning flows |
| scan-injection | Y | Y | Y | All scanning flows |
| scan-access-bypass | Y | Y | Y | All scanning flows |
| scan-ssl-deep | Y | Y | Y | All scanning flows |
| scan-modern-vulns | Y | Y | Y | All scanning flows |
| aggregate-report | Y | Y | Y | All flows |

## 14. Aggregate Report Data Path Validation

### 14.1 Dedup Collection Completeness

The `dedup-vulnerabilities` step in tango-aggregate-report.yaml collects
from 31 specific file paths. Verified each path against the scanner that
generates it.

**BUG-W5 (NEW, Critical): Continuum findings excluded from dedup**

The dedup step does NOT include:
- `{{Output}}/vulnscan/continuum-findings-clean-{{TargetSpace}}.jsonl`

Continuum thorough scan findings bypass the unified dedup pipeline entirely.
Consequences:
1. Per-subdomain findings JSON files exclude Continuum results
2. Cross-scanner dedup between Continuum and nuclei never happens
3. Consolidated JSON report vulnerability array excludes them
4. The `generate-scan-summary` step counts them separately (line 314) but
   they're not in the dedup total

Fix: Add Continuum's clean JSONL to the dedup cat command. Continuum
findings use a different JSON schema (module_id, module_name, not
template-id) so the dedup jq expression also needs adjustment to handle
both schemas.

### 14.2 Dedup Quality

Current dedup key: `template-id + host + matched-at`

Issues:
- No URL normalization: `http://x.com/` vs `https://x.com/` are different
- No port normalization: `http://x.com:80/` vs `http://x.com/` are different
- Trailing slash: `http://x.com` vs `http://x.com/` are different
- Cross-scanner overlap: nuclei XSS + dalfox XSS both use different
  template-ids, so the same vulnerability counted twice

### 14.3 Exact Data Path Map (Complete)

Every intelligence file traced from generator to consumer:

**gf-classified URLs (CHAIN-3):**
- Generator: tango-recon-url-intelligence.yaml
- Files: `{{Output}}/url-intel/gf-{pattern}-{{TargetSpace}}.txt`
  where pattern = xss, sqli, ssrf, redirect, lfi, idor, rce, ssti
- Consumers: NONE. Each scanner re-extracts with `grep -E '\?'`
- Required wiring:
  - gf-xss -> tango-scan-xss (add as priority input before generic grep)
  - gf-sqli -> tango-scan-modern-vulns (ghauri prioritizes these)
  - gf-ssrf -> tango-scan-ssrf (add as priority candidates)
  - gf-redirect -> tango-scan-open-redirect (add as priority candidates)
  - gf-lfi -> tango-scan-injection (feed to ffuf LFI step)
  - gf-ssti -> tango-scan-injection (feed to TInjA step)
  - gf-rce -> tango-scan-injection (feed to commix step)

**WAF evasion data (CHAIN-1):**
- Generator: tango-recon-waf-deep.yaml
- Files:
  - `{{Output}}/waf-deep/waf-classification-{{TargetSpace}}.jsonl`
  - `{{Output}}/waf-deep/evasion-profiles-{{TargetSpace}}.json`
  - `{{Output}}/waf-deep/host-evasion-map-{{TargetSpace}}.jsonl`
  - `{{Output}}/waf-deep/hosts-no-waf-{{TargetSpace}}.txt`
  - `{{Output}}/waf-deep/hosts-waf-protected-{{TargetSpace}}.txt`
  - `{{Output}}/waf-deep/hosts-waf-advanced-{{TargetSpace}}.txt`
- Partial consumer: tango-scan-vuln.yaml (evasiveMode only, reads from
  probing/direct-hosts and probing/waf-hosts, not waf-deep files)
- Required wiring: Each scanner that touches WAF-protected hosts should
  read the host-evasion-map to get per-host rate limits and nuclei flags

**JS endpoints (CHAIN-2):**
- Generator: tango-recon-js-api.yaml
- File: `{{Output}}/js-api/js-endpoints-{{TargetSpace}}.txt`
- Consumers: NONE

**Arjun hidden params (CHAIN-4):**
- Generator: tango-recon-url-intelligence.yaml
- File: `{{Output}}/url-intel/arjun-params-{{TargetSpace}}.json`
- Consumers: NONE

**Swagger/API routes (CHAIN-5):**
- Generator: tango-recon-api-deep.yaml
- File: `{{Output}}/api-deep/` directory
- Consumers: NONE

## 15. Complete Workflow Quality Summary (Updated)

### What Works Well (Keep as-is)

1. Module execution via DAG dependencies (correct ordering)
2. Profile system (performance-only, never methodology)
3. Per-subdomain findings split in aggregate-report
4. Exposed asset detection with soft-404 validation
5. CDN origin bypass with multi-method discovery
6. Continuum AI scanning integration
7. Service-specific nuclei scanning by port type
8. Meta file discovery (robots/sitemap/security.txt)
9. Tech-matched nuclei scanning (12 groups, needs expansion)
10. Recursive enrichment with master file append
11. Capability flag gating across all modules
12. Flow parity between ctem.yaml and ctem-easm.yaml

### What Is Broken (Must Fix)

1. gf-classified URLs never fed to matching scanners (CHAIN-3)
2. WAF evasion profiles generated but never consumed (CHAIN-1)
3. JS endpoints extracted but never vulnerability-tested (CHAIN-2)
4. Arjun hidden params discovered but never used (CHAIN-4)
5. Swagger routes discovered but never security-tested (CHAIN-5)
6. LFI scanning with only 9 inline payloads (OPT-1)
7. SSRF missing cloud metadata testing (OPT-2)
8. Trufflehog completely disabled (OPT-4)
9. Auth headers not propagated to injection/XSS/SSRF scanners (OPT-5)
10. **Continuum findings excluded from aggregate dedup (BUG-W5, NEW)**
11. **Deep scan service module has wrong condition (SYNC-DS1, NEW)**
12. **Deep scan missing url-intelligence module (SYNC-DS2, NEW)**
13. **Deep scan missing recursive enrichment (SYNC-DS3, NEW)**

### What Needs Improvement (Should Fix)

1. Deep scan missing port scanning, WAF, archive (SYNC-DS4)
2. Content discovery runs both engines always (BUG-W2)
3. URL normalization in dedup (DEDUP-1)
4. Cross-scanner dedup with schema-aware keys (DEDUP-2)
5. Reflected param pre-filtering before XSS scanning (Gxss)
6. SQLi coverage (add sqlmap alongside ghauri)
7. Tech-matched nuclei needs more groups (15+ modern stacks)
8. Continuum dedup needs schema translation for unified key format
