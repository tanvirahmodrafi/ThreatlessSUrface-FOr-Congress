# Workflow Methodology Improvement Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Transform the Tango workflow engine from "structurally correct" to
"world-class EASM methodology" by fixing every broken intelligence chain,
expanding vulnerability coverage, and optimizing tool configurations. After these
changes, the workflow should outperform any comparable open-source attack surface
tool in real-world finding quality and coverage.

**Architecture:** All changes are YAML-only (workflow module files). No Go code
changes. No frontend changes. Each module is a self-contained YAML file validated
with `tango workflow validate`. Intelligence chain fixes connect existing outputs
to existing inputs by modifying file paths and adding pre-processing steps. New
vulnerability categories add new module files registered in the flow orchestrators.

**Tech Stack:** YAML (Tango workflow modules), bash scripting within YAML steps

**Spec:** `docs/superpowers/specs/2026-11-04-workflow-deep-analysis.md`
(Complete workflow analysis with reconftw comparison, all 40+ modules reviewed,
flow orchestrator cross-validation, aggregate report data path tracing)

## Global Constraints

- No `go build` without explicit user permission (8GB M2 Air)
- `tango workflow validate <name>` must pass after every YAML change
- CLI/API capability equivalence must be preserved (ctem.yaml parity with ctem-easm.yaml)
- Commit identity: Abid Ahmad / 0xAb1d, no AI attribution in commits
- Run `make lint` and `make test-unit` before every git push
- Never delete user-created files without explicit per-file approval
- All new modules must use tango- prefix naming convention
- Per-subdomain findings stored as unified JSON per subdomain, not per-module
- All new scanning modules must produce nuclei-format JSONL for dedup pipeline compatibility

## Review Focus

1. **WAF evasion profile file paths.** The evasion map is at
   `{{Output}}/waf-deep/host-evasion-map-{{TargetSpace}}.jsonl`. Every scanner
   that reads it must use this exact path. If the waf-deep module hasn't run
   (e.g., quick profile), the evasion map won't exist, and scanners must
   gracefully fall back to default behavior.

2. **gf pattern file paths.** gf outputs are at
   `{{Output}}/url-intel/gf-<pattern>-{{TargetSpace}}.txt`. If url-intelligence
   module hasn't run (e.g., deltaMode), these files won't exist. Scanners must
   check file_exists before consuming.

3. **Flow orchestrator module ordering.** New modules added to ctem.yaml must also
   be added to ctem-easm.yaml (and ctem-deep-scan.yaml if applicable) in the same
   relative position. The CLI/API parity invariant is a hard requirement.

4. **Dedup pipeline compatibility.** Every new vuln JSONL file must be added to the
   concatenation list in `tango-aggregate-report.yaml` dedup-vulnerabilities step.
   Missing a file means those findings vanish from the unified report.

5. **Capability flag gating.** Expensive new checks (stored XSS, race conditions,
   JWT testing) must be gated on `fullCapabilities == "true"`. Ensure the gate
   pattern matches existing modules: a function step with pre_condition and skip().

---

## Phase A: Intelligence Chain Fixes (P0) -- COMPLETE

These fixes connect existing intelligence outputs to existing scanner inputs.
No new tools required. Highest impact-to-effort ratio.

> **Status:** All 3 tasks implemented and committed (108e86e, 006dfc7, 5382d10).

### Task 1: Wire WAF Evasion Profiles to All Scanners (CHAIN-1)

**Files:**
- Create: `platform/tango-workflow/common/tango-util-waf-aware-params.yaml`
- Modify: `platform/tango-workflow/common/tango-scan-injection.yaml`
- Modify: `platform/tango-workflow/common/tango-scan-xss.yaml`
- Modify: `platform/tango-workflow/common/tango-scan-ssrf.yaml`
- Modify: `platform/tango-workflow/common/tango-scan-modern-vulns.yaml`
- Modify: `platform/tango-workflow/common/tango-scan-open-redirect.yaml`

**Interfaces:**
- Consumes: `{{Output}}/waf-deep/host-evasion-map-{{TargetSpace}}.jsonl` (from tango-recon-waf-deep)
- Produces: Per-module WAF-aware behavior (rate limiting, encoding flags)

- [ ] **Step 1: Create tango-util-waf-aware-params.yaml**

This utility module reads the host-evasion-map and generates two files that
scanners can consume:
- `{{Output}}/waf-deep/direct-hosts-verified-{{TS}}.txt` (hosts with no WAF)
- `{{Output}}/waf-deep/waf-rate-limit-{{TS}}.txt` (format: `host rate_limit`)

