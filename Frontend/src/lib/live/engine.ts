// Raw Tango engine calls used by the Surface pages. Responses are returned as
// the engine sends them; lib/live/map.ts turns them into Surface types.
//
// CTEM scans are bookkeeping records on the engine: nothing server-side runs
// them. The work happens in ordinary runs of the bundled flows in FLOWS, which
// the UI starts and links to the scan record (POST /scans/:id/link-run).

import { http } from "@/lib/api/http"
import { API_PREFIX } from "@/lib/api/prefix"
import { getActiveOrgUUID } from "@/lib/api/active-org"

export interface EngineAsset {
  id: number
  workspace: string
  asset_value: string
  url?: string
  input?: string
  scheme?: string
  method?: string
  path?: string
  status_code?: number
  content_type?: string
  title?: string
  host_ip?: string
  dns_records?: string[]
  open_ports?: string[]
  asset_type?: string
  tech?: string[]
  source?: string
  is_cdn?: boolean
  is_cloud?: boolean
  is_waf?: boolean
  attack_surface_score?: number
  triage_scope?: string
  triage_priority?: string
  triage_owner?: string
  triage_notes?: string
  triaged_at?: string
  created_at: string
  updated_at: string
  last_seen_at?: string
}

export interface EngineVuln {
  id: number
  workspace: string
  vuln_info: string
  vuln_title: string
  vuln_desc: string
  vuln_poc: string
  severity: string
  confidence: string
  asset_type: string
  asset_value: string
  tags?: string[]
  detail_http_request: string
  detail_http_response: string
  triage_status?: string
  triage_priority?: string
  triage_owner?: string
  triage_notes?: string
  triage_due_date?: string
  triaged_at?: string
  created_at: string
  last_seen_at?: string
}

export interface EngineScan {
  scan_uuid: string
  target: string
  workspace: string
  mode: string
  status: string
  phase: string
  discovery_run_uuid?: string
  easm_run_uuid?: string
  deep_scan_run_uuid?: string
  scoped_subdomains?: string[]
  excluded_subdomains?: string[]
  deep_scan_targets?: string[]
  settings?: Record<string, unknown>
  started_at?: string
  created_at: string
  updated_at?: string
  completed_at?: string | null
  total_phases?: number
  completed_phases?: number
}

export interface EngineRun {
  run_uuid: string
  workflow_name: string
  target: string
  status: string
  total_steps: number
  completed_steps: number
  scan_uuid?: string
  workspace?: string
  error_message?: string
  started_at?: string
  created_at: string
}

export interface EngineAuthProfile {
  id: number
  name: string
  auth_type: string
  target_domains: string[]
  tags?: string[]
  is_enabled: boolean
  auto_approved: boolean
  created_at: string
  updated_at: string
}

export interface EngineWorkspace {
  name: string
  total_assets: number
  total_vulns: number
  vuln_critical: number
  vuln_high: number
  vuln_medium: number
  vuln_low: number
  vuln_info: number
  vuln_potential: number
  risk_score: number
  last_run?: string
}

/** The flows each Surface scan type runs. Their names match the engine's bundled workflows. */
export const FLOWS = {
  autopilot: "general",
  discovery: "domain-lite",
  // Takes a file of the subdomains approved at scope review.
  easm: "domain-list-recon",
  deep: "url",
} as const

const PAGE = 2000
/** Upper bound on rows pulled per list, so a huge inventory cannot freeze the browser. */
const MAX_ROWS = 10000

/** `?org=` for endpoints the http interceptor does not scope automatically. */
function orgParam(): Record<string, string> {
  const org = getActiveOrgUUID()
  return org ? { org } : {}
}

async function listAll<T>(path: string, params: Record<string, string> = {}): Promise<T[]> {
  const rows: T[] = []
  for (let offset = 0; offset < MAX_ROWS; offset += PAGE) {
    const res = await http.get(`${API_PREFIX}${path}`, { params: { ...params, limit: PAGE, offset } })
    const page = (res.data?.data ?? []) as T[]
    rows.push(...page)
    const total = Number(res.data?.pagination?.total ?? 0)
    if (page.length < PAGE || rows.length >= total) break
  }
  return rows
}

export const fetchAssets = (workspace?: string) =>
  listAll<EngineAsset>("/assets", workspace ? { workspace } : {})

const fetchVulns = (workspace?: string) => listAll<EngineVuln>("/vulnerabilities", workspace ? { workspace } : {})

/** Runs `fn` over `items` with at most `limit` requests in flight. */
async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

/**
 * Rows from every workspace. The engine keeps a scan database per workspace
 * (<workspaces>/<name>/scan.db) and an unfiltered list reads only the index
 * database, so scan results are fetched workspace by workspace. The index is
 * read too, for rows stored before the split.
 */
