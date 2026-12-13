import * as React from "react"
import { Link, useSearchParams } from "react-router"
import { ArrowRightIcon, FileTextIcon, LoaderIcon, SlidersHorizontalIcon, ZapIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Table, TableBody, TableHeader, TableRow } from "@/components/ui/table"
import { ActionGroup } from "@/components/surface/action-group"
import { HintButton } from "@/components/surface/hint-button"
import { PageTabs } from "@/components/surface/page-tabs"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import { OptionSelect } from "@/components/surface/option-select"
import { Notice, PageHeader, PaginationBar, Panel, PanelHeader, ScanStatusLabel, SeverityLabel, StatsStrip, WorkflowPill, EngineLabel, ScopePill } from "@/components/surface/primitives"
import { Td, Th } from "@/components/surface/tables"
import { FactStrip, FindingsLead, ScanSummary, SeverityRows } from "@/components/surface/scan-summary"
import { RecordTable, Stacked, type Column } from "@/components/surface/record-table"
import { useKept } from "@/hooks/use-kept"
import { useListControls } from "@/hooks/use-list-controls"
import { assetById, findingsFor } from "@/lib/helpers"
import { findingPath } from "@/lib/routes"
import { isSevere } from "@/lib/issues"
import { useSurface } from "@/lib/store"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import type { Asset, Scan, SurfaceData } from "@/lib/types"

/** Engine scan IDs are UUIDs; the first block is enough to tell rows apart. */
const shortId = (id: string) => (id.length > 12 ? id.slice(0, 8) : id)

/** Assets a deep scan can still be run on. */
const isDeepTarget = (a: Asset) => a.scope === "In scope" && !a.deepDone

function DeepScanTargets() {
  const { data, startBatchDeep } = useSurface()
  const [selected, setSelected] = React.useState<Set<string>>(new Set())
  const [busy, setBusy] = React.useState(false)
  const list = useListControls()

  const inScope = data.assets
    .filter(isDeepTarget)
    .sort((a, b) => findingsFor(data, b.id).length - findingsFor(data, a.id).length)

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

  const hint = busy
    ? "Starting the scan"
    : inScope.length === 0
      ? "No targets are waiting for a deep scan"
      : selected.size === 0
        ? "Tick at least one target to start"
        : `Runs a deeper scan on ${selected.size === 1 ? "the ticked target" : `the ${selected.size} ticked targets`}`

  const columns: Column<Asset>[] = [
    {
      header: "",
      className: "w-[5%]",
      cell: (a) => <Checkbox checked={selected.has(a.id)} onCheckedChange={() => toggle(a.id)} aria-label={`Select ${a.host}`} />,
    },
    {
      header: "Asset / subdomain",
      className: "w-[31%]",
      cell: (a) => <Stacked main={<span className="font-mono text-xs">{a.host}</span>} sub={`${a.classify} · ${a.provider}`} />,
    },
    { header: "Scope", className: "w-[13%]", cell: (a) => <ScopePill value={a.scope} /> },
    { header: "Priority", className: "w-[12%]", cell: (a) => <SeverityLabel value={a.priority} /> },
    { header: "Ports", className: "w-[8%] tabular-nums", cell: (a) => a.ports.length },
    { header: "Endpoints", className: "w-[10%] tabular-nums", cell: (a) => a.endpoints.length },
    { header: "Findings", className: "w-[9%] tabular-nums text-foreground", cell: (a) => findingsFor(data, a.id).length },
    { header: "Last seen", className: "w-[12%] text-muted-foreground", cell: (a) => <span className="block truncate">{a.lastSeen || "-"}</span> },
  ]

  return (
    <RecordTable
      {...list.table}
      rows={inScope.filter((a) => a.host.toLowerCase().includes(list.query))}
      columns={columns}
      rowKey={(a) => a.id}
      noun={["target", "targets"]}
      search={{ value: list.search, onChange: list.setSearch, placeholder: "Search hostname..." }}
      filters={
        inScope.length > 0 && (
          <label className="flex cursor-pointer items-center gap-2 px-1 text-xs text-muted-foreground tabular-nums">
            <Checkbox checked={selected.size === inScope.length} onCheckedChange={toggleAll} />
            {selected.size > 0 ? `${selected.size} selected` : "Select all"}
          </label>
        )
      }
      action={
        // The label never changes, so the button keeps its width and its place.
        <HintButton className="ml-1" hint={hint} onClick={launch} disabled={selected.size === 0 || busy}>
          Start deep scan {busy ? <LoaderIcon className="animate-spin" /> : <ArrowRightIcon />}
        </HintButton>
      }
      onRowClick={(a) => toggle(a.id)}
      rowClassName={(a) => (selected.has(a.id) ? "bg-primary/6 hover:bg-primary/8" : undefined)}
    />
  )
}

