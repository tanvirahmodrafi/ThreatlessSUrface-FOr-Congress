# Threatless CTEM Platform: Complete System Overhaul Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix workflow engine bugs (4 confirmed bugs, 5 synchronization issues,
3 duplications), then unify the frontend's dual data systems into one coherent
CTEM dashboard with real scan progress, a professional data grid for findings,
and navigation that matches the CTEM methodology.

**Architecture:** Two layers of change. (1) Workflow YAML changes are self-contained:
each module is an independent file validated with `tango workflow validate`, and
flow files declare module sets and dependencies. (2) Frontend changes eliminate the
Surface layer's vulnerability polling in favor of the product API, restructure
navigation, and add SSE-based scan progress. The frontend is a React 19 + Vite SPA
using React Router v7, shadcn/ui, and TailwindCSS.

**Tech Stack:** YAML (workflow modules), React 19, Vite, React Router v7,
TailwindCSS, shadcn/ui, TypeScript

**Spec:** `docs/superpowers/specs/2026-11-04-frontend-system-overhaul-design.md`

## Global Constraints

- No `go build` without explicit user permission (8GB M2 Air)
- `bun run lint` must pass after every frontend change
- `tango workflow validate <name>` must pass after every workflow YAML change
- No breaking API changes; frontend uses the same REST endpoints
- CLI/API capability equivalence must be preserved (ctem.yaml parity with ctem-easm.yaml)
- Product mode gating stays: engine pages hidden in CTEM product mode
- Commit identity: Abid Ahmad / 0xAb1d, no AI attribution in commits
- No em dashes in any text output
- Run `make lint` and `make test-unit` before every git push
- Never delete user-created files without explicit per-file approval

## Review Focus

1. **Workflow export propagation.** BUG-W1's fix adds an `exports` field to a step.
   If the export variable name does not exactly match the `pre_condition` variable
   name in the downstream step (including the typo `enableDnsBruteFocing`), the
   downstream step still skips. The fix must match the exact typo.

2. **DAG dependency cycles.** Adding `tango-util-extract-params` to flow files
   creates new dependency edges. If this module depends on spider AND any scanner
   also depends on it, verify no circular dependency exists. `tango workflow validate`
   catches cycles.

3. **Product API response format.** When FindingsPage switches from Surface data to
   the product API, the response shape differs (snake_case vs camelCase, different
   field names). The existing mapping in `vulnerabilities.ts` (lines 100-117) is the
   reference for how to map.

4. **Domain switcher integration.** After unifying on the product API, the domain
   switcher must pass a workspace filter to API calls. The product API supports
   `?workspace=` filtering. The domain-to-workspace mapping must be maintained.

5. **SSE endpoint format.** The engine's SSE pub/sub endpoint for run progress
   (`pkg/server`) uses a specific event format. The scan progress component must
   parse this format correctly. Read `pkg/server/handlers/runs.go` for the SSE
   event structure before implementing.

---

### Task 1: Fix DNS Bruteforce Auto-Enable (BUG-W1)

**Files:**
- Modify: `platform/tango-workflow/common/tango-probe-dns.yaml` (auto-enable-bruteforce step)

**Interfaces:**
- Consumes: subdomain count file, `enableDnsBruteFocing` variable (note the typo is intentional and must be preserved)
- Produces: `enableDnsBruteFocing` variable set to `"true"` when target has < 500 subdomains

- [ ] **Step 1: Read the auto-enable-bruteforce step**

Read `platform/tango-workflow/common/tango-probe-dns.yaml` and locate the
`auto-enable-bruteforce` step. Verify it currently has no `exports` field.

- [ ] **Step 2: Read the dns-bruteforce step**

In the same file, find the `dns-bruteforce` step and confirm its `pre_condition`
uses `"{{enableDnsBruteFocing}}" == "true"` (with the typo). The export must
match this exact variable name.

- [ ] **Step 3: Add the exports field**

Add `exports` to the auto-enable step so the variable is actually propagated:
```yaml
exports:
  enableDnsBruteFocing: "true"
```

