import * as React from "react"
import { createBrowserRouter, Navigate, RouterProvider } from "react-router"
import { ThemeProvider } from "@/components/theme-provider"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { AppLayout } from "@/components/layout/app-layout"
import { AuthLayout, RootLayout } from "@/components/layout/root-layout"
import { LoadingLine } from "@/components/shared/page-load"
import { AssetPage } from "@/pages/asset"
import { AttackSurfacePage } from "@/pages/attack-surface"
import { AppCrashPage, CrashPage } from "@/pages/crash"
import { FindingPage, FindingsPage } from "@/pages/findings"
import { NotFoundPage } from "@/pages/not-found"
import { AssessmentsPage } from "@/pages/operations"
import { ReportPage } from "@/pages/report"
import { ReportsPage } from "@/pages/reports"
import { OverviewPage } from "@/pages/overview"
import { SettingsPage } from "@/pages/settings"
import { AuthenticationPage } from "@/pages/authentication"
import { ColorVarsProvider } from "@/providers/color-vars-provider"
import { RequireRole } from "@/components/auth/require-role"
import { getProductMode } from "@/lib/product-mode"

// Engine pages pull in heavy dependencies (AG Grid, React Flow, syntax
// highlighting), so each loads on first visit instead of in the main bundle.
const EnginePage = React.lazy(() => import("@/pages/engine"))
const IntelligencePage = React.lazy(() => import("@/pages/intelligence"))
const LoginPage = React.lazy(() => import("@/pages/login"))
const ScansPage = React.lazy(() => import("@/pages/scans/index"))
const NewScanPage = React.lazy(() => import("@/pages/scans/new"))
const SchedulesPage = React.lazy(() => import("@/pages/schedules"))
const EventsPage = React.lazy(() => import("@/pages/events"))
const OrgsPage = React.lazy(() => import("@/pages/inventory/orgs"))
const WorkspacesPage = React.lazy(() => import("@/pages/inventory/workspaces"))
const WorkspaceDetailPage = React.lazy(() => import("@/pages/workspace-detail"))
const InventoryAssetsPage = React.lazy(() => import("@/pages/inventory/assets"))
const ArtifactsPage = React.lazy(() => import("@/pages/inventory/artifacts"))
const VulnerabilitiesPage = React.lazy(() => import("@/pages/vulnerabilities"))
const UtilitiesPage = React.lazy(() => import("@/pages/utilities"))
const LlmPage = React.lazy(() => import("@/pages/llm"))
const RegistryPage = React.lazy(() => import("@/pages/registry"))
const AdminUsersPage = React.lazy(() => import("@/pages/admin/users"))
const AdminAPIKeysPage = React.lazy(() => import("@/pages/admin/api-keys"))
const AdminAuditLogPage = React.lazy(() => import("@/pages/admin/audit-log"))
const AdminPlanPage = React.lazy(() => import("@/pages/admin/plan"))
const AdminDocsPage = React.lazy(() => import("@/pages/admin/docs"))
const DocsPage = React.lazy(() => import("@/pages/docs"))

// Inside the app the layout handles loading; these two sit outside it.
function lazyPage(Page: React.LazyExoticComponent<React.ComponentType>) {
  return <Page />
}

function engineOnly(el: React.ReactElement) {
  if (getProductMode() !== "tango") return <Navigate to="/" replace />
  return el
}

