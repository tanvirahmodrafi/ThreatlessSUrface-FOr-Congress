import * as React from "react"
import { useNavigate, useParams } from "react-router"
import { DownloadIcon, FileTextIcon, PencilIcon, RadarIcon } from "lucide-react"
import { HintButton } from "@/components/surface/hint-button"
import { HostEditor } from "@/components/assets/host-editor"
import { WorkspaceScreenshots } from "@/components/assets/workspace-screenshots"
import { FINDING } from "@/components/findings/finding-columns"
import { BackLink } from "@/components/surface/page-actions"
import { PageTabs } from "@/components/surface/page-tabs"
import { EmptyState, KeyValue, PageHeader, Panel, PanelHeader, Pill, SeverityLabel } from "@/components/surface/primitives"
import { RecordTable, type Column } from "@/components/surface/record-table"
import { FactStrip, FindingsLead, SeverityRows } from "@/components/surface/scan-summary"
import { StatusCodePill } from "@/components/surface/tables"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import { useListControls } from "@/hooks/use-list-controls"
import { shortDay } from "@/lib/days"
import { download, findingsFor, serviceName, snapshot } from "@/lib/helpers"
import { SEVERITIES } from "@/lib/report-hosts"
import { findingPath, ROUTES } from "@/lib/routes"
import { useSurface } from "@/lib/store"
import type { Asset, Finding } from "@/lib/types"

export function AssetPage() {
  const { id } = useParams()
  const { allData } = useSurface()
  const asset = allData.assets.find((a) => a.id === id)
  if (!asset) {
    return (
      <Panel>
        <EmptyState title="Host not found" description="It may have been removed, or belong to another organization." />
        <div className="flex justify-center pb-10">
          <BackLink to={ROUTES.attackSurface} label="Attack surface" />
        </div>
      </Panel>
    )
  }
  // Keyed so the open tab resets when moving between hosts.
  return <HostDetails key={asset.id} asset={asset} />
}

interface Page {
  path: string
  status: number
  type: string
  source: string
}

/** Every address found on the host, once each. */
function pagesOf(a: Asset): Page[] {
  const pages = new Map<string, Page>()
  for (const page of [...a.endpoints, ...a.content]) if (!pages.has(page.path)) pages.set(page.path, page)
  return [...pages.values()].sort((x, y) => x.path.localeCompare(y.path))
}

const FINDING_COLUMNS: Column<Finding>[] = [
  { ...FINDING.finding, className: "w-[46%]" },
  { ...FINDING.severity, className: "w-[14%]" },
  { ...FINDING.evidence, className: "w-[16%]" },
  { ...FINDING.status, className: "w-[13%]" },
  { ...FINDING.found, className: "w-[11%] text-muted-foreground" },
]

const PAGE_COLUMNS: Column<Page>[] = [
  {
    header: "Page",
    className: "w-[52%]",
    cell: (p) => (
      <span className="block truncate py-1.5 font-mono text-foreground" title={p.path}>
        {p.path}
      </span>
    ),
  },
  { header: "Response", className: "w-[14%]", cell: (p) => <StatusCodePill code={p.status} /> },
  { header: "Type", className: "w-[17%] text-muted-foreground", cell: (p) => <span className="block truncate">{p.type}</span> },
  { header: "Found by", className: "w-[17%] text-muted-foreground", cell: (p) => p.source },
]

/** One list in a tab, with its own search and paging. */
function HostTable<T>({
  rows,
  text,
  ...table
}: {
  rows: T[]
  columns: Column<T>[]
  rowKey: (row: T) => React.Key
  noun: [one: string, many: string]
  /** What the search looks through. */
  text: (row: T) => string
  onRowClick?: (row: T) => void
}) {
  const list = useListControls()
  return (
    <RecordTable
      {...list.table}
      {...table}
      rows={rows.filter((r) => text(r).toLowerCase().includes(list.query))}
      search={{ value: list.search, onChange: list.setSearch, placeholder: `Search ${table.noun[1]}...` }}
    />
  )
}

/** A named group of small facts; left out when there are none. */
function Facts({ title, items }: { title: string; items: React.ReactNode[] }) {
  if (items.length === 0) return null
  return (
    <section>
      <h3 className="mb-2.5 text-xs text-muted-foreground">{title}</h3>
      <div className="flex flex-wrap gap-1.5">
        {items.map((item, i) => (
          <Pill key={i} className="h-7 max-w-full gap-2 px-2.5 text-xs font-medium text-foreground">
            {item}
          </Pill>
        ))}
      </div>
    </section>
  )
}

