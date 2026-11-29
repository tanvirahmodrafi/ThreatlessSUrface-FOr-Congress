# CTEM SaaS Architecture Spec

**Status:** Draft for review
**Date:** 2026-10-31
**Author:** Abid Ahmad

## Table of Contents

1. [Executive Summary](#1-executive-summary)
2. [Current State Assessment](#2-current-state-assessment)
3. [Architecture Decision: Why This Design](#3-architecture-decision-why-this-design)
4. [System Architecture](#4-system-architecture)
5. [Deployment Model](#5-deployment-model)
6. [Role-Based Access Control](#6-role-based-access-control)
7. [Database Design](#7-database-design)
8. [Product Layer (pkg/product/)](#8-product-layer)
9. [Continuum Bridge](#9-continuum-bridge)
10. [API Design](#10-api-design)
11. [Report Generation](#11-report-generation)
12. [Billing and Plan Limits](#12-billing-and-plan-limits)
13. [Audit Logging](#13-audit-logging)
14. [Frontend Changes](#14-frontend-changes)
15. [Build Phases](#15-build-phases)

---

## 1. Executive Summary

Threatless CTEM is a Continuous Threat Exposure Management SaaS product built on
two engines: Tango (attack surface mapping) and Continuum (AI-powered vulnerability
scanning). The product is deployed per-customer at `{customer}.threatless.io`.

**Key architectural insight:** Continuum already has a production-grade SaaS stack
(users, roles, orgs, plans, audit logging, asset authorization gates, webhooks).
Rather than rebuilding all of this in Tango, the architecture uses Continuum's
proven patterns while keeping Tango as the primary frontend-facing backend and
CTEM orchestrator.

**Product flow:**
1. Customer logs in to their dashboard
2. Creates an org, adds domains
3. Starts attack surface mapping (Tango CTEM workflow: autopilot or guided)
4. Reviews findings, triages assets
5. Triggers deep scans on selected subdomains (Continuum AI scanner via REST API)
6. Views aggregated findings, generates reports

---

## 2. Current State Assessment

### What exists and works

| Component | Status | Details |
|-----------|--------|---------|
| Tango engine | Production-ready | 120 API routes, 17 DB models, executor with 11 step types |
| CTEM workflows | Working | ctem.yaml (45 modules), ctem-discovery (9), ctem-easm (35), ctem-deep-scan (8) |
| CLI/API parity | Fixed | Profile loading unified, API defaults to `full` profile |
| Frontend | Functional prototype | 27 routes, calls ~55 API paths, demo + live modes |
| Continuum scanner | Production-ready | 325 modules, full REST API, 5 roles, org model, plan system |
| PostgreSQL support | Ready | Bun ORM, connection pooling, shared DB mode |
| Auth profiles | Working | AES-256-GCM crypto, CRUD API, domain matching, template vars |
| SSE infrastructure | Built | RunPubSub, LogPubSub, 7 lifecycle webhook events |

### What is broken

| Issue | Impact | Root cause |
|-------|--------|------------|
| Continuum CLI bridge | All deep scanning silently fails | Continuum removed CLI commands, only REST API remains |
| No user management | Single superadmin via env vars | No User model in Tango |
| Triage is browser-only | Customer work vanishes on browser clear | Stored in localStorage, not database |
| Reports page empty | No deliverables for customers | No report generation engine |
| Frontend polls, no SSE | Wasteful, laggy progress updates | SSE infra exists but frontend doesn't use it |

### What Continuum already has (and Tango lacks)

| Feature | Continuum | Tango |
|---------|-----------|-------|
| User model (email, bcrypt, JWT) | Yes | No |
| Roles (super_admin, admin, operator, viewer, client) | Yes | No |
| Organization model (name, slug, plan, status) | Yes, basic | Org model exists but no plan/status |
| Asset authorization gate (DNS verification) | Yes | No |
| Audit trail (action, actor, target, IP, timestamp) | Yes | No |
| Plan/quota system (3 tiers, scan limits) | Yes | No |
| Webhooks on scan completion | Yes | Partial (lifecycle events, no scan completion) |

---

## 3. Architecture Decision: Why This Design

### Decision: Tango as primary backend, Continuum as internal scanning service

**Why not rebuild the SaaS stack from scratch in Tango?**
Continuum's user/role/org/plan/audit system is proven and deployed. Rebuilding
it would take weeks and introduce bugs Continuum already fixed. Instead, we
adapt the patterns into Tango's product layer.

**Why not make Continuum the primary backend?**
Continuum is a vulnerability scanner, not a CTEM orchestrator. Tango manages the
full lifecycle: ASM, discovery, scoping, triage, deep scanning, reporting. The
frontend already calls 55 Tango API paths. Making Continuum primary would require
moving all of Tango's API into Continuum.

**Why not a separate gateway service?**
Solo founder. One more service to build, deploy, monitor, debug. The gateway adds
latency and complexity with no benefit over keeping it in Tango's binary.

**Chosen approach:**
- Tango binary serves the frontend (one API endpoint for the customer)
- `pkg/product/` added to Tango with User, Role, Plan, Audit models (patterns from Continuum)
- Continuum runs as an internal service on the same server, different port
- Tango calls Continuum's REST API for deep scanning
- Customers never interact with Continuum directly
- Both share the same PostgreSQL instance (separate logical databases)

### Decision: Per-customer deployment (not multi-tenant shared)

**Why:**
- Simpler security (physical data isolation by default)
- Simpler to build (no row-level tenant isolation needed)
- Appropriate for the first 10-15 customers
- Can convert to shared multi-tenant later when the team grows

**Tradeoff:**
- Manual provisioning overhead (acceptable for 10-15 customers)
- Each customer = separate server/container to update
- Convert to `ctem.threatless.io` shared multi-tenant once revenue supports a team

---

## 4. System Architecture

```
[Customer browser]
       |
       | HTTPS (abc.threatless.io)
       v
   [nginx + TLS]
       |
       +-- /             --> Frontend (React, static files)
       +-- /tango/api/*  --> Tango binary (port 8080)
       +-- /health       --> Health check
       
[Tango binary]
  |-- pkg/product/     Auth, Users, Roles, Plans, Audit, Reports
  |-- pkg/server/      Engine API: runs, workflows, scans, assets, vulns
  |-- internal/        Core: executor, parser, runner, template, database
  |
  |-- calls Continuum REST API (localhost:9090) for deep scans
  
[Continuum binary]  (port 9090, internal only, not exposed to nginx)
  |-- Scan engine: 325 modules, AI/agentic scanning
  |-- REST API: scan creation, status, findings
  |-- Service-level auth (Tango authenticates with platform API key)

[PostgreSQL]
  |-- tango_db:      Users, Orgs, Runs, Scans, Assets, Vulns, Audit, Plans
  |-- continuum_db:  Continuum's own schema (findings, records, sessions)
```

**Data flow for a deep scan:**
1. User clicks "Deep Scan" on subdomain X in the frontend
2. Frontend calls `POST /tango/api/scans/:id/deep-scan` with subdomain list
3. Tango gathers SubdomainContext (DNS, tech stack, open ports, URLs, initial findings)
4. Tango calls Continuum `POST /api/scans/run` with target URLs from the context
5. Tango stores the Continuum scan_uuid, polls `GET /api/scans/:uuid` for status
6. On completion, Tango fetches `GET /api/findings?scan_uuid=:uuid`
7. Tango imports findings via `db_import_continuum()` (adapter for REST JSON format)
8. Findings appear in the customer's dashboard

---

## 5. Deployment Model

### Per-customer deployment (Phase 1: 1-15 customers)

Each customer gets their own server at `{name}.threatless.io`.

**Stack per deployment:**
- 1 VPS (4GB+ RAM, 2+ CPU) or container
- Docker Compose: tango + continuum + postgresql + nginx
- Let's Encrypt TLS via certbot
- systemd or Docker restart policies

**Provisioning checklist (manual, automated later):**
1. Create VPS, point `{name}.threatless.io` DNS to it
2. `docker-compose up -d` (pulls images, starts everything)
3. Run init script: creates PostgreSQL databases, runs migrations
4. Create super_admin account (Threatless operator)
5. Create admin account (customer's security lead)
6. Set plan limits in config
7. Verify health endpoint responds

**Updates:** SSH into each customer's server, `docker-compose pull && docker-compose up -d`.

### Shared multi-tenant (Phase 2: 15+ customers, with team)

Convert to single deployment at `ctem.threatless.io`. This is future work,
but the database design accounts for it: every table has `org_uuid`, and
the existing org isolation middleware ports directly to multi-tenant.

---

## 6. Role-Based Access Control

### Four roles

| Role | Code | Who | Permissions |
|------|------|-----|-------------|
| **Super Admin** | `super_admin` | Threatless team | Everything. System config. User management across deployments. Can impersonate other roles for debugging. |
| **Admin** | `admin` | Customer's CISO/security lead | Manage team members. Configure scan settings. View all findings. Approve triage decisions. Manage domains. View audit logs. Generate reports. Manage API keys. |
| **Analyst** | `analyst` | Customer's security team | Run scans. Triage findings (set scope, priority, status). Trigger deep scans. View assets and vulnerabilities. Export data. |
| **Viewer** | `viewer` | Customer's executives/management | Read-only access to dashboards, reports, findings summary. Cannot trigger scans, modify triage, or change settings. Rich, premium dashboard optimized for non-technical stakeholders. |

### Permission matrix

| Action | Super Admin | Admin | Analyst | Viewer |
|--------|:-----------:|:-----:|:-------:|:------:|
| View dashboard | Yes | Yes | Yes | Yes |
| View findings | Yes | Yes | Yes | Yes (summary only) |
| View reports | Yes | Yes | Yes | Yes |
| Run scans | Yes | Yes | Yes | No |
| Triage findings | Yes | Yes | Yes | No |
| Trigger deep scan | Yes | Yes | Yes | No |
| Add/remove domains | Yes | Yes | No | No |
| Manage team members | Yes | Yes | No | No |
| Manage API keys | Yes | Yes | No | No |
| View audit logs | Yes | Yes | No | No |
| Configure scan settings | Yes | Yes | No | No |
| Generate reports | Yes | Yes | Yes | No |
| System configuration | Yes | No | No | No |
| Manage plan limits | Yes | No | No | No |

### Implementation

Role-based middleware in `pkg/product/middleware/`:
- `RequireAuth()` - validates JWT, loads user, checks account status
- `RequireRole(roles ...string)` - checks user's role against allowed list
- `RequireMinRole(role string)` - hierarchical check (super_admin > admin > analyst > viewer)

The auth middleware runs BEFORE the existing engine middleware, wrapping all routes.

---

## 7. Database Design

### PostgreSQL (production), SQLite (local dev/CLI only)

The Bun ORM already supports both. PostgreSQL uses shared DB mode (no per-workspace
split). SQLite per-workspace split remains for standalone CLI usage.

### New models for product layer

```go
// User represents a registered user account
type User struct {
    bun.BaseModel       `bun:"table:users,alias:u"`
    ID                  int64     `bun:"id,pk,autoincrement"`
    UUID                string    `bun:"uuid,notnull,unique,default:gen_random_uuid()"`
    Email               string    `bun:"email,notnull,unique"`
    Username            string    `bun:"username,notnull"`
    PasswordHash        string    `bun:"password_hash,notnull"`
    Role                string    `bun:"role,notnull,default:'analyst'"`
    OrgUUID             string    `bun:"org_uuid,notnull"`
    Status              string    `bun:"status,notnull,default:'active'"`
    MustChangePassword  bool      `bun:"must_change_password,notnull,default:false"`
    LastLoginAt         time.Time `bun:"last_login_at,nullzero"`
    CreatedAt           time.Time `bun:"created_at,notnull,default:current_timestamp"`
    UpdatedAt           time.Time `bun:"updated_at,notnull,default:current_timestamp"`
}

// APIKey represents a programmatic access key for CI/CD integration
type APIKey struct {
    bun.BaseModel  `bun:"table:api_keys,alias:ak"`
    ID             int64     `bun:"id,pk,autoincrement"`
    UUID           string    `bun:"uuid,notnull,unique,default:gen_random_uuid()"`
    Name           string    `bun:"name,notnull"`
    KeyHash        string    `bun:"key_hash,notnull"`
    KeyPrefix      string    `bun:"key_prefix,notnull"`
    OrgUUID        string    `bun:"org_uuid,notnull"`
    CreatedByUUID  string    `bun:"created_by_uuid,notnull"`
    Permission     string    `bun:"permission,notnull,default:'read'"`
    ExpiresAt      time.Time `bun:"expires_at,nullzero"`
    LastUsedAt     time.Time `bun:"last_used_at,nullzero"`
    IsRevoked      bool      `bun:"is_revoked,notnull,default:false"`
    CreatedAt      time.Time `bun:"created_at,notnull,default:current_timestamp"`
}

// AuditLog records every state-changing action
type AuditLog struct {
    bun.BaseModel  `bun:"table:audit_logs,alias:al"`
    ID             int64     `bun:"id,pk,autoincrement"`
    UserUUID       string    `bun:"user_uuid,notnull"`
    UserEmail      string    `bun:"user_email,notnull"`
    UserRole       string    `bun:"user_role,notnull"`
    Action         string    `bun:"action,notnull"`
    ResourceType   string    `bun:"resource_type,notnull"`
    ResourceID     string    `bun:"resource_id"`
    Details        string    `bun:"details,type:json"`
    IPAddress      string    `bun:"ip_address"`
    Result         string    `bun:"result,notnull,default:'ok'"`
    CreatedAt      time.Time `bun:"created_at,notnull,default:current_timestamp"`
}

// PlanConfig defines the limits for a customer deployment
type PlanConfig struct {
    bun.BaseModel       `bun:"table:plan_configs,alias:pc"`
    ID                  int64  `bun:"id,pk,autoincrement"`
    OrgUUID             string `bun:"org_uuid,notnull,unique"`
    PlanName            string `bun:"plan_name,notnull,default:'starter'"`
    MaxDomains          int    `bun:"max_domains,notnull,default:5"`
    MaxSubdomains       int    `bun:"max_subdomains,notnull,default:500"`
    MaxDeepScansPerMonth int   `bun:"max_deep_scans_per_month,notnull,default:50"`
    MaxUsers            int    `bun:"max_users,notnull,default:5"`
    MaxAPIKeys          int    `bun:"max_api_keys,notnull,default:3"`
    CurrentPeriodStart  time.Time `bun:"current_period_start,notnull"`
    DeepScansUsed       int    `bun:"deep_scans_used,notnull,default:0"`
    CreatedAt           time.Time `bun:"created_at,notnull,default:current_timestamp"`
    UpdatedAt           time.Time `bun:"updated_at,notnull,default:current_timestamp"`
}

// Report represents a generated security report
type Report struct {
    bun.BaseModel  `bun:"table:reports,alias:rp"`
    ID             int64     `bun:"id,pk,autoincrement"`
    UUID           string    `bun:"uuid,notnull,unique,default:gen_random_uuid()"`
    OrgUUID        string    `bun:"org_uuid,notnull"`
    Title          string    `bun:"title,notnull"`
    ReportType     string    `bun:"report_type,notnull"`
    Format         string    `bun:"format,notnull,default:'pdf'"`
    Workspace      string    `bun:"workspace"`
    ScanUUID       string    `bun:"scan_uuid"`
    GeneratedByUUID string   `bun:"generated_by_uuid,notnull"`
    FilePath       string    `bun:"file_path,notnull"`
    SizeBytes      int64     `bun:"size_bytes"`
    CreatedAt      time.Time `bun:"created_at,notnull,default:current_timestamp"`
}
```

### Modifications to existing models

```go
// Asset: add triage fields (move from frontend localStorage to database)
TriageScope     string `bun:"triage_scope"`          // "in_scope", "out_of_scope", "needs_review"
TriagePriority  string `bun:"triage_priority"`       // "critical", "high", "medium", "low", "info"
TriageOwner     string `bun:"triage_owner"`          // user UUID assigned to this asset
TriageNotes     string `bun:"triage_notes"`          // free-text notes
TriagedAt       time.Time `bun:"triaged_at,nullzero"`
TriagedByUUID   string `bun:"triaged_by_uuid"`

// Vulnerability: add triage/status fields
TriageStatus    string `bun:"triage_status"`         // "new", "confirmed", "false_positive", "accepted_risk", "fixed"
TriageOwner     string `bun:"triage_owner"`
TriageNotes     string `bun:"triage_notes"`
TriagedAt       time.Time `bun:"triaged_at,nullzero"`
TriagedByUUID   string `bun:"triaged_by_uuid"`

// Run: add user attribution
CreatedByUUID   string `bun:"created_by_uuid"`

// Org: add plan/status fields
Status          string `bun:"status,notnull,default:'active'"`
PlanName        string `bun:"plan_name,notnull,default:'starter'"`
ContactEmail    string `bun:"contact_email"`
```

---

## 8. Product Layer

### Package structure

```
pkg/product/
    auth.go           // Login, JWT generation, password hashing (bcrypt)
    middleware.go      // RequireAuth, RequireRole, RequireMinRole, AuditMiddleware, PlanLimitMiddleware
    users.go          // User CRUD handlers
    api_keys.go       // API key CRUD, key generation, validation
    audit.go          // Audit log query handlers
    plans.go          // Plan config CRUD, usage tracking
    reports.go        // Report generation and listing
    triage.go         // Asset and vuln triage handlers
    continuum.go      // Continuum REST API client (bridge)
    models.go         // User, APIKey, AuditLog, PlanConfig, Report structs
    migrate.go        // Product layer migrations
```

### Auth flow

1. `POST /tango/api/auth/login` - email + password, returns JWT with user UUID, role, org_uuid
2. JWT stored in httpOnly cookie + Authorization header support
3. Every request: middleware extracts JWT, loads user, checks status, injects into context
4. Role checked per route group
5. API keys: `X-API-Key` header, looked up by prefix, verified by bcrypt hash, permission checked

### Password security

- bcrypt with cost 12
- Minimum 12 characters
- `must_change_password` flag for admin-created accounts
- No password in JWT claims, no password in audit logs

---

## 9. Continuum Bridge

### Current state (broken)

Tango calls `continuum scan` CLI command which no longer exists.
All deep scanning silently fails.

### New design: REST API bridge

```go
// pkg/product/continuum.go

type ContinuumClient struct {
    BaseURL    string       // http://localhost:9090
    APIKey     string       // Platform-level API key for service auth
    HTTPClient *http.Client // With timeouts and retry
}

// StartDeepScan creates a scan in Continuum for the given targets
func (c *ContinuumClient) StartDeepScan(ctx context.Context, req DeepScanRequest) (*DeepScanResponse, error)

// GetScanStatus checks the current status of a Continuum scan
func (c *ContinuumClient) GetScanStatus(ctx context.Context, scanUUID string) (*ScanStatus, error)

// GetFindings fetches findings from a completed scan
func (c *ContinuumClient) GetFindings(ctx context.Context, scanUUID string) ([]ContinuumFinding, error)
```

### Deep scan flow

1. **User triggers deep scan** on subdomain(s) via UI
2. **Tango checks plan limits** (deep scans used this month vs limit)
3. **Tango gathers context** using existing `generate_subdomain_context()`:
   - DNS records, open ports, technology stack
   - Discovered URLs from crawling/spidering
   - HTTP fingerprints, headers, response patterns
   - Initial findings from ASM phase
4. **Tango translates context to Continuum params**:
   - Target URLs (from discovered URLs in context)
   - Strategy: `deep` (full module coverage)
   - If auth profile exists for domain: pass auth headers
5. **Tango calls** `POST /api/scans/run` on Continuum
6. **Tango stores** Continuum scan_uuid on the Scan model
7. **Background goroutine polls** Continuum scan status every 10 seconds
8. **On completion**: fetch findings, adapt format, import via `db_import_continuum()`
9. **Emit SSE event** `deep_scan.completed` for frontend
10. **Increment** `deep_scans_used` on PlanConfig

### Workflow YAML updates needed

Replace all `continuum scan` CLI calls with a new function:
```yaml
# Instead of: bash command calling continuum scan
# Use: a function that calls the REST bridge
- name: deep-scan-via-api
  type: function
  function: continuum_deep_scan("{{target}}", "deep")
```

Or alternatively, use an HTTP step type to call Continuum's REST API directly:
```yaml
- name: deep-scan-via-api
  type: http
  url: "http://localhost:9090/api/scans/run"
  method: POST
  headers:
    Authorization: "Bearer {{ContinuumAPIKey}}"
  body: |
    {"targets": ["{{target}}"], "strategy": "deep"}
```

---

## 10. API Design

### New product endpoints

**Auth:**
- `POST /tango/api/auth/login` - email + password login
- `POST /tango/api/auth/logout` - invalidate session
- `GET /tango/api/auth/me` - current user profile
- `PUT /tango/api/auth/password` - change own password

**User management (admin+):**
- `GET /tango/api/users` - list users in org
- `POST /tango/api/users` - create user (admin creates analyst/viewer)
- `GET /tango/api/users/:uuid` - get user
- `PUT /tango/api/users/:uuid` - update user (role, status)
- `DELETE /tango/api/users/:uuid` - deactivate user
- `POST /tango/api/users/:uuid/reset-password` - admin resets password

**API keys (admin+):**
- `GET /tango/api/api-keys` - list keys in org
- `POST /tango/api/api-keys` - create key (returns plaintext once)
- `DELETE /tango/api/api-keys/:uuid` - revoke key

**Triage (analyst+):**
- `PUT /tango/api/assets/:id/triage` - set scope, priority, owner, notes
- `PUT /tango/api/vulns/:id/triage` - set status, owner, notes
- `GET /tango/api/assets/triage-summary` - triage progress stats

**Deep scan (analyst+):**
- `POST /tango/api/scans/:id/deep-scan` - trigger Continuum deep scan on selected subdomains
- `GET /tango/api/scans/:id/deep-scan/status` - check deep scan progress

**Reports (analyst+):**
- `GET /tango/api/reports` - list generated reports
- `POST /tango/api/reports/generate` - generate new report
- `GET /tango/api/reports/:uuid/download` - download report file

**Audit (admin+):**
- `GET /tango/api/audit` - query audit log (filterable by user, action, date range)

**Plan/usage:**
- `GET /tango/api/plan` - current plan and usage stats
- `PUT /tango/api/plan` - update plan limits (super_admin only)

### Modifications to existing endpoints

All existing engine endpoints get wrapped with product middleware:
- `RequireAuth()` on all routes (replaces single-superadmin check)
- `RequireRole()` per route group based on permission matrix
- `AuditMiddleware()` on all mutating (POST/PUT/DELETE) routes
- `PlanLimitMiddleware()` on domain creation, deep scan triggers

---

## 11. Report Generation

### Report types

| Type | Content | Audience |
|------|---------|----------|
| **Executive Summary** | High-level risk posture, critical findings count, trend charts, recommendations | Viewer role, management |
| **Technical Report** | Full findings with PoC, HTTP evidence, remediation steps, CVSS scores | Analyst role, security team |
| **Compliance Report** | Findings mapped to frameworks (OWASP Top 10, CWE), pass/fail status | Admin role, auditors |
| **Asset Inventory** | Complete asset list with technology stack, risk scores, triage status | Admin role |

### Generation pipeline

1. Query findings, assets, scan history for the requested scope
2. Apply report template (Go `html/template`)
3. Render HTML report
4. Convert to PDF via headless Chromium (`chromedp` library, no external dependency)
5. Store PDF at `{workspace}/reports/{uuid}.pdf`
6. Create Report record in database
7. Return download URL

### Template structure

```
pkg/product/reports/
    templates/
        executive.html
        technical.html
        compliance.html
        inventory.html
    generator.go        // Template rendering, PDF conversion
    charts.go           // SVG chart generation for reports
```

---

## 12. Billing and Plan Limits

### Plan tiers (for per-customer deployment)

| Feature | Starter | Growth | Enterprise |
|---------|---------|--------|------------|
| Domains | 3 | 15 | Unlimited |
| Subdomains | 200 | 2,000 | Unlimited |
| Deep scans/month | 20 | 200 | Unlimited |
| Users | 3 | 10 | Unlimited |
| API keys | 2 | 10 | Unlimited |
| Reports | Basic | All types | All types + custom |
| Scan profiles | quick, full | All | All |

### Enforcement

Plan limits stored in `PlanConfig` table. Checked by `PlanLimitMiddleware`:
- Before domain creation: check `max_domains`
- Before deep scan trigger: check `deep_scans_used < max_deep_scans_per_month`
- Before user creation: check `max_users`
- Before API key creation: check `max_api_keys`

Monthly reset: `deep_scans_used` resets when `current_period_start + 30 days` passes.

### Billing management (Phase 1)

For per-customer deployment, billing is manual:
- PlanConfig set during provisioning
- Usage stats visible in dashboard (`GET /tango/api/plan`)
- Super admin can adjust limits anytime
- Invoice generated externally (Stripe integration in Phase 2)

---

## 13. Audit Logging

### What gets logged

Every state-changing API request:
- User management (create, update, deactivate, password reset)
- Scan actions (start, pause, resume, cancel, deep scan trigger)
- Triage changes (scope, priority, status, owner assignment)
- Domain management (add, remove)
- API key management (create, revoke)
- Settings changes
- Report generation
- Login/logout

### Implementation

`AuditMiddleware` in `pkg/product/middleware.go`:
1. Runs AFTER the handler (knows the result)
2. Captures: user UUID/email/role, action (method + path), resource type/ID, IP, result
3. Async insert (buffered channel, background writer) to avoid slowing requests
4. Retention: keep all logs (query by date range for display)

### Query

`GET /tango/api/audit?user=:uuid&action=:action&from=:date&to=:date&limit=50`
- Admin sees their org's audit log
- Super admin sees everything

---

## 14. Frontend Changes

### Priority changes

1. **Auth flow**: Replace single-superadmin login with email/password, store JWT in httpOnly cookie
2. **Role-based UI**: Hide/disable controls based on user role
3. **Triage persistence**: Replace localStorage annotations with API calls to `PUT /tango/api/assets/:id/triage`
4. **SSE for scan progress**: Replace 3-second polling with EventSource on `GET /runs/:id/stream`
5. **Deep scan trigger**: UI button that calls `POST /tango/api/scans/:id/deep-scan`
6. **Reports page**: List + generate + download via product API
7. **User management page**: Admin can add/remove team members
8. **Viewer dashboard**: Rich, premium, easy-to-understand dashboard for executives
9. **Profile selection**: Scan creation UI exposes profile picker (default: full)
10. **Plan usage display**: Show current usage vs limits

### Viewer dashboard design principles

The Viewer dashboard must be:
- **Premium and polished**: this is what executives show to their board
- **Self-explanatory**: no security jargon, clear risk indicators
- **At-a-glance**: key metrics visible without scrolling
- **Actionable**: "what needs attention" not "here's raw data"

Key widgets:
- Overall risk score (large, color-coded gauge)
- Critical/high findings count with trend arrow
- Attack surface size (domains, subdomains, IPs, URLs)
- Recent scan activity timeline
- Top 5 riskiest assets
- Finding status breakdown (new, confirmed, fixed, accepted risk)
- Remediation progress (% addressed)

---

## 15. Build Phases

### Phase 1: Foundation (blocks first customer)

**Estimated: 2-3 weeks of focused work**

| # | Task | Dependencies | Files |
|---|------|-------------|-------|
| 1.1 | User model + migrations | None | `pkg/product/models.go`, `pkg/product/migrate.go` |
| 1.2 | Auth (login, JWT, password hashing) | 1.1 | `pkg/product/auth.go` |
| 1.3 | Role-based middleware | 1.2 | `pkg/product/middleware.go` |
| 1.4 | Wire product middleware into server | 1.3 | `pkg/server/server.go` |
| 1.5 | User management handlers | 1.3 | `pkg/product/users.go` |
| 1.6 | Asset triage fields + API | 1.3 | `internal/database/models.go`, `pkg/product/triage.go` |
| 1.7 | Vulnerability triage fields + API | 1.3 | `internal/database/models.go`, `pkg/product/triage.go` |
| 1.8 | Audit logging middleware | 1.3 | `pkg/product/audit.go` |
| 1.9 | PlanConfig model + enforcement middleware | 1.1 | `pkg/product/plans.go` |
| 1.10 | API key management | 1.3 | `pkg/product/api_keys.go` |

### Phase 2: Continuum Bridge (blocks deep scanning)

**Estimated: 1-2 weeks**

| # | Task | Dependencies | Files |
|---|------|-------------|-------|
| 2.1 | ContinuumClient REST bridge | Phase 1 | `pkg/product/continuum.go` |
| 2.2 | Deep scan trigger endpoint | 2.1 | `pkg/product/continuum.go` |
| 2.3 | Background scan status poller | 2.1 | `pkg/product/continuum.go` |
| 2.4 | Findings import adapter (REST JSON to db_import format) | 2.1 | `internal/functions/` |
| 2.5 | Update workflow YAMLs (replace CLI calls) | 2.1 | `platform/tango-workflow/` |
| 2.6 | SSE events for deep scan progress | 2.3 | `pkg/server/handlers/pubsub.go` |

### Phase 3: Reports and Polish (blocks customer satisfaction)

**Estimated: 1-2 weeks**

| # | Task | Dependencies | Files |
|---|------|-------------|-------|
| 3.1 | Report generation engine | Phase 1 | `pkg/product/reports/` |
| 3.2 | Executive summary template | 3.1 | `pkg/product/reports/templates/` |
| 3.3 | Technical report template | 3.1 | `pkg/product/reports/templates/` |
| 3.4 | Report API (list, generate, download) | 3.1 | `pkg/product/reports.go` |
| 3.5 | Frontend: auth flow rewrite | Phase 1 | `Frontend/` |
| 3.6 | Frontend: triage persistence | 1.6, 1.7 | `Frontend/` |
| 3.7 | Frontend: SSE replace polling | Phase 1 | `Frontend/` |
| 3.8 | Frontend: deep scan trigger | Phase 2 | `Frontend/` |
| 3.9 | Frontend: reports page | 3.4 | `Frontend/` |
| 3.10 | Frontend: viewer dashboard | Phase 1 | `Frontend/` |

### Phase 4: Deployment Package

**Estimated: 3-5 days**

| # | Task | Dependencies | Files |
|---|------|-------------|-------|
| 4.1 | Docker Compose (tango + continuum + postgres + nginx) | Phase 1-3 | `deploy/` |
| 4.2 | Init script (DB creation, migrations, admin account) | 4.1 | `deploy/init.sh` |
| 4.3 | TLS setup with certbot | 4.1 | `deploy/nginx/` |
| 4.4 | Health check endpoint | Phase 1 | `pkg/server/` |
| 4.5 | Backup/restore scripts | 4.1 | `deploy/backup.sh` |

---

## Appendix: Key Architecture Decisions Record

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Primary backend | Tango | Already serves frontend, has CTEM orchestration |
| Product layer location | `pkg/product/` in Tango binary | One binary, clean separation, toggle-able |
| Continuum role | Internal scanning service | Customers never interact directly |
| Database | PostgreSQL (production) | Already supported, production-grade, needed for multi-user |
| Auth | bcrypt + JWT (adapting Continuum patterns) | Proven, no external dependency |
| Deployment model | Per-customer (Phase 1) | Simpler security, appropriate for 10-15 customers |
| Roles | 4 (super_admin, admin, analyst, viewer) | Covers all stakeholder types |
| Report format | HTML template to PDF via chromedp | No external service dependency |
| Continuum bridge | REST API (not CLI) | CLI commands no longer exist |
| Plan enforcement | Middleware + PlanConfig table | Simple, effective, adjustable per customer |
| Audit logging | Async buffered writes | No request latency impact |
| Frontend updates | Incremental on existing React app | Not a rewrite, targeted changes |
