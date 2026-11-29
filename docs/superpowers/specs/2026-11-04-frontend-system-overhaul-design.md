# Threatless CTEM Platform: Complete System Overhaul Design

> Exhaustive audit of the workflow engine (40+ modules, 4 flow files) and the
> frontend dashboard (25+ pages, 2 data layers) with every finding documented
> at the code level. Written so any engineer or AI agent can independently
> verify each finding and implement every fix described here.

---

## 1. Scope and Context

Threatless is a CTEM SaaS product built on two engines: **Tango** (attack surface
mapping, workflow automation, 40+ recon/scan modules) and **Continuum** (AI-powered
web vulnerability scanner). The product has two scan modes:

- **Autopilot** (CLI): `ctem.yaml` runs the full 45-module pipeline
- **Guided** (UI): `ctem-discovery.yaml` (step 1), then `ctem-easm.yaml` (step 2),
  then optionally `ctem-deep-scan.yaml` (step 3)

This document audits **both** the workflow engine and the frontend dashboard as a
single connected system. The dashboard cannot be fixed without fixing the workflow,
and the workflow cannot be validated without understanding how the frontend
consumes its output.

### 1.1 What Was Audited

Every YAML file was read line by line. Every frontend page, component, data layer,
API client, and type definition was read. This is not a sampling; it is a complete
inventory.

**Workflow files read (40+ modules):**
- 6 enumeration modules (subdomain, subdomain-deep, ct-archive, whois, asn-cidr, ipspace)
- 3 probing modules (dns, port, port-passive)
- 14 recon modules (http-fp, security-headers, cloud, exposed-assets, ssl-email,
  screenshot, vhost, cms-tech, waf-deep, cdn-bypass, osint, meta-discovery, api-deep,
  spider, url-intelligence, js-api, recursive)
- 11 scanning modules (content, vuln, vuln-thorough, injection, xss, ssrf,
  open-redirect, modern-vulns, service, ssl-deep, access-bypass)
- 2 utility modules (archive, detect-broken-links)
- 1 aggregation module (aggregate-report)
- 4 flow orchestrators (ctem.yaml, ctem-discovery.yaml, ctem-easm.yaml, ctem-deep-scan.yaml)

**Frontend files read (25+ pages + all core infrastructure):**
- Router: App.tsx (138 lines)
- Navigation: app-sidebar.tsx (268 lines)
- Product mode: product-mode.ts (47 lines)
- Data layer: store.tsx (860 lines), engine.ts (362 lines), map.ts (560 lines)
- Types: types.ts (185 lines), vulnerability.ts (40 lines)
- API clients: vulnerabilities.ts (195 lines)
- Pages: overview.tsx, attack-surface.tsx, findings.tsx (443 lines),
  asset.tsx (430 lines), operations.tsx, vulnerabilities.tsx (685 lines),
  engine.tsx, workspace.tsx

---

## 2. Workflow Engine: Bug-Level Findings

These are confirmed bugs where the code does not do what the comments and logic
intend. Each has a file, a line-level description, and a specific fix.

### BUG-W1: DNS Bruteforce Auto-Enable Never Fires

**File:** `platform/tango-workflow/common/tango-probe-dns.yaml`
**Step:** `auto-enable-bruteforce`

The step checks whether the target has fewer than 500 subdomains and, if so, logs
"Enabling DNS bruteforce for small target" but never actually sets the
`enableDnsBruteFocing` variable to `"true"`. The subsequent `dns-bruteforce` step
has a `pre_condition: '"{{enableDnsBruteFocing}}" == "true"'` guard and always skips
because the variable was never exported.

**Impact:** Small targets (fewer than 500 subdomains) miss DNS bruteforce entirely.
For targets like small company domains with 20-50 subdomains, this is a significant
discovery gap since DNS bruteforce can find subdomains that no passive source lists.

**Fix:** Add `exports` to the auto-enable step:
```yaml
exports:
  enableDnsBruteFocing: "true"
```

### BUG-W2: Content Discovery Runs Both Engines Unconditionally

**File:** `platform/tango-workflow/common/tango-scan-content.yaml`

The module runs Continuum in discover mode, then runs ffuf. The ffuf step is labeled
as a "fallback" but has no `pre_condition` checking whether Continuum already
produced results. Both tools always run sequentially on every target.

**Impact:** Double the scan time for content discovery. On a target with 100
subdomains, this adds significant wall-clock time with diminishing returns since
Continuum's AI-guided crawling typically finds the same endpoints ffuf would.

**Fix:** Add to the ffuf step:
```yaml
pre_condition: '!file_exists("{{contentDiscoveredFile}}") || file_length("{{contentDiscoveredFile}}") == 0'
```

### BUG-W3: Deep Scan Has No Port Data for Service Scanner

**File:** `platform/tango-workflow/ctem-deep-scan.yaml`

The flow includes `tango-scan-service` which scans for service-specific
vulnerabilities based on open port data. But the flow does not include
`tango-probe-port` or `tango-probe-port-passive`. The service scanner's step
conditions check `file_exists("open-ports-...")` which will always be false in a
fresh deep scan context, making every step in the service scanner silently skip.

**Impact:** Deep scan mode never performs service-level vulnerability testing (SSH
default creds, FTP anon access, exposed database ports, SMB vulns). This is a
complete gap in deep scan coverage.

**Fix:** Either:
- (a) Add `tango-probe-port-passive` to the deep scan flow before `tango-scan-service`
- (b) Remove `tango-scan-service` from the flow and document that service scanning
  requires the EASM flow to have run first (port data persists in the workspace)

Option (b) is preferred because the EASM flow already ran port scanning, and the
deep scan workspace inherits those files. However, if the user selects specific
targets for deep scan that were not in the EASM scope, port data would be missing.
Option (a) is safer.

### BUG-W4: Deep Scan Missing URL Intelligence Classification

**File:** `platform/tango-workflow/ctem-deep-scan.yaml`

The flow includes `tango-recon-spider` to crawl targets, then feeds URLs directly
to scanners (injection, modern-vulns, etc.). But it does NOT include
`tango-recon-url-intelligence`, which classifies URLs by vulnerability class using
gf patterns, discovers hidden parameters with arjun, and analyzes URL extensions.

In `ctem.yaml` and `ctem-easm.yaml`, URL intelligence runs between spider and
scanners. The scanners consume its classified output (e.g., `params-xss.txt`,
`params-sqli.txt`, `params-ssrf.txt`) for targeted testing.

Without URL intelligence in deep scan, the scanners either:
- Get unclassified raw URLs (less efficient scanning)
- Get empty classified files (some scanner steps silently skip)

**Impact:** Deep scan vulnerability detection is significantly weaker because
scanners lack classified URL input. This defeats the purpose of a "deep" scan.

**Fix:** Add `tango-recon-url-intelligence` to `ctem-deep-scan.yaml` after
`tango-recon-spider`, with `depends_on: [tango-recon-spider]`. Update downstream
scanner dependencies to include it.

---

## 3. Workflow Engine: Duplication Findings

These are cases where the same work is done multiple times, wasting scan time and
creating inconsistency risk.

### DUP-W1: Parameterized URL Extraction (5 Modules)

**Affected files:**
- `tango-scan-xss.yaml` (step: extract-param-urls)
- `tango-scan-injection.yaml` (step: extract-param-urls)
- `tango-scan-ssrf.yaml` (step: extract-param-urls)
- `tango-scan-open-redirect.yaml` (step: extract-param-urls)
- `tango-scan-modern-vulns.yaml` (step: extract-param-urls)

Each module independently runs the same extraction pattern:
```bash
cat {{linkFile}} {{archiveUrlsFile}} 2>/dev/null | grep '?' | sort -u | head -n {{paramUrlLimit}}
```

The SSRF and open-redirect modules add extra filtering (specific parameter names
like `url=`, `redirect=`, `next=`), but the base extraction is identical.

**Problems:**
1. **Wasted I/O:** The same files are read 5 times. On large targets with 500K+ URLs,
   this is significant.
2. **Inconsistency:** If spider output grows between module executions (possible with
   DAG-based scheduling), later modules see different URL sets than earlier ones.
3. **Limit divergence:** Each module applies `head -n` independently. If the limit is
   5000, each module gets the first 5000 URLs from the same file, but if one module
   runs when the file has 3000 entries and another runs when it has 8000, they scan
   different targets.

**Fix:** Create a new utility module `tango-util-extract-params.yaml` that:
1. Runs once after spider and archive complete
2. Produces a single `param-urls.txt` (all parameterized URLs, deduplicated)
3. Optionally produces pre-filtered files for specific vuln classes
   (ssrf-candidates.txt, redirect-candidates.txt)
4. All 5 scanner modules consume these files instead of extracting their own

Add this module to `ctem.yaml` and `ctem-easm.yaml` in Phase 5/6 after spider.

### DUP-W2: Zone Transfer Attempted Twice