```yaml
kind: module
name: tango-util-waf-aware-params
description: "Prepare WAF-aware scanning parameters from evasion profiles"
```

The key step extracts per-host rate limits from the evasion map JSONL:
```bash
cat {{evasionMapFile}} | jq -r '"\(.host) \(.rate_limit // 20)"' | sort -u > {{wafRateLimitFile}}
cat {{evasionMapFile}} | jq -r 'select(.waf_tier == "none") | .host' | sort -u > {{directHostsFile}}
```

If the evasion map doesn't exist, generate default files (all hosts = no WAF).

- [ ] **Step 2: Modify tango-scan-injection.yaml**

Add a step before injection scanning that splits input URLs into WAF-protected
and direct groups. For WAF-protected URLs, reduce thread count and add delays:
- Read `waf-rate-limit-{TS}.txt`
- For each injection tool (crlfuzz, ffuf-lfi, commix), process direct hosts
  at full speed, WAF hosts at the rate limit from the evasion map
- For commix specifically, add `--delay` flag based on WAF tier

- [ ] **Step 3: Modify tango-scan-xss.yaml**

Add WAF awareness to dalfox scanning:
- For direct hosts: current behavior (full speed)
- For WAF hosts: add `--delay` flag and reduce `-w` (workers)
- Read the waf-rate-limit file to determine per-host delay

- [ ] **Step 4: Modify tango-scan-ssrf.yaml**

For SSRF payload firing, respect WAF rate limits:
- Split payloads into direct-host and WAF-host groups
- Fire direct-host payloads at full speed
- Fire WAF-host payloads with reduced thread count

- [ ] **Step 5: Modify tango-scan-modern-vulns.yaml**

The nuclei DAST step already has some WAF awareness via the `waf-hosts` split.
Enhance it to use the deep WAF classification instead of the httpx CDN heuristic:
- Replace the httpx-CDN-based host splitting with the evasion-map-based classification
- For ghauri, add `--delay` for WAF-protected hosts

- [ ] **Step 6: Modify tango-scan-open-redirect.yaml**

Add thread reduction for WAF-protected hosts in the probe-redirects step.

- [ ] **Step 7: Register in flow files**

Add `tango-util-waf-aware-params` to ctem.yaml and ctem-easm.yaml after
`tango-recon-waf-deep` and before the scanning phase modules.

- [ ] **Step 8: Validate all modified files**

Run: `tango workflow validate ctem && tango workflow validate ctem-easm`
Expected: PASS

- [ ] **Step 9: Commit**

```bash
git add platform/tango-workflow/common/tango-util-waf-aware-params.yaml
git add platform/tango-workflow/common/tango-scan-injection.yaml
git add platform/tango-workflow/common/tango-scan-xss.yaml
git add platform/tango-workflow/common/tango-scan-ssrf.yaml
git add platform/tango-workflow/common/tango-scan-modern-vulns.yaml
git add platform/tango-workflow/common/tango-scan-open-redirect.yaml
git add platform/tango-workflow/flows/ctem.yaml
git add platform/tango-workflow/flows/ctem-easm.yaml
git commit -m "Wire WAF evasion profiles to all vulnerability scanners

All injection, XSS, SSRF, and redirect scanners now consume the
host-evasion-map from waf-deep recon. WAF-protected hosts get
rate-limited scanning with appropriate delays. Direct hosts
continue at full speed."
```

---

### Task 2: Feed gf-Classified URLs to Scanners + Eliminate DUP-W1 (CHAIN-3)

**Files:**
- Modify: `platform/tango-workflow/common/tango-scan-xss.yaml`
- Modify: `platform/tango-workflow/common/tango-scan-injection.yaml`
- Modify: `platform/tango-workflow/common/tango-scan-ssrf.yaml`
- Modify: `platform/tango-workflow/common/tango-scan-modern-vulns.yaml`
- Modify: `platform/tango-workflow/common/tango-scan-open-redirect.yaml`

**Interfaces:**
- Consumes: gf pattern files from tango-recon-url-intelligence
  (`gf-xss-{TS}.txt`, `gf-sqli-{TS}.txt`, `gf-ssrf-{TS}.txt`, `gf-lfi-{TS}.txt`,
  `gf-redirect-{TS}.txt`, `gf-rce-{TS}.txt`, `gf-ssti-{TS}.txt`)
- Produces: Same vulnerability JSONL outputs, but with better-targeted input URLs

- [ ] **Step 1: Modify tango-scan-xss.yaml**

