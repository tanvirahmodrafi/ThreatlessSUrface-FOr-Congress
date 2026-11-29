# Threatless CTEM — Web UI Redesign & Build Plan

**Status:** handoff-ready spec. Written so a teammate **or an AI/LLM can execute it end to end.**
**Scope:** `Frontend/` (Vite + React + TS, deployed as its own nginx service; the Go binary serves no UI).
**Premise:** the current `Frontend/` is a **throwaway mock of the *functionality*** — its dual-personality wiring, engine-admin pages, fake data and simulation code are not the product and get rebuilt/removed. **But its visual design concept is approved and should be ELEVATED, not discarded:** the mock is built on a real design system (Tailwind v4 + shadcn/ui + a defined theme — brand + semantic-status color tokens + a typography scale in `src/index.css` and `src/components/ui/`). **Keep and extend that design language;** rebuild the screens, IA, and journeys on top of it per the backend contract. The bar is a **production-ready, market-launch CTEM dashboard** — not a prototype. See §9 for the design system + launch quality bar.

> Backend/login for verification (do NOT invent results — verify against this): `https://tango.tanvirahmodrafi.com`, super_admin `admin@threatless.cloud`. Every claim of "done" must be checked against the live API, not the CLI.

---

## 1. What this product is (north star)

A **per-customer CTEM console**: a security team logs in, points it at their domains, runs attack-surface mapping (**autopilot** or **guided**), triages what matters, deep-scans the chosen targets, and hands executives a report — all **role-gated** (super_admin > admin > analyst > viewer).

Two hard facts the UI must respect:

1. **Two scan modes** (`ScanMode: autopilot | guided`). Autopilot = one continuous `ctem` run. Guided = `discovery → human scope review → easm → triage → deep_scan → reporting → complete`, with real human-in-the-loop checkpoints.
2. **A CTEM "scan" is a bookkeeping record.** The real work is ordinary flow runs (`ctem`, `ctem-discovery`, `ctem-easm`, `ctem-deep-scan`). The UI **orchestrates**: `POST /scans` (record) → `POST /runs {flow, target, profile}` (execute) → `POST /scans/:id/link-run {run_uuid, phase}` (link) → advance phases via `PUT /scans/:id/phase`, `/scope`, `/triage`.

---

## 2. Backend contract (the API the UI drives)

All under `/tango/api`, JWT (ProductClaims) or `X-API-Key`. Non-super_admin is pinned to its own org; list endpoints take `offset`/`limit` and most take `?org`/`?workspace`.

| Area | What the UI needs | Endpoints |
|---|---|---|
| **Auth** | login, me, refresh, change-password, logout | `POST /product/login`, `GET /product/me`, `POST /product/refresh`, `POST /product/change-password`, `POST /product/logout` |
| **Scans** | create (mode), list/filter, detail+child runs, advance phase, scope, triage, link-run, retry-phase, cancel | `POST /scans`, `GET /scans`, `GET /scans/:id`, `PUT /scans/:id/phase`, `POST /scans/:id/scope`, `POST /scans/:id/triage`, `POST /scans/:id/link-run`, `POST /scans/:id/retry-phase`, `DELETE /scans/:id` |
| **Runs** | **start with `profile`**, pause, resume(data), cancel, **deepen**, duplicate, start, dry-run, list/detail/steps/artifacts, jobs | `POST /runs` (accepts top-level **`profile`**), `POST /runs/:id/pause`, `/resume`, `DELETE /runs/:id`, `POST /runs/:id/deepen`, `/duplicate`, `/start`, `POST /runs/dry-run`, `GET /runs`, `/runs/:id`, `/runs/:id/steps`, `/runs/:id/artifacts`, `GET /jobs/:id` |
| **Live** | SSE run progress + SSE step logs | `GET /runs/:id/stream`, `GET /runs/:id/logs` (both SSE, 30s heartbeat) |
| **Profiles** | list the 7 profiles for a picker | ⚠️ **NO ROUTE YET** — `internal/profiles.ListProfiles()` exists but is unwired. **Add `GET /tango/api/profiles`.** |
| **Auth profiles** | CRUD + test + headers (5 auth types, AES-256-GCM creds, never returned) | `GET/POST /auth-profiles`, `GET/PUT/DELETE /auth-profiles/:id`, `POST /auth-profiles/:id/test`, `GET /auth-profiles/:id/headers` |
| **Assets** | list/search, scored (0-100), detail, stats, **diffs over time** | `GET /assets`, `/assets/scored`, `/assets/:id`, `/asset-stats`, `/assets/diff`, `/assets/diffs` |
| **Findings (vulns)** | list/filter, detail (PoC/HTTP), summary, diffs | `GET /vulnerabilities`, `/vulnerabilities/:id`, `/vulnerabilities/summary`, `/vulnerabilities/diff`, `/vulnerabilities/diffs` |
| **Triage** | single + bulk (≤500) + by-value, for assets & vulns | `PUT /product/assets/:id/triage`, `/vulnerabilities/:id/triage`, `POST /product/assets/bulk-triage`, `/vulnerabilities/bulk-triage`, `PUT /product/assets/triage-by-value` |
| **Deep scan** | generate deep-scan context (intel + auth) | `POST /deep-scan/context` |
| **Reports** | generate/list/read/delete (4 types × 4 formats) | `GET/POST /product/reports`, `GET/DELETE /product/reports/:uuid` |
| **Schedules** | recurring/triggered scans CRUD + enable/disable/trigger | `GET/POST/PUT/DELETE /schedules`, `POST /schedules/:id/enable|disable|trigger` |
| **Admin** | orgs CRUD+assign, users (4 roles), api-keys (read/scan/full), audit, plan + deep-scan quota | `/orgs*`, `/product/users*`, `/product/api-keys*`, `/product/audit-logs`, `/product/plan*` |