function Details({ asset: a }: { asset: Asset }) {
  const { allData } = useSurface()
  const bare = a.technologies.length + a.ports.length + a.dns.length === 0
  return (
    <Panel>
      <PanelHeader
        title="Details"
        action={
          <HintButton hint="Download these details as JSON" variant="ghost" size="sm" className="text-xs" onClick={() => download(JSON.stringify(snapshot(allData, a), null, 2), `${a.host}.json`, "application/json")}>
            <DownloadIcon /> JSON
          </HintButton>
        }
      />
      <div className="grid gap-x-12 gap-y-6 px-5 py-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <div>
          <KeyValue label="Domain" value={a.root} mono />
          <KeyValue label="IP address" value={a.ip} mono />
          <KeyValue label="Protection" value={a.provider} />
          <KeyValue label="First seen" value={shortDay(a.discovered)} />
          <KeyValue label="Last seen" value={shortDay(a.lastSeen)} />
        </div>
        <div className="space-y-6 py-2.5">
          <Facts title="Technology" items={a.technologies} />
          <Facts
            title="Open ports"
            items={a.ports.map((p) => (
              <>
                <span className="font-mono">{p}</span>
                {serviceName(p) !== "Observed service" && <span className="font-normal text-muted-foreground">{serviceName(p)}</span>}
              </>
            ))}
          />
          <Facts
            title="DNS"
            items={a.dns.map((d) => (
              <>
                <span className="font-normal text-muted-foreground">{d.type}</span>
                <span className="truncate font-mono">{d.value}</span>
              </>
            ))}
          />
          {bare && <p className="text-sm text-muted-foreground">Nothing recorded yet. Scan this host to learn more.</p>}
        </div>
      </div>
    </Panel>
  )
}

function TabLabel({ text, count }: { text: string; count: number }) {
  return (
    <>
      {text} <span className="text-xs text-quiet tabular-nums">{count}</span>
    </>
  )
}

function HostDetails({ asset: a }: { asset: Asset }) {
  const { allData, openModal, setReport } = useSurface()
  const navigate = useNavigate()
  const [editing, setEditing] = React.useState<Asset[] | null>(null)
  const findings = findingsFor(allData, a.id).sort((x, y) => SEVERITIES.indexOf(x.severity) - SEVERITIES.indexOf(y.severity))
  const pages = pagesOf(a)

  return (
    <>
      <PageHeader
        title={a.host}
        description={`${a.reach === "HTTP reachable" ? "Online" : "Offline"}, last seen ${shortDay(a.lastSeen)}`}
        actions={
          <>
            <BackLink to={ROUTES.attackSurface} label="Attack surface" />
            <HintButton hint="Everything found on this host"
              variant="outline"
              onClick={() => {
                setReport("asset", a.id)
                openModal({ type: "report-preview" })
              }}
            >
              <FileTextIcon /> Host report
            </HintButton>
            <HintButton hint="Change its priority, owner and scope" variant="outline" onClick={() => setEditing([a])}>
              <PencilIcon /> Edit
            </HintButton>
            <HintButton hint="Look closer at this host" onClick={() => openModal({ type: "deep-start", assetId: a.id })}>
              <RadarIcon /> Deep scan
            </HintButton>
          </>
        }
      />

      <Panel className="mb-6">
        <div className="grid gap-x-10 gap-y-6 p-6 lg:grid-cols-[14rem_minmax(0,1fr)]">
          <FindingsLead severe={findings.filter((f) => f.severity === "Critical" || f.severity === "High").length} total={findings.length} />
          <SeverityRows findings={findings} />
        </div>
        <FactStrip
          className="sm:grid-cols-3"
          facts={[
            ["Priority", <SeverityLabel key="priority" value={a.priority} />],
            ["Scope", a.scope],
            ["Owner", a.owner],
          ]}
        />
      </Panel>

      <Tabs defaultValue="findings" className="gap-5">
        <PageTabs
          tabs={[
            ["findings", <TabLabel key="findings" text="Findings" count={findings.length} />],
            ["details", "Details"],
            ["pages", <TabLabel key="pages" text="Pages" count={pages.length} />],
            ["screenshots", "Screenshots"],
          ]}
        />
        <TabsContent value="findings">
          <HostTable
            rows={findings}
            columns={FINDING_COLUMNS}
            rowKey={(f) => f.id}
            noun={["finding", "findings"]}
            text={(f) => `${f.title} ${f.category} ${f.severity}`}
            onRowClick={(f) => navigate(findingPath(f.id))}
          />
        </TabsContent>
        <TabsContent value="details">
          <Details asset={a} />
        </TabsContent>
        <TabsContent value="pages">
          <HostTable rows={pages} columns={PAGE_COLUMNS} rowKey={(p) => p.path} noun={["page", "pages"]} text={(p) => p.path} />
        </TabsContent>
        <TabsContent value="screenshots">
          {a.workspace ? (
            <WorkspaceScreenshots workspace={a.workspace} host={a.host} />
          ) : (
            <Panel>
              <EmptyState title="No screenshots" description="Scan this host to capture its pages." />
            </Panel>
          )}
        </TabsContent>
      </Tabs>
      <HostEditor hosts={editing} onClose={() => setEditing(null)} />
    </>
  )
}