The export must be inside the conditional branch that fires when subdomain count
is below the threshold. If the step uses a bash script with an if/else, the
export should be set in the "enable" path.

- [ ] **Step 4: Validate**

Run: `tango workflow validate ctem`
Expected: PASS with no errors

- [ ] **Step 5: Commit**

```bash
git add platform/tango-workflow/common/tango-probe-dns.yaml
git commit -m "Fix DNS bruteforce auto-enable not exporting variable

The auto-enable step logged 'Enabling DNS bruteforce' but never
exported enableDnsBruteFocing, causing the bruteforce step to
always skip on small targets."
```

---

### Task 2: Fix Content Discovery Conditional (BUG-W2)

**Files:**
- Modify: `platform/tango-workflow/common/tango-scan-content.yaml` (ffuf fallback step)

**Interfaces:**
- Consumes: Continuum discover output file path (contentDiscoveredFile or similar variable)
- Produces: No interface change; ffuf now only runs when Continuum produces no output

- [ ] **Step 1: Read tango-scan-content.yaml**

Read the full file. Identify: (a) the Continuum discover step and what output file
it writes to, (b) the ffuf step and confirm it has no `pre_condition`.

- [ ] **Step 2: Identify the Continuum output file variable**

Find the variable name for Continuum's output file. It will be something like
`contentDiscoveredFile` or `continuumOutput`. Note the exact name.

- [ ] **Step 3: Add pre_condition to the ffuf step**

Add a `pre_condition` that skips ffuf when Continuum already produced results:
```yaml
pre_condition: '!file_exists("{{variableName}}") || file_length("{{variableName}}") == 0'
```

Replace `variableName` with the actual variable name from Step 2.

- [ ] **Step 4: Validate**

Run: `tango workflow validate ctem`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add platform/tango-workflow/common/tango-scan-content.yaml
git commit -m "Skip ffuf when Continuum discover already produced results

Both tools were running sequentially with no conditional. Now ffuf
only runs as a fallback when Continuum output is empty or missing."
```

---

### Task 3: Fix Deep Scan Missing Dependencies (BUG-W3 + BUG-W4)

**Files:**
- Modify: `platform/tango-workflow/ctem-deep-scan.yaml`

**Interfaces:**
- Consumes: module registry (tango-probe-port-passive, tango-recon-url-intelligence)
- Produces: Deep scan flow with complete dependency chain for service and injection scanning

- [ ] **Step 1: Read ctem-deep-scan.yaml**

Read the full file. Map all modules and their `depends_on` relationships.

- [ ] **Step 2: Add tango-probe-port-passive to the flow**

Add `tango-probe-port-passive` as a module in the appropriate phase, with
`depends_on: [tango-recon-http-fp]` (needs HTTP probed hosts to scan ports on).
This provides port data for `tango-scan-service`.

- [ ] **Step 3: Update tango-scan-service dependency**

Update `tango-scan-service`'s `depends_on` to include `tango-probe-port-passive`.

- [ ] **Step 4: Add tango-recon-url-intelligence**

Add `tango-recon-url-intelligence` after `tango-recon-spider` with
`depends_on: [tango-recon-spider]`. This provides classified URL input for
injection, XSS, and modern-vulns scanners.

- [ ] **Step 5: Update scanner dependencies**

Update `tango-scan-injection`, `tango-scan-modern-vulns`, and any other scanner
that consumes classified URLs to include `tango-recon-url-intelligence` in
their `depends_on`.

- [ ] **Step 6: Validate all flows**

Run:
```bash
tango workflow validate ctem-deep-scan
tango workflow validate ctem
tango workflow validate ctem-easm
```
All must PASS.

- [ ] **Step 7: Commit**

```bash
git add platform/tango-workflow/ctem-deep-scan.yaml
git commit -m "Add port scanning and URL intelligence to deep scan flow

