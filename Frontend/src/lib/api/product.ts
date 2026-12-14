import { http } from "./http"
import { API_PREFIX } from "@/lib/api/prefix"

export interface ProductUser {
  uuid: string
  email: string
  username: string
  role: string
  org_uuid: string
  status: string
  must_change_password: boolean
  last_login_at: string | null
  created_at: string
  updated_at: string
}

export interface ProductAPIKey {
  uuid: string
  name: string
  key_prefix: string
  permission: string
  org_uuid: string
  is_revoked: boolean
  expires_at: string | null
  last_used_at: string | null
  created_at: string
}

export interface AuditLogEntry {
  id: number
  user_uuid: string
  user_email: string
  user_role: string
  action: string
  resource_type: string
  resource_id: string
  details: string
  ip_address: string
  result: string
  created_at: string
}

export interface PlanConfig {
  id: number
  org_uuid: string
  plan_name: string
  max_domains: number
  max_subdomains: number
  max_deep_scans_per_month: number
  deep_scans_used: number
  /** Missing until the plan has been saved once. */
  current_period_start?: string
  max_users: number
  max_api_keys: number
}

export interface LoginResponse {
  token: string
  user: {
    uuid: string
    email: string
    username: string
    role: string
    org_uuid: string
  }
  must_change_password?: boolean
}

export interface MeResponse {
  user: ProductUser
}

// Auth

export async function productLogin(email: string, password: string): Promise<LoginResponse> {
  const res = await http.post(`${API_PREFIX}/product/login`, { email, password })
  return res.data as LoginResponse
}

export async function productLogout(): Promise<void> {
  await http.post(`${API_PREFIX}/product/logout`)
}

export async function productRefreshToken(): Promise<{ token: string }> {
  const res = await http.post(`${API_PREFIX}/product/refresh`)
  return res.data as { token: string }
}

export async function getMe(): Promise<MeResponse> {
  const res = await http.get(`${API_PREFIX}/product/me`)
  return res.data as MeResponse
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  await http.post(`${API_PREFIX}/product/change-password`, {
    current_password: currentPassword,
    new_password: newPassword,
  })
}

// Users

export async function listUsers(params?: { limit?: number; offset?: number; status?: string }): Promise<{ users: ProductUser[]; total: number }> {
  const res = await http.get(`${API_PREFIX}/product/users`, { params })
  const body = res.data as { users: ProductUser[]; total: number }
  return { users: body.users ?? [], total: body.total ?? 0 }
}

export async function getUser(uuid: string): Promise<ProductUser> {
  const res = await http.get(`${API_PREFIX}/product/users/${encodeURIComponent(uuid)}`)
  return (res.data as { user: ProductUser }).user
}

export async function createUser(data: {
  email: string
  password: string
  username: string
  role?: string
}): Promise<ProductUser> {
  const res = await http.post(`${API_PREFIX}/product/users`, data)
  return (res.data as { user: ProductUser }).user
}

export async function updateUser(uuid: string, data: {
  username?: string
  role?: string
  status?: string
}): Promise<ProductUser> {
  const res = await http.put(`${API_PREFIX}/product/users/${encodeURIComponent(uuid)}`, data)
  return (res.data as { user: ProductUser }).user
}

export async function deleteUser(uuid: string): Promise<void> {
  await http.delete(`${API_PREFIX}/product/users/${encodeURIComponent(uuid)}`)
}

export async function resetUserPassword(uuid: string, password: string): Promise<void> {
  await http.post(`${API_PREFIX}/product/users/${encodeURIComponent(uuid)}/reset-password`, { password })
}

// API Keys

export async function listAPIKeys(): Promise<ProductAPIKey[]> {
  const res = await http.get(`${API_PREFIX}/product/api-keys`)
  const body = res.data as { api_keys: ProductAPIKey[]; total: number }
  return body.api_keys ?? []
}

export async function createAPIKey(data: {
  name: string
  permission: string
  expires_in_days?: number
}): Promise<{ apiKey: ProductAPIKey; rawKey: string }> {
  const res = await http.post(`${API_PREFIX}/product/api-keys`, data)
  const body = res.data as { api_key: ProductAPIKey; key: string }
  return {
    apiKey: body.api_key,
    rawKey: body.key,
  }
}