Replace the duplicated `extract-param-urls` step with consumption of `gf-xss-{TS}.txt`:
- Primary input: `{{Output}}/url-intel/gf-xss-{{TargetSpace}}.txt`
- Fallback: if gf file doesn't exist (url-intelligence didn't run), do the
  current grep-based extraction as fallback
- Remove the duplicated param extraction code
- **Add Gxss reflected parameter pre-filter (OPT-6):** Before feeding URLs to
  dalfox, pipe them through Gxss to identify which params actually reflect in
  the response. This is what reconftw does: `gf/xss.txt | Gxss | dalfox`.
  Only reflected params go to dalfox, reducing noise and scan time dramatically.

- [ ] **Step 2: Modify tango-scan-injection.yaml**

Replace the duplicated `extract-param-urls` step:
- LFI scanning: primary input from `gf-lfi-{TS}.txt`, fallback to grep
- SSTI scanning: primary input from `gf-ssti-{TS}.txt`, fallback to grep
- Command injection: primary input from `gf-rce-{TS}.txt`, fallback to grep
- CRLF: uses all param URLs (no specific gf pattern), so keep current merge approach

- [ ] **Step 3: Modify tango-scan-ssrf.yaml**

Replace the duplicated `extract-ssrf-candidates` step:
- Primary input: `gf-ssrf-{TS}.txt`
- Fallback: current URL-accepting parameter grep

- [ ] **Step 4: Modify tango-scan-modern-vulns.yaml**

Replace the duplicated `extract-param-urls` step:
- SQLi scanning (ghauri): primary input from `gf-sqli-{TS}.txt`
- **Add sqlmap alongside ghauri (OPT-7):** reconftw runs both sqlmap and ghauri
  in parallel. sqlmap has better tamper scripts for WAF bypass. Run sqlmap on
  gf-sqli URLs with `--batch --level 3 --risk 2 --tamper=space2comment,between`
  (gated on fullCapabilities). Convert sqlmap output to nuclei-format JSONL.
- Nuclei DAST: uses all HTTP hosts (not param URLs), so no change needed
- Fray: uses HTTP file, no change needed

- [ ] **Step 5: Modify tango-scan-open-redirect.yaml**

Replace the `extract-redirect-candidates` step:
- Primary input: `gf-redirect-{TS}.txt`
- Fallback: current redirect parameter grep

- [ ] **Step 6: Validate**

Run: `tango workflow validate ctem && tango workflow validate ctem-easm`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add platform/tango-workflow/common/tango-scan-xss.yaml
git add platform/tango-workflow/common/tango-scan-injection.yaml
git add platform/tango-workflow/common/tango-scan-ssrf.yaml
git add platform/tango-workflow/common/tango-scan-modern-vulns.yaml
git add platform/tango-workflow/common/tango-scan-open-redirect.yaml
git commit -m "Feed gf-classified URLs to vulnerability scanners