async function acrossWorkspaces<T>(
  workspaces: string[],
  fetch: (workspace?: string) => Promise<T[]>,
  key: (row: T) => string,
): Promise<T[]> {
  const pages = await mapLimited([undefined, ...workspaces], 4, (ws) => fetch(ws).catch(() => [] as T[]))
  const seen = new Set<string>()
  const rows: T[] = []
  for (const row of pages.flat()) {
    const k = key(row)
    if (seen.has(k)) continue
    seen.add(k)
    rows.push(row)
  }
  return rows
}

export const fetchAllAssets = (workspaces: string[]) =>
  acrossWorkspaces(workspaces, fetchAssets, (a) => `${a.workspace}|${a.asset_value}|${a.url ?? ""}`)

export const fetchAllVulns = (workspaces: string[]) =>
  acrossWorkspaces(workspaces, fetchVulns, (v) => `${v.workspace}|${v.vuln_info}|${v.asset_value}`)

export async function fetchWorkspaces(): Promise<EngineWorkspace[]> {
  const res = await http.get(`${API_PREFIX}/workspaces`, { params: { limit: 1000 } })
  return (res.data?.data ?? []) as EngineWorkspace[]
}

export async function fetchCtemScans(): Promise<EngineScan[]> {
  const res = await http.get(`${API_PREFIX}/scans`, { params: { limit: 200, ...orgParam() } })
  return (res.data?.data ?? []) as EngineScan[]
}

export async function fetchRuns(): Promise<EngineRun[]> {
  const res = await http.get(`${API_PREFIX}/runs`, { params: { limit: 500, offset: 0 } })
  return (res.data?.data ?? []) as EngineRun[]
}

export async function fetchRun(runUuid: string): Promise<EngineRun | null> {
  try {
    const res = await http.get(`${API_PREFIX}/runs/${encodeURIComponent(runUuid)}`)
    return (res.data?.data ?? null) as EngineRun | null
  } catch {
    return null
  }
}