Deep scan was missing tango-probe-port-passive (service scanner had
no port data) and tango-recon-url-intelligence (injection scanners
had no classified URL input)."
```

---

### Task 4: Fix Recursive Enrichment Feed-Forward (SYNC-W1)

**Files:**
- Modify: `platform/tango-workflow/common/tango-recon-recursive.yaml`

**Interfaces:**
- Consumes: recursive probe output file, main HTTP file path
- Produces: Main HTTP file updated with recursively discovered hosts

- [ ] **Step 1: Read tango-recon-recursive.yaml**

Read the full file. Identify: (a) what file newly probed HTTP URLs are written to,
(b) the variable name for the main HTTP file (likely `httpFile` or similar).

- [ ] **Step 2: Add merge step at the end**

After the final probe/import step, add a new step:
```yaml
- name: merge-recursive-hosts
  bash: |
    if [ -f "{{recursiveProbeFile}}" ] && [ -s "{{recursiveProbeFile}}" ]; then
      cat "{{recursiveProbeFile}}" >> "{{httpFile}}"
      sort -u "{{httpFile}}" -o "{{httpFile}}"
    fi
```

Use the actual variable names found in Step 1.

- [ ] **Step 3: Validate**

Run: `tango workflow validate ctem`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add platform/tango-workflow/common/tango-recon-recursive.yaml
git commit -m "Feed recursively discovered hosts into main HTTP file

Subdomains found through recursive enrichment were enumerated and
fingerprinted but never vulnerability-scanned because they were not
in the main HTTP file that Phase 7 scanners consume."
```

---

### Task 5: Remove Duplicate Zone Transfer + Normalize OSINT Gate (DUP-W2 + SYNC-W5)

**Files:**
- Modify: `platform/tango-workflow/common/tango-enum-subdomain-deep.yaml` (remove zone transfer)
- Modify: `platform/tango-workflow/common/tango-recon-osint.yaml` (normalize mode gate)

**Interfaces:**
- No interface changes; these are internal cleanup

- [ ] **Step 1: Read tango-enum-subdomain-deep.yaml**

Find the `ns-zone-transfer` step. Confirm it duplicates the zone transfer in
`tango-probe-dns.yaml`.

- [ ] **Step 2: Remove the zone transfer step**

Remove the `ns-zone-transfer` step from the file. If any downstream step in this
module depends on zone transfer output, redirect it to consume tango-probe-dns
output instead.

- [ ] **Step 3: Read tango-recon-osint.yaml**

Find the mode gating logic. Confirm it uses two separate checks (quick mode and
continuous mode) instead of the `reducedScope` flag.

- [ ] **Step 4: Normalize the OSINT mode gate**

Replace the two separate mode checks with a single `reducedScope` check:
```yaml
pre_condition: '"{{reducedScope}}" != "true"'
```

This matches the pattern used by all other modules.

- [ ] **Step 5: Validate all flows**

Run:
```bash
tango workflow validate ctem
tango workflow validate ctem-easm
tango workflow validate ctem-discovery
```

- [ ] **Step 6: Commit**

```bash
git add platform/tango-workflow/common/tango-enum-subdomain-deep.yaml
git add platform/tango-workflow/common/tango-recon-osint.yaml
git commit -m "Remove duplicate zone transfer and normalize OSINT mode gate

Zone transfer was in both probe-dns and enum-subdomain-deep. OSINT
module used two separate mode checks instead of reducedScope."
```

---

### Task 6: Create Shared Parameterized URL Extraction Module (DUP-W1)

**Files:**
- Create: `platform/tango-workflow/common/tango-util-extract-params.yaml`
- Modify: `platform/tango-workflow/common/tango-scan-xss.yaml`
- Modify: `platform/tango-workflow/common/tango-scan-injection.yaml`
- Modify: `platform/tango-workflow/common/tango-scan-ssrf.yaml`
- Modify: `platform/tango-workflow/common/tango-scan-open-redirect.yaml`
- Modify: `platform/tango-workflow/common/tango-scan-modern-vulns.yaml`
- Modify: `platform/tango-workflow/ctem.yaml`
- Modify: `platform/tango-workflow/ctem-easm.yaml`

**Interfaces:**
- Consumes: spider output file (`linkFile`), archive URLs file (`archiveUrlsFile`),
  param URL limit variable