const router = createBrowserRouter([
  {
    element: <RootLayout />,
    errorElement: <AppCrashPage />,
    children: [
      {
        element: <AuthLayout />,
        children: [
          {
            path: "login",
            element: (
              <React.Suspense fallback={<LoadingLine />}>
                <LoginPage />
              </React.Suspense>
            ),
          },
        ],
      },
      // Public docs: its own full-page layout, outside the signed-in app shell
      {
        path: "docs",
        element: (
          <React.Suspense fallback={<div className="min-h-screen bg-background" />}>
            <DocsPage />
          </React.Suspense>
        ),
      },
      {
        element: <AppLayout />,
        children: [
          {
            // A page that fails is replaced on its own; the sidebar stays.
            errorElement: <CrashPage />,
            children: [
              // CTEM product pages
              { index: true, element: <OverviewPage /> },
              { path: "alerts", element: <IntelligencePage /> },
              { path: "alerts/digests/:digestId", element: <IntelligencePage /> },
              { path: "alerts/:id", element: <IntelligencePage /> },
              { path: "attack-surface", element: <AttackSurfacePage /> },
              { path: "assets/:id", element: <AssetPage /> },
              { path: "findings", element: <FindingsPage /> },
              { path: "findings/:id", element: <FindingPage /> },
              { path: "assessments", element: <AssessmentsPage /> },
              { path: "remediation", element: <Navigate to="/" replace /> },
              { path: "reports", element: <ReportsPage /> },
              { path: "reports/:id", element: <ReportPage /> },
              { path: "authentication", element: <AuthenticationPage /> },
              { path: "settings", element: <SettingsPage /> },

              // Tango engine (hidden in CTEM product mode)
              { path: "engine", element: engineOnly(lazyPage(EnginePage)) },
              { path: "scans", element: engineOnly(lazyPage(ScansPage)) },
              { path: "scans/new", element: engineOnly(lazyPage(NewScanPage)) },
              { path: "schedules", element: engineOnly(lazyPage(SchedulesPage)) },
              { path: "events", element: engineOnly(lazyPage(EventsPage)) },
              { path: "inventory", element: <Navigate to="/inventory/workspaces" replace /> },
              { path: "inventory/orgs", element: lazyPage(OrgsPage) },
              { path: "inventory/workspaces", element: lazyPage(WorkspacesPage) },
              { path: "inventory/workspaces/:id", element: lazyPage(WorkspaceDetailPage) },
              { path: "inventory/assets", element: engineOnly(lazyPage(InventoryAssetsPage)) },
              { path: "inventory/artifacts", element: engineOnly(lazyPage(ArtifactsPage)) },
              { path: "assets", element: <Navigate to="/inventory/workspaces" replace /> },
              { path: "assets/workspaces/:id", element: lazyPage(WorkspaceDetailPage) },
              { path: "vulnerabilities", element: engineOnly(lazyPage(VulnerabilitiesPage)) },
              { path: "utilities", element: engineOnly(lazyPage(UtilitiesPage)) },
              { path: "llm", element: engineOnly(lazyPage(LlmPage)) },
              { path: "registry", element: engineOnly(lazyPage(RegistryPage)) },
              // Admin (product layer, requires admin+ role)
              { path: "admin", element: <Navigate to="/admin/users" replace /> },
              { path: "admin/users", element: <RequireRole minRole="admin">{lazyPage(AdminUsersPage)}</RequireRole> },
              { path: "admin/api-keys", element: <RequireRole minRole="admin">{lazyPage(AdminAPIKeysPage)}</RequireRole> },
              { path: "admin/audit-log", element: <RequireRole minRole="admin">{lazyPage(AdminAuditLogPage)}</RequireRole> },
              { path: "admin/plan", element: <RequireRole minRole="super_admin">{lazyPage(AdminPlanPage)}</RequireRole> },
              { path: "admin/docs", element: <RequireRole minRole="admin">{lazyPage(AdminDocsPage)}</RequireRole> },
              { path: "*", element: <NotFoundPage /> },
            ],
          },
        ],
      },
    ],
  },
])

export default function App() {
  return (
    <ThemeProvider>
      <ColorVarsProvider />
      {/* A short wait, so hints do not flash while the pointer only passes by. */}
      <TooltipProvider delayDuration={200}>
        <RouterProvider router={router} />
        <Toaster position="bottom-right" />
      </TooltipProvider>
    </ThemeProvider>
  )
}
