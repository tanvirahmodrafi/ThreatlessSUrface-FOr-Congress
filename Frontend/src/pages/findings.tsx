import * as React from "react"
import { Link, useParams, useSearchParams } from "react-router"
import { ArrowRightIcon, ChevronDownIcon, CopyIcon, DownloadIcon, FileTextIcon, PencilIcon, RadarIcon, ServerIcon, XIcon } from "lucide-react"
import { toast } from "sonner"
import { FINDING } from "@/components/findings/finding-columns"
import { FindingEditor } from "@/components/findings/finding-editor"
import { FoundTimeline, type TimelineRow } from "@/components/findings/found-timeline"
import { WeaknessMap } from "@/components/findings/weakness-map"
import { CodeBlock } from "@/components/shared/code-block"
import { SmoothHeight } from "@/components/shared/smooth-height"
import { LoadingLine, PageEnter } from "@/components/shared/page-load"
import { BackLink, NewScanButton } from "@/components/surface/page-actions"
import { Hint, HintButton } from "@/components/surface/hint-button"
import { OptionSelect } from "@/components/surface/option-select"
import { EmptyState, EvidencePill, KeyValue, PageHeader, Panel, PanelHeader, Pill, SeverityLabel } from "@/components/surface/primitives"
import { RecordTable, type Column } from "@/components/surface/record-table"
import { FactStrip } from "@/components/surface/scan-summary"
import { Segmented } from "@/components/surface/segmented"
import { useLoad, usePage, usePageSize } from "@/hooks/use-load"
import { readableError } from "@/lib/api/errors"
import { fetchVulnerabilities, fetchVulnerabilityById, vulnToFinding } from "@/lib/api/vulnerabilities"
import { dayNumber, dayText, shortDay } from "@/lib/days"
import { download, isOpen } from "@/lib/helpers"
import { SEVERITIES } from "@/lib/report-hosts"
import { assetPath, findingPath, ROUTES } from "@/lib/routes"
import { useSurface } from "@/lib/store"
import { WORKFLOW_STATES, type Finding } from "@/lib/types"
import { cn } from "@/lib/utils"
import { useOrg } from "@/providers/org-provider"

const loadFindings = () =>
  fetchVulnerabilities({ pageSize: 5000 }).then((r) =>
    r.data
      .filter((v) => v.severity !== "info")
      .map(vulnToFinding)
      .sort((a, b) => b.score - a.score),
  )

const ALL = "all"

/** The values of a filter, after the choice that shows everything. */
const choices = (all: string, values: readonly string[]) => [{ value: ALL, label: all }, ...values.map((value) => ({ value, label: value }))]

const SEVERITY_CHOICES = [{ value: ALL, label: "All severities" }, ...SEVERITIES.map((value) => ({ value, label: <SeverityLabel value={value} /> }))]
const STATUS_CHOICES = choices("All statuses", WORKFLOW_STATES)
const EVIDENCE_CHOICES = choices("All evidence", ["Validated", "Evidence-supported", "Detected", "Hypothesised"])

function exportCsv(findings: Finding[]) {
  const rows = [
    ["ID", "Finding", "Asset", "Severity", "Source", "Validation", "Status"],
    ...findings.map((f) => [f.id, f.title, f.assetId, f.severity, f.source, f.validation, f.status]),
  ]
  const csv = rows.map((r) => r.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(",")).join("\n")
  download(csv, "Threatless_Findings.csv", "text/csv")
  toast.success("Findings CSV downloaded")
}

export function FindingsPage() {
  // A new organization starts over: its own findings, and no filters left from the last one.
  return <Findings key={useOrg().activeOrg?.uuid} />
}