**The one backend change this plan requires (P0):** add `GET /tango/api/profiles` → returns each profile's `name`, the 4 capability flags (`fullCapabilities/reducedScope/deltaMode/evasiveMode`), `threads`, `flowConcurrency`. Wire `internal/profiles.ListProfiles()` into `pkg/server/server.go` + a small handler. Until it exists, a profile picker cannot be populated honestly.

**Resolved contradiction (do not re-litigate):** the server **does** honor a `profile` on `POST /runs` (`runs.go` → `internal/profiles.LoadProfile`). It was only ever broken because the profile YAMLs weren't shipped in the Docker image — **fixed** (profiles now in the image; a real `POST /runs {flow:"ctem", profile:"full"}` returns 202 on the live deployment). So: backend ✅ honors `profile`; the **UI just never sends it** and there was **no list endpoint**. Build both.

---

## 3. Target information architecture (what to BUILD)

Delete the dual-personality. **One** product, role-gated nav:

```
Overview            — risk posture: scored attack surface, severity summary, recent scans, drift highlights
Scans               — new-scan wizard (mode+profile+auth) · scans list · scan detail w/ live run console
Attack Surface      — assets inventory + scored ranking + diffs/drift; triage actions
Findings            — vulnerabilities workbench: filter, detail (PoC/HTTP), triage (single/bulk/by-value)
Auth Profiles       — credential profiles CRUD + test (for authenticated scans)
Reports             — generate (org/asset/assessment/executive × json/pdf/csv/html), list, download
Schedules           — recurring/continuous scans (CTEM-styled, not raw engine cron)
Admin  (admin+)     — Orgs · Users & Roles · API Keys · Audit Log · Plan & Usage
Settings            — profile, password, org switch (super_admin)
```

Role gating: `viewer` = read-only (Overview/Attack Surface/Findings/Reports). `analyst` = + run scans, triage, reports. `admin` = + Admin + Schedules + Auth Profiles mgmt. `super_admin` = + org switching, plan edit, destructive ops.

**Executive/viewer posture (spec J7):** Overview must have a jargon-free read-only mode for the `viewer` (CISO) role — risk gauge, trend, top exposed assets, open-remediation count — distinct from the operator overview.

---

## 4. Core journeys (build specs)

### J1 — Autopilot ("tell me my exposure")
`New Scan` wizard → target + **mode=autopilot** + **profile picker** + optional auth profile → `POST /scans {target,mode:"autopilot",settings}` → `POST /runs {flow:"ctem", target, profile}` → `POST /scans/:id/link-run {run_uuid, phase:"discovery"}` (⚠️ mock links first run as `"easm"` — **bug, must be `"discovery"`**). → **Live run console** (SSE) with pause/resume/cancel. → Result = scored assets + findings for that scan's workspace.

