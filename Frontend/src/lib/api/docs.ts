import { http } from "./http"
import { API_PREFIX } from "@/lib/api/prefix"

// The /docs page: a pitch deck plus technical documentation, published by
// admins inside a visibility window. See pkg/server/handlers/docs.go.

export type DocsGroup = "pitch" | "technical"
export type FeatureStatus = "live" | "beta" | "upcoming" | "planned"
export type DocsClosedReason = "disabled" | "scheduled" | "ended"

export interface DocsFeature {
  name: string
  description: string
  status: FeatureStatus
}

export interface DocsSection {
  id: string
  group: DocsGroup
  /** A key of SECTION_KINDS; unknown kinds render their body only. */
  kind: string
  title: string
  body: string
  hidden?: boolean
  features?: DocsFeature[]
  data?: unknown
}

export interface DocsTeamMember {
  id: string
  name: string
  role: string
  email: string
  photo?: string
}

export interface DocsContent {
  product: {
    name: string
    tagline: string
    summary: string
    cta_label?: string
    cta_url?: string
  }
  team: { name: string; members: DocsTeamMember[] }
  sections: DocsSection[]
}

export interface DocsWindow {
  start_at: string | null
  end_at: string | null
}

export interface DocsLiveStats {
  workflows: { total: number; flows: number; modules: number }
  runs: { total: number; completed: number; running: number; failed: number; pending: number }
  workspaces: number
  assets: { total: number; subdomains: number; http: number }
  vulnerabilities: {
    total: number
    security_total: number
    critical: number
    high: number
    medium: number
    low: number
    info: number
  }
  schedules: { total: number; enabled: number }
  orgs: number
  users: number
  users_by_role: Record<string, number>
  events_24h: number
}

export interface DocsLive {
  generated_at: string
  engine_version: string
  step_types: string[]
  runners: string[]
  api_total: number
  /** Admin previews only: the public page gets the total, never the route list. */
  api_groups?: { name: string; routes: { method: string; path: string }[] }[]
  stats?: DocsLiveStats
}

export interface DocsChangelogEntry {
  version: number
  note: string
  created_at: string
}

export interface DocsPayload {
  available: boolean
  preview?: boolean
  reason?: DocsClosedReason
  server_time: string
  window: DocsWindow
  document?: { content: DocsContent; version: number; published_at: string | null }
  changelog?: DocsChangelogEntry[]
  live?: DocsLive | null
}

export interface DocsSettings {
  enabled: boolean
  start_at: string | null
  end_at: string | null
  show_live_stats: boolean
  updated_by_email: string
  updated_at: string
}

export interface DocsRevision {
  id: number
  version: number
  status: "draft" | "published"
  note: string
  author_email: string
  created_at: string
}

export interface DocsAdminState {
  settings: DocsSettings
  available: boolean
  reason: DocsClosedReason | ""
  server_time: string
  content: DocsContent
  has_draft: boolean
  draft: DocsRevision | null
  published: DocsRevision | null
  is_default: boolean
}

/** Thrown when the page is closed; carries the 403 body so the UI can say why. */
export class DocsClosedError extends Error {
  payload: DocsPayload
  constructor(payload: DocsPayload) {
    super(`docs closed: ${payload.reason}`)
    this.payload = payload
  }
}

// The public endpoints answer 403 with a JSON body when closed. Bypass the
// shared interceptor's error flattening by accepting every status here.
async function getPublic<T>(path: string): Promise<T> {
  const res = await http.get(`${API_PREFIX}${path}`, { validateStatus: () => true })
  if (res.status === 403) throw new DocsClosedError(res.data as DocsPayload)
  if (res.status !== 200) {
    const msg = (res.data as { message?: string; error?: string })?.message ?? `Request failed (${res.status})`
    throw new Error(msg)
  }
  return res.data as T
}

export function getPublicDocs(): Promise<DocsPayload> {
  return getPublic<DocsPayload>("/docs")
}

export function getPublicDocsLive(): Promise<DocsLive> {
  return getPublic<DocsLive>("/docs/live")
}

export async function previewDocs(source: "draft" | "published" = "draft"): Promise<DocsPayload> {
  const res = await http.get(`${API_PREFIX}/docs/admin/preview`, { params: { source } })
  return res.data as DocsPayload
}

export async function getDocsAdmin(): Promise<DocsAdminState> {
  const res = await http.get(`${API_PREFIX}/docs/admin`)
  return res.data as DocsAdminState
}

export async function updateDocsSettings(
  data: Pick<DocsSettings, "enabled" | "start_at" | "end_at" | "show_live_stats">,
): Promise<{ settings: DocsSettings; available: boolean; reason: DocsClosedReason | "" }> {
  const res = await http.put(`${API_PREFIX}/docs/admin/settings`, data)
  return res.data as { settings: DocsSettings; available: boolean; reason: DocsClosedReason | "" }
}

export async function saveDocsDraft(content: DocsContent): Promise<DocsRevision> {
  const res = await http.put(`${API_PREFIX}/docs/admin/draft`, { content })
  return (res.data as { draft: DocsRevision }).draft
}

export async function publishDocs(content: DocsContent, note: string): Promise<DocsRevision> {
  const res = await http.post(`${API_PREFIX}/docs/admin/publish`, { content, note })
  return (res.data as { revision: DocsRevision }).revision
}

export async function listDocsRevisions(): Promise<DocsRevision[]> {
  const res = await http.get(`${API_PREFIX}/docs/admin/revisions`)
  return (res.data as { revisions: DocsRevision[] }).revisions ?? []
}

export async function restoreDocsRevision(version: number): Promise<DocsContent> {
  const res = await http.post(`${API_PREFIX}/docs/admin/revisions/${version}/restore`)
  return (res.data as { content: DocsContent }).content
}
