import * as React from "react"
import { Outlet, useLocation } from "react-router"
import { Skeleton } from "@/components/ui/skeleton"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { usePageLabel } from "@/hooks/use-page-label"
import { ModalHost } from "@/components/modals/modal-host"
import { Notice } from "@/components/surface/primitives"
import { Button } from "@/components/ui/button"
import { isSurfaceRoute } from "@/lib/routes"
import { SurfaceProvider, useSurface } from "@/lib/store"
import { useAuth } from "@/providers/auth-provider"
import { OrgProvider } from "@/providers/org-provider"
import { AppSidebar } from "./app-sidebar"
import { SearchDialog } from "./search-dialog"
import { Topbar } from "./topbar"
import { AlertsProvider } from "@/providers/alerts-provider"

const SIDEBAR_OPEN_KEY = "tango_sidebar_open"
const SIDEBAR_COLLAPSED_DEFAULT_KEY = "tango_sidebar_collapsed_by_default"

function initialSidebarOpen() {
  try {
    const saved = localStorage.getItem(SIDEBAR_OPEN_KEY)
    if (saved !== null) return saved === "true"
    return localStorage.getItem(SIDEBAR_COLLAPSED_DEFAULT_KEY) !== "true"
  } catch {
    return true
  }
}

/** Surface pages in live mode: hold the page until the first engine load, and surface errors. */
function SurfaceContent() {
  const { live, sync, refresh } = useSurface()
  if (!live) return <Outlet />
  if (sync.loading && !sync.updatedAt) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-40 w-full" />
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      </div>
    )
  }
  return (
    <>
      {sync.error && (
        <Notice tone="warning" className="mb-5">
          <span className="flex flex-wrap items-center justify-between gap-3">
            <span>
              Could not load data from the Tango engine: {sync.error}
              {sync.updatedAt ? ` Showing data from ${sync.updatedAt.toLocaleTimeString()}.` : ""}
            </span>
            <Button size="sm" variant="outline" onClick={() => void refresh()}>
              Retry
            </Button>
          </span>
        </Notice>
      )}
      <Outlet />
    </>
  )
}

function SurfaceFooter() {
  const { live, sync } = useSurface()
  return (
    <footer className="mt-10 flex flex-wrap justify-between gap-3 border-t pt-6 text-[11px] text-quiet">
      <span>
        {live
          ? sync.updatedAt
            ? `Engine data refreshed ${sync.updatedAt.toLocaleTimeString()}`
            : "Loading engine data"
          : "No engine connected"}
      </span>
    </footer>
  )
}

export function AppLayout() {
  const { pathname } = useLocation()
  const label = usePageLabel()
  const { isLoading, isAuthenticated } = useAuth()
  const [sidebarOpen, setSidebarOpen] = React.useState(initialSidebarOpen)

  const handleSidebarOpenChange = React.useCallback((open: boolean) => {
    setSidebarOpen(open)
    try {
      localStorage.setItem(SIDEBAR_OPEN_KEY, String(open))
    } catch {
      // Storage may be unavailable; the state still applies for this session.
    }
  }, [])

  // Settings → "Collapse sidebar by default" applies immediately.
  React.useEffect(() => {
    const handler = (e: Event) => handleSidebarOpenChange((e as CustomEvent<boolean>).detail !== true)
    window.addEventListener("tango-sidebar-collapsed-by-default-changed", handler)
    return () => window.removeEventListener("tango-sidebar-collapsed-by-default-changed", handler)
  }, [handleSidebarOpenChange])

  React.useEffect(() => {
    document.title = `${label} · Threatless Surface`
  }, [label])

  React.useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])

  if (isLoading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <Skeleton className="size-12 rounded-full" />
          <Skeleton className="h-4 w-32" />
        </div>
      </div>
    )
  }

  // AuthProvider redirects to /login; render nothing until it does.
  if (!isAuthenticated) return null

  if (document.querySelector('meta[name="tango-local-reader"]')) {
    return (
      <AlertsProvider>
        <main className="mx-auto w-full max-w-6xl px-4 pt-8 pb-16 md:px-8">
          <div className="mb-8 flex items-center justify-between border-b pb-4 text-sm">
            <a className="font-semibold tracking-tight" href="/alerts">Threatless Surface</a>
            <span className="text-xs text-muted-foreground">Local CVE dashboard</span>
          </div>
          <Outlet />
        </main>
      </AlertsProvider>
    )
  }

  const surface = isSurfaceRoute(pathname)

  return (
    <OrgProvider>
      {/* Inside the auth gate, so live mode never calls the engine before sign-in. */}
      <SurfaceProvider>
        <AlertsProvider>
          <SidebarProvider open={sidebarOpen} onOpenChange={handleSidebarOpenChange}>
            <AppSidebar />
            <SidebarInset className="min-w-0">
              <Topbar />
              <main className="mx-auto w-full max-w-[1480px] min-w-0 px-4 pt-8 pb-16 md:px-8">
                {surface ? <SurfaceContent /> : <Outlet />}
                {surface && <SurfaceFooter />}
              </main>
            </SidebarInset>
            <SearchDialog />
            <ModalHost />
          </SidebarProvider>
        </AlertsProvider>
      </SurfaceProvider>
    </OrgProvider>
  )
}
