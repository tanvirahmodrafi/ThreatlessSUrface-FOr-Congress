import * as React from "react"
import { useNavigate } from "react-router"
import { BuildingIcon, DownloadIcon, EyeIcon, FileTextIcon, GlobeIcon, RadarIcon, ServerIcon, TableIcon, type LucideIcon } from "lucide-react"
import { ReportDeck } from "@/components/report/report-deck"
import { ActionGroup } from "@/components/surface/action-group"
import { HintButton } from "@/components/surface/hint-button"
import { PageTabs } from "@/components/surface/page-tabs"
import { IconTile, PageHeader } from "@/components/surface/primitives"
import { RecordTable, Stacked, type Column } from "@/components/surface/record-table"
import { SeverityBlocks } from "@/components/surface/severity-blocks"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import { useListControls } from "@/hooks/use-list-controls"
import { useLoad, usePage, usePageSize } from "@/hooks/use-load"
import { listReports, type ProductReport } from "@/lib/api/product"
import { exportFindingsCsv, exportReport } from "@/lib/exports"
import { reportScope } from "@/lib/report-document"
import { reportPath } from "@/lib/routes"
import { useSurface } from "@/lib/store"
import type { Scan, Severity } from "@/lib/types"
import { formatBytes } from "@/lib/utils"
import { useOrg } from "@/providers/org-provider"

const loadSaved = () => listReports({ limit: 50 }).then((r) => r.reports)

/** What each kind of report covers. The server's own names say little side by side. */
const KINDS: Record<string, { label: string; icon: LucideIcon }> = {
  organisation: { label: "Whole organization", icon: BuildingIcon },
  assessment: { label: "One scan", icon: RadarIcon },
  asset: { label: "One host", icon: ServerIcon },
  executive: { label: "Executive summary", icon: FileTextIcon },
}

const kindOf = (r: ProductReport) => KINDS[r.report_type] ?? { label: r.report_type, icon: FileTextIcon }

/** A saved report, with the organization or domain it is about. */
type SavedReport = ProductReport & { about: string }

