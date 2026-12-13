import * as React from "react"
import { isNotFound, listAlerts, type AlertItem, type AlertPage } from "@/lib/api/intelligence"

type Feed = { page: AlertPage | null; error: boolean; enabled: boolean | null }
const empty: Feed = { page: null, enabled: null, error: false }

export function useAlertFeed(key: string | null, query: string) {
  const [data, setData] = React.useState({ ...empty, key, query })
  const request = React.useRef<AbortController | null>(null)
  const disabled = data.key === key && data.query === query && data.enabled === false

  const refresh = React.useCallback(async () => {
    if (!key || document.visibilityState !== "visible") return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    try {
      const page = await listAlerts(new URLSearchParams(query), controller.signal)
      if (!controller.signal.aborted) setData({ key, query, page, enabled: true, error: false })
    } catch (error) {
      if (controller.signal.aborted) return
      const enabled = !isNotFound(error)
      setData((old) => ({
        key, query, enabled, error: true,
        page: enabled && old.key === key && old.query === query ? old.page : null,
      }))
    } finally {
      if (request.current === controller) request.current = null
    }
  }, [key, query])

  React.useEffect(() => {
    if (!key || disabled) return
    // Focus and visibility usually fire together when a tab becomes active.
    let timer: number
    const schedule = () => {
      window.clearTimeout(timer)
      if (document.visibilityState === "visible") {
        timer = window.setTimeout(() => { if (!request.current) void refresh() }, 0)
      }
    }
    schedule()
    const poll = window.setInterval(schedule, 60_000)
    document.addEventListener("visibilitychange", schedule)
    window.addEventListener("focus", schedule)
    return () => {
      window.clearTimeout(timer)
      window.clearInterval(poll)
      document.removeEventListener("visibilitychange", schedule)
      window.removeEventListener("focus", schedule)
      request.current?.abort()
      request.current = null
    }
  }, [key, refresh, disabled])

  const current = key && data.key === key && data.query === query ? data : empty
  return React.useMemo(() => ({ ...current, refresh }), [current, refresh])
}

type AlertsContextValue = Feed & {
  items: AlertItem[]
  unread: number
  refresh: () => Promise<void>
}

export const AlertsContext = React.createContext<AlertsContextValue | null>(null)

export function useAlerts() {
  const value = React.useContext(AlertsContext)
  if (!value) throw new Error("useAlerts must be used within an AlertsProvider")
  return value
}
