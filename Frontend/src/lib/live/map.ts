// Maps raw engine records onto the Surface data model.
//
// The engine stores one asset row per observation (a subdomain, a probed URL,
// a crawled path...), while Surface shows one asset per hostname, so rows are
// grouped by host. Values the engine does not record (risk score, SLA dates,
// evidence state) are derived here, and local annotations (lib/live/annotations)
// are applied last so a user's triage decisions win.

import type {
  Asset,
  AuthMethod,
  AuthProfile,
  ContentPath,
  DnsRecord,
  Endpoint,
  EvidenceState,
  Finding,
  Parameter,
  Priority,
  Scan,
  ScanMode,
  ScanStatus,
  Severity,
  SurfaceData,
  WorkflowState,
} from "@/lib/types"
import type { Annotations } from "./annotations"
import { FLOWS, type EngineAsset, type EngineAuthProfile, type EngineRun, type EngineScan, type EngineVuln } from "./engine"

export interface EngineSnapshot {
  organization: string
  assets: EngineAsset[]
  vulns: EngineVuln[]
  scans: EngineScan[]
  runs: EngineRun[]
  profiles: EngineAuthProfile[]
}

const IP_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/
/** A DNS name: two or more labels, none starting or ending with a hyphen. */
const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const CRAWL_SOURCES = /katana|crawl|spider|gospider|hakrawler|wayback|gau|archive/i
const CONTENT_SOURCES = /ffuf|ferox|dirsearch|gobuster|fuzz|content|dirb/i
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "gov", "ac", "edu", "ltd", "plc"])

/** Hostname of a URL, `host:port` or bare host, lower-cased without port. */
export function hostOf(value: string | undefined): string {
  const v = (value ?? "").trim().toLowerCase()
  if (!v) return ""
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//.test(v)) return new URL(v).hostname
  } catch {
    // Fall through to the plain parse.
  }
  return v.replace(/^\*\./, "").split("/")[0].replace(/:\d+$/, "")
}

/** Best-effort registrable domain: `api.eu.acme.co.uk` → `acme.co.uk`. */
export function guessRoot(host: string): string {
  if (IP_RE.test(host)) return host
  const parts = host.split(".")
  if (parts.length <= 2) return host
  const sld = parts[parts.length - 2]
  const keep = parts[parts.length - 1].length === 2 && SECOND_LEVEL.has(sld) ? 3 : 2
  return parts.slice(-keep).join(".")
}

function rootFor(host: string, roots: string[], fallback?: string): string {
  // Longest configured root wins, so `eu.acme.com` beats `acme.com` when both are scanned.
  const match = roots.filter((r) => host === r || host.endsWith("." + r)).sort((a, b) => b.length - a.length)[0]
  return match ?? fallback ?? guessRoot(host)
}

const day = (iso: string | undefined) => (iso ? iso.slice(0, 10) : "")

export function shortDateTime(iso: string | undefined): string {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "—"
  return d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })
}

