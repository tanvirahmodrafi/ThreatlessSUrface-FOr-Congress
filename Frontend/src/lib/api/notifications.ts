import { getHttpBaseURL, http } from "./http"
import { API_PREFIX } from "@/lib/api/prefix"

export type NotificationLevel = "info" | "warning" | "critical"
export type NotificationKind =
  | "emerging_issue"
  | "cve_match"
  | "admin_broadcast"
  | "saved_search"
  | "system"

export interface AppNotification {
  uuid: string
  org_uuid?: string
  kind: NotificationKind
  level: NotificationLevel
  title: string
  body?: string
  link?: string
  source_type?: string
  source_id?: string
  created_by?: string
  created_at: string
  expires_at?: string
  read_at?: string
}

export interface NotificationList {
  data: AppNotification[]
  unread: number
}

export async function listNotifications(params: { unread?: boolean; limit?: number } = {}) {
  const res = await http.get(`${API_PREFIX}/product/notifications`, { params })
  return res.data as NotificationList
}

export async function getUnreadCount(): Promise<number> {
  const res = await http.get(`${API_PREFIX}/product/notifications/unread-count`)
  return (res.data as { unread: number }).unread
}

export async function markNotificationRead(uuid: string) {
  await http.post(`${API_PREFIX}/product/notifications/${encodeURIComponent(uuid)}/read`)
}

export async function dismissNotification(uuid: string) {
  await http.post(`${API_PREFIX}/product/notifications/${encodeURIComponent(uuid)}/dismiss`)
}

export async function markAllNotificationsRead() {
  await http.post(`${API_PREFIX}/product/notifications/read-all`)
}

/** SSE stream URL. EventSource cannot send an Authorization header, so auth
 *  rides the same-origin `tango_session` cookie (see use-run-logs.ts). */
export function notificationStreamURL(): string {
  return `${getHttpBaseURL()}${API_PREFIX}/product/notifications/stream`
}

export async function dismissAllNotifications() {
  await http.post(`${API_PREFIX}/product/notifications/dismiss-all`)
}
