// Triage decisions layered over live engine data. Kept in localStorage as
// an optimistic cache and synced to the product triage API when available.

import type { Asset, Finding } from "@/lib/types"
import { http } from "@/lib/api/http"
import { API_PREFIX } from "@/lib/api/prefix"

const KEY = "tl-surface-live-annotations-v1"

export type AssetNote = Partial<Pick<Asset, "scope" | "priority" | "owner">>
export type FindingNote = Partial<Pick<Finding, "status" | "owner" | "due">>

export interface ProfileNote {
  lastTest: string
  status: "Verified" | "Failed"
}

export interface Annotations {
  assets: Record<string, AssetNote>
  findings: Record<string, FindingNote>
  /** Hosts added by hand, by root domain. */
  added: Record<string, string[]>
  profiles: Record<string, ProfileNote>
}

const empty = (): Annotations => ({ assets: {}, findings: {}, added: {}, profiles: {} })

export function loadAnnotations(): Annotations {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "null") as Partial<Annotations> | null
    if (v && typeof v === "object") return { ...empty(), ...v }
  } catch {
    // Unavailable or corrupt storage: start clean.
  }
  return empty()
}

export function saveAnnotations(a: Annotations) {
  try {
    localStorage.setItem(KEY, JSON.stringify(a))
  } catch {
    // Private windows may refuse storage; notes then last for the session only.
  }
}

function parseFindingId(id: string): { engineId: string; workspace: string } | null {
  const m = id.match(/^V-(\d+)-(.+)$/)
  if (!m) return null
  return { engineId: m[1], workspace: m[2] }
}

function mapAssetFields(data: AssetNote): Record<string, unknown> {
  const mapped: Record<string, unknown> = {}
  if (data.scope !== undefined) mapped.triage_scope = data.scope
  if (data.priority !== undefined) mapped.triage_priority = data.priority
  if (data.owner !== undefined) mapped.triage_owner = data.owner
  return mapped
}

function mapFindingFields(data: FindingNote): Record<string, unknown> {
  const mapped: Record<string, unknown> = {}
  if (data.status !== undefined) mapped.triage_status = data.status
  if (data.owner !== undefined) mapped.triage_owner = data.owner
  if (data.due !== undefined) mapped.triage_due_date = data.due
  return mapped
}

let activeWorkspace = ""

export function setTriageWorkspace(workspace: string) {
  activeWorkspace = workspace
}

export async function triageAsset(id: string, data: AssetNote): Promise<void> {
  const a = loadAnnotations()
  a.assets[id] = { ...a.assets[id], ...data }
  saveAnnotations(a)
  if (!activeWorkspace) return
  try {
    await http.put(`${API_PREFIX}/product/assets/triage-by-value`, {
      asset_value: id,
      workspace: activeWorkspace,
      ...mapAssetFields(data),
    })
  } catch {
    // Server unavailable; localStorage has the optimistic write.
  }
}

export async function triageFinding(id: string, data: FindingNote): Promise<void> {
  const a = loadAnnotations()
  a.findings[id] = { ...a.findings[id], ...data }
  saveAnnotations(a)
  const parsed = parseFindingId(id)
  if (!parsed) return
  const mapped = mapFindingFields(data)
  if (Object.keys(mapped).length === 0) return
  try {
    await http.put(`${API_PREFIX}/product/vulnerabilities/${parsed.engineId}/triage`, mapped, {
      params: { workspace: parsed.workspace },
    })
  } catch {
    // Server unavailable; localStorage has the optimistic write.
  }
}

export async function bulkTriageAssets(ids: string[], data: AssetNote): Promise<void> {
  const a = loadAnnotations()
  for (const id of ids) {
    a.assets[id] = { ...a.assets[id], ...data }
  }
  saveAnnotations(a)
  if (!activeWorkspace) return
  const mapped = mapAssetFields(data)
  for (const id of ids) {
    try {
      await http.put(`${API_PREFIX}/product/assets/triage-by-value`, {
        asset_value: id,
        workspace: activeWorkspace,
        ...mapped,
      })
    } catch {
      // Server unavailable; localStorage has the optimistic write.
    }
  }
}

export async function bulkTriageFindings(ids: string[], data: FindingNote): Promise<void> {
  const a = loadAnnotations()
  for (const id of ids) {
    a.findings[id] = { ...a.findings[id], ...data }
  }
  saveAnnotations(a)
  const mapped = mapFindingFields(data)
  if (Object.keys(mapped).length === 0) return
  const byWorkspace = new Map<string, number[]>()
  for (const id of ids) {
    const parsed = parseFindingId(id)
    if (!parsed) continue
    const list = byWorkspace.get(parsed.workspace) ?? []
    list.push(Number(parsed.engineId))
    byWorkspace.set(parsed.workspace, list)
  }
  for (const [ws, vulnIds] of byWorkspace) {
    try {
      await http.post(`${API_PREFIX}/product/vulnerabilities/bulk-triage`, {
        vuln_ids: vulnIds,
        ...mapped,
      }, { params: { workspace: ws } })
    } catch {
      // Server unavailable; localStorage has the optimistic write.
    }
  }
}