Each scanner now consumes its corresponding gf pattern file as
primary input (gf-xss for XSS, gf-sqli for SQLi, etc.), falling
back to grep extraction when the gf file doesn't exist. This
eliminates the duplicated param extraction in 5 modules (DUP-W1)
and improves targeting precision."
```

---

### Task 3: Expand LFI Payloads and Tech-Matched Nuclei Groups (OPT-1 + OPT-3)

**Files:**
- Create: `platform/tango-data/wordlists/vulnscan/lfi-payloads.txt`
- Modify: `platform/tango-workflow/common/tango-scan-injection.yaml`
- Modify: `platform/tango-workflow/common/tango-scan-vuln.yaml`

**Interfaces:**
- Consumes: LFI candidate URLs, httpx tech tags
- Produces: More comprehensive LFI findings, tech-matched findings for modern stacks

- [ ] **Step 1: Create comprehensive LFI payload wordlist**

Create `platform/tango-data/wordlists/vulnscan/lfi-payloads.txt` with 100+
payloads organized by category:

```
# Basic traversal (Linux)
../../../etc/passwd
../../../../etc/passwd
../../../../../etc/passwd
../../../../../../etc/passwd
../../../../../../../etc/passwd
# Basic traversal (Windows)
..\..\..\windows\win.ini
..\..\..\..\windows\system32\drivers\etc\hosts
# Null byte bypass
../../../etc/passwd%00
../../../etc/passwd%00.html
../../../etc/passwd%00.php
# Double encoding
..%252f..%252f..%252fetc%252fpasswd
%2e%2e%2f%2e%2e%2f%2e%2e%2fetc%2fpasswd
# Filter bypass (dot-dot-slash variants)
....//....//....//etc/passwd
..;/..;/..;/etc/passwd
..%00/..%00/etc/passwd
# PHP wrappers
php://filter/convert.base64-encode/resource=/etc/passwd
php://filter/read=string.rot13/resource=/etc/passwd
php://input
data://text/plain;base64,PD9waHAgc3lzdGVtKCRfR0VUWydjbWQnXSk7Pz4=
expect://id
# Path normalization bypass
/..../....//etc/passwd
/....\/etc/passwd
..%c0%af..%c0%afetc/passwd
..%ef%bc%8f..%ef%bc%8fetc/passwd
```

Include Linux-specific, Windows-specific, PHP wrapper, encoding bypass, and
normalization bypass categories.

- [ ] **Step 2: Update LFI scanning in tango-scan-injection.yaml**

Replace the inline 9-payload heredoc with the external wordlist:
- Change ffuf to use `-w {{Data}}/wordlists/vulnscan/lfi-payloads.txt:PAYLOAD`
- Expand response matching: check for `root:x:`, `[fonts]` (win.ini),
  `PD9waH` (base64 PHP), in addition to `/etc/passwd`
- Increase URL limit from 500 to 1000 for full-capability profiles

- [ ] **Step 3: Expand tech-matched groups in tango-scan-vuln.yaml**

Add these technology groups to the tech-matched scanning loop:
```
nodejs express nextjs angular react
python django flask
ruby rails
graphql
gitlab gitea bitbucket
confluence sharepoint
kubernetes docker
kong traefik envoy
```

For each group, the nuclei command uses `-tags <group>`. The httpx tech tags
already detect most of these technologies; they just weren't mapped to nuclei
scanning.

- [ ] **Step 4: Validate**

Run: `tango workflow validate ctem`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add platform/tango-data/wordlists/vulnscan/lfi-payloads.txt
git add platform/tango-workflow/common/tango-scan-injection.yaml
git add platform/tango-workflow/common/tango-scan-vuln.yaml
git commit -m "Expand LFI payloads to 100+ and add 15 tech-matched nuclei groups

LFI scanning now uses a comprehensive wordlist with encoding
bypass, PHP wrappers, Windows paths, and normalization attacks
instead of 9 inline payloads. Tech-matched nuclei scanning now
covers nodejs, python, ruby, graphql, gitlab, kubernetes, and
more modern technology stacks."
```

---

## Phase B: Intelligence Chain Fixes (P1) -- COMPLETE

> **Status:** Both tasks implemented and committed (82bcf3d). Created
> tango-util-enrich-scan-targets module, added sqlmap, cloud metadata SSRF,
> trufflehog, and auth headers to scanners.

### Task 4: Feed JS Endpoints and Arjun Params to Scanners (CHAIN-2 + CHAIN-4)

**Files:**
- Create: `platform/tango-workflow/common/tango-util-enrich-scan-targets.yaml`
- Modify: `platform/tango-workflow/flows/ctem.yaml`
- Modify: `platform/tango-workflow/flows/ctem-easm.yaml`

**Interfaces:**
- Consumes: `js-endpoints-{TS}.txt` (from recon-js-api), `arjun-params-{TS}.json`
  (from recon-url-intelligence), `links-{TS}.txt`, `archive-urls-{TS}.txt`
- Produces: `{{Output}}/scan-targets/enriched-param-urls-{{TS}}.txt` (combined
  URL list for scanners that includes JS endpoints with discovered parameters)

- [ ] **Step 1: Create tango-util-enrich-scan-targets.yaml**

This utility module combines all URL intelligence sources into enriched scan
target lists:

1. Take JS-extracted endpoints, combine with base URLs from httpFile to create
   full URLs (e.g., `/api/users` + `https://target.com` = `https://target.com/api/users`)
2. Parse arjun output JSON, reconstruct URLs with discovered hidden parameters
   appended (e.g., `https://target.com/search` + discovered param `debug` =
   `https://target.com/search?debug=1`)
3. Merge with existing spider/archive URLs
4. Deduplicate the combined list
5. Output to `enriched-param-urls-{TS}.txt`

- [ ] **Step 2: Register in flow files**

Add `tango-util-enrich-scan-targets` to ctem.yaml and ctem-easm.yaml after
the recon phase and before the scanning phase.

- [ ] **Step 3: Update scanner inputs**

Update each scanner's fallback URL source to also check the enriched file:
- In the gf-classified consumption (from Task 2), add the enriched file as
  a secondary merge source

- [ ] **Step 4: Validate and commit**

Run: `tango workflow validate ctem && tango workflow validate ctem-easm`

