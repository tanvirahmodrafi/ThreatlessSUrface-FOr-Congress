import * as React from "react"
import { Link, useNavigate, useSearchParams } from "react-router"
import { EyeIcon, PencilIcon, PlusIcon, XIcon } from "lucide-react"
import { HostEditor } from "@/components/assets/host-editor"
import { ReachMap, reachOf } from "@/components/assets/reach-map"
import { NewScanButton } from "@/components/surface/page-actions"
import { HintButton } from "@/components/surface/hint-button"
import { OptionSelect } from "@/components/surface/option-select"
import { PageHeader, Panel, Pill, SeverityLabel } from "@/components/surface/primitives"
import { nextSort, RecordTable, Stacked, type Column, type Sort } from "@/components/surface/record-table"
import { FilterStrip, Lead } from "@/components/surface/scan-summary"
import { SeverityBlocks, type BlockSeverity } from "@/components/surface/severity-blocks"
import { Checkbox } from "@/components/ui/checkbox"
import { useListControls } from "@/hooks/use-list-controls"
import { dayNumber, shortDay, todayNumber } from "@/lib/days"
import { isOpen } from "@/lib/helpers"
import { SEVERITIES } from "@/lib/report-hosts"
import { assetPath } from "@/lib/routes"
import { useSurface } from "@/lib/store"
import type { Asset, Finding } from "@/lib/types"
import { useOrg } from "@/providers/org-provider"

const ALL = "all"

/** First seen in the last seven days, today included. */
const isNew = (a: Asset) => (dayNumber(a.discovered) ?? 0) > todayNumber() - 7

const isOffline = (a: Asset) => a.reach !== "HTTP reachable"

function countBySeverity(findings: Finding[]) {
  const counts: Partial<Record<BlockSeverity, number>> = {}
  for (const f of findings) {
    const key = f.severity.toLowerCase() as BlockSeverity
    counts[key] = (counts[key] ?? 0) + 1
  }
  return counts
}

const NO_FINDINGS: Finding[] = []

export function AttackSurfacePage() {
  // A new organization starts over, with no filters or ticks left from the last one.
  return <AttackSurface key={useOrg().activeOrg?.uuid} />
}

