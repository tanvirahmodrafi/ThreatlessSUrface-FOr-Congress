import { matchPath, useLocation } from "react-router"

const PAGE_LABELS: [string, string][] = [
  ["/", "Overview"],
  ["/attack-surface", "Attack surface"],
  ["/assets/workspaces/:id", "Workspace"],
  ["/assets/:id", "Host"],
  ["/findings", "Findings"],
  ["/findings/:id", "Finding investigation"],
  ["/alerts/digests/:digestId", "Alert digest"],
  ["/alerts/:id", "CVE advisory"],
  ["/alerts", "CVE alerts"],
  ["/assessments", "Assessments"],
  ["/remediation", "Remediation"],
  ["/reports", "Reports"],
  ["/reports/:id", "Report"],
  ["/authentication", "Auth profiles"],
  ["/settings", "Settings"],
  ["/engine", "Engine statistics"],
  ["/scans", "Scans"],
  ["/scans/new", "New scan"],
  ["/schedules", "Schedules"],
  ["/events", "Events"],
  ["/inventory/orgs", "Orgs"],
  ["/inventory/workspaces", "Workspaces"],
  ["/inventory/workspaces/:id", "Workspace"],
  ["/inventory/assets", "Assets"],
  ["/inventory/artifacts", "Artifacts"],
  ["/vulnerabilities", "Vulnerabilities"],
  ["/utilities", "Utility functions"],
  ["/llm", "LLM playground"],
  ["/registry", "Binary registry"],
  ["/admin/users", "Users"],
  ["/admin/api-keys", "API keys"],
  ["/admin/audit-log", "Audit log"],
  ["/admin/plan", "Plan"],
  ["/admin/docs", "Docs page"],
]

/** The human label for the current route, used by the breadcrumb and document title. */
export function usePageLabel() {
  const { pathname } = useLocation()
  return PAGE_LABELS.find(([pattern]) => matchPath(pattern, pathname))?.[1] ?? "Page not found"
}