function Findings() {
  const { data: surface } = useSurface()
  const { data, error, loading, refreshing, reload, refresh } = useLoad(loadFindings)
  // Links from other pages arrive with the list already narrowed down.
  const [params] = useSearchParams()
  const [search, setSearch] = React.useState(() => params.get("q") ?? "")
  const [severity, setSeverity] = React.useState(ALL)
  const [status, setStatus] = React.useState(() => params.get("status") ?? ALL)
  const [evidence, setEvidence] = React.useState(ALL)
  const [domain, setDomain] = React.useState(ALL)
  const [day, setDay] = React.useState<number | null>(null)
  const [view, setView] = React.useState<"weakness" | "day">("weakness")
  const [grouped, setGrouped] = React.useState(false)
  const [editing, setEditing] = React.useState<Finding[] | null>(null)
  const [pageSize, setPageSize] = usePageSize()
  const [page, setPage] = usePage(JSON.stringify([search, severity, status, evidence, domain, day, grouped]))

  const rows = React.useMemo(() => {
    const query = search.trim().toLowerCase()
    const allows = (chosen: string, value: string) => chosen === ALL || chosen === value
    const matching = data?.filter(
      (f) =>
        `${f.title} ${f.assetId} ${f.category}`.toLowerCase().includes(query) &&
        allows(severity, f.severity) &&
        allows(status, f.status) &&
        allows(evidence, f.validation) &&
        (domain === ALL || f.assetId === domain || f.assetId.endsWith(`.${domain}`)) &&
        (day === null || dayNumber(f.firstSeen) === day),
    )
    if (!matching || !grouped) return matching
    // The worst group first: rows are already sorted, so a title's first row places its group.
    const groups = new Map<string, Finding[]>()
    for (const f of matching) {
      const group = groups.get(f.title)
      if (group) group.push(f)
      else groups.set(f.title, [f])
    }
    return [...groups.values()].flat()
  }, [data, search, severity, status, evidence, domain, day, grouped])

  const timeline = React.useMemo<TimelineRow[]>(
    () =>
      SEVERITIES.map((name) => {
        const findings = (data ?? []).filter((f) => f.severity === name)
        return { name, findings, note: `${findings.filter(isOpen).length} open of ${findings.length}` }
      }),
    [data],
  )

  const columns: Column<Finding>[] = [
    { ...FINDING.finding, className: "w-[32%]" },
    { ...FINDING.severity, className: "w-[10%]" },
    {
      header: "Host",
      className: "w-[20%]",
      cell: (f) => (
        <span className="block truncate font-mono" title={f.assetId}>
          {f.assetId || "-"}
        </span>
      ),
    },
    { ...FINDING.evidence, className: "w-[13%]" },
    { ...FINDING.status, className: "w-[10%]" },
    { ...FINDING.found, className: "w-[10%] text-muted-foreground" },
    {
      header: "",
      className: "w-[5%] text-right",
      cell: (f) => (
        <HintButton variant="ghost" size="icon-sm" hint="Edit" aria-label={`Edit ${f.title} on ${f.assetId}`} onClick={() => setEditing([f])}>
          <PencilIcon />
        </HintButton>
      ),
    },
  ]

  const viewSwitch = (
    <Segmented
      label="Show findings by"
      className="w-42"
      value={view}
      onChange={setView}
      options={[
        { value: "weakness", label: "By weakness" },
        { value: "day", label: "By day" },
      ]}
    />
  )

  // The card and the table arrive together.
  if (!data && !error) return <LoadingLine />

  return (
    <PageEnter>
      <PageHeader
        title="Findings"
        description="Every weakness your scans found, worst first."
        actions={
          <>
            <HintButton hint={rows?.length ? "The findings listed below, for Excel or Sheets" : "There are no findings to export"} variant="outline" disabled={!rows?.length} onClick={() => rows && exportCsv(rows)}>
              <DownloadIcon /> Export CSV
            </HintButton>
            <NewScanButton />
          </>
        }
      />
      {data && (
        <Panel className="relative mb-6">
          {/* Outside the views, so its highlight can slide. They keep the room for it. */}
          <div className="absolute top-6 right-6 z-10">{viewSwitch}</div>
          <SmoothHeight>
            {view === "weakness" ? (
              <WeaknessMap
                findings={data}
                picked={search}
                onPick={setSearch}
                onSeverity={(s) => {
                  setSearch("")
                  setSeverity(s)
                }}
                aside={<span aria-hidden className="h-8 w-42" />}
              />
            ) : (
              <FoundTimeline title="Found per day" rows={timeline} picked={day} onPick={setDay} aside={<span aria-hidden className="h-8 w-42" />} />
            )}
          </SmoothHeight>
        </Panel>
      )}
      <RecordTable
        rows={rows}
        columns={columns}
        rowKey={(f) => f.id}
        noun={["finding", "findings"]}
        loading={loading}
        refreshing={refreshing}
        error={error}
        onRefresh={refresh}
        search={{ value: search, onChange: setSearch, placeholder: "Search finding or host..." }}
        filters={
          <>
            <OptionSelect labelOnHover label="Filter by severity" className="w-36" value={severity} onChange={setSeverity} options={SEVERITY_CHOICES} />
            <OptionSelect labelOnHover label="Filter by status" className="w-36" value={status} onChange={setStatus} options={STATUS_CHOICES} />
            <OptionSelect labelOnHover label="Filter by evidence" className="w-40" value={evidence} onChange={setEvidence} options={EVIDENCE_CHOICES} />
            {surface.domains.length > 1 && (
              <OptionSelect labelOnHover label="Filter by domain" className="w-44" value={domain} onChange={setDomain} options={choices("All domains", surface.domains)} />
            )}
            <HintButton
              hint="Put the same finding on different hosts together"
              variant="outline"
              size="sm"
              aria-pressed={grouped}
              className={cn("text-xs font-normal", grouped && "border-primary text-primary-fg hover:text-primary-fg")}
              onClick={() => setGrouped((g) => !g)}
            >
              <CopyIcon /> Group duplicates
            </HintButton>
            {day !== null && (
              <HintButton hint="Show every day again" variant="outline" size="sm" className="border-primary text-xs font-normal" aria-label={`Found ${dayText(day)}. Show every day again`} onClick={() => setDay(null)}>
                Found {dayText(day)} <XIcon />
              </HintButton>
            )}
          </>
        }
        groupBy={grouped ? (f) => f.title : undefined}
        groupAction={(group) =>
          group.length > 1 && (
            <HintButton hint="Change all of these together" variant="ghost" size="sm" className="text-xs" onClick={() => setEditing(group)}>
              <PencilIcon /> Edit all {group.length}
            </HintButton>
          )
        }
        page={page}
        onPage={setPage}
        pageSize={pageSize}
        onPageSize={setPageSize}
      />
      <FindingEditor findings={editing} onClose={() => setEditing(null)} onSaved={reload} />
    </PageEnter>
  )
}