```bash
git add platform/tango-workflow/common/tango-util-enrich-scan-targets.yaml
git add platform/tango-workflow/flows/ctem.yaml
git add platform/tango-workflow/flows/ctem-easm.yaml
git commit -m "Feed JS endpoints and arjun hidden params to vulnerability scanners

New utility module enriches scan targets by combining JS-extracted
API endpoints with base URLs and appending arjun-discovered hidden
parameters. These enriched targets are merged into the scan input
pipeline so previously untested endpoints get vulnerability scanned."
```

---

### Task 5: SSRF Cloud Metadata Payloads + Uncomment Trufflehog (OPT-2 + OPT-4)

**Files:**
- Modify: `platform/tango-workflow/common/tango-scan-ssrf.yaml`
- Modify: `platform/tango-workflow/common/tango-recon-spider.yaml`

**Interfaces:**
- Consumes: SSRF candidate URLs, HTTP response directory
- Produces: Cloud metadata SSRF findings, trufflehog secret findings

- [ ] **Step 1: Add cloud metadata SSRF payloads**

In `tango-scan-ssrf.yaml`, add a separate step after the OOB canary testing
that tests cloud metadata endpoints. This is response-based (not OOB):

```bash
# Cloud metadata SSRF payloads
cloud_payloads="http://169.254.169.254/latest/meta-data/ http://169.254.169.254/latest/meta-data/iam/security-credentials/ http://metadata.google.internal/computeMetadata/v1/ http://169.254.169.254/metadata/instance?api-version=2021-02-01"
```

For each SSRF candidate URL, replace the URL-accepting parameter with each
cloud metadata payload. Check response for AWS/GCP/Azure metadata signatures
(e.g., `ami-id`, `instance-id`, `computeMetadata`).

Confirmed cloud metadata SSRF = critical severity finding.

- [ ] **Step 2: Uncomment trufflehog in tango-recon-spider.yaml**

Uncomment lines 206-213 (the fetch-responses-and-scan-secrets step).
Add a `fullCapabilities` gate so it only runs in full/blast profiles.
Ensure trufflehog output is converted to nuclei-format JSONL and added
to the aggregate-report dedup pipeline.

- [ ] **Step 3: Add auth headers to injection/XSS scanners**

In `tango-scan-injection.yaml` and `tango-scan-xss.yaml`, check if
`{{authHeadersFile}}` exists and is non-empty. If so, pass auth headers
to each tool that supports custom headers:
- dalfox: `--header` flag
- commix: `--header` flag
- ffuf: `-H` flag (already used for UA, add auth header)

- [ ] **Step 4: Validate and commit**

```bash
git add platform/tango-workflow/common/tango-scan-ssrf.yaml
git add platform/tango-workflow/common/tango-recon-spider.yaml
git add platform/tango-workflow/common/tango-scan-injection.yaml
git add platform/tango-workflow/common/tango-scan-xss.yaml
git commit -m "Add cloud metadata SSRF, enable trufflehog, pass auth headers

SSRF scanning now tests cloud metadata endpoints (AWS/GCP/Azure)
in addition to OOB canary. Re-enabled trufflehog secret scanning
on spider output. Auth headers now passed to injection and XSS
scanners for authenticated application coverage."
```

---

## Phase C: New Vulnerability Categories (P1-P2) -- COMPLETE

> All three tasks implemented, validated, and committed.

### Task 6: JWT Vulnerability Testing Module (MISSING-2)

**Files:**
- Create: `platform/tango-workflow/common/tango-scan-jwt.yaml`
- Modify: `platform/tango-workflow/flows/ctem.yaml`
- Modify: `platform/tango-workflow/flows/ctem-easm.yaml`

**Interfaces:**
- Consumes: `js-secrets-vulns-{TS}.jsonl` (JWT findings from recon-js-api),
  HTTP response headers (auth endpoints)
- Produces: `{{Output}}/vulnscan/jwt/jwt-vulns-{{TS}}.jsonl`

- [ ] **Step 1: Create tango-scan-jwt.yaml**

New module that:
1. Extracts JWTs from JS secret findings and HTTP response Set-Cookie headers
2. For each JWT, tests:
   - alg:none bypass (replace header with `{"alg":"none"}`, remove signature)
   - Weak secret brute-force (test common secrets: `secret`, `password`, `key`, etc.)
   - Expiration check (is the token expired but still accepted?)
   - Missing claims (remove `iss`, `aud`, `exp` and test acceptance)
3. Sends modified tokens back to the origin endpoint
4. Confirmed vulnerabilities become critical-severity JSONL records