### J2 — Guided (flagship)
`POST /scans {mode:"guided"}` + `POST /runs {flow:"ctem-discovery"}` + link `discovery`. **Scope checkpoint**: discovery completes → present discovered subdomains → user picks scope → `POST /scans/:id/scope {scoped_subdomains[], excluded_subdomains[]}` (→ easm) → `POST /runs {flow:"ctem-easm"}` + link `easm`. **Triage checkpoint**: → `POST /scans/:id/triage {deep_scan_targets[], auth_profile_id?}` (→ deep_scan) → `POST /runs {flow:"ctem-deep-scan"}` + link `deep_scan`. → reporting → `PUT /scans/:id/phase {phase:"complete"}`. All **one scan record**, shown as a staged wizard with a phase timeline. (⚠️ mock spawns detached scan records at deep-scan — **bug**.)

### J3 — Triage (assets & vulns) — *backend wired; UI exists but fix*
Ensure `workspace` on every triage call; align status model to spec; expose vuln confidence + PoC + HTTP req/resp in detail; bulk + by-value actions in the table toolbar.

### J4 — Auth profiles — *wired; make reachable from scan creation, not only deep-scan*
CRUD + Test (Test only verifies the creds decrypt/shape, not a live login — label it so). Selectable in J1/J2 scan creation.

### J5 — Org/user admin — *mostly keep; trim to CTEM*
Users/roles, API-key creation **must show the one-time plaintext key copy modal**, plan & usage incl. deep-scan quota, org switch for super_admin.

### J6 — Reporting
Generate tied to scan/phase completion → `POST /product/reports {report_type, format, scan_uuid?}`; list + download; link from a completed scan.

### J7 — Cross-cutting **Live Run Console** (the biggest absent piece)
One component used by J1/J2: **SSE** progress (`/runs/:id/stream`: `run.started`, `module.started/completed/failed`, `checkpoint.reached/resumed`) + **streaming logs** (`/runs/:id/logs`) + per-module breakdown + **pause / resume / cancel / deepen** controls + a `awaiting_input` resume-with-data dialog for guided checkpoints. Replaces the current 3s `fetchRun` poll + fake `seed.ts` phase labels.

---

## 5. Gap backlog (prioritized — each is a build task)

**P0 — blocks core CTEM use**
1. **Per-scan profile selection.** Backend add `GET /profiles`; UI: profile picker on the new-scan wizard + deep-scan launcher; send top-level `profile` on `POST /runs` and `POST /runs/:id/deepen`. (mock: `scan-modals.tsx ScanNew`, `store.tsx startScan/startGuidedAssessment/startDeep`, `engine.ts startFlow` — none pass profile.)
2. **Run pause / resume.** `POST /runs/:id/pause|resume`; add a Pause/Resume control on the live console + scans table. (mock has zero references to `/pause`/`/resume`.)

**P1 — important**
3. **SSE live progress** (`/runs/:id/stream`) — replace polling + `seed.ts` labels with real events.
4. **Streaming logs** (`/runs/:id/logs`) — a log console in the run detail.
5. **Deepen** (`/runs/:id/deepen`) — one-click child deep-scan on selected targets (replaces the manual re-implementation).
6. **Retry phase** (`/scans/:id/retry-phase`) — recover a failed/`awaiting_input` phase.
7. **Diffs / drift** (`/assets/diff`, `/vulnerabilities/diff` + `/diffs`) — a "what changed since last scan" view; central to continuous monitoring.
8. **CTEM schedules** — rebuild recurring scans as a product surface (the raw engine `schedules` page is cruft).

**P2 — valuable**
9. Scored-assets endpoint (`/assets/scored` w/ `min_score`) on Overview/Attack Surface. 10. Dry-run preview (`/runs/dry-run`). 11. Guided checkpoint resume-with-data. 12. Triage-by-value control. 13. Per-run steps/artifacts in a CTEM run drawer. 14. (optional) Snapshot export/import.

---

## 6. Cruft to DELETE (prototype / engine-admin carryover)