// ---- One finding ----------------------------------------------------------------

function Evidence({ label, value, wrap }: { label: string; value?: string; wrap?: boolean }) {
  if (!value?.trim()) return null
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold text-foreground">{label}</h3>
      <CodeBlock value={value} wrap={wrap} />
    </section>
  )
}

function RawData({ json }: { json: string }) {
  const [open, setOpen] = React.useState(false)
  const formatted = React.useMemo(() => {
    try {
      return JSON.stringify(JSON.parse(json), null, 2)
    } catch {
      return json
    }
  }, [json])
  return (
    <section>
      <Hint text={open ? "Hide it" : "What the scanner wrote down"}>
      <button
        type="button"
        aria-expanded={open}
        className="flex items-center gap-1.5 rounded-sm text-sm font-semibold text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => setOpen((v) => !v)}
      >
        <ChevronDownIcon className={cn("size-4 transition-transform motion-reduce:transition-none", !open && "-rotate-90")} />
        Raw scanner data
      </button>
      </Hint>
      {open && <CodeBlock value={formatted} wrap className="mt-3" />}
    </section>
  )
}

/** Hosts listed on the timeline, this one included. */
const HOSTS = 5

/** Findings link as "V-12-workspace"; the server knows that finding as 12 in that workspace. A bare id still works. */
function parseFindingRef(ref: string): { id: string; workspace?: string } {
  const m = /^V-(\d+)-(.+)$/.exec(ref)
  return m ? { id: m[1], workspace: m[2] } : { id: ref }
}

export function FindingPage() {
  const ref = useParams().id ?? ""
  return <FindingDetails key={ref} {...parseFindingRef(ref)} />
}