- Produces: `paramUrlFile` (all parameterized URLs, deduplicated and limited),
  `ssrfCandidatesFile` (URLs with redirect/url params), `redirectCandidatesFile`

- [ ] **Step 1: Read one scanner's extraction step as the reference**

Read `tango-scan-xss.yaml` and find the `extract-param-urls` step. Copy its exact
bash logic as the reference for the shared module.

- [ ] **Step 2: Read SSRF and redirect extraction for special filters**

Read `tango-scan-ssrf.yaml` and `tango-scan-open-redirect.yaml` extraction steps.
Note the additional parameter name filters they apply (e.g., `url=`, `redirect=`,
`next=`, `dest=`).

- [ ] **Step 3: Create tango-util-extract-params.yaml**

Create the new module with:
- A main step that extracts all parameterized URLs from spider + archive output
- A step that creates the SSRF-specific candidate file (URLs with redirect-like params)
- A step that creates the redirect-specific candidate file
- Proper variable declarations for all input/output file paths
- Mode-aware gating consistent with the scanner modules

- [ ] **Step 4: Update tango-scan-xss.yaml**

Remove the `extract-param-urls` step. Update the scanning step to consume the
shared `paramUrlFile` variable from the extract-params module.

- [ ] **Step 5: Update tango-scan-injection.yaml**

Same change: remove extraction step, consume shared file.

- [ ] **Step 6: Update tango-scan-ssrf.yaml**

Remove extraction step. Consume `ssrfCandidatesFile` from the shared module.

- [ ] **Step 7: Update tango-scan-open-redirect.yaml**

Remove extraction step. Consume `redirectCandidatesFile` from the shared module.

- [ ] **Step 8: Update tango-scan-modern-vulns.yaml**

Remove extraction step, consume shared file.

- [ ] **Step 9: Add the module to ctem.yaml**

Add `tango-util-extract-params` in Phase 5 (after spider, before scanners) with
`depends_on: [tango-recon-spider, tango-util-archive]`. Update scanner modules'
`depends_on` to include `tango-util-extract-params`.

- [ ] **Step 10: Add the module to ctem-easm.yaml**

Mirror the ctem.yaml change. Add the module in the corresponding phase with the
same dependencies.

- [ ] **Step 11: Validate all flows**

Run:
```bash
tango workflow validate ctem
tango workflow validate ctem-easm
tango workflow validate ctem-deep-scan
```

- [ ] **Step 12: Commit**

```bash
git add platform/tango-workflow/common/tango-util-extract-params.yaml
git add platform/tango-workflow/common/tango-scan-xss.yaml
git add platform/tango-workflow/common/tango-scan-injection.yaml
git add platform/tango-workflow/common/tango-scan-ssrf.yaml
git add platform/tango-workflow/common/tango-scan-open-redirect.yaml
git add platform/tango-workflow/common/tango-scan-modern-vulns.yaml
git add platform/tango-workflow/ctem.yaml
git add platform/tango-workflow/ctem-easm.yaml
git commit -m "Extract shared parameterized URL module from 5 scanners

Parameterized URL extraction was duplicated across xss, injection,
ssrf, open-redirect, and modern-vulns. Now runs once via
tango-util-extract-params and all scanners consume its output."
```

---

### Task 7: Restructure Frontend Navigation

**Files:**
- Modify: `Frontend/src/components/layout/app-sidebar.tsx`
- Modify: `Frontend/src/lib/routes.ts`
- Modify: `Frontend/src/App.tsx`

**Interfaces:**
- Consumes: route constants, product mode, user role
- Produces: updated sidebar with Dashboard/Organization/Configuration/Admin groups

- [ ] **Step 1: Read current navigation structure**

Read `Frontend/src/components/layout/app-sidebar.tsx` fully. Map all nav groups
and items with their route targets and mode gating.

- [ ] **Step 2: Read current routes**

Read `Frontend/src/lib/routes.ts` and `Frontend/src/App.tsx` route definitions.

- [ ] **Step 3: Update route constants**