**Files:**
- `tango-probe-dns.yaml` step `zone-transfer` (Phase 2a in ctem.yaml)
- `tango-enum-subdomain-deep.yaml` step `ns-zone-transfer` (Phase 2b in ctem.yaml)

Both steps attempt AXFR against the target's authoritative nameservers. The probe-dns
module runs first in the DAG because it is in Phase 2a, while subdomain-deep is in
Phase 2b.

**Impact:** Duplicate DNS queries to authoritative nameservers. Low severity since
zone transfer either succeeds or is blocked, but it is unnecessary noise and could
trigger IDS alerts.

**Fix:** Remove the `ns-zone-transfer` step from `tango-enum-subdomain-deep.yaml`.
Add a comment noting that zone transfer is handled by `tango-probe-dns`.

### DUP-W3: ASN/IP Space Derivation Overlap

**Files:**
- `tango-enum-asn-cidr.yaml`: Runs asnmap on the target domain, discovers ASN numbers,
  expands CIDR ranges, does PTR sweeps
- `tango-enum-ipspace.yaml`: Takes resolved IPs from DNS probing, queries ASN ranges
  for each IP, filters CDN/cloud IPs, derives CIDR ranges

Both modules independently derive ASN ranges from IP addresses. The `asn-cidr` module
works from the domain directly while `ipspace` works from resolved IPs, but the final
ASN range output overlaps significantly.

**Impact:** Minor. Both modules write to different output files and the aggregate
report deduplicates. But it wastes API calls to ASN lookup services.

**Fix:** Add a `depends_on` from `ipspace` to `asn-cidr` so `ipspace` can read
the already-resolved ASN data and skip its own ASN lookups for IPs that already
have coverage.

---

## 4. Workflow Engine: Synchronization and Logic Issues

These are structural problems where the pipeline's data flow is broken or suboptimal.

### SYNC-W1: Recursive Enrichment Subdomains Never Get Vulnerability Scanned

**File:** `platform/tango-workflow/common/tango-recon-recursive.yaml`

This module runs in Phase 6 of `ctem.yaml`. It takes URLs from spider output,
archive URLs, and content discovery results, extracts new subdomain candidates,
resolves them, and probes them with httpx. This is one of the most valuable
enrichment steps because it finds subdomains that only appear as links within
the target's own pages.

**The problem:** These newly discovered and probed subdomains are NOT appended to
the main HTTP file (`http-{{Workspace}}.txt`) that Phase 7 vulnerability scanners
consume. The scanners depend on `tango-recon-recursive` in the DAG (so they wait
for it), but they read the HTTP file from Phase 3 which does not include the
recursively discovered hosts.

**Impact:** This is a real coverage gap. Subdomains discovered through recursive
enrichment (which are often internal or hidden services with weaker security) are
enumerated, fingerprinted, and reported as assets but never vulnerability scanned.
On a large target, recursive enrichment can find 10-30% additional subdomains.

**Fix:** At the end of `tango-recon-recursive`, add a step that appends newly probed
HTTP URLs to the main HTTP file:
```yaml
- name: merge-recursive-hosts
  bash: |
    if [ -f "{{recursiveProbeFile}}" ]; then
      cat "{{recursiveProbeFile}}" >> "{{httpFile}}"
      sort -u "{{httpFile}}" -o "{{httpFile}}"
    fi
```

### SYNC-W2: WAF Evasion Profiles Generated But Never Consumed

**File:** `platform/tango-workflow/common/tango-recon-waf-deep.yaml`

This module does excellent work: it runs wafw00f to identify specific WAF vendors,
classifies hosts into advanced/standard/basic/none WAF tiers, and generates an
evasion profile file with per-WAF rate limits and recommended nuclei flags.

**The problem:** No scanning module reads the evasion profile. `tango-scan-vuln`
has its own WAF-aware host splitting based on httpx CDN/WAF data from Phase 3, but
it uses hardcoded nuclei rate limits and flags, not the dynamically generated evasion
recommendations.

**Impact:** The evasion profiling work is wasted CPU time. More importantly, scan
modules may be too aggressive against WAF-protected hosts (getting blocked) or too
conservative against unprotected hosts (missing vulns due to unnecessary rate limiting).

**Fix:** Have `tango-scan-vuln` and `tango-scan-modern-vulns` read the evasion profile
file (if it exists) and apply per-host-group nuclei flags. This requires:
1. Adding a step in each scanner that parses the evasion profile JSON
2. Generating separate nuclei commands per WAF tier with appropriate flags
3. Falling back to the current hardcoded behavior if the profile file does not exist

### SYNC-W3: Spider Is a Serial Bottleneck

**File:** `platform/tango-workflow/common/tango-recon-spider.yaml`

Spider output (`links/links-*.txt`) feeds 7+ downstream modules: url-intelligence,
js-api, content (indirectly), all 5 parameter-based scanners (via DUP-W1), and
broken-link detection. Spider runs Katana followed by Continuum headless as a
fallback, both sequentially.

**Impact:** On large targets (500+ subdomains), spidering can take 30-60 minutes.
All downstream modules wait. If spider fails or hangs, the entire vulnerability
scanning phase has no URL input.

**Recommendation:** This is not a bug; it is a performance consideration. Two
potential improvements:
1. Run Katana and Continuum in parallel (not sequentially) and merge outputs
2. Implement a "partial results" mechanism where spider writes incrementally
   and downstream modules can start consuming as results come in

### SYNC-W4: Aggregate Report Blocks on All Scanners

**File:** `platform/tango-workflow/common/tango-aggregate-report.yaml`

The aggregate module depends on all Phase 7 scanners. If any single scanner hangs
(testssl.sh and commix are known to take hours on large targets), the entire report
is blocked.

**Impact:** Users see no results until every scanner completes. On a target with a
mix of fast and slow hosts, this means waiting for the slowest scanner to finish
before seeing any finding.

**Recommendation:** Consider an intermediate aggregation approach:
1. A lightweight "partial-aggregate" module that runs after each scanner completes
2. The UI polls for partial results and shows them as they arrive
3. The full aggregate-report still runs at the end for the complete picture

This requires backend changes (the run progress SSE endpoint would need to carry
finding counts) and is a Phase D improvement.

### SYNC-W5: OSINT Mode Gating Is Inconsistent

**File:** `platform/tango-workflow/common/tango-recon-osint.yaml`

Most modules gate on `reducedScope` or `fullCapabilities` using a single consistent
pattern. The OSINT module uses TWO separate mode checks: one for quick mode and a
separate one for continuous mode, instead of using the `reducedScope` flag that both
profiles set to `"true"`.

**Impact:** Low. The behavior is equivalent in practice since both quick and continuous
set `reducedScope: "true"`. But it is inconsistent with every other module and makes
the codebase harder to reason about.

**Fix:** Replace the two separate mode checks with:
```yaml
pre_condition: '"{{reducedScope}}" != "true"'
```

---

## 5. Workflow Engine: Missing Capabilities

Compared to a comprehensive ethical hacking methodology (OWASP WSTG, PTES,
reconftw parity), these gaps exist:

### GAP-W1: No Subdomain Takeover Active Verification

`tango-recon-recursive` runs nuclei with takeover templates, and
`tango-detect-broken-links` classifies broken links by takeover potential (S3, Azure,
GCS, expired domains). But there is no step that actively verifies takeover is
possible (e.g., claiming a CNAME pointing to a decommissioned service).

Tools like subjack and can-i-take-over-xyz provide active verification. Without it,
takeover findings have higher false positive rates.

**Severity:** Medium. The detection is solid but verification would increase confidence.

### GAP-W2: Authenticated EASM Not Available

`ctem-deep-scan.yaml` accepts `authHeadersFile` and `contextFile` parameters for
authenticated scanning. But `ctem-easm.yaml` does not. This means the EASM phase
(which includes content discovery, parameter fuzzing, and vulnerability scanning)
always runs unauthenticated.

Many real-world vulnerabilities are behind authentication (IDOR, privilege escalation,
business logic flaws). Running EASM unauthenticated misses these entirely.

**Severity:** Medium-High. This is a significant methodology gap for authenticated
applications.

### GAP-W3: No HTTP/2 and HTTP/3 Specific Testing

All HTTP probing uses standard HTTP/1.1. No HTTP/2-specific tests (HPACK bomb,
stream reset abuse, upgrade smuggling) or HTTP/3/QUIC discovery exist.

**Severity:** Low-Medium. Increasingly relevant as modern infrastructure adopts these.

### GAP-W4: No API Authentication Testing

`tango-recon-api-deep` discovers API endpoints (Swagger, gRPC, GraphQL, WebSocket)
but does not test authentication on them. No checks for:
- Missing authentication on discovered endpoints
- JWT misconfiguration (alg:none, weak secrets)
- API key in URL vs header
- Rate limiting bypass

**Severity:** Medium. API security testing is a critical part of modern EASM.

---

## 6. Workflow Engine: Strengths (Do Not Change)

These are well-implemented and should be preserved exactly:

1. **Mode-aware gating** across all modules via 4 capability flags
2. **Cross-phase intelligence**: httpx tech tags feeding nuclei tech-matched scans
3. **WAF-aware host splitting** in tango-scan-vuln (direct vs WAF hosts)
4. **Per-subdomain findings JSON** in aggregate-report (one JSON per subdomain)
5. **Deduplication pipeline**: 30+ vuln file merge with template-id+host+matched-at
6. **DB import patterns**: consistent db_import_vuln_from_file/db_import_asset_from_file
7. **CDN bypass module**: origin IP discovery with validation and feed-back
8. **Deep API recon**: Swagger, gRPC reflection, LLM endpoint, WebSocket, GraphQL
9. **Email security posture**: SPF/DKIM/DMARC with severity-appropriate vuln records
10. **SSL/TLS deep analysis**: comprehensive testssl.sh integration with vuln mapping
11. **Broken link supply-chain detection**: classifies by takeover potential
12. **DAG dependency structure**: logically correct module ordering in all flows
13. **Flow parity**: ctem.yaml post-discovery modules correctly match ctem-easm.yaml

---

## 7. Flow Parity Analysis (CLI vs. UI)

### 7.1 ctem.yaml vs. ctem-easm.yaml

These flows are well-synchronized. The post-discovery modules in ctem.yaml match
ctem-easm.yaml. Both declare capability flags with identical defaults
(`fullCapabilities: "true"`, `reducedScope: "false"`, etc.).

The intentional differences are correct:
- ctem.yaml includes Phase 1 (passive discovery) and Phase 2a (active enumeration)
- ctem-easm.yaml starts with normalize (reads a scoped target file)
- ctem.yaml handles both domain and file input

### 7.2 ctem-deep-scan.yaml Issues

This flow has the most problems:

| Issue | Severity | Reference |
|-------|----------|-----------|
| No port scanning module | High | BUG-W3 |
| No URL intelligence | High | BUG-W4 |
| Lower flowConcurrency (2) limits parallelism | Low | Intentional for deep scan |
| Capability flags correctly declared | N/A | Good |
| Spider correctly included (feeds URL input) | N/A | Good |
| authHeadersFile/contextFile params | N/A | Good |

### 7.3 ctem-discovery.yaml

This flow is clean. 12 modules across 4 phases for passive/active discovery.
Capability flags declared. No issues found.

### 7.4 Parity Summary

| Check | Status |
|-------|--------|
| Module sets match between ctem.yaml and ctem-easm.yaml | PASS |
| Capability flags declared in all flow files | PASS |
| ctem-deep-scan.yaml has all dependencies | FAIL (BUG-W3, BUG-W4) |
| All modules have correct depends_on | PASS |
| Profile defaults at full capability | PASS |

---

## 8. Frontend Dashboard: Architecture Audit

### 8.1 The Core Problem: Two Parallel Data Systems

The frontend has two completely independent data paths that show the same
underlying vulnerability and asset data:

**Path A: Surface Layer** (used by CTEM Command Center pages)
- Source: `lib/store.tsx` (860 lines) creates a React context with SurfaceProvider
- Polling: Fetches `GET /api/v1/vulns?workspace=...` for each known workspace
- Mapping: `lib/live/map.ts` (560 lines) transforms engine records to Surface types
- Types: `lib/types.ts` (185 lines) defines Finding, Asset, Host, etc.
- Consumers: overview.tsx, attack-surface.tsx, findings.tsx, asset.tsx, operations.tsx

**Path B: Product API Layer** (used by engine/inventory pages)
- Source: `lib/api/vulnerabilities.ts` (195 lines) and similar per-entity API clients
- Direct REST: `GET /api/v1/vulnerabilities` with pagination, filtering
- Types: `lib/api-types/vulnerability.ts` (40 lines) defines Vulnerability
- Consumers: vulnerabilities.tsx, engine.tsx

**Why this is the single biggest frontend problem:**

1. **Users see different data on different pages.** The Surface layer only shows
   vulns from workspaces that have been polled. The product API shows all vulns
   across all workspaces. A user on the Findings page sees fewer vulns than on
   the Vulnerabilities page.

2. **Two different type systems for the same data:**

   | Surface Finding | Product Vulnerability |
   |----------------|-----------------------|
   | `title` | `vulnTitle` |
   | `severity` (mapped enum) | `severity` (lowercase string) |
   | `status` (open/remediated) | (not present) |
   | `evidenceState` (derived) | (not present) |
   | `riskScore` (calculated) | (not present) |
   | `slaDeadline` (derived) | (not present) |
   | (not present) | `confidence` |
   | (not present) | `vulnPoc` |
   | (not present) | `detailHttpRequest` |
   | (not present) | `detailHttpResponse` |
   | (not present) | `rawVulnJson` |

3. **Different UX patterns.** VulnerabilitiesPage has a professional DataGrid with
   column toggles, severity/confidence multi-select popovers, search, pagination.
   FindingsPage has a simpler card-based layout with fewer filters. Both show the
   same underlying data.

4. **Double the maintenance.** Any backend API change must be reflected in both
   data paths. Any new field must be mapped in both `map.ts` and `vulnerabilities.ts`.

### 8.2 Page-by-Page Audit

#### Overview Page (pages/overview.tsx)

**Route:** `/` (CTEM Command Center)
**Data source:** `useSurface()`

**Issues:**
- **Synthetic trend chart.** Shows a "vulnerability trends" line chart but there is
  no time-series data backend. The chart derives positions from current data, not
  historical snapshots. A user watching this over days would see values jump as
  the current data set changes, not a smooth trend.
- **Hero section is decorative.** Takes significant vertical space with minimal
  actionable information.
- **Missing scan status.** No indication of active scans, recent scan completion,
  or next scheduled scan.
- **Missing CTEM phase progress.** The six CTEM phases are invisible. A CTEM client
  wants to know "where am I in the assessment cycle?"
- **Stat tiles use Surface data.** Counts may differ from product API totals because
  the Surface layer only polls known workspaces.

#### Attack Surface Page (pages/attack-surface.tsx)

**Route:** `/attack-surface` (CTEM Command Center)
**Data source:** `useSurface()`
**Length:** 235 lines

**Issues:**
- **Limited to polled workspaces.** Only shows assets from workspaces the Surface
  store has fetched. If a workspace failed to load or has not been polled yet,
  its assets are invisible.
- **Duplicates Inventory Assets page.** In Tango mode, both `/attack-surface` and
  `/inventory/assets` show asset data through different paths.

**Strengths:** Good asset grouping by host, technology tag display, CDN/WAF badges.

#### Findings Page (pages/findings.tsx)

**Route:** `/findings` and `/findings/:id` (CTEM Command Center)
**Data source:** `useSurface()`
**Length:** 443 lines

**Issues:**
- **Missing critical fields.** The Finding detail view does NOT show:
  - HTTP request/response (available in engine record as `detail_http_request`)
  - Proof of concept (`vuln_poc` in engine record)
  - Confidence level
  - Tags
  - Raw vulnerability JSON
  The VulnerabilityDetailDialog on the Vulnerabilities page shows all of these.
  A security analyst reviewing findings cannot see the PoC without switching to
  the engine Vulnerabilities page.

- **Simpler filtering than Vulnerabilities page.** No confidence filter, no
  multi-select severity, no column toggles.

#### Vulnerabilities Page (pages/vulnerabilities.tsx)

**Route:** `/vulnerabilities` (Inventory, Tango mode only)
**Data source:** `lib/api/vulnerabilities.ts`
**Length:** 685 lines

**Issues:**
- **Duplicate of Findings page.** Shows the same vulnerability data through a
  different API and with a different UI. In Tango mode, both pages are accessible.
- **Better than Findings.** Has professional DataGrid, severity/confidence filters,
  workspace filter, column toggles, search, pagination, detail dialog with
  HTTP request/response and PoC.

**This page's UI quality should be the standard for the unified vulnerability view.**

#### Operations Page (pages/operations.tsx)

**Route:** `/assessments`, `/remediation`, `/reports` (CTEM Command Center)

**Issues:**
- **Three conceptually separate pages in one file.** Assessments is scan management.
  Remediation is triage workflow. Reports is export. They share no state.
- **Remediation has no backend.** The remediation tracking workflow exists only in
  the frontend. There is no API for updating remediation status, assigning owners,
  or tracking SLA compliance.
- **Reports has no generation backend.** The reports page can show scan artifacts
  but cannot generate formatted reports (PDF, CSV, executive summary).

#### Asset Detail Page (pages/asset.tsx)

**Route:** `/assets/:id`
**Data source:** `useSurface()`
**Length:** 430 lines, 9 tabs

**Issues:**
- **Some tabs may be sparse.** The 9-tab structure (Intelligence, Network,
  Technology, Endpoints, Parameters, Crawling & fuzzing, Findings, Evidence,
  Screenshots) is comprehensive but some tabs depend on Surface data that may
  not be fully populated.

**Strengths:** This is the best page in the dashboard. The tab structure is
well-thought-out and maps to how a security analyst actually investigates an asset.
This quality level should be the target for all pages.

