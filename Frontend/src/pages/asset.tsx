import { Link, useNavigate, useParams } from "react-router"
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CodeIcon,
  DownloadIcon,
  FileTextIcon,
  LayersIcon,
  SparklesIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { OptionSelect } from "@/components/surface/option-select"
import {
  EmptyState,
  Eyebrow,
  KeyValue,
  Notice,
  PageHeader,
  Panel,
  PanelHeader,
  Pill,
  ReachPill,
  ScanStatusPill,
  ScopePill,
  SeverityPill,
} from "@/components/surface/primitives"
import { FindingTable, RecordTable, StatusCodePill } from "@/components/surface/tables"
import { download, findingsFor, serviceName, snapshot } from "@/lib/helpers"
import { ROUTES } from "@/lib/routes"
import { useSurface } from "@/lib/store"
import { WorkspaceScreenshots } from "@/components/assets/workspace-screenshots"
import type { Asset, Priority, Scope } from "@/lib/types"

const TABS = [
  ["intelligence", "Intelligence"],
  ["network", "Network & DNS"],
  ["technology", "Technologies"],
  ["endpoints", "Endpoints"],
  ["parameters", "Parameters"],
  ["content", "Crawling & fuzzing"],
  ["findings", "Findings"],
  ["evidence", "Evidence & history"],
  ["screenshots", "Screenshots"],
] as const

function RecordPanel({ title, description, children, count }: { title: string; description: string; count: number; children: React.ReactNode }) {
  return (
    <Panel>
      <PanelHeader title={title} description={description} action={<Pill>{count} records</Pill>} />
      {children}
    </Panel>
  )
}

export function AssetPage() {
  const { id } = useParams()
  const { allData } = useSurface()
  const asset = allData.assets.find((a) => a.id === id)
  if (!asset) {
    return (
      <Panel>
        <EmptyState title="Asset not found" description="It may have been removed, or the inventory is still loading." />
        <div className="flex justify-center pb-8">
          <Button asChild variant="outline">
            <Link to={ROUTES.attackSurface}>
              <ArrowLeftIcon /> Back to inventory
            </Link>
          </Button>
        </div>
      </Panel>
    )
  }
  // Keyed so the selected tab resets when moving between assets.
  return <AssetDetail key={asset.id} asset={asset} />
}