In `routes.ts`, add/rename constants:
- `SCANS` route (replaces `ASSESSMENTS`)
- `DOMAINS` route (new)
- `AUTH_PROFILES` route (move from workspace section)
- `SCAN_PROFILES` route (new, configuration section)

Keep old route constants as aliases if other files reference them.

- [ ] **Step 4: Restructure sidebar navigation groups**

In `app-sidebar.tsx`, update the navigation structure:
```
CTEM mode:
  Dashboard: Overview, Attack Surface, Findings, Scans, Reports
  Organization: Domains, Workspaces
  Configuration: Auth Profiles, Scan Profiles, Settings
  Admin: Users, API Keys, Audit Log, Plan
```

Remove "Remediation" from nav (no backend).
Rename "Command Center" to "Dashboard".
Rename "Assessments" to "Scans".
Move "Authentication" to "Configuration > Auth Profiles".
Remove "Inventory" label; keep Workspaces under "Organization".

- [ ] **Step 5: Update App.tsx routes**

Update route registration to match new sidebar structure. Ensure old routes
redirect to new routes (e.g., `/assessments` redirects to `/scans`).

- [ ] **Step 6: Verify lint passes**

Run: `cd Frontend && bun run lint`
Expected: PASS with no new warnings

- [ ] **Step 7: Verify build passes**

Run: `cd Frontend && bun run build`
Expected: PASS with no errors

- [ ] **Step 8: Commit**

```bash
git add Frontend/src/components/layout/app-sidebar.tsx
git add Frontend/src/lib/routes.ts
git add Frontend/src/App.tsx
git commit -m "Restructure CTEM navigation to match methodology

Replace engine jargon (Command Center, Assessments) with clear
product labels (Dashboard, Scans). Move auth profiles to
Configuration section. Remove Remediation until backend exists."
```

---

### Task 8: Unify Vulnerability Data Layer

This is the largest frontend task. It eliminates the dual data path by making
the product API the single source for all vulnerability data.

**Files:**
- Modify: `Frontend/src/pages/findings.tsx` (major rewrite)
- Modify: `Frontend/src/lib/store.tsx` (remove vuln polling)
- Modify: `Frontend/src/lib/types.ts` (add computed fields to Vulnerability type)
- Modify: `Frontend/src/lib/live/map.ts` (remove vuln mapping)
- Modify: `Frontend/src/lib/api/vulnerabilities.ts` (add risk score computation)
- Modify: `Frontend/src/lib/api-types/vulnerability.ts` (add computed fields)
- Modify: `Frontend/src/pages/overview.tsx` (use product API for stats)
- Modify: `Frontend/src/pages/vulnerabilities.tsx` (redirect to findings or remove)

**Interfaces:**
- Consumes: product API (`GET /api/v1/vulnerabilities`, `GET /api/v1/vulnerabilities/summary`)
- Produces: unified Findings page with DataGrid quality, risk scores, and all vuln fields

- [ ] **Step 1: Read VulnerabilitiesPage as the UI reference**

Read `Frontend/src/pages/vulnerabilities.tsx` fully. This page has the DataGrid,
filters, and detail dialog that will become the unified standard.

- [ ] **Step 2: Read FindingsPage to understand Surface-specific features**

Read `Frontend/src/pages/findings.tsx` fully. Note the risk score display, SLA
tracking, evidence state, and triage workflow that must be preserved.

- [ ] **Step 3: Add computed fields to the Vulnerability type**

In `Frontend/src/lib/api-types/vulnerability.ts`, extend the Vulnerability interface:
```typescript
export interface Vulnerability {
  // ... existing fields ...
  // Computed fields (calculated client-side)
  riskScore?: number;
  slaDeadline?: Date;
  evidenceState?: string;
  status?: 'open' | 'triaged' | 'remediated' | 'accepted';
}
```

- [ ] **Step 4: Add risk score computation to vulnerabilities.ts**

In `Frontend/src/lib/api/vulnerabilities.ts`, add a `computeRiskScore()` function
that derives risk score from severity, confidence, and asset context. Add
`computeSlaDeadline()` based on severity. Apply these to the `mapped` array in
`fetchVulnerabilities`.

