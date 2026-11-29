import * as React from "react"
import { Link, useNavigate, useParams } from "react-router"
import { ArrowLeftIcon, ArrowRightIcon, ChevronDownIcon, DownloadIcon, FileTextIcon, PlusIcon, SearchIcon, SparklesIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { OptionSelect } from "@/components/surface/option-select"
import {
  ConfidencePill,
  EmptyState,
  EvidencePill,
  Eyebrow,
  KeyValue,
  Notice,
  PageHeader,
  PageSkeleton,
  PaginationBar,
  Panel,
  PanelHeader,
  Pill,
  SeverityPill,
  StatsStrip,
  WorkflowPill,
} from "@/components/surface/primitives"
import { FindingTable } from "@/components/surface/tables"
import { DistributionBar } from "@/components/surface/distribution-bar"
import { download, isOpen } from "@/lib/helpers"
import { assetPath, ROUTES } from "@/lib/routes"
import { useSurface } from "@/lib/store"
import { WORKFLOW_STATES, type Finding, type FindingDetail, type WorkflowState } from "@/lib/types"
import { bulkTriageVulnerabilities, listUsers, triageVulnerability, type ProductUser } from "@/lib/api/product"
import { fetchVulnerabilities, fetchVulnerabilityById, vulnToFinding } from "@/lib/api/vulnerabilities"

function EvidenceBlock({ label, value }: { label: string; value: string }) {
  if (!value?.trim()) return null
  return (
    <div className="mt-4">
      <div className="mb-1.5 text-xs font-semibold">{label}</div>
      <pre className="max-h-64 overflow-auto rounded-lg border bg-surface-2 p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
        {value}
      </pre>
    </div>
  )
}

function ScannerEvidence({ detail }: { detail: FindingDetail }) {
  return (
    <>
      <div className="mt-4 grid gap-x-6 md:grid-cols-2">
        <KeyValue label="Matched on" value={detail.assetValue} mono />
        <KeyValue label="Rule" value={detail.info || "---"} mono />
      </div>
      {detail.tags.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {detail.tags.map((t) => (
            <Pill key={t}>{t}</Pill>
          ))}
        </div>
      )}
      <EvidenceBlock label="Proof of concept" value={detail.poc} />
      <EvidenceBlock label="HTTP request" value={detail.request} />
      <EvidenceBlock label="HTTP response" value={detail.response} />
    </>
  )
}

function RawJsonViewer({ json }: { json: string }) {
  const [open, setOpen] = React.useState(false)
  const formatted = React.useMemo(() => {
    try {
      return JSON.stringify(JSON.parse(json), null, 2)
    } catch {
      return json
    }
  }, [json])
  return (
    <div className="mt-6 border-t pt-4">
      <button
        type="button"
        className="flex w-full items-center gap-1.5 text-left text-sm font-semibold text-foreground"
        onClick={() => setOpen((v) => !v)}
      >
        <ChevronDownIcon className={`size-4 transition-transform ${open ? "" : "-rotate-90"}`} />
        Raw scanner data
      </button>
      {open && (
        <pre className="mt-3 max-h-96 overflow-auto rounded-lg border bg-surface-2 p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
          {formatted}
        </pre>
      )}
    </div>
  )
}

const EVIDENCE_OPTIONS = [
  { value: "All", label: "All evidence" },
  "Validated",
  "Evidence-supported",
  "Detected",
  "Hypothesised",
] as const