#### Engine Page (pages/engine.tsx)

**Route:** `/engine` (Tango mode only)
**Data source:** `fetchDashboardStats()`

No issues. Correctly gated to Tango mode. Shows engine-level statistics.

#### Workspace/Authentication Page (pages/workspace.tsx)

**Route:** `/authentication`, `/settings`

**Issues:**
- **Auth profiles are buried.** Authentication profiles (credentials for
  authenticated scanning) are critical to scan quality. They are hidden under
  "Workspace" in the sidebar, which reads as a settings area. A user setting up
  their first scan would not think to look here for credential management.

### 8.3 Navigation Structure Analysis

**Current sidebar (app-sidebar.tsx lines 70-112):**

```
CTEM mode:
  Command Center: Overview, Attack Surface, Findings, Assessments, Remediation, Reports
  Inventory: Orgs, Workspaces
  Workspace: Authentication, Settings
  Admin: Users, API keys, Audit log, Plan

Tango mode (adds):
  Engine: Statistics, Scans, Schedules, Workflows, Events
  Inventory: + Assets, Artifacts, Vulnerabilities
  System: Utilities, LLM, Registry
```

**Problems:**

1. **"Command Center" is engine jargon.** A CTEM customer expects "Dashboard" or
   simply the product sections.

2. **"Assessments" is vague.** This is the scan management page. "Scans" is clearer.

3. **"Remediation" links to a page with no backend.** Creating expectations the
   product cannot meet.

4. **"Reports" links to a page with minimal functionality.** Same problem.

5. **No CTEM phase visibility.** The sidebar does not show where the user is in
   the CTEM lifecycle (Discovery, Scoping, EASM, Triage, Deep Scan, Reporting).

6. **"Inventory" in CTEM mode only has Orgs and Workspaces.** Assets and
   Vulnerabilities are hidden. A CTEM user who wants to see all vulnerabilities
   in a table format must switch to Tango mode.

7. **"Authentication" is under "Workspace" instead of being part of scan configuration.**

8. **DomainSwitcher scopes only Command Center pages.** Switching domains in the
   sidebar filters Surface data for Command Center pages but has no effect on
   product API pages (Vulnerabilities, Assets in inventory mode).

### 8.4 Data Flow Issues

#### DATA-1: Stale Data From Polling

The Surface store polls the engine API on an interval (`store.tsx`). Between polls,
the UI shows stale data. There is no WebSocket or SSE connection for real-time
updates from the frontend side.

The backend has SSE support (`pkg/server` includes SSE pub/sub for run progress),
but the frontend does not consume it.

**Impact:** A scan can complete and the UI shows no results until the next poll cycle.
During active scanning, findings appear in batches rather than streaming in.

#### DATA-2: No Scan Progress in CTEM Mode

The Scans page (which shows run progress, phase completion, module status) is gated
to Tango mode only. In CTEM mode, there is zero visibility into active scan progress.

A CTEM user who starts a scan has no way to know:
- What phase the scan is in
- Which modules have completed
- Whether the scan is stuck
- Estimated time remaining

This is critical for a product that markets itself as enterprise CTEM.

#### DATA-3: Domain Switcher Does Not Filter Product API

The `DomainSwitcher` component calls `setDomain()` on the Surface store, filtering
the in-memory Surface data. But pages that use the product API directly (like
VulnerabilitiesPage) do not respect this selection.

If a user selects "example.com" in the domain switcher, their Findings page
(Surface) filters to example.com but their Vulnerabilities page (product API)
still shows everything.

---

## 9. Frontend Dashboard: Strengths (Preserve These)

1. **Product mode gating** - Clean ctem/tango mode separation
2. **Theme system** - Well-implemented dark/light mode with CSS custom properties
3. **DataGrid on Vulnerabilities page** - Column toggles, multi-select filters,
   search, pagination. This is the gold standard for data display.
4. **Asset detail page** - 9 tabs covering the full investigation workflow
5. **Lazy loading** - All heavy pages use React.lazy
6. **Auth provider** - Clean JWT auth with role-based access
7. **Domain switcher UX** - Good for multi-domain organizations
8. **TypeScript types** - Well-defined for both data layers
9. **Severity badges** - Consistent color/display across all pages
10. **Surface data mapping** - The concept of mapping engine data to product types
    is correct; the implementation just needs to be consolidated

---

## 10. Unified Design: What the Product Should Look Like

### 10.1 Navigation Restructure

The sidebar should map to CTEM workflow, not engine internals:

```
Dashboard
  Overview            (real stats, scan activity, risk posture)
  Attack Surface      (unified asset view from product API)
  Findings            (unified vulnerability view with DataGrid quality)
  Scans               (scan management, progress, history)
  Reports             (scan artifacts, exportable summaries)

Organization
  Domains             (root domains with CTEM phase status per domain)
  Workspaces          (workspace management, org assignment)

Configuration
  Auth Profiles       (credential management for authenticated scanning)
  Scan Profiles       (view/customize scan profiles)
  Settings            (theme, preferences)

Admin (admin+ only)
  Users
  API Keys
  Audit Log
  Plan
```

**Removed from CTEM mode:**
- "Remediation" (no backend; add back when remediation tracking is built)
- "Engine" section entirely (internal tooling)
- "System" section entirely (developer tools)
- "Artifacts" (engine concept)
- "Inventory" label (merged into "Organization")

**Key changes:**
- "Command Center" renamed to "Dashboard" (clearer, less jargon)
- "Assessments" renamed to "Scans" (what it actually is)
- Auth profiles elevated to "Configuration" section (more discoverable)
- Domain management page showing CTEM phase status per root domain

### 10.2 Unified Data Layer

**Eliminate the dual data path.** The product API (`/api/v1/vulnerabilities`,
`/api/v1/assets`) should be the single source of truth for all pages.

The Surface layer's value-adds (risk score calculation, SLA deadline derivation,
evidence state tracking) should be computed client-side on product API responses,
not in a separate polling layer.

**Migration path:**
1. FindingsPage adopts VulnerabilitiesPage's DataGrid UI and product API
2. Add risk score, SLA, and evidence state as computed fields on the
   Vulnerability type (client-side calculation)
3. Overview page reads from product API summary endpoint
4. Attack surface page reads from product API assets endpoint
5. Surface store reduces to scan status polling only (if needed for SSE)
6. Remove Finding type and map.ts vulnerability mapping

### 10.3 Scan Progress for CTEM

Add a scan progress component that:
1. Connects to the engine's SSE endpoint for run progress events
2. Shows: active scans, current phase, module completion percentage
3. Displays a progress bar on the overview page when a scan is running
4. Is accessible from the new "Scans" page in CTEM mode

### 10.4 Findings Page: The Target Quality

The unified Findings page should have:

**From current VulnerabilitiesPage (685 lines):**
- DataGrid with sortable columns
- Severity and confidence multi-select filter popovers
- Workspace filter
- Search across title, description, asset
- Column toggle
- Pagination
- Detail dialog with HTTP request/response, PoC, tags, raw JSON

**From current FindingsPage (443 lines):**
- Risk score display
- SLA deadline tracking
- Evidence state badges
- Triage workflow (assign, status change)

**New:**
- Domain switcher respect (filter by selected root domain)
- Bulk actions (bulk triage, bulk export)
- Confidence-based auto-triage suggestions

### 10.5 Overview Page: Real Data

Replace synthetic charts with:
1. **Scan Activity Feed** - Real events: scans started, completed, findings discovered
2. **Risk Posture Summary** - Vuln counts by severity from product API
3. **Active Scan Progress** - Phase indicator when a scan is running
4. **Domain Health Grid** - Each root domain showing asset count, finding count,
   last scan date, coverage percentage
5. **Recent Findings** - The 10 most recent critical/high findings with asset context
6. **Remove** the synthetic 12-week trend chart (no real historical data backs it)

---

## 11. File-Level Change Map

### Workflow Files

| File | Change Type | Fix Reference | Lines Affected |
|------|-------------|---------------|----------------|
| `common/tango-probe-dns.yaml` | Bug fix | BUG-W1 | Add exports (1 line) |
| `common/tango-scan-content.yaml` | Bug fix | BUG-W2 | Add pre_condition (1 line) |
| `ctem-deep-scan.yaml` | Bug fix | BUG-W3 | Add module or remove scan-service |
| `ctem-deep-scan.yaml` | Bug fix | BUG-W4 | Add url-intelligence module |
| `common/tango-util-extract-params.yaml` | New file | DUP-W1 | ~80 lines |
| `common/tango-scan-xss.yaml` | Simplify | DUP-W1 | Remove extraction step |
| `common/tango-scan-injection.yaml` | Simplify | DUP-W1 | Remove extraction step |
| `common/tango-scan-ssrf.yaml` | Simplify | DUP-W1 | Remove extraction step |
| `common/tango-scan-open-redirect.yaml` | Simplify | DUP-W1 | Remove extraction step |
| `common/tango-scan-modern-vulns.yaml` | Simplify | DUP-W1 | Remove extraction step |
| `ctem.yaml` | Add module | DUP-W1 | Add extract-params to Phase 5 |
| `ctem-easm.yaml` | Add module | DUP-W1 | Add extract-params to Phase 4 |
| `common/tango-enum-subdomain-deep.yaml` | Remove step | DUP-W2 | Remove zone transfer |
| `common/tango-recon-recursive.yaml` | Add step | SYNC-W1 | Append to HTTP file |
| `common/tango-recon-osint.yaml` | Normalize | SYNC-W5 | Simplify mode gate |