function addDays(isoDay: string, days: number): string {
  const d = new Date(isoDay + "T00:00:00Z")
  if (Number.isNaN(d.getTime())) return ""
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function parsePort(v: string): number | null {
  const m = String(v).match(/(\d{1,5})(?:\/\w+)?$/)
  const n = m ? Number(m[1]) : NaN
  return n > 0 && n < 65536 ? n : null
}

function parseDns(v: string): DnsRecord {
  const [first, ...rest] = v.trim().split(/\s+/)
  if ((first === "A" || first === "CNAME") && rest.length) return { type: first, value: rest.join(" "), ttl: 0 }
  return { type: IP_RE.test(v.trim()) ? "A" : "CNAME", value: v.trim(), ttl: 0 }
}

function pathOf(a: EngineAsset): { path: string; query: string } {
  if (a.url) {
    try {
      const u = new URL(a.url)
      return { path: u.pathname || "/", query: u.search }
    } catch {
      // Not a full URL; use the stored path below.
    }
  }
  const raw = a.path || "/"
  const i = raw.indexOf("?")
  return i < 0 ? { path: raw, query: "" } : { path: raw.slice(0, i), query: raw.slice(i) }
}

function priorityFromScore(score: number): Priority {
  return score >= 75 ? "Critical" : score >= 50 ? "High" : score >= 25 ? "Medium" : "Low"
}

function severityOf(s: string): Severity {
  const v = s.toLowerCase()
  return v === "critical" ? "Critical" : v === "high" ? "High" : v === "medium" ? "Medium" : "Low"
}

function validationOf(confidence: string): EvidenceState {
  const v = confidence.toLowerCase()
  if (["certain", "confirmed", "verified", "high"].includes(v)) return "Validated"
  if (["firm", "medium"].includes(v)) return "Evidence-supported"
  if (["tentative", "low", "potential"].includes(v)) return "Hypothesised"
  return "Detected"
}

const SEVERITY_BASE: Record<Severity, number> = { Critical: 90, High: 72, Medium: 48, Low: 20 }
const VALIDATION_ADJ: Record<EvidenceState, number> = {
  Validated: 8,
  Observed: 4,
  "Evidence-supported": 3,
  Detected: 0,
  Hypothesised: -8,
}
/** Days to resolve by severity, used for a target date until someone sets one. */
const SLA_DAYS: Record<Severity, number> = { Critical: 7, High: 14, Medium: 30, Low: 60 }

function sourceOf(tags: string[] | undefined): "Continuum" | "Tango" {
  return tags?.some((t) => t.toLowerCase().includes("continuum")) ? "Continuum" : "Tango"
}
const SEVERITY_RANK: Record<Severity, number> = { Critical: 3, High: 2, Medium: 1, Low: 0 }

function emptyAsset(host: string, root: string): Asset {
  return {
    id: host,
    host,
    root,
    scope: "In scope",
    priority: "Low",
    classify: "Known asset",
    reach: "No HTTP response",
    ip: "—",
    provider: "—",
    technologies: [],
    discovered: "",
    lastSeen: "",
    ports: [],
    dns: [],
    endpoints: [],
    params: [],
    content: [],
    owner: "Unassigned",
    deepDone: false,
  }
}

// ---------------------------------------------------------------------------
// Scans
// ---------------------------------------------------------------------------

function modeOfScan(s: EngineScan): ScanMode {
  if (s.settings?.kind === "deep_scan") return "Deep scan"
  return s.mode === "guided" ? "Guided" : "Autopilot"
}

function modeOfFlow(flow: string): ScanMode | null {
  if (flow === FLOWS.deep) return "Deep scan"
  if (flow === FLOWS.discovery || flow === FLOWS.easm) return "Guided"
  if (flow === FLOWS.autopilot) return "Autopilot"
  return null
}

const ACTIVE_RUN = new Set(["pending", "queued", "running", "paused", "awaiting_input"])

/** Folds a scan's runs into one status. The engine never marks scan records complete itself. */
export function scanStatus(scan: EngineScan, runs: EngineRun[]): ScanStatus {
  const latest = runs[runs.length - 1]
  if (runs.some((r) => r.status === "running" || r.status === "paused" || r.status === "awaiting_input")) return "Running"
  if (runs.some((r) => ACTIVE_RUN.has(r.status))) return "Queued"
  if (!latest) {
    const stored: Record<string, ScanStatus> = { running: "Running", cancelled: "Cancelled", failed: "Failed", completed: "Completed" }
    return stored[scan.status] ?? "Queued"
  }
  if (latest.status === "failed") return "Failed"
  if (latest.status === "cancelled") return "Cancelled"
  const guidedAwaitingScope =
    scan.mode === "guided" && modeOfScan(scan) !== "Deep scan" && !scan.easm_run_uuid && !scan.scoped_subdomains?.length
  return guidedAwaitingScope ? "Awaiting scope review" : "Completed"
}

function runsOf(scan: EngineScan, runs: EngineRun[]): EngineRun[] {
  const linked = new Set([scan.discovery_run_uuid, scan.easm_run_uuid, scan.deep_scan_run_uuid].filter(Boolean))
  return runs
    .filter((r) => r.scan_uuid === scan.scan_uuid || linked.has(r.run_uuid))
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
}

// ---------------------------------------------------------------------------
// Auth profiles
// ---------------------------------------------------------------------------

const METHOD_BY_TYPE: Record<string, AuthMethod> = {
  cookie: "Session cookies",
  bearer: "Bearer token",
  basic: "HTTP Basic",
  oauth: "OAuth 2.0",
  custom_headers: "Custom headers",
}

/** Engine `auth_type` for each method the engine can store. Web login has no engine equivalent. */
export const AUTH_TYPE_BY_METHOD: Partial<Record<AuthMethod, string>> = {
  "Session cookies": "cookie",
  "Bearer token": "bearer",
  "HTTP Basic": "basic",
  "OAuth 2.0": "oauth",
  "Custom headers": "custom_headers",
  "API key": "custom_headers",
}

/** Role, endpoint and the UI method ride along in engine tags, which the engine stores as-is. */
const TAG = { role: "role:", endpoint: "endpoint:", method: "method:" }

export function profileTags(role: string, endpoint: string, method: AuthMethod, keep: string[] = []): string[] {
  const own = keep.filter((t) => !Object.values(TAG).some((p) => t.startsWith(p)))
  return [...own, TAG.role + role, TAG.endpoint + endpoint, TAG.method + method]
}

const tagValue = (tags: string[] | undefined, prefix: string) => tags?.find((t) => t.startsWith(prefix))?.slice(prefix.length)

function mapProfile(p: EngineAuthProfile, notes: Annotations): AuthProfile {
  const note = notes.profiles[String(p.id)]
  const tagged = tagValue(p.tags, TAG.method) as AuthMethod | undefined
  return {
    id: String(p.id),
    name: p.name,
    method: tagged ?? METHOD_BY_TYPE[p.auth_type] ?? "Custom headers",
    scope: p.target_domains?.join(", ") ?? "",
    role: tagValue(p.tags, TAG.role) ?? "—",
    endpoint: tagValue(p.tags, TAG.endpoint) ?? "",
    status: !p.is_enabled ? "Expired" : (note?.status ?? "Inconclusive"),
    lastTest: note?.lastTest ?? "Not tested",
    autoUse: p.auto_approved,
  }
}

// ---------------------------------------------------------------------------
// Snapshot → SurfaceData
// ---------------------------------------------------------------------------

export function toSurfaceData(snap: EngineSnapshot, notes: Annotations, now = new Date()): SurfaceData {
  const roots = new Set<string>()
  for (const s of snap.scans) if (modeOfScan(s) !== "Deep scan") roots.add(hostOf(s.target))
  for (const r of snap.runs) if (r.workflow_name === FLOWS.autopilot || r.workflow_name === FLOWS.discovery) roots.add(hostOf(r.target))
  roots.delete("")
  const rootList = [...roots]

  // Workspace → the root domain it was scanned for, so hosts outside that
  // domain's DNS tree (CDN edge IPs, say) still file under the domain that found them.
  const scanRoot = new Map<string, string>()
  const wsRoot = new Map<string, string>()
  for (const s of snap.scans) {
    const root = hostOf(s.target)
    if (!root || modeOfScan(s) === "Deep scan") continue
    scanRoot.set(s.scan_uuid, root)
    if (s.workspace) wsRoot.set(s.workspace, root)
  }
  for (const r of snap.runs) {
    if (!r.workspace || wsRoot.has(r.workspace)) continue
    const root = r.scan_uuid
      ? scanRoot.get(r.scan_uuid)
      : r.workflow_name === FLOWS.autopilot || r.workflow_name === FLOWS.discovery
        ? hostOf(r.target)
        : undefined
    if (root) wsRoot.set(r.workspace, root)
  }

  // --- Assets, grouped by host -------------------------------------------
  const byHost = new Map<string, EngineAsset[]>()
  for (const a of snap.assets) {
    // Cloud rows are storage buckets, not hosts of the target.
    if (a.asset_type === "cloud") continue
    const host = hostOf(a.asset_value || a.url || a.input)
    // A module bug can emit fragments like `www-`; never list one as a host.
    if (!host || !(HOST_RE.test(host) || IP_RE.test(host))) continue
    const list = byHost.get(host)
    if (list) list.push(a)
    else byHost.set(host, [a])
  }

  const scoped = new Set<string>()
  const excluded = new Set<string>()
  const deepTargets = new Set<string>()
  for (const s of snap.scans) {
    s.scoped_subdomains?.forEach((h) => scoped.add(hostOf(h)))
    s.excluded_subdomains?.forEach((h) => excluded.add(hostOf(h)))
    s.deep_scan_targets?.forEach((h) => deepTargets.add(hostOf(h)))
  }
  const weekAgo = new Date(now.getTime() - 7 * 86400_000).toISOString()

  const assets = new Map<string, Asset>()
  for (const [host, rows] of byHost) {
    // Sort rows newest-first so single-value fields (IP, workspace) pick up the freshest data.
    rows.sort((a, b) => (b.last_seen_at || b.updated_at).localeCompare(a.last_seen_at || a.updated_at))
    const asset = emptyAsset(host, rootFor(host, rootList, rows.map((r) => wsRoot.get(r.workspace)).find(Boolean)))
    const tech = new Set<string>()
    const ports = new Set<number>()
    const dns = new Map<string, DnsRecord>()
    const endpoints = new Map<string, Endpoint>()
    const params = new Map<string, Parameter>()
    const content = new Map<string, ContentPath>()
    const providers = new Set<string>()
    let score = 0
    let first = ""
    let last = ""

    for (const r of rows) {
      if (r.host_ip && asset.ip === "—") asset.ip = r.host_ip
      r.tech?.forEach((t) => t && tech.add(t))
      r.open_ports?.forEach((p) => {
        const n = parsePort(p)
        if (n) ports.add(n)
      })
      r.dns_records?.forEach((d) => d && dns.set(d, parseDns(d)))
      if (r.is_waf) providers.add("WAF")
      if (r.is_cdn) providers.add("CDN")
      if (r.is_cloud) providers.add("Cloud")
      score = Math.max(score, r.attack_surface_score ?? 0)
      if (!first || r.created_at < first) first = r.created_at
      const seen = r.last_seen_at || r.updated_at
      if (seen && seen > last) last = seen
      if (!asset.workspace) asset.workspace = r.workspace || undefined

      if ((r.status_code ?? 0) > 0) {
        asset.reach = "HTTP reachable"
        if (r.scheme === "https") ports.add(443)
        else if (r.scheme === "http") ports.add(80)
        const { path, query } = pathOf(r)
        const source = r.source ?? ""
        if (CONTENT_SOURCES.test(source)) {
          content.set(path, {
            path,
            status: r.status_code ?? 0,
            type: path.endsWith("/") ? "Directory" : "File",
            source: "Content discovery",
          })
        } else {
          const method = r.method?.toUpperCase() === "POST" ? "POST" : "GET"
          endpoints.set(`${method} ${path}`, {
            path,
            method,
            status: r.status_code ?? 0,
            type: r.content_type || "—",
            source: CRAWL_SOURCES.test(source) ? "Crawl" : "HTTP probe",
          })
          if (CRAWL_SOURCES.test(source) && path !== "/") {
            content.set(path, { path, status: r.status_code ?? 0, type: path.endsWith("/") ? "Directory" : "File", source: "Crawler" })
          }
        }
        for (const name of new URLSearchParams(query).keys()) {
          params.set(`${name} ${path}`, { name, location: "Query", endpoint: path, source: "Crawling" })
        }
      }
    }

    asset.technologies = [...tech]
    asset.ports = [...ports].sort((a, b) => a - b)
    asset.dns = [...dns.values()]
    asset.endpoints = [...endpoints.values()]
    asset.params = [...params.values()]
    asset.content = [...content.values()]
    asset.provider = providers.size ? [...providers].join(" · ") : "—"
    asset.discovered = day(first)
    asset.lastSeen = day(last)
    const types = new Set(rows.map((r) => r.asset_type).filter(Boolean))
    asset.classify = types.size
      ? [...types].join(", ")
      : first >= weekAgo
        ? "Newly discovered"
        : "Known asset"
    asset.scope = excluded.has(host) ? "Out of scope" : "In scope"
    if (score > 0) asset.priority = priorityFromScore(score)
    asset.deepDone = deepTargets.has(host)

    // Workspace fallback: resolve from the scan's root domain mapping.
    if (!asset.workspace) {
      for (const [ws, root] of wsRoot) {
        if (host === root || host.endsWith("." + root)) {
          asset.workspace = ws
          break
        }
      }
    }

    // Server-side triage overrides computed values.
    const triaged = rows.filter((r) => r.triaged_at).sort((a, b) => (b.triaged_at ?? "").localeCompare(a.triaged_at ?? ""))[0]
    if (triaged) {
      if (triaged.triage_scope) asset.scope = triaged.triage_scope as Asset["scope"]
      if (triaged.triage_priority) asset.priority = triaged.triage_priority as Asset["priority"]
      if (triaged.triage_owner) asset.owner = triaged.triage_owner
    }

    assets.set(host, asset)
  }

  // Hosts added by hand that no scan has reported yet.
  for (const [root, hosts] of Object.entries(notes.added)) {
    for (const host of hosts) {
      if (!assets.has(host)) assets.set(host, { ...emptyAsset(host, root), classify: "User provided", scope: "Review" })
    }
  }

  // --- Findings (deduplicated, security only) --------------------------------
  const dedupMap = new Map<string, Finding>()
  for (const v of snap.vulns) {
    if (v.severity.toLowerCase() === "info") continue
    const rawHost = hostOf(v.asset_value) || wsRoot.get(v.workspace) || hostOf(v.workspace)
    const host = rawHost && (HOST_RE.test(rawHost) || IP_RE.test(rawHost)) ? rawHost : ""
    if (host && !assets.has(host)) assets.set(host, emptyAsset(host, rootFor(host, rootList, wsRoot.get(v.workspace))))
    const severity = severityOf(v.severity)
    const validation = validationOf(v.confidence)
    const firstSeen = day(v.created_at)
    const id = `V-${v.id}-${v.workspace}`
    const note = notes.findings[id]
    const title = v.vuln_title || v.vuln_info || "Untitled finding"
    const dedupKey = `${title}::${severity}::${host}`
    const existing = dedupMap.get(dedupKey)
    if (existing && existing.firstSeen <= firstSeen) continue
    dedupMap.set(dedupKey, {
      id,
      assetId: host,
      title,
      severity,
      source: sourceOf(v.tags),
      validation,
      category: v.tags?.[0] || v.asset_type || "Vulnerability",
      score: Math.max(1, Math.min(99, SEVERITY_BASE[severity] + VALIDATION_ADJ[validation])),
      evidence: v.vuln_desc || v.vuln_info || "No description recorded by the scanner.",
      status: (v.triage_status as WorkflowState) || note?.status || "Open",
      firstSeen,
      owner: v.triage_owner || note?.owner || "Unassigned",
      due: v.triage_due_date || note?.due || addDays(firstSeen, SLA_DAYS[severity]),
      detail: {
        engineId: v.id,
        workspace: v.workspace,
        assetValue: v.asset_value,
        confidence: v.confidence,
        tags: v.tags ?? [],
        info: v.vuln_info,
        poc: v.vuln_poc,
        request: v.detail_http_request,
        response: v.detail_http_response,
      },
    })
  }
  const findings = [...dedupMap.values()]

  // Assets without a computed score take the severity of their worst open finding.
  const worst = new Map<string, Severity>()
  for (const f of findings) {
    if (f.status === "Resolved" || f.status === "Accepted risk") continue
    const cur = worst.get(f.assetId)
    if (!cur || SEVERITY_RANK[f.severity] > SEVERITY_RANK[cur]) worst.set(f.assetId, f.severity)
  }

  // --- Per-workspace finding counts for scan enrichment ----------------------
  const findingsByWs = new Map<string, number>()
  for (const f of findings) {
    const ws = f.detail?.workspace
    if (ws) findingsByWs.set(ws, (findingsByWs.get(ws) ?? 0) + 1)
  }

  // --- Scans -----------------------------------------------------------------
  const linkedRuns = new Set<string>()
  const startedAt = new Map<string, string>()
  const scans: Scan[] = snap.scans.map((s) => {
    startedAt.set(s.scan_uuid, s.started_at || s.created_at)
    const runs = runsOf(s, snap.runs)
    runs.forEach((r) => linkedRuns.add(r.run_uuid))
    const mode = modeOfScan(s)
    const status = scanStatus(s, runs)
    // A guided scan waiting on scope puts its discoveries up for review.
    if (status === "Awaiting scope review") {
      for (const a of assets.values()) if (a.workspace === s.workspace && a.scope === "In scope" && !scoped.has(a.host)) a.scope = "Review"
    }
    const count =
      mode === "Deep scan"
        ? (s.deep_scan_targets?.length ?? 1)
        : s.scoped_subdomains?.length || [...assets.values()].filter((a) => a.workspace === s.workspace).length
    return {
      id: s.scan_uuid,
      domain: mode === "Deep scan" ? hostOf(s.deep_scan_targets?.[0] ?? s.target) : s.target,
      mode,
      engine: "Tango",
      status,
      started: shortDateTime(s.started_at || s.created_at),
      assets: count,
      findings: s.workspace ? (findingsByWs.get(s.workspace) ?? 0) : 0,
      workspace: s.workspace,
      runUuid: runs[runs.length - 1]?.run_uuid,
    }
  })
  // CTEM runs started outside this UI (e.g. `tango run -f general` on the CLI) show up too.
  for (const r of snap.runs) {
    const mode = modeOfFlow(r.workflow_name)
    if (!mode || linkedRuns.has(r.run_uuid) || r.scan_uuid) continue
    const status: ScanStatus =
      r.status === "completed" ? "Completed" : r.status === "failed" ? "Failed" : r.status === "cancelled" ? "Cancelled" : r.status === "running" ? "Running" : "Queued"
    startedAt.set(r.run_uuid, r.started_at || r.created_at)
    scans.push({
      id: r.run_uuid,
      domain: r.target,
      mode,
      engine: "Tango",
      status,
      started: shortDateTime(r.started_at || r.created_at),
      assets: r.workspace ? [...assets.values()].filter((a) => a.workspace === r.workspace).length : 0,
      findings: r.workspace ? (findingsByWs.get(r.workspace) ?? 0) : 0,
      workspace: r.workspace,
      runUuid: r.run_uuid,
    })
  }
  scans.sort((a, b) => (startedAt.get(b.id) ?? "").localeCompare(startedAt.get(a.id) ?? ""))

  // --- Annotations win over derived values -----------------------------------
  for (const a of assets.values()) {
    if (a.priority === "Low" && worst.has(a.host)) a.priority = worst.get(a.host)!
    const note = notes.assets[a.host]
    if (note) Object.assign(a, note)
  }

  // Only domains a scan was started for are roots. Hosts merely seen during a
  // scan (subdomains, IPs, third parties) never become entries of their own.
  const domainCounts = new Map<string, number>(rootList.map((r) => [r, 0]))
  for (const a of assets.values()) if (domainCounts.has(a.root)) domainCounts.set(a.root, domainCounts.get(a.root)! + 1)

  return {
    organization: snap.organization,
    domains: [...domainCounts.entries()].sort((a, b) => b[1] - a[1]).map(([d]) => d),
    assets: [...assets.values()].sort((a, b) => (b.lastSeen || "").localeCompare(a.lastSeen || "")),
    findings,
    scans,
    profiles: snap.profiles.map((p) => mapProfile(p, notes)),
  }
}