Gate on `fullCapabilities == "true"`.

- [ ] **Step 2: Register in flow files and dedup pipeline**

Add to ctem.yaml and ctem-easm.yaml in the scanning phase.
Add `{{Output}}/vulnscan/jwt/jwt-vulns-{{TS}}.jsonl` to aggregate-report's
dedup concatenation list.

- [ ] **Step 3: Validate and commit**

```bash
git add platform/tango-workflow/common/tango-scan-jwt.yaml
git add platform/tango-workflow/flows/ctem.yaml
git add platform/tango-workflow/flows/ctem-easm.yaml
git add platform/tango-workflow/common/tango-aggregate-report.yaml
git commit -m "Add JWT vulnerability testing module

New module extracts JWTs from JS analysis and auth headers, then
tests for alg:none bypass, weak secrets, and missing claims
validation. Confirmed JWT vulns are critical severity."
```

---

### Task 7: NoSQL Injection Testing (MISSING-5)

**Files:**
- Modify: `platform/tango-workflow/common/tango-scan-injection.yaml`

**Interfaces:**
- Consumes: parameterized URLs (from gf-classified or enriched targets)
- Produces: NoSQL injection findings appended to injection JSONL

- [ ] **Step 1: Add NoSQL injection step to tango-scan-injection.yaml**

Add a new step after the existing injection checks that tests for MongoDB
operator injection. For each parameterized URL, test:
- Replace param value with `{"$gt": ""}` and `{"$ne": ""}` (JSON body)
- Replace param value with `[$gt]=&param[$ne]=` (query string)
- Compare response sizes to detect auth bypass or data leakage

Gate on `fullCapabilities == "true"`.

Output confirmed findings as nuclei-format JSONL with template-id
`nosql-injection-detect`, CWE-943.

- [ ] **Step 2: Validate and commit**

```bash
git add platform/tango-workflow/common/tango-scan-injection.yaml
git commit -m "Add NoSQL injection testing for MongoDB operator bypass

Tests for MongoDB operator injection ($gt, $ne) in both JSON body
and query string formats. Detects auth bypass and data leakage
via response comparison."
```

---

### Task 8: Swagger Routes to Injection/Auth Testing (CHAIN-5)

**Files:**
- Create: `platform/tango-workflow/common/tango-scan-api-security.yaml`
- Modify: `platform/tango-workflow/flows/ctem.yaml`
- Modify: `platform/tango-workflow/flows/ctem-easm.yaml`

**Interfaces:**
- Consumes: `swagger-deep-{TS}.jsonl` (from recon-api-deep), `authHeadersFile`
- Produces: `{{Output}}/vulnscan/api-security/api-vulns-{{TS}}.jsonl`

- [ ] **Step 1: Create tango-scan-api-security.yaml**

New module that:
1. Parses Swagger deep file to extract all API routes with their methods
2. For each route, tests:
   - Unauthenticated access (does the endpoint respond with data without auth?)
   - Method override (if GET is documented, try POST/PUT/DELETE)
   - If auth headers available: test with and without auth, compare responses
   - Parameter type confusion (send string where int expected, array where string)
3. Generates vulnerability records for confirmed auth bypass or unexpected behavior

Gate on `fullCapabilities == "true"` and existence of swagger-deep file.

- [ ] **Step 2: Register in flow files and dedup pipeline**

- [ ] **Step 3: Validate and commit**

```bash
git add platform/tango-workflow/common/tango-scan-api-security.yaml
git add platform/tango-workflow/flows/ctem.yaml
git add platform/tango-workflow/flows/ctem-easm.yaml
git add platform/tango-workflow/common/tango-aggregate-report.yaml
git commit -m "Add API security testing from discovered Swagger routes

New module parses Swagger/OpenAPI specs, tests each route for
unauthenticated access, method override, and parameter type
confusion. Bridges the gap between API discovery and actual
security testing."
```

---

## Phase D: Deduplication and Quality (P2) -- COMPLETE

> URL normalization and cross-scanner dedup implemented.

### Task 9: URL Normalization in Dedup Pipeline (DEDUP-1 + DEDUP-2)

**Files:**
- Modify: `platform/tango-workflow/common/tango-aggregate-report.yaml`

**Interfaces:**
- Consumes: all vuln JSONL files
- Produces: better-deduplicated unified findings

- [ ] **Step 1: Add URL normalization to dedup step**

In the `dedup-vulnerabilities` step, before constructing the dedup key,
normalize the `matched-at` field:
- Strip scheme (or normalize to https)
- Remove default ports (:80, :443)
- Remove trailing slash
- Lowercase hostname