### Frontend Files to Modify

| File | Change | Scope |
|------|--------|-------|
| `pages/findings.tsx` | Rewrite to use product API + DataGrid | Major rewrite |
| `pages/overview.tsx` | Replace synthetic data with real API data | Major rewrite |
| `pages/operations.tsx` | Split into separate files | Split + rename |
| `components/layout/app-sidebar.tsx` | Restructure navigation groups | Moderate |
| `App.tsx` | Update routes | Moderate |
| `lib/routes.ts` | Update route constants | Small |
| `lib/store.tsx` | Remove vuln polling | Moderate |
| `lib/types.ts` | Deprecate Finding, add computed fields to Vulnerability | Small |
| `lib/live/map.ts` | Remove vuln mapping (keep asset mapping for now) | Moderate |
| `lib/api/vulnerabilities.ts` | Add risk score and SLA computation | Small |
| `pages/vulnerabilities.tsx` | Merge into findings or redirect | Moderate |

### Frontend Files to Create

| File | Purpose |
|------|---------|
| `pages/scans.tsx` | CTEM scan management with progress |
| `components/scans/scan-progress.tsx` | SSE-based scan progress component |
| `pages/domains.tsx` | Domain management with CTEM phase status |

---

## 12. Priority Order

### Phase A: Workflow Bug Fixes (Low Risk, High Impact)

These are all one-to-five line changes in YAML files. Each can be validated with
`tango workflow validate`. No frontend changes needed.

1. BUG-W1: DNS bruteforce export (1 line)
2. BUG-W2: Content discovery conditional (1 line)
3. BUG-W3: Deep scan port data (add module)
4. BUG-W4: Deep scan URL intelligence (add module)
5. SYNC-W1: Recursive enrichment feed-forward (add step)
6. DUP-W2: Remove duplicate zone transfer (remove step)
7. SYNC-W5: OSINT mode gate normalization (change condition)

### Phase B: Workflow Improvement (Medium Risk, Medium Impact)

Requires a new module file and changes to 5 existing scanners plus 2 flow files.

8. DUP-W1: Shared parameterized URL extraction module

### Phase C: Frontend Unification (High Impact, Complex)

Eliminates the dual data path and creates a coherent product experience.

9. Unify vulnerability data (FindingsPage adopts product API)
10. Restructure sidebar navigation
11. Rewrite overview with real data
12. Add scan progress to CTEM mode

### Phase D: Frontend Enhancement (Medium Impact, Additive)

Builds on the unified foundation to add missing features.

13. Enhanced finding detail (HTTP req/res, PoC, tags)
14. Domain management page
15. SSE real-time updates
16. Org-level data aggregation

---

## 13. Validation Criteria

### Workflow Validation

After each workflow change:
```bash
tango workflow validate ctem
tango workflow validate ctem-easm
tango workflow validate ctem-deep-scan
tango workflow validate ctem-discovery
```

Each must pass. A dry run against a test target should show correct module execution
order and no skipped modules that should run.

### Frontend Validation

After each frontend change:
```bash
cd Frontend && bun run lint && bun run build
```

Both must pass with zero errors. Manual verification:
- CTEM mode shows unified vulnerability data across all pages
- Domain switcher filters all data consistently
- Overview stats match product API summary
- Scan progress appears when a scan is active
- Tango mode retains all engine pages

### Parity Validation

After all changes:
- ctem.yaml post-discovery modules match ctem-easm.yaml modules
- ctem-deep-scan.yaml has all dependencies satisfied (port data, URL intelligence)
- Capability flags declared in all 4 flow files
- No module runs without its required input files existing

---

## Appendix A: Complete Module Inventory with Findings

| Module | Phase | Steps | Mode Gates | Issues |
|--------|-------|-------|------------|--------|
| tango-enum-subdomain | 1 | 4 | None | Clean |
| tango-enum-subdomain-deep | 2 | 12 | None | DUP-W2: zone transfer |
| tango-enum-ct-archive | 1 | 5 | None | Clean |
| tango-enum-whois | 1 | 8 | None | Clean |
| tango-enum-asn-cidr | 1 | 7 | Mode-aware PTR | DUP-W3: ASN overlap |
| tango-enum-ipspace | 3 | 5 | Quick/continuous skip | DUP-W3: ASN overlap |
| tango-probe-dns | 2 | 10 | Bruteforce gated | BUG-W1: auto-enable |
| tango-probe-port | 3 | 6 | Nmap gated | Clean |
| tango-probe-port-passive | 3 | 6 | None | Clean |
| tango-recon-http-fp | 3 | 5 | None | Clean (critical path) |
| tango-recon-spider | 5 | 4 | Quick/continuous skip | SYNC-W3: bottleneck |
| tango-recon-url-intelligence | 5 | 8 | Mode-aware | Clean |
| tango-recon-security-headers | 4 | 4 | None | Clean |
| tango-recon-cloud | 4 | 6 | None | Clean |
| tango-recon-exposed-assets | 5 | 7 | Quick skip | Clean |
| tango-recon-js-api | 5 | 6+ | Quick/continuous skip | Clean |
| tango-recon-recursive | 6 | 6+ | Quick/continuous skip | SYNC-W1: no feed-forward |
| tango-recon-api-deep | 5 | 10 | Quick/continuous skip | Clean |
| tango-recon-cdn-bypass | 3 | 8 | Quick skip | Clean |
| tango-recon-cms-tech | 4 | 8 | Quick/continuous skip | Clean |
| tango-recon-meta-discovery | 3 | 8 | Continuous skip | Clean |
| tango-recon-osint | 1 | 10 | Quick/continuous skip | SYNC-W5: inconsistent gate |
| tango-recon-screenshot | 4 | 3 | Quick skip | Clean |
| tango-recon-ssl-email | 4 | 10 | None | Clean |
| tango-recon-vhost | 4 | 8 | Quick/continuous skip | Clean |
| tango-recon-waf-deep | 3 | 5 | Quick/continuous skip | SYNC-W2: unused profiles |
| tango-scan-content | 5 | 5 | Quick/continuous skip | BUG-W2: no conditional |
| tango-scan-vuln | 7 | 5 | Quick severity filter | Clean |
| tango-scan-vuln-thorough | 7 | 4 | Quick/continuous skip | Clean |
| tango-scan-injection | 7 | 8 | Mode-aware | DUP-W1: param extraction |
| tango-scan-xss | 7 | 4 | Quick/continuous skip | DUP-W1: param extraction |
| tango-scan-ssrf | 7 | 5 | Full mode only | DUP-W1: param extraction |
| tango-scan-open-redirect | 7 | 4 | Quick/continuous skip | DUP-W1: param extraction |
| tango-scan-service | 7 | 6 | Mode-aware | BUG-W3: missing in deep |
| tango-scan-ssl-deep | 7 | 4 | Mode-aware | Clean |
| tango-scan-access-bypass | 7 | 5 | Mode-aware | Clean |
| tango-scan-modern-vulns | 7 | 5 | Mode-aware | DUP-W1: param extraction |
| tango-util-archive | 5 | 5 | Quick/continuous skip | Clean |
| tango-detect-broken-links | 6 | 8 | Quick/continuous skip | Clean |
| tango-aggregate-report | 8 | 12 | None | SYNC-W4: blocking wait |

## Appendix B: Frontend Page Inventory

| Page | Route | Data Source | Mode | Issues |
|------|-------|-------------|------|--------|
| OverviewPage | `/` | Surface | Both | Synthetic trends, no scan status |
| AttackSurfacePage | `/attack-surface` | Surface | Both | Limited to polled workspaces |
| AssetPage | `/assets/:id` | Surface | Both | Sparse tabs possible |
| FindingsPage | `/findings` | Surface | Both | Missing PoC/HTTP/confidence |
| FindingPage | `/findings/:id` | Surface | Both | Missing critical fields |
| AssessmentsPage | `/assessments` | Surface | Both | Should be "Scans" |
| RemediationPage | `/remediation` | Surface | Both | No backend |
| ReportsPage | `/reports` | Surface | Both | No generation backend |
| AuthenticationPage | `/authentication` | Product API | Both | Wrong sidebar location |
| SettingsPage | `/settings` | Product API | Both | Clean |
| VulnerabilitiesPage | `/vulnerabilities` | Product API | Tango | Duplicates Findings |
| EnginePage | `/engine` | Product API | Tango | Clean |
| ScansPage | `/scans` | Product API | Tango | Not in CTEM mode |
| SchedulesPage | `/schedules` | Product API | Tango | Clean |
| WorkflowsPage | `/workflows` | Product API | Tango | Clean |
| EventsPage | `/events` | Product API | Tango | Clean |
| OrgsPage | `/inventory/orgs` | Product API | Both | Clean |
| WorkspacesPage | `/inventory/workspaces` | Product API | Both | Clean |
| InventoryAssetsPage | `/inventory/assets` | Product API | Tango | Clean |
| ArtifactsPage | `/inventory/artifacts` | Product API | Tango | Clean |
| AdminUsersPage | `/admin/users` | Product API | Both | Clean |
| AdminAPIKeysPage | `/admin/api-keys` | Product API | Both | Clean |
| AdminAuditLogPage | `/admin/audit-log` | Product API | Both | Clean |
| AdminPlanPage | `/admin/plan` | Product API | Both | Clean |