export async function fetchAuthProfiles(): Promise<EngineAuthProfile[]> {
  const res = await http.get(`${API_PREFIX}/auth-profiles`, { params: orgParam() })
  return (res.data?.data ?? []) as EngineAuthProfile[]
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

export async function createCtemScan(
  target: string,
  mode: "autopilot" | "guided",
  settings?: Record<string, unknown>,
): Promise<EngineScan> {
  const org_uuid = getActiveOrgUUID() || undefined
  const res = await http.post(`${API_PREFIX}/scans`, { target, mode, org_uuid, settings })
  return res.data.data as EngineScan
}

/** Starts a flow run on one target and returns its run UUID. */
export async function startFlow(
  flow: string,
  target: string,
  params?: Record<string, string>,
  profile?: string,
): Promise<string> {
  const res = await http.post(`${API_PREFIX}/runs`, {
    flow,
    target,
    ...(profile ? { profile } : {}),
    ...(params ? { params } : {}),
  })
  const runUuid = res.data?.run_uuid ?? res.data?.data?.run_uuid
  if (!runUuid) throw new Error(res.data?.message || "The engine did not return a run ID")
  return String(runUuid)
}

/** Top assets by attack-surface score (0–100), highest first. Org-scoped. */
export async function fetchScoredAssets(limit = 10): Promise<EngineAsset[]> {
  const res = await http.get(`${API_PREFIX}/assets/scored`, { params: { ...orgParam(), limit } })
  return (res.data?.data ?? []) as EngineAsset[]
}

export async function linkRun(scanUuid: string, runUuid: string, phase: "discovery" | "easm" | "deep_scan") {
  await http.post(`${API_PREFIX}/scans/${encodeURIComponent(scanUuid)}/link-run`, { run_uuid: runUuid, phase })
}

/** Pauses a running workflow run. The engine stops dispatching new steps; in-flight steps finish. */
export async function pauseRun(runUuid: string) {
  await http.post(`${API_PREFIX}/runs/${encodeURIComponent(runUuid)}/pause`, {})
}

/** Resumes a paused run from where it stopped. */
export async function resumeRun(runUuid: string) {
  await http.post(`${API_PREFIX}/runs/${encodeURIComponent(runUuid)}/resume`, {})
}

export async function scopeScan(scanUuid: string, scoped: string[], excluded: string[]) {
  await http.post(`${API_PREFIX}/scans/${encodeURIComponent(scanUuid)}/scope`, {
    scoped_subdomains: scoped,
    excluded_subdomains: excluded,
  })
}

/** Marks a scan record cancelled, e.g. when its first run could not be started. */
export async function cancelCtemScan(scanUuid: string) {
  await http.delete(`${API_PREFIX}/scans/${encodeURIComponent(scanUuid)}`)
}

/**
 * Closes a scan whose run failed or was cancelled, keeping the phase it reached.
 * Otherwise the scan record stays open ("running" or "awaiting_input") for good.
 */
export async function endScan(scanUuid: string, status: "failed" | "cancelled") {
  const res = await http.get(`${API_PREFIX}/scans/${encodeURIComponent(scanUuid)}`)
  const scan = res.data?.data as EngineScan | undefined
  if (!scan || scan.status === "completed" || scan.status === "cancelled") return
  await http.put(`${API_PREFIX}/scans/${encodeURIComponent(scanUuid)}/phase`, { phase: scan.phase, status })
}

/** Persists scan completion to the database (phase=complete, status=completed, completed_at=now). */
export async function completeScan(scanUuid: string) {
  await http.put(`${API_PREFIX}/scans/${encodeURIComponent(scanUuid)}/phase`, { phase: "complete" })
}

export async function triageScan(scanUuid: string, targets: string[], authProfileId?: number) {
  await http.post(`${API_PREFIX}/scans/${encodeURIComponent(scanUuid)}/triage`, {
    deep_scan_targets: targets,
    ...(authProfileId ? { auth_profile_id: authProfileId } : {}),
  })
}

/**
 * Uploads a host list to the engine and returns its server-side path. The
 * file-input flows (domain-list-recon) take that path as their
 * target. It must go as `target`, not `target_file`: the run API expands
 * `target_file` into one run per line.
 */
export async function uploadHostList(hosts: string[], name: string): Promise<string> {
  const form = new FormData()
  form.append("file", new File([hosts.join("\n") + "\n"], name, { type: "text/plain" }))
  const res = await http.post(`${API_PREFIX}/upload-file`, form, { headers: { "Content-Type": "multipart/form-data" } })
  const path = res.data?.path
  if (!path) throw new Error("The engine did not return an upload path")
  return String(path)
}

export interface AuthProfileBody {
  name: string
  auth_type: string
  credentials?: Record<string, string>
  target_domains: string[]
  tags: string[]
  auto_approved: boolean
}

export async function createAuthProfile(body: AuthProfileBody): Promise<EngineAuthProfile> {
  const org_uuid = getActiveOrgUUID() || undefined
  const res = await http.post(`${API_PREFIX}/auth-profiles`, { ...body, org_uuid })
  return res.data.data as EngineAuthProfile
}

export async function updateAuthProfile(id: number, body: Partial<AuthProfileBody>): Promise<void> {
  await http.put(`${API_PREFIX}/auth-profiles/${id}`, body)
}

export async function deleteAuthProfile(id: number): Promise<void> {
  await http.delete(`${API_PREFIX}/auth-profiles/${id}`)
}

/** The engine's test only proves the stored credentials decrypt; it does not log in. */
export async function testAuthProfile(id: number): Promise<{ valid: boolean; error?: string }> {
  const res = await http.post(`${API_PREFIX}/auth-profiles/${id}/test`)
  return { valid: !!res.data?.valid, error: res.data?.error }
}

export async function generateDeepScanContext(
  workspace: string,
  targets: string[],
  authProfileId?: number,
): Promise<{ context_path: string; asset_count: number; vuln_count: number; has_auth: boolean }> {
  const res = await http.post(`${API_PREFIX}/deep-scan/context`, {
    workspace,
    targets,
    ...(authProfileId ? { auth_profile_id: authProfileId } : {}),
  })
  return res.data as { context_path: string; asset_count: number; vuln_count: number; has_auth: boolean }
}

export async function getAuthProfileHeaders(id: number): Promise<Record<string, string>> {
  const res = await http.get(`${API_PREFIX}/auth-profiles/${id}/headers`)
  return (res.data?.headers ?? {}) as Record<string, string>
}

export async function uploadAuthHeaders(headers: Record<string, string>, name: string): Promise<string> {
  const lines = Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join("\n") + "\n"
  const form = new FormData()
  form.append("file", new File([lines], name, { type: "text/plain" }))
  const res = await http.post(`${API_PREFIX}/upload-file`, form, { headers: { "Content-Type": "multipart/form-data" } })
  const path = res.data?.path
  if (!path) throw new Error("The engine did not return an upload path")
  return String(path)
}

/** Turns an axios error into the engine's message, or a short fallback. */
export function engineError(err: unknown, fallback = "The engine rejected the request"): string {
  const e = err as { response?: { data?: { error?: unknown; message?: unknown } }; message?: string }
  const data = e?.response?.data
  const msg = typeof data?.error === "string" ? data.error : typeof data?.message === "string" ? data.message : e?.message
  return msg || fallback
}
