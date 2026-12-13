import * as React from "react"
import { useLocation } from "react-router"
import { AlertsContext, useAlertFeed } from "@/hooks/use-alerts"
import { alertFeedQuery, intelligenceAccountKey, PREVIEW_SIZE } from "@/lib/intelligence-session"
import { ROUTES } from "@/lib/routes"
import { useAuth } from "@/providers/auth-provider"

export function AlertsProvider({ children, local = false }: { children: React.ReactNode; local?: boolean }) {
  const { user, isAuthenticated, isLoading } = useAuth()
  const { pathname, search } = useLocation()
  const accountKey = intelligenceAccountKey(user, isAuthenticated, isLoading, import.meta.env.VITE_USE_MOCK === "true")
  const list = pathname === ROUTES.alerts || pathname === ROUTES.alerts + "/"
  const yesterday = local && new URLSearchParams(search).get("period") === "yesterday"
  // The standalone reader has no sidebar, overview or bell to keep updated on detail routes.
  const feed = useAlertFeed(local && !list ? null : accountKey, alertFeedQuery(list, yesterday))
  const value = React.useMemo(() => ({
    ...feed,
    items: feed.page?.items.slice(0, PREVIEW_SIZE) ?? [],
    unread: feed.page?.unread ?? 0,
  }), [feed])
  return <AlertsContext.Provider value={value}>{children}</AlertsContext.Provider>
}