export async function revokeAPIKey(uuid: string): Promise<void> {
  await http.delete(`${API_PREFIX}/product/api-keys/${encodeURIComponent(uuid)}`)
}

// Audit Logs

export async function listAuditLogs(params?: {
  limit?: number
  offset?: number
  action?: string
  user_uuid?: string
  user_email?: string
}): Promise<{ entries: AuditLogEntry[]; total: number }> {
  const res = await http.get(`${API_PREFIX}/product/audit-logs`, { params })
  const body = res.data as { audit_logs: AuditLogEntry[]; total: number }
  return { entries: body.audit_logs ?? [], total: body.total ?? 0 }
}

// Plan

export async function getPlanConfig(): Promise<PlanConfig> {
  const res = await http.get(`${API_PREFIX}/product/plan`)
  return (res.data as { plan: PlanConfig }).plan
}

export async function updatePlanConfig(data: Partial<PlanConfig>): Promise<PlanConfig> {
  const res = await http.put(`${API_PREFIX}/product/plan`, data)
  return (res.data as { plan: PlanConfig }).plan
}

// Reports

export interface ProductReport {
  id: number
  uuid: string
  org_uuid: string
  title: string
  report_type: string
  format: string
  workspace: string
  scan_uuid: string
  generated_by_uuid: string
  file_path: string
  size_bytes: number
  created_at: string
}

export interface DeepScanLimitStatus {
  allowed: boolean
  used: number
  limit: number
  remaining: number
}

export async function listReports(params?: {
  limit?: number
  offset?: number
  report_type?: string
  workspace?: string
}): Promise<{ reports: ProductReport[]; total: number }> {
  const res = await http.get(`${API_PREFIX}/product/reports`, { params })
  const body = res.data as { reports: ProductReport[]; total: number }
  return { reports: body.reports ?? [], total: body.total ?? 0 }
}

export async function createReport(data: {
  title: string
  report_type: string
  format?: string
  workspace?: string
  scan_uuid?: string
}): Promise<ProductReport> {
  const res = await http.post(`${API_PREFIX}/product/reports`, data)
  return (res.data as { report: ProductReport }).report
}

export async function getReport(uuid: string): Promise<ProductReport> {
  const res = await http.get(`${API_PREFIX}/product/reports/${encodeURIComponent(uuid)}`)
  return (res.data as { report: ProductReport }).report
}

export async function deleteReport(uuid: string): Promise<void> {
  await http.delete(`${API_PREFIX}/product/reports/${encodeURIComponent(uuid)}`)
}

// Deep Scan Limits

export async function checkDeepScanLimit(): Promise<DeepScanLimitStatus> {
  const res = await http.get(`${API_PREFIX}/product/plan/deep-scan-limit`)
  return res.data as DeepScanLimitStatus
}

export async function incrementDeepScanUsage(): Promise<DeepScanLimitStatus> {
  const res = await http.post(`${API_PREFIX}/product/plan/deep-scan-usage`)
  return res.data as DeepScanLimitStatus
}

// Triage

export async function triageAsset(id: string, data: Record<string, unknown>): Promise<void> {
  await http.put(`${API_PREFIX}/product/assets/${encodeURIComponent(id)}/triage`, data)
}

/** The server needs the workspace: finding ids are only unique within one. */
export async function triageVulnerability(id: string, workspace: string, data: Record<string, unknown>): Promise<void> {
  await http.put(`${API_PREFIX}/product/vulnerabilities/${encodeURIComponent(id)}/triage`, data, { params: { workspace } })
}

export async function bulkTriageAssets(assetIds: string[], data: Record<string, unknown>): Promise<void> {
  await http.post(`${API_PREFIX}/product/assets/bulk-triage`, {
    asset_ids: assetIds.map(Number),
    ...data,
  })
}

/** Every id must belong to `workspace`; the server reads them from that workspace's database. */
export async function bulkTriageVulnerabilities(vulnIds: string[], workspace: string, data: Record<string, unknown>): Promise<void> {
  await http.post(
    `${API_PREFIX}/product/vulnerabilities/bulk-triage`,
    { vuln_ids: vulnIds.map(Number), ...data },
    { params: { workspace } },
  )
}