Replace the jq dedup pipeline:
```bash
jq -c '{
  key: (."template-id" + "|" + .host + "|" + (
    ."matched-at" // ""
    | gsub("^https?://"; "")
    | gsub(":(80|443)(/|$)"; "/")
    | gsub("/$"; "")
    | ascii_downcase
  )),
  data: .
}'
```

- [ ] **Step 2: Add cross-scanner dedup**

After the primary dedup, add a secondary pass that deduplicates by
vulnerability class + host + normalized URL. Map known overlapping template-ids:
- `xss-reflected` (nuclei) + `xss-dalfox-detect` (dalfox) = same XSS
- SQLi templates from nuclei + `sqli-ghauri-detect` = same SQLi

Keep the finding with more detail (prefer the one with PoC/HTTP evidence).

- [ ] **Step 3: Validate and commit**

```bash
git add platform/tango-workflow/common/tango-aggregate-report.yaml
git commit -m "Improve vulnerability deduplication with URL normalization

Dedup now normalizes URLs (strip scheme, default ports, trailing
slash) before key construction. Added cross-scanner dedup for
known overlapping template pairs (nuclei+dalfox XSS, nuclei+ghauri
SQLi) to eliminate duplicate findings from different tools."
```

---

## Phase E: Structural Bug Fixes + Deep Scan Overhaul -- COMPLETE

> All bugs fixed, deep scan flow overhauled with 8 new modules.

### Task 10: Fix Aggregate Report Bugs (BUG-W1, BUG-W2, BUG-W5)

**Files:**
- Modify: `platform/tango-workflow/common/tango-probe-dns.yaml` (BUG-W1)
- Modify: `platform/tango-workflow/common/tango-scan-content.yaml` (BUG-W2)
- Modify: `platform/tango-workflow/common/tango-aggregate-report.yaml` (BUG-W5)

**Interfaces:**
- BUG-W5 consumes: `continuum-findings-clean-{TS}.jsonl` (already generated)
- BUG-W5 produces: Continuum findings included in dedup pipeline

- [ ] **Step 1: Fix BUG-W1 (DNS bruteforce auto-enable)**

Add `exports: enableDnsBruteFocing: "true"` to the auto-enable step in
tango-probe-dns.yaml. Must match the exact typo in the pre_condition.

- [ ] **Step 2: Fix BUG-W2 (content discovery dual-engine)**

Add `pre_condition` to ffuf step in tango-scan-content.yaml that skips
when Continuum already produced output.

- [ ] **Step 3: Fix BUG-W5 (CRITICAL: Continuum findings excluded from dedup)**

In `tango-aggregate-report.yaml`, the dedup-vulnerabilities step at line 111-141
concatenates 31 vuln JSONL files but OMITS `continuum-findings-clean-{TS}.jsonl`.
This means AI scanner results are counted separately (line 314) but never appear
in the unified deduplicated output.

Add `{{Output}}/vulnscan/continuum/continuum-findings-clean-{{TargetSpace}}.jsonl`
to the concatenation list. Continuum findings use nuclei-compatible format, so
they will dedup correctly with the existing template-id + host + matched-at key.

- [ ] **Step 4: Validate and commit**

```bash
git add platform/tango-workflow/common/tango-probe-dns.yaml
git add platform/tango-workflow/common/tango-scan-content.yaml
git add platform/tango-workflow/common/tango-aggregate-report.yaml
git commit -m "Fix aggregate report bugs: DNS export, content fallback, Continuum dedup

BUG-W1: DNS bruteforce auto-enable now exports the variable.
BUG-W2: ffuf only runs as Continuum fallback.
BUG-W5: Continuum AI scanner findings now included in the
unified dedup pipeline instead of being counted separately."
```

---

### Task 11: Deep Scan Flow Overhaul (SYNC-DS1 through SYNC-DS4 + SYNC-W1)

**Files:**
- Modify: `platform/tango-workflow/flows/ctem-deep-scan.yaml`
- Modify: `platform/tango-workflow/common/tango-recon-recursive.yaml` (SYNC-W1)
- Modify: `platform/tango-workflow/flows/ctem.yaml` (SYNC-W1 flow change)

**Interfaces:**
- Consumes: triaged target file (from guided UI)
- Produces: Complete deep scan results at or above ctem.yaml quality

The deep scan flow is meant to be the MOST thorough targeted scan, but it
currently has FEWER modules than the regular scan. This task fixes all 4
sync issues and makes deep scan genuinely deep.