- [ ] **Step 5: Rewrite FindingsPage**

Rewrite `Frontend/src/pages/findings.tsx` to:
1. Import from `lib/api/vulnerabilities.ts` instead of `useSurface()`
2. Use the DataGrid component pattern from VulnerabilitiesPage
3. Add severity and confidence multi-select filter popovers
4. Add workspace filter (respect domain switcher selection)
5. Add search across title, description, asset value
6. Add column toggle for all fields
7. Add pagination
8. Include the risk score column and SLA deadline column
9. Detail view shows HTTP request/response, PoC, confidence, tags, raw JSON

- [ ] **Step 6: Read the domain switcher integration**

Read how `setDomain()` works in `store.tsx` and map it to workspace filter.
The FindingsPage needs to translate the selected domain to a workspace name
for the API query parameter.

- [ ] **Step 7: Update overview.tsx**

Modify `pages/overview.tsx` to get vulnerability counts from
`fetchVulnerabilitySummary()` instead of the Surface store. Replace the synthetic
trend chart with a real scan activity feed (or remove it if no time-series
endpoint exists).

- [ ] **Step 8: Handle VulnerabilitiesPage**

Either:
- (a) Redirect `/vulnerabilities` to `/findings` in the router
- (b) Keep VulnerabilitiesPage but have it import FindingsPage
Choose (a) for cleanliness.

- [ ] **Step 9: Remove vuln polling from Surface store**

In `lib/store.tsx`, remove the vulnerability fetching from the polling cycle.
Keep asset polling for the attack surface page (for now).

- [ ] **Step 10: Clean up map.ts**

In `lib/live/map.ts`, remove the vulnerability mapping functions (the ones that
convert engine vulns to Surface Findings). Keep asset mapping functions.

- [ ] **Step 11: Verify lint and build**

Run:
```bash
cd Frontend && bun run lint && bun run build
```

- [ ] **Step 12: Test manually**

Start the dev server. Verify:
- Findings page shows all vulnerabilities with DataGrid
- Severity and confidence filters work
- Search works
- Detail dialog shows HTTP request/response and PoC
- Overview page shows correct counts
- Domain switcher filters findings by workspace

- [ ] **Step 13: Commit**

```bash
git add Frontend/src/pages/findings.tsx
git add Frontend/src/pages/overview.tsx
git add Frontend/src/pages/vulnerabilities.tsx
git add Frontend/src/lib/store.tsx
git add Frontend/src/lib/types.ts
git add Frontend/src/lib/live/map.ts
git add Frontend/src/lib/api/vulnerabilities.ts
git add Frontend/src/lib/api-types/vulnerability.ts
git add Frontend/src/App.tsx
git commit -m "Unify vulnerability data on product API with DataGrid

Replace dual data paths (Surface polling vs product API) with a
single product API source. FindingsPage now has the full DataGrid
with severity/confidence filters, search, pagination, and a detail
dialog showing HTTP request/response and PoC."
```

---

### Task 9: Add Scan Progress to CTEM Mode

**Files:**
- Create: `Frontend/src/components/scans/scan-progress.tsx`
- Create: `Frontend/src/pages/scans.tsx`
- Modify: `Frontend/src/pages/overview.tsx` (add progress indicator)
- Modify: `Frontend/src/App.tsx` (register new route)

**Interfaces:**
- Consumes: Engine SSE endpoint for run progress events
  (read `pkg/server/handlers/runs.go` for event format)
- Produces: `ScanProgress` component, `ScansPage` for CTEM mode

- [ ] **Step 1: Read the SSE endpoint implementation**

Read `pkg/server/handlers/runs.go` (or the relevant file) to understand:
- The SSE endpoint URL
- The event format (JSON structure)
- What fields are available (run ID, status, phase, module progress, timestamps)

- [ ] **Step 2: Read the existing Scans page**

Read the Tango-mode Scans page to understand existing scan management UI patterns.

- [ ] **Step 3: Create ScanProgress component**

