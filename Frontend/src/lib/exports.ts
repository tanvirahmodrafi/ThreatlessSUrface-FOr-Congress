// Browser downloads for reports and CSV exports. Report generation also
// creates a server-side record via the product API when available.

import { toast } from "sonner"
import { createReport } from "./api/product"
import { download, findingsCsv } from "./helpers"
import { reportHtml } from "./report-document"
import type { ReportType, SurfaceData } from "./types"

export function exportFindingsCsv(data: SurfaceData) {
  download(findingsCsv(data), "Threatless_Findings.csv", "text/csv")
  toast.success("Findings CSV downloaded")
}

export async function exportReport(data: SurfaceData, type: ReportType, target: string | null) {
  const scan = target ? data.scans.find((s) => s.id === target) : undefined
  const title = type === "assessment" && scan ? `${scan.mode} assessment: ${scan.domain}` : "Organisation report"
  try {
    await createReport({
      title,
      report_type: type,
      workspace: scan?.workspace,
      scan_uuid: type === "assessment" ? target ?? undefined : undefined,
    })
  } catch {
    // Server record is optional; the download proceeds regardless.
  }
  download(await reportHtml(data, type, target), `Threatless_Surface_${type}_report.html`, "text/html;charset=utf-8")
  toast.success("Report downloaded")
}