function ScanSummaryDialog({
  scan: picked,
  data,
  onClose,
}: {
  scan: Scan | undefined
  data: SurfaceData
  onClose: () => void
}) {
  const scan = useKept(picked ?? null)
  if (!scan) return null
  const findings = data.findings.filter((f) => {
    const asset = assetById(data, f.assetId)
    return asset?.root === scan.domain || asset?.host === scan.domain
  })
  const facts: [string, string][] = [
    ["Assets", scan.assets.toLocaleString("en-US")],
    ["Workflow", scan.mode],
    ["Engine", scan.engine],
  ]

  return (
    <Dialog open={!!picked} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="gap-0 p-0 sm:max-w-xl">
        <DialogHeader className="border-b py-4 pr-14 pl-6">
          <DialogTitle className="truncate font-mono">{scan.domain}</DialogTitle>
          <DialogDescription>Scanned {scan.started}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-x-8 gap-y-6 p-6 sm:grid-cols-[auto_minmax(0,1fr)]">
          <FindingsLead severe={findings.filter(isSevere).length} total={findings.length} />
          <SeverityRows findings={findings} />
        </div>
        <FactStrip className="grid-cols-3" facts={facts} />
      </DialogContent>
    </Dialog>
  )
}

/** In this order no two neighbours in the bar look alike to a colour-blind reader. */
const STATUS_GROUPS: { label: string; color: string; holds: Scan["status"][] }[] = [
  { label: "Completed", color: "var(--positive)", holds: ["Completed"] },
  { label: "Awaiting review", color: "var(--warning)", holds: ["Awaiting scope review"] },
  { label: "Running", color: "var(--info)", holds: ["Running", "Queued"] },
  { label: "Failed", color: "var(--negative)", holds: ["Failed", "Cancelled"] },
]

