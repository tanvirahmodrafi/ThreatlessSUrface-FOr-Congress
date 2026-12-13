export const ROUTES = {
  overview: "/",
  attackSurface: "/attack-surface",
  findings: "/findings",
  alerts: "/alerts",
  assessments: "/assessments",
  remediation: "/remediation",
  reports: "/reports",
  authentication: "/authentication",
  settings: "/settings",
  login: "/login",
  // Tango engine pages
  engine: "/engine",
  scans: "/scans",
  newScan: "/scans/new",
  schedules: "/schedules",
  events: "/events",
  orgs: "/inventory/orgs",
  workspaces: "/inventory/workspaces",
  inventoryAssets: "/inventory/assets",
  artifacts: "/inventory/artifacts",
  vulnerabilities: "/vulnerabilities",
  utilities: "/utilities",
  llm: "/llm",
  registry: "/registry",
  // Admin pages (product layer)
  adminUsers: "/admin/users",
  adminApiKeys: "/admin/api-keys",
  adminAuditLog: "/admin/audit-log",
  adminPlan: "/admin/plan",
  adminDocs: "/admin/docs",
  // Public pitch deck + technical docs (outside the app shell, no sign-in)
  docs: "/docs",
  // CTEM settings
  engineSettings: "/engine-settings",
} as const

export const assetPath = (id: string) => `/assets/${encodeURIComponent(id)}`
export const reportPath = (scanId: string) => `/reports/${encodeURIComponent(scanId)}`
export const findingPath = (id: string) => `/findings/${encodeURIComponent(id)}`
export const alertPath = (id: string) => `/alerts/${encodeURIComponent(id)}`
export const alertDigestPath = (id: string) => `/alerts/digests/${encodeURIComponent(id)}`

/** CTEM product routes that use the SurfaceProvider data layer. */
const SURFACE_PATHS = ["/attack-surface", "/findings", "/assessments", "/remediation", "/reports", "/authentication"]

export function isSurfaceRoute(pathname: string) {
  if (pathname === "/") return true
  if (pathname.startsWith("/assets/") && !pathname.startsWith("/assets/workspaces/")) return true
  return SURFACE_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"))
}