function FindingDetails({ id, workspace }: { id: string; workspace?: string }) {
  const { allData, openModal, setReport } = useSurface()
  const load = React.useCallback(
    () => fetchVulnerabilityById(id, workspace).then((v) => (v ? vulnToFinding(v) : null)),
    [id, workspace],
  )
  const { data: finding, error, loading, reload } = useLoad(load)
  const [editing, setEditing] = React.useState<Finding[] | null>(null)

  if (!finding) {
    if (loading) return <LoadingLine />
    if (error)
      return (
        <Panel>
          <EmptyState title="Could not load this finding" description={readableError(error)} />
          <div className="flex justify-center gap-2 pb-10">
            <BackLink to={ROUTES.findings} label="Findings" />
            <HintButton variant="outline" hint="Ask the engine again" onClick={reload}>
              Try again
            </HintButton>
          </div>
        </Panel>
      )
    return (
      <Panel>
        <EmptyState title="Finding not found" description="It may have been removed, or belong to another organization." />
        <div className="flex justify-center pb-10">
          <BackLink to={ROUTES.findings} label="Findings" />
        </div>
      </Panel>
    )
  }

  const { detail } = finding
  const asset = allData.assets.find((a) => a.host === finding.assetId || a.id === finding.assetId)
  const elsewhere = allData.findings.filter((f) => f.title === finding.title && f.assetId !== finding.assetId)

  return (
    <PageEnter>
      <PageHeader
        title={finding.title}
        description={
          <span className="font-mono text-[13px] [overflow-wrap:anywhere]">{detail?.assetValue || finding.assetId}</span>
        }
        actions={
          <>
            <BackLink to={ROUTES.findings} label="Findings" />
            <HintButton
              variant="outline"
              hint={asset ? "Everything found on this host" : "This host is not in your assets"}
              disabled={!asset}
              onClick={() => {
                setReport("asset", asset?.id ?? null)
                openModal({ type: "report-preview" })
              }}
            >
              <FileTextIcon /> Host report
            </HintButton>
            <HintButton hint="Change its status, owner and due date" variant="outline" onClick={() => setEditing([finding])}>
              <PencilIcon /> Edit
            </HintButton>
            <HintButton
              hint={asset ? "Run a deep scan to check if this is fixed" : "This host is not in your assets"}
              disabled={!asset}
              onClick={() => asset && openModal({ type: "deep-start", assetId: asset.id })}
            >
              <RadarIcon /> Scan host again
            </HintButton>
          </>
        }
      />

      <Panel className="mb-6">
        {elsewhere.length > 0 && (
          <FoundTimeline
            title={`Also on ${elsewhere.length} other ${elsewhere.length === 1 ? "host" : "hosts"}`}
            mono
            rows={[finding, ...elsewhere].slice(0, HOSTS).map((f) => ({
              name: f.assetId,
              to: f === finding ? undefined : findingPath(f.id),
              note: f === finding ? "This one" : f.status,
              findings: [f],
            }))}
          />
        )}
        <FactStrip
          className={cn("grid-cols-2 lg:grid-cols-4", elsewhere.length === 0 && "border-t-0")}
          facts={[
            ["Severity", <SeverityLabel key="severity" value={finding.severity} />],
            ["Status", finding.status],
            ["Owner", finding.owner],
            ["Found", shortDay(finding.firstSeen)],
          ]}
        />
      </Panel>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <Panel className="min-w-0 gap-7 p-6">
          <section>
            <h3 className="mb-2 text-sm font-semibold text-foreground">What was found</h3>
            <p className="max-w-[75ch] text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{finding.evidence}</p>
          </section>
          <Evidence label="Proof" value={detail?.poc} wrap />
          <Evidence label="Request sent" value={detail?.request} />
          <Evidence label="Response received" value={detail?.response} />
          <section>
            <h3 className="mb-2 text-sm font-semibold text-foreground">What to do</h3>
            <p className="max-w-[75ch] text-sm leading-relaxed text-muted-foreground">
              Review who can reach this and what it trusts, apply the fix in the application or its setup, then scan the host again to check that it worked.
              {finding.validation !== "Validated" && " This one has not been validated, so confirm it is real first."}
            </p>
          </section>
          {detail?.rawJson && <RawData json={detail.rawJson} />}
        </Panel>

        <div className="min-w-0 space-y-6">
          <Panel>
            <PanelHeader title="Details" />
            {asset && (
              <div className="px-5 pt-5">
                <HintButton hint="See everything about this host"
                  asChild
                  variant="outline"
                  className="group h-10 w-full border-primary/30 bg-primary/10 px-3 font-semibold text-primary-fg hover:bg-primary/16 hover:text-primary-fg dark:border-primary/30 dark:bg-primary/10 dark:hover:bg-primary/16"
                >
                  <Link to={assetPath(asset.id)}>
                    <ServerIcon /> Open host
                    <ArrowRightIcon className="ml-auto transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
                  </Link>
                </HintButton>
              </div>
            )}
            <div className="px-5 py-2">
              <KeyValue label="Host" value={finding.assetId || "-"} mono />
              <KeyValue label="Evidence" value={<EvidencePill value={finding.validation} />} />
              <KeyValue label="Scanner confidence" value={detail?.confidence || "-"} />
              <KeyValue label="Found by" value={finding.source} />
              <KeyValue label="Rule" value={detail?.info || "-"} mono />
              <KeyValue label="Workspace" value={detail?.workspace || "-"} mono />
              <KeyValue label="Finding ID" value={finding.detail?.engineId ? String(finding.detail.engineId) : finding.id} mono />
              {!!detail?.tags.length && (
                <KeyValue
                  label="Tags"
                  value={
                    <span className="flex flex-wrap justify-end gap-1">
                      {detail.tags.map((t) => (
                        <Pill key={t}>{t}</Pill>
                      ))}
                    </span>
                  }
                />
              )}
            </div>
          </Panel>
        </div>
      </div>
      <FindingEditor findings={editing} onClose={() => setEditing(null)} onSaved={reload} />
    </PageEnter>
  )
}
