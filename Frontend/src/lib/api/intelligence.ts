import { http } from "./http"
import { API_PREFIX } from "./prefix"

const BASE = `${API_PREFIX}/product/intelligence`

export type AlertSeverity = "Critical" | "High" | "Medium" | "Low" | "unknown"
export type AlertItem = {
  id: string
  event_id: string | null
  state: "PUBLISHED" | "REJECTED"
  severity: AlertSeverity
  unread: boolean
  pending?: string[]
  summary: string
  published: number
}
export type AlertPage = { day?: string; counts?: Record<string, number>; items: AlertItem[]; unread: number; next: string | null }
export type AlertDetail = AlertItem & {
  affected: string[]
  remediation: string[]
  evidence: { url: string; source: string; date: string; excerpt: string; title: string }[]
  revisions: { source: string; date: string }[]
  cve_metrics?: unknown
  nvd_metrics?: unknown
  nvd_severity?: string
  version?: number
  updated?: string
}

export async function listAlerts(params: URLSearchParams, signal?: AbortSignal) {
  return (await http.get<AlertPage>(`${BASE}/alerts`, { params, signal })).data
}

export async function getAlert(id: string, signal?: AbortSignal) {
  return (await http.get<AlertDetail>(`${BASE}/alerts/${encodeURIComponent(id)}`, { signal })).data
}

export async function markAlert(item: AlertItem) {
  if (!item.event_id) return
  await http.put(`${BASE}/alerts/${encodeURIComponent(item.id)}/read`, { event_id: item.event_id })
}

export async function getEmailPreference(signal?: AbortSignal) {
  return (await http.get<{ email_on: boolean; mail_enabled: boolean }>(`${BASE}/preferences`, { signal })).data
}

export async function setEmailPreference(email_on: boolean) {
  return (await http.put<{ email_on: boolean }>(`${BASE}/preferences`, { email_on })).data
}

export async function getDigest(id: string, params: URLSearchParams, signal?: AbortSignal) {
  const path = `${BASE}/digests/${encodeURIComponent(id)}`
  return (await http.get<Pick<AlertPage, "items" | "next">>(path, { params, signal })).data
}

export function isFeatureDisabled(error: unknown) {
  if (!(error instanceof Error)) return false
  const message = error.message.toLowerCase()
  return message.startsWith("404:") && (message.includes("disabled") || message.includes("not enabled"))
}

export function isNotFound(error: unknown) {
  return error instanceof Error && error.message.startsWith("404:")
}