Create `Frontend/src/components/scans/scan-progress.tsx`:
- Connects to the SSE endpoint using EventSource
- Parses run progress events
- Displays: current phase name, module completion count, progress percentage,
  estimated time remaining (if available), elapsed time
- Shows a compact progress bar suitable for embedding in the overview page
- Handles connection errors and reconnection

- [ ] **Step 4: Create CTEM Scans page**

Create `Frontend/src/pages/scans.tsx`:
- Lists recent scans with status (completed, running, failed)
- Shows active scan progress using the ScanProgress component
- Provides scan launch point (start new scan)
- Shows scan history with finding counts per scan

- [ ] **Step 5: Register the route**

In `App.tsx`, register `/scans` pointing to the new ScansPage.

- [ ] **Step 6: Add progress to overview**

In `pages/overview.tsx`, add a section that shows the ScanProgress component
when a scan is currently running. This replaces the synthetic trend chart area.

- [ ] **Step 7: Verify lint and build**

Run: `cd Frontend && bun run lint && bun run build`

- [ ] **Step 8: Commit**

```bash
git add Frontend/src/components/scans/scan-progress.tsx
git add Frontend/src/pages/scans.tsx
git add Frontend/src/pages/overview.tsx
git add Frontend/src/App.tsx
git commit -m "Add scan progress visibility to CTEM mode

New Scans page with SSE-based progress tracking. Overview page
shows active scan progress. CTEM users can now see what phase
their scan is in and track module completion."
```

---

### Task 10: Enhance Finding Detail View

**Files:**
- Modify: `Frontend/src/pages/findings.tsx` (detail dialog/page)

**Interfaces:**
- Consumes: `fetchVulnerabilityById()` from `lib/api/vulnerabilities.ts`
- Produces: Enhanced detail view with HTTP request/response, PoC, tags, raw JSON

- [ ] **Step 1: Read the VulnerabilitiesPage detail dialog**

Read the detail dialog implementation in `vulnerabilities.tsx` to understand how
it displays HTTP request/response and PoC. This is the reference implementation.

- [ ] **Step 2: Add HTTP request/response display to finding detail**

In the finding detail view (either dialog or `/findings/:id` page), add:
- Collapsible "HTTP Request" section with syntax-highlighted display
- Collapsible "HTTP Response" section with syntax-highlighted display
- Handle cases where these fields are null/empty

- [ ] **Step 3: Add PoC section**

Add a "Proof of Concept" section showing `vulnPoc`. Format as code block
if it contains URLs or commands, or as text otherwise.

- [ ] **Step 4: Add confidence badge**

Display the confidence level (Certain, Firm, Tentative, Manual Review Required)
as a colored badge next to the severity badge.

- [ ] **Step 5: Add tags display**

Show vulnerability tags as pills/chips below the title.

- [ ] **Step 6: Add raw JSON viewer**

Add an expandable "Raw Data" section at the bottom that shows the full
`rawVulnJson` in a formatted code block.

- [ ] **Step 7: Add matched-at URL**

If the vulnerability has an `assetValue` that is a URL, show it as a
copyable/clickable field in the detail header.

- [ ] **Step 8: Verify lint and build**

Run: `cd Frontend && bun run lint && bun run build`

- [ ] **Step 9: Commit**

```bash
git add Frontend/src/pages/findings.tsx
git commit -m "Add HTTP request/response, PoC, and tags to finding detail

Finding detail now shows the full vulnerability evidence: HTTP
request and response (collapsible), proof of concept, confidence
badge, tags, and raw JSON viewer."
```

---

### Task 11: Split Operations Page

**Files:**
- Create: `Frontend/src/pages/assessments.tsx` (moved to scans in Task 9, this is cleanup)
- Create: `Frontend/src/pages/remediation.tsx` (placeholder with clear status)
- Create: `Frontend/src/pages/reports.tsx`
- Modify: `Frontend/src/pages/operations.tsx` (reduce to re-exports or remove)

**Interfaces:**
- Consumes: `useSurface()` store for reports/remediation (until further unification)
- Produces: Independent page components for each route

