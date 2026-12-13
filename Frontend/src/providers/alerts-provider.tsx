import * as React from "react"
import { listAlerts, isNotFound, type AlertItem } from "@/lib/api/intelligence"
import { useAuth } from "@/providers/auth-provider"
import { intelligenceAccountKey } from "@/lib/intelligence-session"

import { AlertsContext } from "@/hooks/use-alerts"

export function AlertsProvider({ children }: { children: React.ReactNode }) {
  const { user, isAuthenticated, isLoading } = useAuth()
  const [data, setData] = React.useState<{ key: string; items: AlertItem[]; unread: number; enabled: boolean | null; error: boolean }>({ key: "", items: [], unread: 0, enabled: null, error: false })
  const request = React.useRef<AbortController | null>(null)
  const accountKey = intelligenceAccountKey(user, isAuthenticated, isLoading, import.meta.env.VITE_USE_MOCK === "true")
  const accountRef = React.useRef(accountKey)
  React.useLayoutEffect(() => { accountRef.current = accountKey }, [accountKey])

  const refresh = React.useCallback(async () => {
    if (!accountKey || document.visibilityState !== "visible") return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    try {
      const page = await listAlerts(new URLSearchParams({ limit: "5" }), controller.signal)
      if (!controller.signal.aborted && accountRef.current === accountKey) setData({ key: accountKey, items: page.items, unread: page.unread, enabled: true, error: false })
    } catch (error) {
      if (controller.signal.aborted || accountRef.current !== accountKey) return
      if (isNotFound(error)) {
        setData({ key: accountKey, items: [], unread: 0, enabled: false, error: false })
      } else {
        setData((current) => ({
          key: accountKey,
          items: current.key === accountKey ? current.items : [],
          unread: current.key === accountKey ? current.unread : 0,
          enabled: true,
          error: true,
        }))
      }
    }
  }, [accountKey])

  React.useEffect(() => {
    request.current?.abort()
    if (!accountKey) return
    const initial = window.setTimeout(() => void refresh(), 0)
    const timer = window.setInterval(() => void refresh(), 60_000)
    const onVisibility = () => { if (document.visibilityState === "visible") void refresh() }
    const onFocus = () => void refresh()
    document.addEventListener("visibilitychange", onVisibility)
    window.addEventListener("focus", onFocus)
    return () => {
      window.clearTimeout(initial)
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisibility)
      window.removeEventListener("focus", onFocus)
      request.current?.abort()
    }
  }, [accountKey, refresh])

  const value = React.useMemo(() => ({
    items: accountKey && data.key === accountKey ? data.items : [],
    unread: accountKey && data.key === accountKey ? data.unread : 0,
    enabled: accountKey && data.key === accountKey ? data.enabled : null,
    error: !!accountKey && data.key === accountKey && data.error,
    refresh,
  }), [accountKey, data, refresh])
  return <AlertsContext.Provider value={value}>{children}</AlertsContext.Provider>
}