const SAVED_COLUMNS: Column<SavedReport>[] = [
  {
    header: "Covers",
    className: "w-[34%]",
    cell: (r) => {
      const { label, icon } = kindOf(r)
      return (
        <div className="flex items-center gap-3">
          <IconTile icon={icon} className="size-8 bg-surface-3 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <Stacked main={label} sub={r.about}  />
          </div>
        </div>
      )
    },
  },
  { header: "Title", className: "w-[36%]", cell: (r) => <span className="block truncate text-[13px] text-foreground">{r.title}</span> },
  { header: "Size", className: "w-[12%] text-muted-foreground tabular-nums", cell: (r) => (r.size_bytes ? formatBytes(r.size_bytes) : "-") },
  {
    header: "Created",
    className: "w-[18%] text-muted-foreground",
    cell: (r) => new Date(r.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
  },
]

/** Every report the server has a record of, whichever scan it covers. */
function SavedReports({ saved }: { saved: ReturnType<typeof useLoad<ProductReport[]>> }) {
  const [search, setSearch] = React.useState("")
  const [page, setPage] = usePage(search)
  const [pageSize, setPageSize] = usePageSize()
  const query = search.trim().toLowerCase()
  const { orgs } = useOrg()
  const rows = saved.data?.map((r) => {
    // Rows without an organization are filed under the built-in one, whose name says nothing.
    const org = orgs.find((o) => o.uuid === r.org_uuid && !o.is_default)?.name ?? ""
    return { ...r, about: r.report_type === "organisation" ? org : r.workspace }
  })
  return (
    <RecordTable
      rows={rows?.filter((r) => `${r.title} ${kindOf(r).label} ${r.about}`.toLowerCase().includes(query))}
      columns={SAVED_COLUMNS}
      rowKey={(r) => r.uuid}
      noun={["saved report", "saved reports"]}
      loading={saved.loading}
      refreshing={saved.refreshing}
      error={saved.error}
      onRefresh={saved.refresh}
      search={{ value: search, onChange: setSearch, placeholder: "Search reports..." }}
      page={page}
      onPage={setPage}
      pageSize={pageSize}
      onPageSize={setPageSize}
    />
  )
}

/** One row per finished scan: what it found at a glance, and the way in. */
function ScanReports({ onSaved }: { onSaved: () => void }) {
  const { data } = useSurface()
  const navigate = useNavigate()
  const list = useListControls()

  const reports = React.useMemo(
    () =>
      data.scans
        // A scan still running, stopped or failed has nothing complete to report.
        .filter((scan) => scan.status === "Completed")
        .map((scan) => {
          const { assets, findings } = reportScope(data, "assessment", scan.id)
          const of = (severity: Severity) => findings.filter((f) => f.severity === severity).length
          return {
            scan,
            hosts: assets.length,
            findings,
            total: findings.length,
            counts: { critical: of("Critical"), high: of("High"), medium: of("Medium"), low: of("Low") },
          }
        }),
    [data],
  )

  const download = (scan: Scan) => void exportReport(data, "assessment", scan.id).then(onSaved)

  const columns: Column<(typeof reports)[number]>[] = [
    {
      header: "Report",
      className: "w-[34%]",
      cell: (r) => (
        <div className="flex items-center gap-3">
          <HintButton variant="outline" size="icon-sm" hint="View report" aria-label={`View the report on ${r.scan.domain}`} onClick={() => navigate(reportPath(r.scan.id))}>
            <EyeIcon />
          </HintButton>
          <div className="min-w-0 flex-1">
            <Stacked main={<span className="font-mono">{r.scan.domain}</span>} sub={`${r.scan.mode} scan`} />
          </div>
        </div>
      ),
    },
    { header: "Findings", className: "w-[28%]", cell: (r) => <SeverityBlocks counts={r.counts} total={r.total} noun={["finding", "findings"]} /> },
    { header: "Hosts", className: "w-[12%] tabular-nums text-foreground", cell: (r) => r.hosts },
    { header: "Scanned", className: "w-[16%] text-muted-foreground", cell: (r) => r.scan.started },
    {
      header: "",
      className: "w-[10%] text-right",
      cell: (r) => (
        <HintButton variant="ghost" size="icon-sm" hint="Download as HTML" aria-label={`Download the report on ${r.scan.domain}`} onClick={() => download(r.scan)}>
          <DownloadIcon />
        </HintButton>
      ),
    },
  ]

  return (
    <>
      <ReportDeck reports={reports} onOpen={(scan) => navigate(reportPath(scan.id))} onDownload={download} />
      <RecordTable
        {...list.table}
        rows={reports.filter((r) => `${r.scan.domain} ${r.scan.mode}`.toLowerCase().includes(list.query))}
        columns={columns}
        rowKey={(r) => r.scan.id}
        noun={["report", "reports"]}
        search={{ value: list.search, onChange: list.setSearch, placeholder: "Search domain..." }}
        onRowClick={(r) => navigate(reportPath(r.scan.id))}
      />
    </>
  )
}

export function ReportsPage() {
  const { data } = useSurface()
  const saved = useLoad(loadSaved)

  return (
    <>
      <PageHeader
        title="Reports"
        description="Open a scan to read what it found, or download it to share."
        actions={
          <ActionGroup
            label="Download all"
            actions={[
              {
                label: "CSV",
                icon: TableIcon,
                hint: "Every finding, for Excel or Sheets",
                onClick: () => exportFindingsCsv(data),
              },
              {
                label: "Report",
                icon: GlobeIcon,
                hint: "One HTML report on the whole organization",
                onClick: () => void exportReport(data, "organisation", null).then(saved.reload),
                main: true,
              },
            ]}
          />
        }
      />
      <Tabs defaultValue="scans" className="gap-5">
        <PageTabs
          tabs={[
            ["scans", "Scan reports"],
            ["saved", "Saved reports"],
          ]}
        />
        <TabsContent value="scans">
          <ScanReports onSaved={saved.reload} />
        </TabsContent>
        <TabsContent value="saved">
          <SavedReports saved={saved} />
        </TabsContent>
      </Tabs>
    </>
  )
}
