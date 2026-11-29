import * as React from "react"
import { Link } from "react-router"
import {
  ArrowRightIcon,
  DownloadIcon,
  EyeIcon,
  FileTextIcon,
  GlobeIcon,
  PlusIcon,
  SlidersHorizontalIcon,
  ZapIcon,
  type LucideIcon,
} from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Table, TableBody, TableHeader, TableRow } from "@/components/ui/table"
import { OptionSelect } from "@/components/surface/option-select"
import {
  EmptyState,
  Notice,
  PageHeader,
  PageSkeleton,
  PaginationBar,
  Panel,
  PanelHeader,
  Pill,
  ScanStatusPill,
  ScopePill,
  SeverityPill,
  StatsStrip,
  WorkflowPill,
} from "@/components/surface/primitives"
import { Td, Th } from "@/components/surface/tables"
import { DistributionBar } from "@/components/surface/distribution-bar"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ScanReport } from "@/components/report/scan-report"
import { exportFindingsCsv, exportReport } from "@/lib/exports"
import { listReports, type ProductReport } from "@/lib/api/product"
import { assetById, findingsFor } from "@/lib/helpers"
import { findingPath } from "@/lib/routes"
import { useSurface } from "@/lib/store"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import type { Scan, SurfaceData } from "@/lib/types"
import { cn } from "@/lib/utils"

function WorkflowCard({
  icon: Icon,
  title,
  description,
  accent,
  children,
}: {
  icon: LucideIcon
  title: string
  description: string
  accent?: boolean
  children: React.ReactNode
}) {
  return (
    <Panel className={cn("p-6", accent && "border-t-2 border-t-brand")}>
      <h3 className="flex items-center gap-2 text-lg font-semibold">
        <Icon className="size-4 text-positive" />
        {title}
      </h3>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{description}</p>
      <div className="mt-6">{children}</div>
    </Panel>
  )
}

/** Engine scan IDs are UUIDs; the first block is enough to tell rows apart. */
const shortId = (id: string) => (id.length > 12 ? id.slice(0, 8) : id)

const MODE_TONE: Record<string, "positive" | "info" | "warning"> = {
  Autopilot: "positive",
  Guided: "info",
  "Deep scan": "warning",
}

function ModePill({ mode }: { mode: string }) {
  return <Pill tone={MODE_TONE[mode] ?? "neutral"}>{mode}</Pill>
}