---

## 14. Workflow Methodology Deep Dive

> **Purpose:** Sections 2-13 covered structural bugs, sync issues, and frontend
> problems. This section goes deeper: is the workflow methodology itself world-class?
> Does each tool choice, each configuration, each intelligence chain produce the
> maximum real-world impact? This is the difference between "working correctly" and
> "finding every vulnerability a skilled human pentester would find."

### 14.1 Intelligence Chain Analysis

The pipeline generates intelligence in early phases (WAF classification, JS endpoint
extraction, gf pattern classification, Swagger parsing, hidden parameter discovery)
that should feed downstream vulnerability scanners. Most of these chains are broken.

#### CHAIN-1: WAF Evasion Profiles to Scanners [BROKEN - CRITICAL]

**Source:** `tango-recon-waf-deep` generates:
- `hosts-no-waf-{TS}.txt` / `hosts-waf-protected-{TS}.txt` / `hosts-waf-advanced-{TS}.txt`
- `host-evasion-map-{TS}.jsonl` mapping each host to its evasion profile
- `evasion-profiles-{TS}.json` with per-WAF nuclei flags (rate limits, encoding, delays)

**Problem:** NO scanner reads these files. `tango-scan-vuln` has its OWN WAF
splitting using httpx CDN data (a cruder signal than wafw00f), and `tango-scan-injection`,
`tango-scan-xss`, `tango-scan-ssrf`, `tango-scan-modern-vulns`, and
`tango-scan-open-redirect` have ZERO WAF awareness. They blast payloads at full
speed against WAF-protected hosts, which mostly get blocked.

**Impact:** This is the single biggest methodology gap. A target behind Cloudflare
or Akamai will have most injection/XSS/SSRF payloads blocked. The evasion profiles
already contain the correct rate limits and encoding strategies per WAF type, but
nothing consumes them. Previously documented as SYNC-W2 but the impact goes far
beyond what that label conveyed.

**Fix:** Every injection/XSS/SSRF scanner must read the host-evasion-map and adapt
its behavior per-host. For tools that support it (nuclei, httpx), pass the WAF-
specific flags. For tools that don't (dalfox, commix, crlfuzz), at minimum apply
the rate limit from the evasion profile.

#### CHAIN-2: JS-Extracted Endpoints to Scanners [BROKEN]

**Source:** `tango-recon-js-api` extracts API endpoints from JavaScript to
`js-endpoints-{TS}.txt`. These are paths like `/api/users`, `/admin/settings`,
`/internal/debug` that only appear in client-side code.

**Problem:** No vulnerability scanner consumes these endpoints. The injection/XSS
scanners use parameterized URLs from spider/archive output. JS-extracted endpoints
are stored as artifacts and never tested.

**Impact:** Many real-world vulnerabilities live in API endpoints that only appear
in JavaScript. These are often less hardened than user-facing pages because
developers assume they're hidden.

**Fix:** Feed JS-extracted endpoints into injection/XSS/SSRF scanners. For
endpoints without parameters, combine with arjun-discovered parameters. For
endpoints with apparent path parameters (e.g., `/api/users/123`), generate
parameterized test URLs.

#### CHAIN-3: gf Pattern Classification to Scanners [BROKEN]

**Source:** `tango-recon-url-intelligence` classifies URLs into vuln-type-specific
files using gf patterns: `gf-xss-{TS}.txt`, `gf-sqli-{TS}.txt`, `gf-ssrf-{TS}.txt`,
`gf-lfi-{TS}.txt`, `gf-idor-{TS}.txt`, `gf-rce-{TS}.txt`, `gf-ssti-{TS}.txt`.

**Problem:** The corresponding vulnerability scanners do NOT consume these
pre-classified URL lists. Instead, each scanner module (`tango-scan-xss`,
`tango-scan-injection`, `tango-scan-ssrf`, etc.) does its OWN parameter extraction
from raw spider/archive output. This is both DUP-W1 and a missed optimization.

**Impact:** The gf classification intelligence is wasted. gf patterns are more
precise than the grep-based extraction in each scanner module, so feeding the
gf-classified lists would both eliminate duplication AND improve targeting.

**Fix:** Each vulnerability scanner should consume its corresponding gf-classified
URL list as its primary input, falling back to raw param extraction only for URLs
the gf patterns missed.

#### CHAIN-4: Arjun Hidden Parameters to Scanners [BROKEN]

**Source:** `tango-recon-url-intelligence` discovers hidden GET/POST parameters
with arjun, output to `arjun-params-{TS}.json`.

**Problem:** These discovered parameters are NOT fed into any vulnerability scanner.
Hidden parameters are often the most vulnerable because developers don't expect them
to be tested.

**Impact:** Hidden parameters are a top source of real-world findings in bug bounty
and pentesting. Discovering them and not testing them is a significant gap.

**Fix:** Parse arjun output, reconstruct URLs with discovered parameters appended,
and feed these into the injection/XSS/SSRF scanners.

#### CHAIN-5: Swagger/OpenAPI Endpoints to Vulnerability Scanners [BROKEN]

**Source:** `tango-recon-api-deep` discovers and parses Swagger specs, extracting
all API routes with their methods, parameters, and schemas.

**Problem:** These API routes are stored as artifacts and reported as info-severity
findings, but never tested for injection, authentication bypass, or other
vulnerabilities. A full API map is discovered then ignored.

**Impact:** Swagger/OpenAPI specs give you a complete blueprint of every API
endpoint, every parameter, and every expected type. Not testing these is like
having the building's floor plan and not checking if any doors are unlocked.

**Fix:** Parse Swagger endpoint list, generate parameterized test URLs for each
route, and feed into injection/auth testing. For routes with documented auth
requirements, test both with and without auth headers.

#### CHAIN-6: Tech Tags to Nuclei [WORKING]

`tango-recon-http-fp` extracts tech tags. `tango-scan-vuln` reads these and runs
tech-matched nuclei scanning across 12 technology groups. This is the one
intelligence chain that works properly. See 14.3 for expansion opportunities.

### 14.2 Missing Vulnerability Categories

The pipeline covers: subdomain takeover, nuclei template scanning, tech-matched
scanning, reflected XSS, SQL injection, CRLF, LFI, SSTI, command injection, SSRF,
open redirect, SSL/TLS vulns, exposed assets, cloud bucket misconfig, security
headers, secret exposure, default credentials, HTTP smuggling, cache poisoning,
403 bypass, and service-specific scanning. This is a strong foundation.

What a world-class EASM platform also needs:

#### MISSING-1: Blind/Stored XSS [CRITICAL]

**Current state:** Dalfox only finds reflected XSS (--only-poc r,v).
**Gap:** Stored XSS is one of the most impactful web vulnerabilities. It requires
injecting a payload that triggers when a different user views the stored content.
**What's needed:** An XSS Hunter-style callback mechanism. Inject payloads with
a callback URL into form fields, comments, profile fields, and other stored-input
endpoints. Monitor the callback server for triggers over a time window.
**Tools:** xsshunter-express or a custom interactsh-based XSS callback.
**Priority:** Critical for full-capability profiles.

#### MISSING-2: JWT Testing [CRITICAL]

**Current state:** JWTs are extracted from JS by `tango-recon-js-api` and reported
as "secret exposure" (medium severity). No actual JWT vulnerability testing.
**Gap:** JWT vulnerabilities include alg:none bypass, weak signing secrets (brute-
forceable), RS256/HS256 key confusion, expired token acceptance, missing claims
validation, and JWT injection.
**What's needed:** For each discovered JWT, test alg:none, brute-force common
secrets, test key confusion if both RS256 and HS256 are accepted.
**Tools:** jwt_tool, jwt-cracker, or custom testing via nuclei JWT templates.
**Priority:** Critical for authenticated scanning and API security.

#### MISSING-3: Race Conditions [HIGH]

**Current state:** No concurrent request testing.
**Gap:** Race conditions in payment processing, coupon redemption, vote counting,
file uploads, and resource allocation are consistently high-severity findings.
**What's needed:** Identify state-changing endpoints (from spider data + Swagger
routes), send concurrent requests to detect TOCTOU vulnerabilities.
**Tools:** turbo-intruder patterns via nuclei race-condition templates, or custom
concurrent request scripts.
**Priority:** High for full-capability profiles.

