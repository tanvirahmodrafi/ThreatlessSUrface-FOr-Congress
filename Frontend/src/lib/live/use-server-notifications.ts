// Notifications stored on the server (GET /product/notifications): threat-intel
// alerts from the surveillance_mcp service and super-admin broadcasts. Live over
// SSE (GET /product/notifications/stream); every event triggers a refetch, and a
// slow poll covers the gaps when the stream is down. Read and dismiss state is
// per user on the server, so it follows the user across browsers.

import * as React from "react"
import { toast } from "sonner"
import {
  dismissAllNotifications,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  notificationStreamURL,
  type AppNotification,
} from "@/lib/api/notifications"

/** One request a minute against the API's 120/min per-user limit. */
const POLL_MS = 60_000
/** Stop EventSource's own reconnect loop after this many failures in a row (e.g. the mock server has no stream). */
const MAX_STREAM_ERRORS = 5

export function useServerNotifications() {
  const [items, setItems] = React.useState<AppNotification[]>([])
  const [unread, setUnread] = React.useState(0)

  const refresh = React.useCallback(async () => {
    try {
      const res = await listNotifications({ limit: 30 })
      setItems(Array.isArray(res?.data) ? res.data : [])
      setUnread(typeof res?.unread === "number" ? res.unread : 0)
    } catch {
      // Signed out, or the API is down: keep what is shown; the next poll retries.
    }
  }, [])

  React.useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => void refresh(), POLL_MS)

    let es: EventSource | null = null
    let errors = 0
    try {
      es = new EventSource(notificationStreamURL(), { withCredentials: true })
      es.onopen = () => {
        errors = 0
      }
      es.addEventListener("notification", (ev) => {
        try {
          const n = JSON.parse((ev as MessageEvent).data) as Pick<AppNotification, "title" | "level">
          if (n.level === "critical") toast.error(n.title)
        } catch {
          // A malformed event only skips the toast.
        }
        void refresh()
      })
      es.onerror = () => {
        errors += 1
        if (errors >= MAX_STREAM_ERRORS) es?.close()
      }
    } catch {
      es = null
    }
    return () => {
      window.clearInterval(timer)
      es?.close()
    }
  }, [refresh])

  const markRead = React.useCallback(
    (uuid: string) => {
      setItems((prev) => prev.map((x) => (x.uuid === uuid && !x.read_at ? { ...x, read_at: new Date().toISOString() } : x)))
      setUnread((u) => Math.max(0, u - 1))
      markNotificationRead(uuid).catch(() => void refresh())
    },
    [refresh],
  )

  const markAllRead = React.useCallback(() => {
    setItems((prev) => prev.map((x) => ({ ...x, read_at: x.read_at ?? new Date().toISOString() })))
    setUnread(0)
    markAllNotificationsRead().catch(() => void refresh())
  }, [refresh])

  const dismissAll = React.useCallback(() => {
    setItems([])
    setUnread(0)
    dismissAllNotifications().catch(() => void refresh())
  }, [refresh])

  return { items, unread, markRead, markAllRead, dismissAll }
}