export function FindingsPage() {
  const { data, openModal } = useSurface()
  const [findings, setFindings] = React.useState<Finding[]>([])
  const [loading, setLoading] = React.useState(true)
  const [search, setSearch] = React.useState("")
  const [severity, setSeverity] = React.useState("All")
  const [status, setStatus] = React.useState("All")
  const [domain, setDomain] = React.useState("All")
  const [validation, setValidation] = React.useState("All")
  const [selected, setSelected] = React.useState<Set<string>>(new Set())
  const [bulkBusy, setBulkBusy] = React.useState(false)
  const [dedup, setDedup] = React.useState(false)
  const [page, setPage] = React.useState(0)
  const PAGE_SIZE = 50

  React.useEffect(() => {
    let cancelled = false
    setLoading(true)
    fetchVulnerabilities({ pageSize: 5000 })
      .then((res) => {
        if (cancelled) return
        setFindings(res.data.filter((v) => v.severity !== "info").map(vulnToFinding))
      })
      .catch(() => {
        if (!cancelled) setFindings([])
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  React.useEffect(() => setPage(0), [search, severity, status, domain, validation, dedup])

  const domainOptions = React.useMemo(
    () => [{ value: "All", label: "All domains" }, ...data.domains.map((d) => ({ value: d, label: d }))],
    [data.domains],
  )

  const needle = search.toLowerCase()
  const filtered = findings
    .filter((f) => {
      if (!`${f.title} ${f.assetId} ${f.category}`.toLowerCase().includes(needle)) return false
      if (severity !== "All" && f.severity !== severity) return false
      if (status !== "All" && f.status !== status) return false
      if (validation !== "All" && f.validation !== validation) return false
      if (domain !== "All") {
        const host = f.assetId
        if (host !== domain && !host.endsWith("." + domain)) return false
      }
      return true
    })
    .sort((a, b) => b.score - a.score)

  const dedupKey = (f: { title: string; severity: string; category: string }) =>
    `${f.title}::${f.severity}::${f.category}`

  const grouped = React.useMemo(() => {
    const groups = new Map<string, typeof filtered>()
    for (const f of filtered) {
      const key = dedupKey(f)
      const arr = groups.get(key)
      if (arr) arr.push(f)
      else groups.set(key, [f])
    }
    return groups
  }, [filtered])

  const dupCountMap = React.useMemo(() => {
    const m = new Map<string, number>()
    for (const [key, arr] of grouped) m.set(key, arr.length)
    return m
  }, [grouped])

  const displayFindings = dedup ? Array.from(grouped.values()).map((arr) => arr[0]) : filtered

  const totalPages = Math.ceil(displayFindings.length / PAGE_SIZE)
  const pagedFindings = displayFindings.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleAll = () => {
    if (selected.size === displayFindings.length) setSelected(new Set())
    else setSelected(new Set(displayFindings.map((f) => f.id)))
  }

  if (loading) return <PageSkeleton rows={6} />

  const bulkUpdate = async (newStatus: WorkflowState) => {
    setBulkBusy(true)
    const ids = [...selected]
    setFindings((prev) => prev.map((f) => (ids.includes(f.id) ? { ...f, status: newStatus } : f)))
    try {
      await bulkTriageVulnerabilities(ids, { triage_status: newStatus })
      toast.success(`Updated ${ids.length} finding${ids.length === 1 ? "" : "s"} to "${newStatus}"`)
    } catch {
      toast.error("Failed to update findings")
    }
    setSelected(new Set())
    setBulkBusy(false)
  }

  const exportCsv = () => {
    const rows = [
      ["ID", "Finding", "Asset", "Severity", "Source", "Validation", "Status"],
      ...filtered.map((f) => [f.id, f.title, f.assetId, f.severity, f.source, f.validation, f.status]),
    ]
    const csv = rows
      .map((r) => r.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(","))
      .join("\n")
    download(csv, "Threatless_Findings.csv", "text/csv")
    toast.success("Findings CSV downloaded")
  }

  return (
    <>
      <PageHeader
        title="Findings"
        actions={
          <>
            <Button variant="outline" onClick={exportCsv}>
              <DownloadIcon /> Export CSV
            </Button>
            <Button onClick={() => openModal({ type: "scan-new", mode: "Autopilot" })}>
              <PlusIcon /> New scan
            </Button>
          </>
        }
      />
      <StatsStrip
        items={[
          ["Total findings", findings.length],
          ["Critical & high", findings.filter((f) => isOpen(f) && (f.severity === "Critical" || f.severity === "High")).length],
          ["Validated", findings.filter((f) => f.validation === "Validated").length],
          ["Resolved", findings.filter((f) => f.status === "Resolved").length],
        ]}
      />
      <DistributionBar
        title="Findings by severity"
        totalLabel="findings"
        segments={[
          { label: "Critical", count: findings.filter((f) => f.severity === "Critical").length, color: "var(--negative)" },
          { label: "High", count: findings.filter((f) => f.severity === "High").length, color: "var(--warning)" },
          { label: "Medium", count: findings.filter((f) => f.severity === "Medium").length, color: "var(--info)" },
          { label: "Low", count: findings.filter((f) => f.severity === "Low").length, color: "var(--positive)" },
        ]}
      />
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-quiet" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search exposures..."
                aria-label="Search findings"
                className="h-8 w-60 pl-8 text-xs"
              />
            </div>
            <OptionSelect
              value={severity}
              onChange={setSeverity}
              label="Filter by severity"
              className="w-36"
              options={[{ value: "All", label: "All severities" }, "Critical", "High", "Medium", "Low"]}
            />
            <OptionSelect
              value={status}
              onChange={setStatus}
              label="Filter by status"
              className="w-36"
              options={[{ value: "All", label: "All statuses" }, ...WORKFLOW_STATES]}
            />
            <OptionSelect
              value={validation}
              onChange={setValidation}
              label="Filter by evidence"
              className="w-40"
              options={EVIDENCE_OPTIONS}
            />
            {domainOptions.length > 2 && (
              <OptionSelect
                value={domain}
                onChange={setDomain}
                label="Filter by domain"
                className="w-44"
                options={domainOptions}
              />
            )}
            <Button
              size="sm"
              variant={dedup ? "default" : "outline"}
              className="h-8 text-xs"
              onClick={() => setDedup((d) => !d)}
            >
              Group duplicates
            </Button>
          </div>
          <span className="text-[11px] text-quiet">
            {filtered.length} matching{dedup ? ` (${displayFindings.length} unique)` : ""}
          </span>
        </div>

        {displayFindings.length > 0 && (
          <div className="flex items-center gap-3 border-b px-5 py-2">
            <Checkbox
              checked={selected.size === displayFindings.length && displayFindings.length > 0}
              onCheckedChange={toggleAll}
              aria-label="Select all findings"
            />
            {selected.size > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">{selected.size} selected</span>
                <span className="text-xs text-muted-foreground">Set status:</span>
                {WORKFLOW_STATES.map((ws) => (
                  <Button key={ws} size="sm" variant="outline" className="h-6 text-[11px]" disabled={bulkBusy} onClick={() => bulkUpdate(ws)}>
                    {ws}
                  </Button>
                ))}
              </div>
            ) : (
              <span className="text-xs text-muted-foreground">Select findings for bulk actions</span>
            )}
          </div>
        )}

        {displayFindings.length ? (
          <FindingTable findings={pagedFindings} selected={selected} onToggle={toggle} dupCounts={dedup ? dupCountMap : undefined} />
        ) : (
          <EmptyState title="No matching exposures" description="Try another filter or run a new assessment." />
        )}
        <PaginationBar page={page} totalPages={totalPages} onPage={setPage} showing={pagedFindings.length} total={displayFindings.length} />
      </Panel>
    </>
  )
}

export function FindingPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { allData: surfaceData, openModal, setReport } = useSurface()
  const [finding, setFinding] = React.useState<Finding | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [users, setUsers] = React.useState<ProductUser[]>([])

  React.useEffect(() => {
    if (!id) return
    let cancelled = false
    setLoading(true)
    fetchVulnerabilityById(id)
      .then((v) => {
        if (cancelled) return
        setFinding(v ? vulnToFinding(v) : null)
      })
      .catch(() => {
        if (!cancelled) setFinding(null)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [id])

  React.useEffect(() => {
    listUsers({ limit: 100 })
      .then((r) => setUsers(r.users))
      .catch(() => {})
  }, [])

  const ownerOptions = React.useMemo(() => {
    const opts: { value: string; label: string }[] = [{ value: "Unassigned", label: "Unassigned" }]
    for (const u of users) {
      if (u.status !== "active") continue
      opts.push({ value: u.email, label: u.email })
    }
    if (finding && finding.owner !== "Unassigned" && !opts.some((o) => o.value === finding.owner)) {
      opts.push({ value: finding.owner, label: finding.owner })
    }
    return opts
  }, [users, finding])

  const updateTriage = async (updates: Partial<Pick<Finding, "status" | "owner">>) => {
    if (!finding || !id) return
    setFinding((prev) => (prev ? { ...prev, ...updates } : null))
    try {
      const triageData: Record<string, unknown> = {}
      if (updates.status) triageData.triage_status = updates.status
      if (updates.owner) triageData.triage_owner = updates.owner
      await triageVulnerability(id, triageData)
    } catch {
      toast.error("Failed to update finding")
    }
  }

  if (loading) return <PageSkeleton rows={6} />

  if (!finding) {
    return (
      <Panel>
        <EmptyState title="Finding not found" description="It may have been removed, or findings are still loading." />
        <div className="flex justify-center pb-8">
          <Button asChild variant="outline">
            <Link to={ROUTES.findings}>
              <ArrowLeftIcon /> Back to findings
            </Link>
          </Button>
        </div>
      </Panel>
    )
  }

  const asset = surfaceData.assets.find((a) => a.host === finding.assetId || a.id === finding.assetId)

  return (
    <>
      <PageHeader
        title={finding.title}
        description={`${finding.id} · ${finding.category} · First seen ${finding.firstSeen}`}
        actions={
          <>
            <Button variant="outline" onClick={() => navigate(ROUTES.findings)}>
              <ArrowLeftIcon /> Findings
            </Button>
            <Button
              variant="outline"
              disabled={!asset}
              onClick={() => {
                setReport("asset", asset?.id ?? null)
                openModal({ type: "report-preview" })
              }}
            >
              <FileTextIcon /> Asset report
            </Button>
          </>
        }
      />

      <Panel className="mb-5 flex-row flex-wrap items-center justify-between gap-3 px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <SeverityPill value={finding.severity} />
          <EvidencePill value={finding.validation} />
          {finding.detail?.confidence && <ConfidencePill value={finding.detail.confidence} />}
          <WorkflowPill value={finding.status} />
          <Pill>{finding.source}</Pill>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-muted-foreground">Update workflow</span>
          <OptionSelect<WorkflowState>
            value={finding.status}
            label="Update workflow"
            className="w-40"
            options={WORKFLOW_STATES}
            onChange={(status) => {
              updateTriage({ status })
              toast.success("Finding workflow updated")
            }}
          />
        </div>
      </Panel>

      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Panel>
          <PanelHeader title="Technical evidence" description="Traceable observations and validation context" />
          <div className="p-5">
            {finding.evidence && (
              <>
                <Eyebrow>Description</Eyebrow>
                <p className="mt-3 text-sm whitespace-pre-wrap text-foreground">{finding.evidence}</p>
              </>
            )}
            {finding.detail?.info && (
              <>
                <Eyebrow className="mt-5">Reference</Eyebrow>
                <p className="mt-3 text-sm break-words whitespace-pre-wrap text-foreground">{finding.detail.info}</p>
              </>
            )}
            {finding.detail && (finding.detail.poc || finding.detail.request || finding.detail.response) && (
              <Eyebrow className="mt-5">Evidence / PoC</Eyebrow>
            )}
            {finding.detail && <ScannerEvidence detail={finding.detail} />}
            <div className="my-5 border-t" />
            <div className="mb-2 text-sm font-semibold">Recommended response</div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Review access and trust boundaries, apply the relevant application or infrastructure mitigation, and re-run an authorised
              assessment to verify the change.
            </p>
            <div className="my-5 border-t" />
            <div className="mb-2 text-sm font-semibold">Evidence interpretation</div>
            <Notice tone="positive">
              {finding.validation === "Validated"
                ? "Validated by an authorised technical assessment."
                : "This finding reflects the stated detection confidence and should not be treated as proof of exploitability without additional validation."}
            </Notice>
            <Button className="mt-5" disabled={!asset} onClick={() => asset && openModal({ type: "deep-start", assetId: asset.id })}>
              <SparklesIcon /> Reassess asset
            </Button>
            {finding.detail?.rawJson && <RawJsonViewer json={finding.detail.rawJson} />}
          </div>
        </Panel>
        <Panel>
          <PanelHeader title="Exposure context" description="Asset, provenance and lifecycle" />
          <div className="px-5 py-3">
            <KeyValue label="Affected asset" value={asset?.host ?? finding.assetId ?? "Unknown"} mono />
            <div className="flex items-center justify-between border-b py-2 text-sm">
              <span className="text-muted-foreground">Risk score</span>
              <div className="flex items-center gap-2">
                <span className="font-medium">{finding.score}</span>
                <div className="h-1.5 w-16 rounded-full bg-surface-2">
                  <div
                    className={`h-full rounded-full ${finding.score >= 80 ? "bg-red-500" : finding.score >= 60 ? "bg-orange-500" : finding.score >= 40 ? "bg-yellow-500" : "bg-green-500"}`}
                    style={{ width: `${finding.score}%` }}
                  />
                </div>
                <span className="text-xs text-muted-foreground">/ 100</span>
              </div>
            </div>
            <KeyValue label="Severity" value={finding.severity} />
            <KeyValue label="Detected by" value={finding.source} />
            <KeyValue label="Validation" value={finding.validation} />
            {finding.detail && <KeyValue label="Scanner confidence" value={finding.detail.confidence || "---"} />}
            {finding.detail && <KeyValue label="Workspace" value={finding.detail.workspace} mono />}
            <KeyValue label="First seen" value={finding.firstSeen} />
            <div className="flex items-center justify-between border-b py-2 text-sm">
              <span className="text-muted-foreground">Owner</span>
              <OptionSelect
                value={finding.owner}
                label="Assign owner"
                className="w-48"
                options={ownerOptions}
                onChange={(owner) => {
                  updateTriage({ owner })
                  toast.success("Owner updated")
                }}
              />
            </div>
            <KeyValue label="Target resolution" value={finding.due} />
            <Button variant="outline" className="mt-4 mb-2" disabled={!asset} onClick={() => asset && navigate(assetPath(asset.id))}>
              Open asset <ArrowRightIcon />
            </Button>
          </div>
        </Panel>
      </div>
    </>
  )
}