#### MISSING-4: IDOR / Broken Object-Level Authorization [HIGH]

**Current state:** gf classifies IDOR-pattern URLs but no scanner tests them.
**Gap:** IDOR is consistently in the OWASP Top 10 and one of the most common
real-world findings. Requires parameter manipulation (incrementing IDs, swapping
UUIDs) and comparing responses.
**What's needed:** For URLs with numeric/UUID path parameters or query parameters,
generate mutated requests and detect authorization failures.
**Tools:** Custom detection via response comparison, or specialized IDOR tools.
**Priority:** High, especially with authenticated scanning.

#### MISSING-5: NoSQL Injection [HIGH]

**Current state:** Only SQL injection via ghauri. No NoSQL-specific testing.
**Gap:** MongoDB, Redis (beyond auth check), CouchDB injection patterns are
fundamentally different from SQL injection. ghauri cannot detect them.
**What's needed:** Test for MongoDB operators in JSON params ($gt, $ne, $regex),
Redis command injection via parameter values, CouchDB view injection.
**Tools:** nosqlmap, custom nuclei templates, or parameterized testing.
**Priority:** High for applications using MongoDB/Redis (detectable via tech tags).

#### MISSING-6: API Authentication Bypass [HIGH]

**Current state:** Swagger endpoints are discovered and documented. Auth headers
are supported for nuclei DAST. No systematic auth bypass testing.
**Gap:** Testing API endpoints both with and without authentication, with different
roles, and with manipulated auth tokens is fundamental to API security.
**What's needed:** For each discovered API endpoint, test: unauthenticated access,
role downgrade (if auth headers available), method override (GET vs POST vs PUT),
content-type switching (JSON vs form-encoded).
**Tools:** Custom testing via httpx with header manipulation, nuclei auth templates.
**Priority:** High for full-capability profiles.

#### MISSING-7: Cloud Metadata SSRF [MEDIUM-HIGH]

**Current state:** SSRF uses interactsh canary URLs only.
**Gap:** The most impactful SSRF in the real world is accessing cloud metadata
endpoints (169.254.169.254 for AWS/GCP, 169.254.169.254:80/metadata for Azure).
A successful cloud metadata SSRF can yield IAM credentials.
**What's needed:** In addition to OOB canary, test cloud metadata URLs as SSRF
payloads and check responses for credential patterns.
**Fix location:** `tango-scan-ssrf.yaml` payload generation step.

#### MISSING-8: File Upload Testing [MEDIUM]

**Current state:** No file upload endpoint discovery or testing.
**Gap:** File upload vulnerabilities (unrestricted upload, path traversal in
filename, polyglot files, server-side execution) are a common finding class.
**What's needed:** Discover upload endpoints from forms/API specs, test with
various file types and malicious filenames.
**Priority:** Medium; requires authenticated access for most upload endpoints.

#### MISSING-9: Prototype Pollution [MEDIUM]

**Current state:** No prototype pollution testing. Tech-matching also misses
Node.js-specific templates (see 14.3).
**Gap:** Prototype pollution is a growing vulnerability class in Node.js apps.
**Tools:** ppmap, nuclei prototype-pollution templates.
**Priority:** Medium; relevant when tech tags show Node.js/Express.

#### MISSING-10: HTTP/2 Specific Vulnerabilities [MEDIUM]

**Current state:** Already noted as GAP-W3. No HTTP/2 smuggling, HPACK testing.
**Gap:** HTTP/2 request smuggling (CL.0, H2.CL, H2.TE) is an emerging attack class.
**Tools:** h2csmuggler, custom testing.
**Priority:** Medium; growing attack surface.

### 14.3 Tool Configuration Optimization

#### OPT-1: LFI Payload Set [WEAK - Needs Major Expansion]

**Current:** `tango-scan-injection.yaml` uses ffuf with 9 hardcoded payloads, all
checking for `/etc/passwd` in the response.

**Problems:**
- Only 9 payloads is far too few for professional LFI testing
- No encoding bypass: null byte (`%00`), double URL encoding, UTF-8 overlong
- No PHP-specific wrappers: `php://filter/convert.base64-encode/resource=`, `php://input`, `data://text/plain;base64,`
- No Windows payloads: `..\..\windows\win.ini`, `..\..\windows\system32\drivers\etc\hosts`
- No log poisoning chains: inject into access.log then include
- No filter bypass: `....//....//etc/passwd`, `..%252f..%252f`

**Fix:** Replace inline payloads with a comprehensive LFI wordlist file (100+
payloads with encoding variations). Add Windows payload set. Check for multiple
success patterns (not just `/etc/passwd`, also `root:x:`, `[fonts]` for win.ini,
PHP source code for filter wrappers).

#### OPT-2: SSRF Payload Enhancement [NEEDS EXPANSION]

**Current:** Replaces URL-accepting parameters with interactsh canary only.

**Missing payloads:**
- Cloud metadata: `http://169.254.169.254/latest/meta-data/`
- Internal services: `http://localhost:PORT/` for common ports
- Protocol smuggling: `gopher://`, `dict://`, `file:///etc/passwd`
- IP representation bypass: `http://0x7f000001/`, `http://2130706433/`, `http://0177.0.0.1/`
- DNS rebinding: canary domain that resolves to internal IPs

**Fix:** Add cloud metadata payloads (separate from OOB testing since response-
based detection works here). Add protocol handlers. Add IP encoding variants.

#### OPT-3: Nuclei Tech-Matched Groups [INCOMPLETE]

**Current 12 groups:** wordpress, jira, jenkins, apache, nginx, spring, php,
laravel, drupal, dotnet, iis, tomcat.

**Missing groups that have nuclei templates:**
- `nodejs` / `express` / `nextjs` - Node.js application vulnerabilities
- `python` / `django` / `flask` - Python framework vulnerabilities
- `ruby` / `rails` - Ruby on Rails vulnerabilities
- `graphql` - GraphQL-specific templates
- `kubernetes` / `docker` - Container/orchestration vulnerabilities
- `kong` / `traefik` / `envoy` - API gateway/proxy vulnerabilities
- `gitlab` / `gitea` / `bitbucket` - Git platform vulnerabilities
- `confluence` / `sharepoint` - Collaboration tool vulnerabilities

**Impact:** Modern JavaScript and Python applications get only generic nuclei
scanning instead of targeted technology-specific templates.

**Fix:** Expand the tech-group loop in `tango-scan-vuln.yaml` to include these
additional groups. Map httpx tech tags to the correct nuclei template tags.

#### OPT-4: Trufflehog Integration [COMMENTED OUT]

**Current:** `tango-recon-spider.yaml` lines 206-213 contain a trufflehog step
that fetches HTTP responses and scans for secrets. This step is COMMENTED OUT.

**Impact:** The regex-based secret detection in `tango-recon-js-api` catches
basic patterns (AWS keys, GitHub tokens, JWTs, OpenAI keys) but misses many
secret types that trufflehog would catch (private keys, database connection
strings, service account credentials, custom API keys with entropy analysis).

**Fix:** Uncomment and verify the trufflehog step. If it was disabled due to
performance, make it conditional on fullCapabilities flag.

#### OPT-5: Commix Blind Testing [MINOR]

**Current:** Commix runs with 60s timeout per URL, level 3.
**Missing:** Explicit blind testing via time-based techniques. Commix supports
this but the timeout may be too short for reliable blind detection.
**Fix:** For fullCapabilities mode, increase timeout to 90s and ensure time-based
techniques are enabled.

### 14.4 Deduplication Quality

#### DEDUP-1: URL Normalization Before Dedup

**Current:** Dedup key is `template-id + host + matched-at`. The `matched-at`
field can vary between scanners: `http://host/path` vs `https://host/path`,
trailing slash differences, port number inclusion.

**Fix:** Normalize URLs before constructing the dedup key: strip scheme (or
normalize to https), remove default ports (80/443), remove trailing slash,
lowercase hostname.

#### DEDUP-2: Cross-Scanner Dedup

**Current:** Same vulnerability found by multiple scanners gets multiple entries
if the template-ids differ (e.g., nuclei finds XSS with template `xss-reflected`
and dalfox finds the same XSS at the same URL with template `xss-dalfox-detect`).

**Fix:** For known overlapping scanner pairs (nuclei XSS + dalfox, nuclei SQLi +
ghauri, nuclei SSRF + custom SSRF), add a secondary dedup pass that matches on
vulnerability class + host + matched-at regardless of template-id.

### 14.5 Adaptive Scanning

The pipeline is entirely static. Every target gets the same approach regardless
of size, technology, or risk level. A world-class EASM platform adapts.

#### ADAPT-1: Target Size Adaptation

**Problem:** Same approach for 10 subdomains vs 10,000. Large targets with many
hosts will hit URL limits, timeouts, and resource exhaustion.
**Fix:** Dynamic URL limits based on target size. For targets with >1000 live
hosts, increase parallelism and decrease per-host depth. For targets with <50
hosts, increase depth and enable all optional checks.