function AttackSurface() {
  const { data, openModal } = useSurface()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [view, setView] = React.useState(() => params.get("view"))
  const [reach, setReach] = React.useState<string | null>(null)
  const [priority, setPriority] = React.useState(ALL)
  const [domain, setDomain] = React.useState(() => params.get("domain") ?? ALL)
  const [sort, setSort] = React.useState<Sort>({ field: "priority", direction: "asc" })
  const [picked, setPicked] = React.useState<ReadonlySet<string>>(new Set())
  const [editing, setEditing] = React.useState<Asset[] | null>(null)
  const list = useListControls(JSON.stringify([view, reach, priority, domain, sort]))

  const findings = React.useMemo(() => {
    const byHost = new Map<string, Finding[]>()
    for (const f of data.findings) {
      const host = byHost.get(f.assetId)
      if (host) host.push(f)
      else byHost.set(f.assetId, [f])
    }
    return byHost
  }, [data.findings])
  const found = (a: Asset) => findings.get(a.id) ?? NO_FINDINGS

  const atRisk = (a: Asset) => found(a).some((f) => isOpen(f) && (f.severity === "Critical" || f.severity === "High"))
  const views: { label: string; color: string; test: (a: Asset) => boolean }[] = [
    { label: "At risk", color: "var(--negative)", test: atRisk },
    { label: "New this week", color: "var(--info)", test: isNew },
    { label: "Awaiting review", color: "var(--warning)", test: (a) => a.scope === "Review" },
    { label: "Offline", color: "var(--quiet)", test: isOffline },
  ]
  const shown = views.find((v) => v.label === view)

  const compare = (a: Asset, b: Asset) => {
    if (sort.field === "host") return a.host.localeCompare(b.host)
    if (sort.field === "findings") return found(a).length - found(b).length
    if (sort.field === "seen") return a.lastSeen.localeCompare(b.lastSeen)
    return SEVERITIES.indexOf(a.priority) - SEVERITIES.indexOf(b.priority)
  }
  const rows = data.assets
    .filter(
      (a) =>
        `${a.host} ${a.ip} ${a.technologies.join(" ")}`.toLowerCase().includes(list.query) &&
        (!shown || shown.test(a)) &&
        (!reach || reachOf(a) === reach) &&
        (priority === ALL || a.priority === priority) &&
        (domain === ALL || a.root === domain),
    )
    // Equal hosts: the one with more findings first.
    .sort((a, b) => (sort.direction === "asc" ? compare(a, b) : compare(b, a)) || found(b).length - found(a).length)

  // Only what is on the list counts, so a filter never leaves a hidden host picked.
  const chosen = rows.filter((a) => picked.has(a.id))
  const all = rows.length > 0 && chosen.length === rows.length
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })

  const columns: Column<Asset>[] = [
    {
      header: "",
      head: (
        <Checkbox
          checked={all || (chosen.length > 0 && "indeterminate")}
          disabled={rows.length === 0}
          onCheckedChange={() => setPicked(all ? new Set() : new Set(rows.map((a) => a.id)))}
          aria-label="Select every host"
        />
      ),
      className: "w-[4%]",
      cell: (a) => <Checkbox checked={picked.has(a.id)} onCheckedChange={() => toggle(a.id)} aria-label={`Select ${a.host}`} />,
    },
    {
      header: "Host",
      sort: "host",
      className: "w-[38%]",
      cell: (a) => (
        <div className="flex items-center gap-3">
          <HintButton asChild variant="outline" size="icon-sm" hint="View host">
            <Link to={assetPath(a.id)} aria-label={`View ${a.host}`}>
              <EyeIcon />
            </Link>
          </HintButton>
          <Stacked main={<span className="font-mono text-xs">{a.host}</span>} sub={a.ip} mono title={a.host} />
          {/* Only what is out of the ordinary is marked. */}
          <span className="ml-auto flex shrink-0 gap-1 pr-4">
            {a.scope !== "In scope" && <Pill tone={a.scope === "Review" ? "warning" : "neutral"}>{a.scope}</Pill>}
            {isOffline(a) && <Pill>Offline</Pill>}
          </span>
        </div>
      ),
    },
    {
      header: "Technology",
      className: "w-[20%] text-muted-foreground",
      cell: (a) => (
        <span className="block truncate" title={a.technologies.join(", ")}>
          {a.technologies.join(", ") || "-"}
        </span>
      ),
    },
    {
      header: "Findings",
      sort: "findings",
      className: "w-[14%]",
      cell: (a) => <SeverityBlocks counts={countBySeverity(found(a))} total={found(a).length} noun={["finding", "findings"]} />,
    },
    { header: "Priority", sort: "priority", className: "w-[13%]", cell: (a) => <SeverityLabel value={a.priority} /> },
    { header: "Last seen", sort: "seen", className: "w-[11%] text-muted-foreground", cell: (a) => shortDay(a.lastSeen) },
  ]

  return (
    <>
      <PageHeader
        title="Attack surface"
        description="Everything you have on the internet, most at risk first."
        actions={
          <>
            <HintButton hint="Add a host the scans missed" variant="outline" onClick={() => openModal({ type: "add-asset" })}>
              <PlusIcon /> Add host
            </HintButton>
            <NewScanButton />
          </>
        }
      />
      <Panel className="mb-6">
        <div className="grid gap-x-10 gap-y-6 p-6 lg:grid-cols-[14rem_minmax(0,1fr)]">
          <Lead
            value={data.assets.filter(atRisk).length}
            label="Hosts at risk"
            sub={`of ${data.assets.length.toLocaleString("en-US")} hosts`}
          />
          {data.assets.length > 0 ? (
            <ReachMap
              assets={data.assets}
              reach={reach}
              onReach={setReach}
              priority={priority === ALL ? null : priority}
              onPriority={(p) => setPriority(p ?? ALL)}
            />
          ) : (
            <p className="flex min-h-28 items-center text-sm text-muted-foreground">Run a scan to see what is open.</p>
          )}
        </div>
        <FilterStrip
          items={views.map((v) => ({
            label: v.label,
            color: v.color,
            count: data.assets.filter(v.test).length,
            pressed: view === v.label,
            onPress: () => setView(view === v.label ? null : v.label),
          }))}
        />
      </Panel>
      <RecordTable
        {...list.table}
        rows={rows}
        columns={columns}
        rowKey={(a) => a.id}
        noun={["host", "hosts"]}
        search={{ value: list.search, onChange: list.setSearch, placeholder: "Search hosts..." }}
        sort={sort}
        onSort={(field) => setSort((s) => nextSort(s, field))}
        filters={
          <>
            <OptionSelect
              labelOnHover
              label="Filter by priority"
              className="w-32"
              value={priority}
              onChange={setPriority}
              options={[{ value: ALL, label: "All priorities" }, ...SEVERITIES.map((value) => ({ value, label: <SeverityLabel value={value} /> }))]}
            />
            {data.domains.length > 1 && (
              <OptionSelect
                labelOnHover
              label="Filter by domain"
                className="w-44"
                value={domain}
                onChange={setDomain}
                options={[{ value: ALL, label: "All domains" }, ...new Set([...data.domains, ...(domain === ALL ? [] : [domain])])]}
              />
            )}
            {reach && (
              <HintButton hint="Show every host again" variant="outline" size="sm" className="border-primary text-xs font-normal" aria-label={`${reach}. Show every host again`} onClick={() => setReach(null)}>
                {reach} <XIcon />
              </HintButton>
            )}
          </>
        }
        action={
          chosen.length > 0 && (
            <HintButton hint="Change the ticked hosts together" size="sm" className="motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in" onClick={() => setEditing(chosen)}>
              <PencilIcon /> Edit {chosen.length} {chosen.length === 1 ? "host" : "hosts"}
            </HintButton>
          )
        }
        onRowClick={(a) => navigate(assetPath(a.id))}
        rowClassName={(a) => (picked.has(a.id) ? "bg-primary/6 hover:bg-primary/8" : undefined)}
      />
      <HostEditor hosts={editing} onClose={() => setEditing(null)} />
    </>
  )
}