function AssetDetail({ asset: a }: { asset: Asset }) {
  const { live, allData: data, updateAsset, openModal, setReport } = useSurface()
  const navigate = useNavigate()
  const findings = findingsFor(data, a.id)
  const reachable = a.reach === "HTTP reachable"
  const history = data.scans.filter((s) => s.domain === a.root || s.domain === a.host).slice(0, 6)
  const rootStatus = a.endpoints.find((e) => e.path === "/")?.status ?? a.endpoints[0]?.status
  const httpStatus = reachable ? (rootStatus ? String(rootStatus) : "Responding") : "No response"

  return (
    <>
      <PageHeader
        title={<span className="font-mono">{a.host}</span>}
        description={`Asset record · ${a.root} · Last observed ${a.lastSeen}`}
        actions={
          <>
            <Button variant="outline" onClick={() => navigate(ROUTES.attackSurface)}>
              <ArrowLeftIcon /> Inventory
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setReport("asset", a.id)
                openModal({ type: "report-preview" })
              }}
            >
              <FileTextIcon /> Asset report
            </Button>
            <Button onClick={() => openModal({ type: "deep-start", assetId: a.id })}>
              <SparklesIcon /> Deep scan
            </Button>
          </>
        }
      />

      <Panel className="mb-5 flex-row flex-wrap items-center justify-between gap-4 px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <ScopePill value={a.scope} />
          <SeverityPill value={a.priority} />
          <ReachPill reachable={reachable} long />
          <span className="text-[11px] text-quiet">{a.classify}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-quiet">Scope</span>
          <OptionSelect<Scope>
            value={a.scope}
            label={`Scope for ${a.host}`}
            className="w-32"
            options={["In scope", "Review", "Out of scope"]}
            onChange={(scope) => {
              updateAsset(a.id, { scope })
              toast.success("Asset policy updated")
            }}
          />
          <span className="ml-2 text-[11px] text-quiet">Priority</span>
          <OptionSelect<Priority>
            value={a.priority}
            label={`Priority for ${a.host}`}
            className="w-28"
            options={["Critical", "High", "Medium", "Low"]}
            onChange={(priority) => {
              updateAsset(a.id, { priority })
              toast.success("Asset policy updated")
            }}
          />
        </div>
      </Panel>

      <Tabs defaultValue="intelligence" className="gap-5">
        <div className="overflow-x-auto overflow-y-hidden border-b pb-1.5">
          <TabsList variant="line" className="h-10 gap-1">
            {TABS.map(([value, label]) => (
              <TabsTrigger key={value} value={value} className="px-3 text-xs data-active:after:bg-brand">
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        <TabsContent value="intelligence">
          <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
            <Panel>
              <PanelHeader title="Asset intelligence" description="Consolidated Tango mapping and technical context" />
              <div className="grid grid-cols-2 gap-px border-b bg-border md:grid-cols-4">
                {(
                  [
                    ["HTTP status", httpStatus],
                    ["IP address", a.ip],
                    ["Open ports", a.ports.length],
                    ["Technologies", a.technologies.length],
                    ["Endpoints", a.endpoints.length],
                    ["Parameters", a.params.length],
                    ["Crawled paths", a.content.length],
                    ["Findings", findings.length],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label} className="bg-card px-5 py-4">
                    <div className="text-[11px] text-quiet">{label}</div>
                    <div className="mt-1 font-mono text-sm text-foreground">{value}</div>
                  </div>
                ))}
              </div>
              <div className="p-5">
                <div className="mb-3 text-sm font-semibold">Mapped technologies</div>
                <div className="flex flex-wrap gap-1.5">
                  {a.technologies.map((t) => (
                    <Badge key={t} variant="secondary" className="rounded-md">
                      {t}
                    </Badge>
                  ))}
                </div>
                <div className="mt-6 mb-2 text-sm font-semibold">Asset footprint</div>
                <div className="grid gap-x-6 md:grid-cols-2">
                  <KeyValue label="Public IP" value={a.ip} mono />
                  <KeyValue label="Observed ports" value={a.ports.join(", ")} mono />
                  <KeyValue label="Owner" value={a.owner} />
                  <KeyValue label="Cloud / CDN" value={a.provider} />
                  <KeyValue label="First observed" value={a.discovered} mono />
                  <KeyValue label="Last observed" value={a.lastSeen} mono />
                </div>
              </div>
            </Panel>
            <div className="flex flex-col gap-4">
              <Panel className="border-t-2 border-t-brand p-5">
                <Eyebrow>Deep assessment</Eyebrow>
                <h3 className="mt-2 text-lg font-semibold">{live ? "Deep scan" : "Continuum intelligence"}</h3>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  {live
                    ? "Runs the url flow on this host: fingerprinting, nuclei and thorough Vigolium scanning, optionally with a saved authentication profile."
                    : "Uses Tango's mapped asset context, with optional authenticated testing, to investigate deeper security weaknesses."}
                </p>
                <div className="mt-5 flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Last deep assessment</span>
                  <Pill tone={a.deepDone ? "positive" : "neutral"}>{a.deepDone ? (live ? "Requested" : "Completed") : "Not assessed"}</Pill>
                </div>
                <Button className="mt-4 self-start" onClick={() => openModal({ type: "deep-start", assetId: a.id })}>
                  <SparklesIcon /> Launch deep scan
                </Button>
              </Panel>
              <Panel className="px-5 py-4">
                <div className="mb-2 text-sm font-semibold">Technical observations</div>
                <KeyValue label="DNS records" value={a.dns.length} />
                <KeyValue label="Open services" value={a.ports.length} />
                <KeyValue label="HTTP endpoints" value={a.endpoints.length} />
                <KeyValue label="Parameters" value={a.params.length} />
                <KeyValue label="Crawled paths" value={a.content.length} />
              </Panel>
              <Notice tone="positive" icon={LayersIcon}>
                {live
                  ? `Grouped from ${a.workspace ? `workspace ${a.workspace}` : "the engine inventory"}. Scope, priority and owner changes are saved in this browser.`
                  : "Tango intelligence is preserved as versioned per-asset JSON and reused by Continuum. Original evidence remains linked to the assessment run."}
              </Notice>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="network">
          <div className="grid gap-4 xl:grid-cols-2">
            <Panel>
              <PanelHeader title="DNS intelligence" description="Observed records and resolution data" />
              <RecordTable
                columns={["Record", "Value", "TTL", "Observation"]}
                mono={[1]}
                rows={a.dns.map((d) => [<Pill key="t">{d.type}</Pill>, d.value, d.ttl ? `${d.ttl}s` : "—", a.lastSeen || "—"])}
              />
            </Panel>
            <Panel>
              <PanelHeader title="Network services" description="Port identification · exposure and service visibility" />
              <RecordTable columns={["Port", "Transport", "Likely service"]} mono={[0]} rows={a.ports.map((p) => [p, "TCP", serviceName(p)])} />
            </Panel>
          </div>
          <Notice tone="warning" icon={TriangleAlertIcon} className="mt-4">
            A missing HTTP response does not imply that a host or its non-HTTP services are offline. DNS, service availability, and HTTP
            reachability are recorded separately.
          </Notice>
        </TabsContent>

        <TabsContent value="technology">
          <Panel>
            <PanelHeader title="Technology fingerprint" description="Observed web technologies, applications, middleware and infrastructure" />
            <div className="p-5">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {a.technologies.map((t, i) => {
                  const Icon = i % 2 ? CodeIcon : LayersIcon
                  return (
                    <div key={t} className="rounded-lg border bg-surface-2 p-4">
                      <div className="flex items-center gap-3">
                        <Icon className="size-5 text-positive" />
                        <div>
                          <div className="text-sm font-semibold">{t}</div>
                          <div className="text-[11px] text-quiet">
                            {i === 0 ? "Web / infrastructure" : i === 1 ? "Application stack" : "Infrastructure / delivery"}
                          </div>
                        </div>
                      </div>
                      <div className="mt-4 text-[11px] text-muted-foreground">Evidence from HTTP fingerprinting and response analysis</div>
                      <Pill tone="positive" className="mt-3">
                        Observed
                      </Pill>
                    </div>
                  )
                })}
              </div>
              <div className="mt-6 border-t pt-5">
                <div className="text-sm font-semibold">Technology risk context</div>
                <p className="mt-2 text-xs text-muted-foreground">
                  Software detection alone is not proof of a vulnerability. Version identification and advisory matching require
                  supporting evidence.
                </p>
              </div>
            </div>
          </Panel>
        </TabsContent>

        <TabsContent value="endpoints">
          <RecordPanel
            title="Discovered HTTP endpoints"
            description="Routes and methods recorded during Tango crawling, probing and JavaScript inspection"
            count={a.endpoints.length}
          >
            <RecordTable
              columns={["Route", "Method", "Status", "Content type", "Discovery"]}
              mono={[0]}
              rows={a.endpoints.map((e) => [e.path, <Pill key="m">{e.method}</Pill>, <StatusCodePill key="s" code={e.status} />, e.type, e.source])}
            />
          </RecordPanel>
        </TabsContent>

        <TabsContent value="parameters">
          <RecordPanel
            title="Parameter intelligence"
            description="Parameters identified across URL paths, requests and client-side code"
            count={a.params.length}
          >
            <RecordTable
              columns={["Name", "Location", "Associated endpoint", "Source"]}
              mono={[0, 2]}
              rows={a.params.map((p) => [p.name, p.location, p.endpoint, p.source])}
            />
          </RecordPanel>
        </TabsContent>

        <TabsContent value="content">
          <RecordPanel
            title="Crawling & content discovery"
            description="Discovered directories, files and interesting paths from authorised EASM reconnaissance"
            count={a.content.length}
          >
            <RecordTable
              columns={["Path", "Type", "HTTP status", "Discovery method"]}
              mono={[0]}
              rows={a.content.map((c) => [c.path, c.type, <StatusCodePill key="s" code={c.status} />, c.source])}
            />
          </RecordPanel>
          <Notice tone="warning" icon={TriangleAlertIcon} className="mt-4">
            Discovered directories and HTTP responses are reconnaissance evidence. They are not automatically confirmed vulnerabilities
            or sensitive information leaks.
          </Notice>
        </TabsContent>

        <TabsContent value="findings">
          <Panel>
            <PanelHeader
              title="Asset findings"
              description={live ? "Tango scanner observations for this host" : "Correlated Tango and Continuum observations"}
              action={
                <Button asChild variant="ghost" size="sm" className="text-xs text-positive hover:text-positive">
                  <Link to={ROUTES.findings}>
                    View all findings <ArrowRightIcon />
                  </Link>
                </Button>
              }
            />
            {findings.length ? (
              <FindingTable findings={findings} />
            ) : (
              <EmptyState
                title="No identified findings"
                description={live ? "Run a deep scan on this host to look for vulnerabilities." : "Assess the asset using Tango or Continuum to populate its findings."}
              />
            )}
          </Panel>
        </TabsContent>

        <TabsContent value="evidence">
          <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
            <Panel>
              <PanelHeader
                title="Tango intelligence snapshot"
                description={live ? "Everything recorded for this host, as JSON" : "Versioned JSON context prepared for Continuum"}
              />
              <div className="p-5">
                <Notice tone="positive" className="mb-4">
                  Source · Tango EASM / {a.lastSeen} / Per-asset context
                </Notice>
                <pre className="max-h-[420px] overflow-auto rounded-lg border bg-surface-2 p-4 font-mono text-[11px] leading-relaxed text-muted-foreground">
                  {JSON.stringify(snapshot(data, a), null, 2)}
                </pre>
                <Button
                  variant="outline"
                  className="mt-4"
                  onClick={() => {
                    download(JSON.stringify(snapshot(data, a), null, 2), `${a.host}-tango-intelligence.json`, "application/json")
                    toast.success("Asset intelligence JSON downloaded")
                  }}
                >
                  <DownloadIcon /> Download JSON
                </Button>
              </div>
            </Panel>
            <Panel>
              <PanelHeader title="Assessment history" description="Recorded scan provenance and status" />
              {history.length ? (
                <ol className="relative m-5 border-l pl-5">
                  {history.map((s) => (
                    <li key={s.id} className="relative pb-5 last:pb-0">
                      <span className="absolute top-1 -left-[25px] size-2.5 rounded-full border-2 border-card bg-brand" />
                      <strong className="text-xs">
                        {s.engine} · {s.mode}
                      </strong>
                      <div className="mt-0.5 text-[11px] text-muted-foreground">
                        {s.started} · {s.id}
                      </div>
                      <div className="mt-2">
                        <ScanStatusPill value={s.status} />
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <EmptyState title="No runs" description="No runs for this asset." />
              )}
            </Panel>
          </div>
        </TabsContent>

        <TabsContent value="screenshots">
          {live && a.workspace ? (
            <WorkspaceScreenshots workspace={a.workspace} host={a.host} />
          ) : (
            <Panel>
              <EmptyState title="No screenshots" description="Screenshots come from engine scans and show here in live mode." />
            </Panel>
          )}
        </TabsContent>
      </Tabs>
    </>
  )
}