- [ ] **Step 1: Fix SYNC-DS1 (service scan wrong condition)**

In `ctem-deep-scan.yaml`, `tango-scan-service` checks for the HTTP file
(`file_exists('{{Output}}/probing/http-{{TargetSpace}}.txt')`) but should
check for the open-ports file. Also, no port scanning module exists in
the deep scan flow. Add `tango-recon-portscan` as a dependency and fix
the pre_condition to check the correct file:
`file_exists('{{Output}}/portscan/open-ports-{{TargetSpace}}.txt')`

- [ ] **Step 2: Fix SYNC-DS2 (missing url-intelligence)**

Add `tango-recon-url-intelligence` to ctem-deep-scan.yaml. Without it,
gf classification is unavailable, so scanners can't use targeted URL
lists. Place it after probing and before vulnerability scanning modules.

- [ ] **Step 3: Fix SYNC-DS3 (missing recursive recon)**

Add `tango-recon-recursive` to ctem-deep-scan.yaml. Deep scan on a
target should discover additional hosts through CNAME/redirect chains.

- [ ] **Step 4: Fix SYNC-DS4 (missing archive, api-deep, WAF modules)**

Add these modules to ctem-deep-scan.yaml to match ctem.yaml's scanning
breadth:
- `tango-recon-archive` (archived URLs from Wayback/commoncrawl)
- `tango-recon-api-deep` (API route discovery, Swagger parsing)
- `tango-recon-waf-deep` (WAF classification and evasion profiles)
- `tango-scan-open-redirect` (redirect vulnerability testing)
- `tango-scan-ssrf` (SSRF testing)

Maintain correct DAG dependencies matching ctem.yaml's ordering.

- [ ] **Step 5: Fix SYNC-W1 (recursive hosts miss enrichment)**

In ctem.yaml, recursive hosts are appended to the master HTTP file but
miss fingerprinting/tech detection that earlier modules performed. Add a
lightweight re-fingerprint step to tango-recon-recursive.yaml that runs
httpx with `-td -title -sc -cl -ct -server` on newly discovered hosts,
appending results to the tech file.

- [ ] **Step 6: Validate all flow files**

Run: `tango workflow validate ctem && tango workflow validate ctem-easm && tango workflow validate ctem-deep-scan`
Expected: PASS for all three

- [ ] **Step 7: Commit**

```bash
git add platform/tango-workflow/flows/ctem-deep-scan.yaml
git add platform/tango-workflow/common/tango-recon-recursive.yaml
git add platform/tango-workflow/flows/ctem.yaml
git commit -m "Overhaul deep scan flow: add 8 missing modules, fix conditions

SYNC-DS1: Service scan now depends on portscan module, correct condition.
SYNC-DS2: URL intelligence added for gf classification.
SYNC-DS3: Recursive recon added for host enrichment.
SYNC-DS4: Archive, api-deep, WAF, redirect, SSRF modules added.
SYNC-W1: Recursive hosts now get lightweight re-fingerprinting."
```

---

## Execution Order Summary

| Phase | Tasks | Description | New Modules | Modified Modules |
|-------|-------|-------------|-------------|------------------|
| A (P0) | 1-3 | Intelligence chains + tool config | 1 utility | 7 scan modules |
| B (P1) | 4-5 | More chains + trufflehog + auth | 1 utility | 4 modules |
| C (P1-P2) | 6-8 | JWT, NoSQL, API security | 2 new scan modules | 1 existing |
| D (P2) | 9 | Dedup quality | 0 | 1 module |
| E (fixes) | 10-11 | Report bugs + deep scan overhaul | 0 | 7 modules + 3 flows |

**Total:** 4 new module files, 16 modified module files, 3 modified flow files.
All YAML changes. No Go code. No frontend.

### One Flow Architecture

`ctem.yaml` is THE complete end-to-end workflow (45 modules across 9 phases).
It handles both autopilot (domain input) and guided (file input) modes. The
other flows exist only for the UI's guided mode to drive phases separately:

- `ctem-discovery.yaml`: Discovery-only subset (guided step 1)
- `ctem-easm.yaml`: Post-discovery scanning (guided step 2, mirrors ctem.yaml)
- `ctem-deep-scan.yaml`: Targeted deep scan on triaged high-value targets

All scanning quality lives in the shared module files under `common/`. Making
every module in `ctem.yaml` perfect automatically improves all other flows
because they reference the same module files. The sync issues (SYNC-DS1 through
SYNC-DS4) exist because `ctem-deep-scan.yaml` was missing module references,
not because the modules themselves were duplicated.
