import * as React from "react"
import { Link, Navigate, Outlet, useLocation } from "react-router"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { usePageLabel } from "@/hooks/use-page-label"
import { LoadingLine, PageEnter } from "@/components/shared/page-load"
import { ModalHost } from "@/components/modals/modal-host"
import { isSurfaceRoute, ROUTES } from "@/lib/routes"
import { SurfaceProvider, useSurface } from "@/lib/store"
import { useAuth } from "@/providers/auth-provider"
import { OrgProvider, useOrg } from "@/providers/org-provider"
import { AlertsProvider } from "@/providers/alerts-provider"
import { ThemeToggle } from "./theme-toggle"
import { Wordmark } from "./wordmark"
import { AppSidebar } from "./app-sidebar"
import { ConnectionPill, NoConnection } from "./connection"
import { SearchDialog } from "./search-dialog"
import { Topbar } from "./topbar"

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

// These read the active org themselves and keep what is on screen while the new data arrives.
const ORG_AWARE = ["/inventory", "/admin", "/settings"]

/** Surface pages in live mode: hold the page until the first engine load, and surface errors. */
function SurfaceContent() {
  const { live, sync, refresh } = useSurface()
  if (live && sync.loading && !sync.updatedAt) return <LoadingLine />
  if (live && sync.error && !sync.updatedAt) return <NoConnection error={sync.error} onRetry={refresh} />
  return (
    <PageEnter>
      {/* Switching org: the old data stays put until the new data is in. */}
      {live && sync.loading && <LoadingLine />}
      {live && sync.error && sync.updatedAt && <ConnectionPill error={sync.error} since={sync.updatedAt} onRetry={refresh} />}
      <Outlet />
    </PageEnter>
  )
}

/** The page itself. Remounted on an org switch only where the page would not refetch by itself. */
function PageContent({ pathname }: { pathname: string }) {
  const { activeOrg } = useOrg()
  if (isSurfaceRoute(pathname)) return <SurfaceContent />
  const follows = ORG_AWARE.some((p) => pathname.startsWith(p))
  return (
    <PageEnter>
      <Outlet key={follows ? "" : (activeOrg?.uuid ?? "")} />
    </PageEnter>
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

  if (isLoading) return <LoadingLine />

  // AuthProvider redirects to /login; render nothing until it does.
  if (!isAuthenticated) return null

  if (document.querySelector('meta[name="tango-local-reader"]')) {
    if (pathname !== ROUTES.alerts && !pathname.startsWith(ROUTES.alerts + "/")) {
      return <Navigate to={ROUTES.alerts} replace />
    }
    return (
      <AlertsProvider local>
        <div className="mx-auto max-w-6xl px-4 pb-16 md:px-8">
          <header className="mb-8 flex h-16 items-center justify-between border-b">
            <Link to={ROUTES.alerts}><Wordmark className="w-36" /></Link>
            <div className="flex items-center gap-3">
              <span className="text-xs text-muted-foreground">Local reader</span>
              <ThemeToggle />
            </div>
          </header>
          <main>
            <React.Suspense key={pathname} fallback={<LoadingLine />}>
              <PageEnter><Outlet /></PageEnter>
            </React.Suspense>
          </main>
        </div>
      </AlertsProvider>
    )
  }

  return (
    <AlertsProvider>
      <OrgProvider>
        {/* Inside the auth gate, so live mode never calls the engine before sign-in. */}
        <SurfaceProvider>
          <SidebarProvider open={sidebarOpen} onOpenChange={handleSidebarOpenChange}>
            <AppSidebar />
            <SidebarInset className="min-w-0">
              <Topbar />
              <main className="mx-auto w-full max-w-[1480px] min-w-0 px-4 pt-8 pb-16 md:px-8">
                {/* Keyed by path, so each page mounts fresh; the sidebar and top bar stay put. */}
                <React.Suspense key={pathname} fallback={<LoadingLine />}>
                  <PageContent pathname={pathname} />
                </React.Suspense>
              </main>
            </SidebarInset>
            <SearchDialog />
            <ModalHost />
          </SidebarProvider>
        </SurfaceProvider>
      </OrgProvider>
    </AlertsProvider>
  )
}