function DeepScanTargets() {
  const { data, startBatchDeep } = useSurface()
  const [selected, setSelected] = React.useState<Set<string>>(new Set())
  const [busy, setBusy] = React.useState(false)

  const inScope = data.assets
    .filter((a) => a.scope === "In scope" && !a.deepDone)
    .sort((a, b) => findingsFor(data, b.id).length - findingsFor(data, a.id).length)
  if (inScope.length === 0) return null

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleAll = () => {
    if (selected.size === inScope.length) setSelected(new Set())
    else setSelected(new Set(inScope.map((a) => a.id)))
  }

  const launch = async () => {
    if (selected.size === 0) return
    setBusy(true)
    const error = await startBatchDeep(Array.from(selected))
    setBusy(false)
    if (error) toast.error(error)
    else {
      toast.success(`Started ${selected.size} deep scan${selected.size > 1 ? "s" : ""}`)
      setSelected(new Set())
    }
  }

  return (
    <Panel className="mb-5">
      <PanelHeader
        title="Deep scan targets"
        description="In-scope assets ready for deep vulnerability assessment. Select targets and launch."
      />
      <div className="border-b px-4 py-2 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Checkbox
            checked={selected.size === inScope.length && inScope.length > 0}
            onCheckedChange={toggleAll}
            aria-label="Select all"
          />
          <span className="text-xs text-muted-foreground">
            {selected.size > 0 ? `${selected.size} of ${inScope.length} selected` : `${inScope.length} in-scope asset${inScope.length === 1 ? "" : "s"}`}
          </span>
        </div>
        <Button size="sm" onClick={launch} disabled={selected.size === 0 || busy}>
          {busy ? "Starting..." : <>Launch deep scan ({selected.size}) <ArrowRightIcon /></>}
        </Button>
      </div>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <Th className="w-10" />
            {["Host", "Scope", "Ports", "Endpoints", "Findings", "Priority", "Last seen"].map((c) => (
              <Th key={c}>{c}</Th>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {inScope.map((asset) => {
            const findings = findingsFor(data, asset.id)
            return (
              <TableRow key={asset.id} className="cursor-pointer" onClick={() => toggle(asset.id)}>
                <Td>
                  <Checkbox
                    checked={selected.has(asset.id)}
                    onCheckedChange={() => toggle(asset.id)}
                    aria-label={`Select ${asset.host}`}
                  />
                </Td>
                <Td className="font-mono text-xs font-medium text-foreground">{asset.host}</Td>
                <Td><ScopePill value={asset.scope} /></Td>
                <Td className="tabular-nums">{asset.ports.length}</Td>
                <Td className="tabular-nums">{asset.endpoints.length}</Td>
                <Td className="tabular-nums">{findings.length}</Td>
                <Td className="text-xs">{asset.priority}</Td>
                <Td className="font-mono text-[11px]">{asset.lastSeen || "---"}</Td>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </Panel>
  )
}

function ScanSummaryDialog({
  scan,
  data,
  onClose,
}: {
  scan: Scan | undefined
  data: SurfaceData
  onClose: () => void
}) {
  if (!scan) return null
  const findings = data.findings.filter((f) => {
    const asset = assetById(data, f.assetId)
    return asset?.root === scan.domain || asset?.host === scan.domain
  })
  const bySev = { Critical: 0, High: 0, Medium: 0, Low: 0 } as Record<string, number>
  for (const f of findings) bySev[f.severity] = (bySev[f.severity] ?? 0) + 1

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Scan summary</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <div className="text-xs text-muted-foreground">Target</div>
              <div className="font-mono font-medium">{scan.domain}</div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Engine</div>
              <div>{scan.engine}</div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Mode</div>
              <div>{scan.mode}</div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Started</div>
              <div>{scan.started}</div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Assets found</div>
              <div className="text-lg font-semibold">{scan.assets}</div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Total findings</div>
              <div className="text-lg font-semibold">{findings.length}</div>
            </div>
          </div>
          <div>
            <div className="mb-2 text-xs font-semibold">Findings by severity</div>
            <div className="flex gap-3">
              {(["Critical", "High", "Medium", "Low"] as const).map((sev) => (
                <div key={sev} className="flex items-center gap-1.5">
                  <SeverityPill value={sev} />
                  <span className="text-sm font-medium tabular-nums">{bySev[sev] ?? 0}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function AssessmentsPage() {
  const { live, sync, data, openModal, resumeScanReview, resumeScanProgress } = useSurface()
  const [opening, setOpening] = React.useState<string | null>(null)
  const [summaryId, setSummaryId] = React.useState<string | null>(null)
  const [page, setPage] = React.useState(0)
  const PAGE_SIZE = 50

  const totalPages = Math.ceil(data.scans.length / PAGE_SIZE)
  const pagedScans = data.scans.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)

  if (sync.loading) return <PageSkeleton />

  const resume = async (id: string, open: (id: string) => Promise<string | null>) => {
    if (opening) return
    setOpening(id)
    const error = await open(id)
    setOpening(null)
    if (error) toast.error(error)
  }

  return (
    <>
      <PageHeader
        title="Assessments"
        actions={
          <Button onClick={() => openModal({ type: "scan-new", mode: "Autopilot" })}>
            <PlusIcon /> Start assessment
          </Button>
        }
      />
      <DistributionBar
        title="Assessment status"
        totalLabel="assessments"
        segments={[
          { label: "Completed", count: data.scans.filter((s) => s.status === "Completed").length, color: "var(--positive)" },
          { label: "Running", count: data.scans.filter((s) => s.status === "Running" || s.status === "Queued").length, color: "var(--info)" },
          { label: "Awaiting review", count: data.scans.filter((s) => s.status === "Awaiting scope review").length, color: "var(--warning)" },
          { label: "Failed", count: data.scans.filter((s) => s.status === "Failed" || s.status === "Cancelled").length, color: "var(--negative)" },
        ]}
      />
      <div className="mb-5 grid gap-4 lg:grid-cols-2">
        <WorkflowCard
          accent
          icon={ZapIcon}
          title="Autopilot scan"
          description="Enter a verified root domain. Tango handles discovery and authorised external attack surface assessment end-to-end."
        >
          <Button onClick={() => openModal({ type: "scan-new", mode: "Autopilot" })}>
            Launch autopilot <ArrowRightIcon />
          </Button>
        </WorkflowCard>
        <WorkflowCard
          icon={SlidersHorizontalIcon}
          title="Guided scan"
          description="Discover first, curate the asset scope and priorities, then run Tango on the selected subdomains."
        >
          <Notice tone="neutral" className="mb-3 text-[11px]">
            Guided scans run discovery first, then pause for you to review scope before launching the full assessment.
          </Notice>
          <Button variant="outline" onClick={() => openModal({ type: "scan-new", mode: "Guided" })}>
            Launch guided scan <ArrowRightIcon />
          </Button>
        </WorkflowCard>
      </div>
      <DeepScanTargets />
      <Panel>
        <PanelHeader
          title="Assessment history"
          description={live ? "CTEM scans and their runs on your Tango engine, newest first" : "A unified timeline of Tango and Continuum assessments"}
        />
        <Table className="min-w-[860px]">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {["Run ID", "Workflow", "Target", "Engine", "Assets", "Findings", "Status", "Started", "Next"].map((c) => (
                <Th key={c}>{c}</Th>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.scans.length === 0 && (
              <TableRow>
                <Td colSpan={9} className="py-10 text-center">
                  No assessments yet. Start an autopilot or guided scan above.
                </Td>
              </TableRow>
            )}
            {pagedScans.map((s) => {
              const inProgress = s.status === "Running" || s.status === "Queued"
              const awaiting = s.status === "Awaiting scope review"
              const completed = s.status === "Completed"
              const open = inProgress ? resumeScanProgress : awaiting ? resumeScanReview : null
              return (
                <TableRow
                  key={s.id}
                  className={open || completed ? "cursor-pointer" : undefined}
                  onClick={
                    open ? () => resume(s.id, open)
                    : completed ? () => setSummaryId(s.id)
                    : undefined
                  }
                >
                  <Td className="font-mono text-foreground" title={s.id}>
                    {shortId(s.id)}
                  </Td>
                  <Td>
                    <ModePill mode={s.mode} />
                  </Td>
                  <Td className="font-mono">{s.domain}</Td>
                  <Td>{s.engine}</Td>
                  <Td className="tabular-nums">{s.assets}</Td>
                  <Td className="tabular-nums">{s.findings}</Td>
                  <Td>
                    <ScanStatusPill value={s.status} />
                  </Td>
                  <Td>{s.started}</Td>
                  <Td>
                    {open ? (
                      <Button size="sm" variant="outline" disabled={opening === s.id}>
                        {opening === s.id ? "Loading..." : awaiting ? "Review scope" : "View progress"}
                      </Button>
                    ) : completed ? (
                      <Button size="sm" variant="outline">
                        View summary
                      </Button>
                    ) : (
                      "---"
                    )}
                  </Td>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
        <PaginationBar page={page} totalPages={totalPages} onPage={setPage} showing={pagedScans.length} total={data.scans.length} />
      </Panel>
      <ScanSummaryDialog
        scan={data.scans.find((s) => s.id === summaryId)}
        data={data}
        onClose={() => setSummaryId(null)}
      />
    </>
  )
}

export function RemediationPage() {
  const { data, openModal, setReport } = useSurface()
  const queue = data.findings.filter((f) => f.status !== "Resolved")
  const [page, setPage] = React.useState(0)
  const PAGE_SIZE = 50
  const totalPages = Math.ceil(queue.length / PAGE_SIZE)
  const pagedQueue = queue.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)

  return (
    <>
      <PageHeader
        title="Remediation"
        actions={
          <Button
            variant="outline"
            onClick={() => {
              setReport("organisation")
              openModal({ type: "report-preview" })
            }}
          >
            <FileTextIcon /> Progress report
          </Button>
        }
      />
      <StatsStrip
        items={[
          ["Open", queue.filter((f) => f.status === "Open").length],
          ["In progress", queue.filter((f) => f.status === "In progress").length],
          ["Accepted risk", queue.filter((f) => f.status === "Accepted risk").length],
          ["Resolved", data.findings.filter((f) => f.status === "Resolved").length],
        ]}
      />
      <Notice tone="positive" className="mb-5">
        Marking a task complete does not establish that the underlying weakness has been fixed. Use a follow-up assessment for
        technical verification.
      </Notice>
      <Panel>
        <PanelHeader title="Remediation queue" description="Click a finding to investigate, assign ownership and update its workflow" />
        <Table className="min-w-[860px]">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {["Exposure", "Severity", "Owner", "Due", "State", "Action"].map((c) => (
                <Th key={c}>{c}</Th>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {queue.length === 0 && (
              <TableRow>
                <Td colSpan={6} className="py-10 text-center text-muted-foreground">
                  {data.findings.length === 0
                    ? "No findings yet. Run an assessment to discover vulnerabilities."
                    : "All findings resolved. Run a follow-up scan to verify the fixes."}
                </Td>
              </TableRow>
            )}
            {pagedQueue.map((f) => (
              <TableRow key={f.id}>
                <Td className="max-w-[360px] whitespace-normal">
                  <Link to={findingPath(f.id)} className="text-xs font-medium text-foreground hover:underline">
                    {f.title}
                  </Link>
                  <div className="font-mono text-[11px] text-quiet">{assetById(data, f.assetId)?.host ?? ""}</div>
                </Td>
                <Td>
                  <SeverityPill value={f.severity} />
                </Td>
                <Td>{f.owner}</Td>
                <Td className="font-mono">{f.due}</Td>
                <Td>
                  <WorkflowPill value={f.status} />
                </Td>
                <Td>
                  <Button asChild size="sm" variant="outline">
                    <Link to={findingPath(f.id)}>
                      Investigate <ArrowRightIcon />
                    </Link>
                  </Button>
                </Td>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <PaginationBar page={page} totalPages={totalPages} onPage={setPage} showing={pagedQueue.length} total={queue.length} />
      </Panel>
    </>
  )
}

export function ReportsPage() {
  const { live, data, report, setReport, openModal } = useSurface()
  const [savedReports, setSavedReports] = React.useState<ProductReport[]>([])
  React.useEffect(() => {
    listReports({ limit: 50 })
      .then((r) => setSavedReports(r.reports))
      .catch(() => {})
  }, [])

  const scans = data.scans
  const selectedId = report.type === "assessment" && scans.some((s) => s.id === report.target) ? report.target! : (scans[0]?.id ?? "")
  const scan = scans.find((s) => s.id === selectedId)
  const select = (id: string) => setReport("assessment", id)

  return (
    <>
      <PageHeader
        title="Reports"
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">
                <DownloadIcon /> Export
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem
                disabled={!scan}
                onSelect={() => {
                  if (!scan) return
                  setReport("assessment", scan.id)
                  openModal({ type: "report-preview" })
                }}
              >
                <EyeIcon /> Preview scan report
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!scan} onSelect={() => scan && exportReport(data, "assessment", scan.id)}>
                <FileTextIcon /> Scan report (HTML)
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => exportReport(data, "organisation", null)}>
                <GlobeIcon /> Organisation report (HTML)
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => exportFindingsCsv(data)}>
                <DownloadIcon /> All findings (CSV)
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
      <StatsStrip
        items={[
          ["Assessments", scans.length],
          ["Findings", data.findings.length],
          ["Saved reports", savedReports.length],
          ["Completed", scans.filter((s) => s.status === "Completed").length],
        ]}
      />

      {scans.length === 0 ? (
        <Panel>
          <EmptyState title="No scans yet" description="Run an assessment and its report appears here." />
        </Panel>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[250px_minmax(0,1fr)]">
          <div className="lg:hidden">
            <OptionSelect
              value={selectedId}
              onChange={select}
              label="Scan"
              className="w-full"
              options={scans.map((s) => ({ value: s.id, label: `${s.domain}, ${s.started}` }))}
            />
          </div>
          <nav aria-label="Scans" className="hidden lg:block">
            <ul className="sticky top-20 max-h-[calc(100vh-7rem)] space-y-0.5 overflow-y-auto pr-1">
              {scans.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => select(s.id)}
                    aria-current={s.id === selectedId}
                    className={cn(
                      "relative w-full rounded-md px-3 py-2.5 text-left transition-colors hover:bg-surface-2",
                      s.id === selectedId && "bg-surface-2 before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-brand",
                    )}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono text-xs font-medium text-foreground">{s.domain}</span>
                      <ScanStatusPill value={s.status} />
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                      {s.mode}, {s.started}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          {scan && <ScanReport data={data} scan={scan} live={live} />}
        </div>
      )}

      {savedReports.length > 0 && (
        <Panel className="mt-5">
          <PanelHeader title="Generated reports" description="Reports saved to the server" />
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                {["Title", "Type", "Created"].map((c) => (
                  <Th key={c}>{c}</Th>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {savedReports.map((r) => (
                <TableRow key={r.uuid}>
                  <Td className="font-medium text-foreground">{r.title}</Td>
                  <Td className="capitalize">{r.report_type}</Td>
                  <Td>{new Date(r.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</Td>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Panel>
      )}
    </>
  )
}