- [ ] **Step 1: Read operations.tsx**

Read the full file. Identify the three components and their imports/dependencies.

- [ ] **Step 2: Extract ReportsPage**

Move the ReportsPage component to `pages/reports.tsx` with all its dependencies.
Default-export it.

- [ ] **Step 3: Handle Remediation**

If remediation has no real backend functionality, create a clean placeholder page
at `pages/remediation.tsx` that shows "Remediation tracking coming soon" with
a professional layout. Since we removed it from nav in Task 7, this is just
cleanup for the route in case someone navigates directly.

- [ ] **Step 4: Update operations.tsx**

Either delete `operations.tsx` or reduce it to re-exports:
```typescript
export { default as ReportsPage } from './reports';
```

- [ ] **Step 5: Update lazy imports in App.tsx**

Update any `React.lazy(() => import('./pages/operations'))` references to point
to the individual page files.

- [ ] **Step 6: Verify lint and build**

Run: `cd Frontend && bun run lint && bun run build`

- [ ] **Step 7: Commit**

```bash
git add Frontend/src/pages/reports.tsx
git add Frontend/src/pages/remediation.tsx
git add Frontend/src/pages/operations.tsx
git add Frontend/src/App.tsx
git commit -m "Split operations.tsx into independent page files

Reports and remediation are now separate files. Operations.tsx
had three unrelated pages sharing a file."
```

---

### Task 12: Overview Page Redesign

**Files:**
- Modify: `Frontend/src/pages/overview.tsx`

**Interfaces:**
- Consumes: `fetchVulnerabilitySummary()`, `fetchDashboardStats()`, ScanProgress component
- Produces: Overview page with real data, scan activity, risk posture

- [ ] **Step 1: Read current overview.tsx**

Read the full file. Identify all current sections and their data sources.

- [ ] **Step 2: Replace stat tiles data source**

Change stat tiles (total assets, total vulns, severity breakdown) to read from
the product API (`fetchVulnerabilitySummary`, `fetchDashboardStats`) instead of
the Surface store.

- [ ] **Step 3: Replace synthetic trend chart**

Remove the 12-week synthetic trend chart. Replace with one of:
- (a) Scan Activity Feed showing recent events (scan started, completed, findings)
- (b) Domain Health Grid showing each root domain with stats
- (c) Simply remove and use the space for the scan progress component

Choose (a) if there is an events/activity API endpoint, otherwise (c).

- [ ] **Step 4: Add active scan indicator**

Import and display the `ScanProgress` component (from Task 9) when a scan is
currently running. Show it prominently near the top.

- [ ] **Step 5: Improve recent findings section**

Replace the "priority queue" (top 5 by score) with a "Recent Critical Findings"
section showing the 5 most recently discovered critical/high vulns with asset
context and timestamps.

- [ ] **Step 6: Verify lint and build**

Run: `cd Frontend && bun run lint && bun run build`

- [ ] **Step 7: Commit**

```bash
git add Frontend/src/pages/overview.tsx
git commit -m "Redesign overview with real data and scan progress

Replace synthetic trend chart with scan activity. Stat tiles now
read from product API. Active scan progress shows when running.
Recent findings shows latest critical/high vulns."
```

---

## Implementation Phases

**Phase A: Workflow Bug Fixes (Tasks 1-5)**
- Estimated: 1-2 days
- Risk: Low (YAML-only changes, each independently validated)
- Dependencies: None

**Phase B: Workflow Improvement (Task 6)**
- Estimated: 2-3 days
- Risk: Medium (new module + changes to 5 consumers + 2 flows)
- Dependencies: Phase A should be done first

**Phase C: Frontend Restructure (Tasks 7-8)**
- Estimated: 3-5 days
- Risk: High (major refactor of data layer and navigation)
- Dependencies: None on workflow changes

**Phase D: Frontend Enhancement (Tasks 9-12)**
- Estimated: 3-4 days
- Risk: Medium (new components, additive changes)
- Dependencies: Tasks 7-8 should be done first

Tasks within a phase can be done in the listed order. Tasks across phases are
independent except where noted.