The mock is a **dual-personality app** switched by `lib/product-mode.ts` (`'tango' | 'continuum'`). Everything gated behind `mode==='tango'` is engine-admin carryover a CTEM customer never touches. **Remove, don't hide:**

- **Engine pages/routes (all):** `pages/engine.tsx` (/engine stats), `pages/scans/index.tsx` + `pages/scans/new.tsx` (raw run list + workflow-picker launcher that bypasses the CTEM scan record), `pages/schedules.tsx` (raw cron), `pages/workflows/*` (catalog/upload/detail/**editor**), `pages/events.tsx`, `pages/inventory/assets.tsx` + `pages/inventory/artifacts.tsx` (AG-Grid dupes), `pages/vulnerabilities.tsx` (dupes Findings), `pages/utilities.tsx` (func eval), `pages/llm.tsx`, `pages/registry.tsx`.
- **The whole `components/workflow-editor/` React-Flow canvas** → remove the dir and **drop the React-Flow dependency**.
- **The dual-personality mechanism itself:** delete `lib/product-mode.ts`, `App.tsx engineOnly()` guards, `app-sidebar.tsx mode==='tango'` branches, and the product-mode toggle in `engine-settings.tsx`.
- **Simulation dead code:** `const live = true` (`store.tsx:356`) and **every** `!live`/`live?` branch (store, scan-modals, deep-modals, misc-modals, asset, app-layout) — plus the simulation Notice.
- **Dead copy / placeholders:** Continuum-branded `!live` strings, the non-functional "one-time credentials" form in `deep-modals.tsx`, demo hosts (`service.northstar.example`), invented phase labels in `lib/seed.ts` (replace with real run step names), legacy scan-config fields in `lib/api/runs.ts createScan()` (`heuristics_check`, `threads_hold`, `runner_type`, docker/ssh/cloud), stale CLI help in `engine-settings.tsx`.
- **Wire up the orphan:** `RemediationPage` (`pages/operations.tsx`, route `/remediation`) is fully built but never routed — adopt it as the real remediation surface (or fold into Findings).
- **Fix the nav collision:** two different "Scans" destinations (`/assessments` vs engine `/scans`) caused the "where did you implement it?" confusion — after removing engine mode, there is ONE Scans surface.

---

## 7. Execution order (phases for the implementer)

- **Phase 0 — backend prerequisite:** add `GET /tango/api/profiles` (wire `ListProfiles()`), confirm `POST /runs` honors `profile` live (it does), confirm SSE endpoints stream. Small, unblocks P0.
- **Phase 1 — demolition:** delete the engine personality + simulation dead code + cruft (§6). Collapse to the single CTEM IA (§3). App should build with React-Flow and `product-mode` gone.
- **Phase 2 — scan creation:** unified New-Scan wizard: target + mode + **profile** + optional auth profile; correct the `link-run` phase (`discovery` not `easm`); one scan record.
- **Phase 3 — Live Run Console (J7):** SSE progress + streaming logs + pause/resume/cancel/deepen; retire `seed.ts` labels.
- **Phase 4 — Guided wizard (J2):** staged scope→easm→triage→deep_scan→report on one scan record; retry-phase; checkpoint resume.
- **Phase 5 — Attack Surface + Findings + Triage + Diffs (J3,7):** scored ranking, drift view, single/bulk/by-value triage, vuln detail with PoC/HTTP.
- **Phase 6 — Reports (J6).**
- **Phase 7 — Admin + RBAC (J5):** orgs/users/api-keys/audit/plan, role-gated nav, viewer posture dashboard (J7 executive view).
- **Phase 8 — Schedules + polish.**

---

## 8. Definition of done (verify against the LIVE deployment)

For each journey, prove it on `https://tango.tanvirahmodrafi.com` with a real login — not the CLI, not a mock:
- New scan with a **chosen profile** → `POST /runs` payload contains `profile`; run starts (202); run reflects the profile.
- Running scan can be **paused** (status → `paused`) and **resumed** (→ `running`) from the UI.
- Live console shows **real** module events + streaming logs (SSE), not a synthetic stepper.
- Guided flow completes discovery→scope→easm→triage→deep_scan→report on **one** scan record.
- No engine-admin pages, no `product-mode` toggle, no `!live` branches, no `seed.ts` phase fiction remain.
- RBAC: a `viewer` cannot start/triage; an `analyst` can; admin-only nav hidden appropriately.

## 9. Design system & production-launch bar

**Elevate the mock's design concept — don't restart it.** The mock already ships an intentional, production-capable design system; reuse and extend it:

- **Stack to KEEP:** Tailwind CSS v4 (`@tailwindcss/vite`) + **shadcn/ui** (`src/components/ui/*` — button, card, dialog, drawer, dropdown-menu, badge, progress, data-grid, command, popover, etc.), `lucide-react` icons, `class-variance-authority`/`clsx`/`tailwind-merge`, `cmdk` (command palette), `sonner` (toasts).
- **Brand palette — from `Threatless_Logo_Visual_Identity_Specification_v1.0.pdf` (repo root); drive EVERYTHING through tokens** (`src/index.css`): identity accent **Safe Green `#12B24B`** (constant in light AND dark — never brightened; it is a *signal*, not a field color), **Deep Green `#0B6433`** (depth, and green text on white where `#12B24B` is too low-contrast at 2.8:1), **Threatless Black `#131416`** + dark-surface range **`#0B0F13`–`#131416`**, **White `#FFFFFF`**. Keep `--color-brand/-hover/-ink`, semantic `--color-positive/negative/warning/info`, `--color-border-strong/-quiet`. Map all severity (critical/high/medium/low/info) and 0–100 attack-surface-score colors, charts and status chips to tokens so light/dark and rebrand are a one-file change. **Black + white carry the identity; green stays a controlled accent, never a flood.** Never green small-text on white. Brand character: calm, engineered, enterprise-grade — never theatrical or hacker-cliché. Gradient/glass/glow belong to the UI, **never** to the logo mark.
- **Typography — premium, NOT the brand doc's Inter.** For the product dashboard use a modern, elegant, enterprise-grade pairing of at least two families: a display face (e.g. **Sora**) + a clean UI/body face (e.g. **Manrope**) + a technical mono (e.g. **JetBrains Mono**) for scan data/endpoints. Stunning but calm. The logo is artwork — never typeset to imitate the wordmark.
- **Executive-first visuals (USP).** The Overview must read in five seconds for a CEO/CTO/CISO: a headline attack-surface-score gauge, severity split, exposure trend (new vs resolved), findings-by-category and top-exposed-assets ranking — every chart bound to the brand + severity tokens, validated for contrast/CVD, with labels + legend (color is never the only signal). A rendered reference of this target dashboard ships with the handoff.
- **DROP the heavy deps that came with the engine cruft:** `@xyflow/react` (React-Flow workflow canvas) and `ag-grid-community`/`ag-grid-react` — the shadcn `data-grid.tsx` is the single grid everywhere.

**Production-ready / market-launch = the definition of "best":**
- Every data view has explicit **loading (skeleton) / empty / error** states — no infinite spinners, no blank screens.
- **Responsive** (usable down to ~768px: tables scroll, nav collapses) and **dark + light** driven purely by tokens.
- **Accessibility:** keyboard-navigable, visible focus, ARIA on controls, adequate contrast (shadcn gives most of this — don't regress it).
- **One consistent severity + attack-surface-score visual language** (critical/high/medium/low/info; 0–100 score bands) bound to the semantic tokens.
- **Performance:** paginate/virtualize large asset/finding tables (server `offset`/`limit` exists); code-split heavy routes; use **SSE** (`/runs/:id/stream` + `/logs`) instead of polling.
- **Feedback:** `sonner` toast on every mutating action (scan started, paused, triaged, report generated); optimistic updates where safe.
- **Launch polish:** real product branding (remove demo copy / `northstar.example`), a `cmdk` command palette for power users, empty-state onboarding ("run your first scan"), and an Overview that reads as a **security posture**, not a template dashboard.

### Tech notes
Keep React + Vite + TS and the sound `lib/api/*` wrappers (they already call the real endpoints). Use native `EventSource` for the two SSE channels. Centralize auth/JWT + org context. The nginx proxy already forwards `/tango /ws /health /server-info`, so the browser talks to one origin (no CORS).

---

*This plan is derived from a full backend↔UI audit of the real codebase (route table, handlers, and `Frontend/src`). The mock is reference only; build the above.*