#### ADAPT-2: Technology-Driven Scanner Selection

**Problem:** Tech tags are used for nuclei template selection but not for
choosing which specialized scanners to enable.
**Fix:** If tech tags show WordPress, auto-enable WPScan-depth scanning. If
tech tags show Node.js, enable prototype pollution testing. If tech tags show
GraphQL, enable deep introspection. If tech tags show MongoDB, enable NoSQL
injection testing.

#### ADAPT-3: Credential-Aware Scanning

**Problem:** Auth headers file exists but only nuclei DAST and cache templates
use it. Injection/XSS/SSRF scanners ignore it.
**Fix:** Pass auth headers to all active scanners that support custom headers.
This dramatically increases coverage for authenticated applications.

#### ADAPT-4: Finding-Driven Follow-Up

**Problem:** A critical finding on a host doesn't trigger deeper investigation.
**Fix:** After initial scanning, hosts with critical findings should get deeper
follow-up: additional injection testing, manual-style probing, extended timeouts.

### 14.6 False Positive Risk Assessment

**STRONG FP Prevention:**
- `tango-recon-exposed-assets`: Excellent soft-404 detection, content validation
  per file type, HTML catch-all filter. This is well-engineered.
- `tango-scan-ssrf`: OOB callback verification means findings are confirmed.
- `tango-scan-open-redirect`: Canary domain in Location header is definitive.

**MODERATE FP Risk:**
- `tango-scan-xss`: Dalfox --only-poc r,v reduces FPs effectively.
- `tango-scan-modern-vulns`: Ghauri --confirm flag reduces SQLi FPs.
- Cloud bucket discovery: HTTP status != 404 doesn't prove ownership. A bucket
  named `dev-acme` might belong to a different organization.

**HIGH FP Risk:**
- `tango-recon-api-deep` LLM endpoint detection: Any non-404 response is flagged
  as "LLM Endpoint Exposed (high)". Many legitimate endpoints return 400/401/405.
  Needs response content validation (check for chat/completion-related response body).
- `tango-recon-api-deep` gRPC reflection: Flagged as medium severity but reflection
  is commonly enabled intentionally. Should be info severity.

### 14.7 Complete Intelligence Chain Map

```
Phase 1-2: Discovery & Enumeration
  subfinder/amass/findomain/assetfinder -> subdomain list
  deep-enum (GitHub/CSP/GA/NOERROR/SRV/TLS/AI) -> additional subdomains
  puredns -> validated subdomains
  dnsx -> DNS records (A, AAAA, CNAME, MX, NS)
  naabu -> open ports
  httpx -> live HTTP hosts + tech tags + CDN detection

Phase 3: Fingerprinting & Intelligence
  httpx JSON -> tech tags -----> [CHAIN-6: WORKING] -> tango-scan-vuln tech-matched
  wafw00f -> WAF classification -> evasion profiles -----> [CHAIN-1: BROKEN] -> NOT consumed
  katana/Continuum -> spider URLs -> links file
  waybackurls -> archive URLs -> archive file
  gf patterns -> classified URLs -----> [CHAIN-3: BROKEN] -> NOT consumed
  arjun -> hidden parameters -----> [CHAIN-4: BROKEN] -> NOT consumed
  JS analysis -> API endpoints -----> [CHAIN-2: BROKEN] -> NOT consumed
  sj/curl -> Swagger routes -----> [CHAIN-5: BROKEN] -> NOT consumed

Phase 4-5: Scanning (each module does its own param extraction)
  nuclei -> template-based vulns (main + tech-matched + DAST)
  dalfox -> reflected XSS only
  ghauri -> SQL injection
  commix -> command injection
  ffuf -> LFI (9 payloads)
  crlfuzz -> CRLF injection
  TInjA -> SSTI
  interactsh -> SSRF (OOB only)
  httpx -> open redirect (canary domain)
  fray -> WAF-aware fuzzing
  testssl.sh -> SSL/TLS deep vulns
  Continuum -> thorough web scanning

Phase 6: Reporting
  aggregate-report -> merge + dedup -> per-subdomain JSON
```

The pattern is clear: phases 1-3 generate rich intelligence that phases 4-5 mostly
ignore. Fixing the five broken chains would dramatically increase finding quality
without adding any new tools.

### 14.8 Priority-Ordered Methodology Improvements

| Priority | ID | Description | Impact | Effort |
|----------|----|-------------|--------|--------|
| P0 | CHAIN-1 | WAF evasion profiles consumed by all scanners | All injection/XSS/SSRF findings on WAF targets | Medium |
| P0 | CHAIN-3 | gf-classified URLs feed corresponding scanners | Better targeting + eliminates DUP-W1 | Medium |
| P0 | OPT-1 | LFI payload expansion (9 -> 100+) | LFI detection rate increase | Low |
| P0 | OPT-3 | Expand tech-matched nuclei to 20+ groups | Coverage for modern stacks | Low |
| P1 | CHAIN-2 | JS endpoints fed to injection scanners | Hidden API endpoint testing | Medium |
| P1 | CHAIN-4 | Arjun params fed to injection scanners | Hidden parameter testing | Low |
| P1 | OPT-2 | SSRF cloud metadata payloads | Cloud credential theft detection | Low |
| P1 | OPT-4 | Uncomment trufflehog integration | Deep secret detection | Low |
| P1 | ADAPT-3 | Auth headers to all active scanners | Authenticated app coverage | Low |
| P1 | MISSING-2 | JWT vulnerability testing | Auth bypass detection | Medium |
| P2 | CHAIN-5 | Swagger routes to injection/auth scanners | Full API security testing | Medium |
| P2 | MISSING-1 | Blind/Stored XSS via callback | High-impact XSS detection | High |
| P2 | MISSING-5 | NoSQL injection testing | MongoDB/Redis injection | Medium |
| P2 | MISSING-6 | API auth bypass testing | Broken auth detection | Medium |
| P2 | DEDUP-1 | URL normalization in dedup | Reduce false duplicates | Low |
| P3 | MISSING-3 | Race condition testing | Payment/auth race bugs | High |
| P3 | MISSING-4 | IDOR testing | Broken object-level auth | High |
| P3 | ADAPT-2 | Technology-driven scanner selection | Adaptive scanning | Medium |
| P3 | MISSING-7 | Cloud metadata SSRF | Cloud credential theft | Low |
| P3 | MISSING-9 | Prototype pollution | Node.js-specific vulns | Medium |

---

## Appendix C: Issue Summary

| ID | Type | Severity | Component | Description |
|----|------|----------|-----------|-------------|
| BUG-W1 | Bug | Medium | probe-dns | Auto-enable bruteforce never fires |
| BUG-W2 | Bug | Low | scan-content | Both engines always run |
| BUG-W3 | Bug | High | ctem-deep-scan | No port data for service scanner |
| BUG-W4 | Bug | High | ctem-deep-scan | Missing URL intelligence |
| DUP-W1 | Duplication | Medium | 5 scan modules | Param URL extraction x5 |
| DUP-W2 | Duplication | Low | 2 modules | Zone transfer x2 |
| DUP-W3 | Duplication | Low | 2 modules | ASN derivation overlap |
| SYNC-W1 | Logic | High | recon-recursive | New subdomains not vuln-scanned |
| SYNC-W2 | Logic | Medium | scan-vuln | WAF evasion profiles unused |
| SYNC-W3 | Logic | Low | recon-spider | Serial bottleneck |
| SYNC-W4 | Logic | Low | aggregate-report | Blocks on all scanners |
| SYNC-W5 | Logic | Low | recon-osint | Inconsistent mode gate |
| GAP-W1 | Gap | Medium | recon-recursive | No active takeover verification |
| GAP-W2 | Gap | Medium-High | ctem-easm | No authenticated EASM |
| GAP-W3 | Gap | Low-Medium | All probing | No HTTP/2, HTTP/3 testing |
| GAP-W4 | Gap | Medium | recon-api-deep | No API auth testing |
| FE-1 | Architecture | Critical | Frontend | Two separate vulnerability systems |
| FE-2 | Architecture | Medium | attack-surface | Limited to polled workspaces |
| FE-3 | Architecture | Medium | overview | Synthetic trend data |
| FE-4 | Architecture | Medium | operations | Three pages in one file, stubs |
| FE-5 | Architecture | Medium | findings detail | Missing PoC/HTTP/confidence |
| FE-6 | Architecture | High | CTEM mode | No scan progress visibility |
| FE-7 | UX | Low | workspace | Auth profiles buried |
| NAV-1 | UX | High | sidebar | Does not match CTEM workflow |
| NAV-2 | UX | Medium | domain switcher | Does not filter product API |
| NAV-3 | UX | Low | asset detail | Sparse tabs possible |
| DATA-1 | Data flow | Medium | store.tsx | Stale data from polling |
| DATA-2 | Data flow | High | CTEM mode | No scan progress |
| DATA-3 | Data flow | Medium | domain switcher | Does not filter product API |