export function AssessmentsPage() {
  const { data, openModal, resumeScanReview, resumeScanProgress } = useSurface()
  const [opening, setOpening] = React.useState<string | null>(null)
  const [summaryId, setSummaryId] = React.useState<string | null>(null)
  const [params] = useSearchParams()
  const [status, setStatus] = React.useState(() => params.get("status") ?? "All")
  const [mode, setMode] = React.useState("All")
  const [tab, setTab] = React.useState("history")
  const list = useListControls(`${status}|${mode}`)

  const resume = async (id: string, open: (id: string) => Promise<string | null>) => {
    if (opening) return
    setOpening(id)
    const error = await open(id)
    setOpening(null)
    if (error) toast.error(error)
  }

  /** What pressing a row does, if anything. */
  const actionFor = (s: Scan) => {
    if (s.status === "Running" || s.status === "Queued") return { label: "View progress", hint: "Watch this scan work", run: () => void resume(s.id, resumeScanProgress) }
    if (s.status === "Awaiting scope review") return { label: "Review scope", hint: "Choose which hosts to scan", run: () => void resume(s.id, resumeScanReview) }
    if (s.status === "Completed") return { label: "View summary", hint: "What this scan found", run: () => setSummaryId(s.id) }
    return null
  }

  const group = STATUS_GROUPS.find((g) => g.label === status)
  const rows = data.scans.filter(
    (s) =>
      (!group || group.holds.includes(s.status)) &&
      (mode === "All" || s.mode === mode) &&
      `${s.domain} ${s.id}`.toLowerCase().includes(list.query),
  )
  const count = (holds: Scan["status"][]) => data.scans.filter((s) => holds.includes(s.status)).length

  const columns: Column<Scan>[] = [
    {
      header: "Target",
      className: "w-[22%]",
      cell: (s) => <Stacked main={<span className="font-mono text-xs">{s.domain}</span>} sub={shortId(s.id)} mono title={s.id} />,
    },
    { header: "Engine", className: "w-[11%]", cell: (s) => <EngineLabel engine={s.engine} /> },
    { header: "Workflow", className: "w-[10%] text-muted-foreground", cell: (s) => s.mode },
    { header: "Status", className: "w-[16%]", cell: (s) => <ScanStatusLabel value={s.status} /> },
    { header: "Assets", className: "w-[7%] tabular-nums text-foreground", cell: (s) => s.assets },
    { header: "Findings", className: "w-[8%] tabular-nums text-foreground", cell: (s) => s.findings },
    { header: "Started", className: "w-[12%] text-muted-foreground", cell: (s) => <span className="block truncate" title={s.started}>{s.started}</span> },
    {
      header: "",
      className: "w-[14%] text-right",
      cell: (s) => {
        const action = actionFor(s)
        if (!action) return null
        return (
          <HintButton hint={action.hint} size="sm" variant="outline" className="h-7 text-xs" disabled={opening === s.id} onClick={action.run}>
            {opening === s.id ? "Loading..." : action.label}
          </HintButton>
        )
      },
    },
  ]

  return (
    <>
      <PageHeader
        title="Assessments"
        description="Every scan you have run, and what it found."
        actions={
          <ActionGroup
            label="New scan"
            actions={[
              {
                label: "Guided",
                icon: SlidersHorizontalIcon,
                hint: "Pauses so you can review the scope",
                onClick: () => openModal({ type: "scan-new", mode: "Guided" }),
              },
              {
                label: "Autopilot",
                icon: ZapIcon,
                hint: "Runs from start to finish on its own",
                onClick: () => openModal({ type: "scan-new", mode: "Autopilot" }),
                main: true,
              },
            ]}
          />
        }
      />
      <ScanSummary
        severe={data.findings.filter(isSevere).length}
        total={data.findings.length}
        statuses={STATUS_GROUPS.map((g) => ({ label: g.label, color: g.color, count: count(g.holds) }))}
        status={status}
        onStatus={(label) => {
          setStatus(label === status ? "All" : label)
          setTab("history")
        }}
        scans={data.scans}
        onScan={(scan) => {
          setStatus("All")
          setMode("All")
          list.setSearch(scan.domain)
          setTab("history")
        }}
      />
      <Tabs value={tab} onValueChange={setTab} className="gap-5">
        <PageTabs
          tabs={[
            ["history", "Assessment history"],
            ["targets", "Deep scan targets"],
          ]}
        />
        {/* Both stay mounted, so a search or a selection survives switching. */}
        <TabsContent value="history" forceMount>
          <RecordTable
            {...list.table}
            rows={rows}
            columns={columns}
            rowKey={(s) => s.id}
            noun={["assessment", "assessments"]}
            search={{ value: list.search, onChange: list.setSearch, placeholder: "Search target or run ID..." }}
            filters={
              <>
                <OptionSelect
                  value={status}
                  onChange={setStatus}
                  labelOnHover
                  label="Filter by status"
                  className="w-40"
                  options={[{ value: "All", label: "All statuses" }, ...STATUS_GROUPS.map((g) => g.label)]}
                />
                <OptionSelect
                  value={mode}
                  onChange={setMode}
                  labelOnHover
                  label="Filter by workflow"
                  className="w-36"
                  options={[{ value: "All", label: "All workflows" }, ...new Set(data.scans.map((s) => s.mode))]}
                />
              </>
            }
            onRowClick={(s) => actionFor(s)?.run()}
          />
        </TabsContent>
        <TabsContent value="targets" forceMount>
          <DeepScanTargets />
        </TabsContent>
      </Tabs>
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
                  <SeverityLabel value={f.severity} />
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
