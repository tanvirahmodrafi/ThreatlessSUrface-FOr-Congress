import * as React from "react"
import { Link } from "react-router"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { WorkspaceScreenshots } from "@/components/assets/workspace-screenshots"
import { WorkspaceFiles } from "@/components/assets/workspace-files"
import { EngineReports } from "@/components/report/engine-reports"
import { SeveritySpectrum } from "@/components/report/severity-spectrum"
import { EmptyState, Panel, PanelHeader, ScanStatusPill, SeverityPill } from "@/components/surface/primitives"
import { FindingTable, InventoryTable } from "@/components/surface/tables"
import { getWorkspaceFilesSummary, type WorkspaceFilesSummary } from "@/lib/api/workspace-files"
import { assetPath, findingPath } from "@/lib/routes"
import type { Asset, Finding, Scan, Severity, SurfaceData } from "@/lib/types"
import { cn, formatBytes, formatNumber } from "@/lib/utils"

const SEVERITY_RANK: Record<Severity, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 }

/** The assets and findings a scan produced: its workspace's rows, or its domain's when the scan has no workspace. */
export function scanScope(data: SurfaceData, scan: Scan): { assets: Asset[]; findings: Finding[] } {
  const assets = data.assets.filter((a) => (scan.workspace ? a.workspace === scan.workspace : a.root === scan.domain))
  const ids = new Set(assets.map((a) => a.id))
  const findings = data.findings
    .filter((f) => ids.has(f.assetId) || (!!scan.workspace && f.detail?.workspace === scan.workspace))
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.score - a.score)
  return { assets, findings }
}

function Figure({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums text-foreground">{value}</dd>
      {hint && <dd className="text-[11px] text-muted-foreground">{hint}</dd>}
    </div>
  )
}

export function ScanReport({ data, scan, live }: { data: SurfaceData; scan: Scan; live: boolean }) {
  const { assets, findings } = React.useMemo(() => scanScope(data, scan), [data, scan])
  const [tab, setTab] = React.useState("overview")
  const [folder, setFolder] = React.useState("")
  const [files, setFiles] = React.useState<WorkspaceFilesSummary | null>(null)
  const workspace = live ? scan.workspace : undefined

  React.useEffect(() => {
    setTab("overview")
    setFolder("")
    setFiles(null)
    if (!workspace) return
    let cancelled = false
    getWorkspaceFilesSummary(workspace)
      .then((s) => !cancelled && setFiles(s))
      .catch(() => !cancelled && setFiles(null))
    return () => {
      cancelled = true
    }
  }, [workspace, scan.id])

  const reachable = assets.filter((a) => a.reach === "HTTP reachable").length
  const ports = new Set(assets.flatMap((a) => a.ports.map((p) => `${a.id}:${p}`))).size
  const tech = React.useMemo(() => {
    const m = new Map<string, number>()
    for (const a of assets) for (const t of a.technologies) m.set(t, (m.get(t) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [assets])
  const categories = Object.entries(files?.byCategory ?? {}).sort((a, b) => b[1] - a[1])
  const maxCat = categories[0]?.[1] ?? 1
  const hostOf = (id: string) => assets.find((a) => a.id === id)?.host ?? "–"

  const openFolder = (cat: string) => {
    setFolder(cat === "(root)" ? "" : cat)
    setTab("output")
  }

  const needsEngine = (
    <Panel>
      <EmptyState title="Engine data only" description="Stored output appears for scans run by the Tango engine." />
    </Panel>
  )

  return (
    <article className="min-w-0">
      <header className="mb-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 className="font-mono text-2xl font-semibold tracking-tight [overflow-wrap:anywhere] md:text-3xl">{scan.domain}</h2>
          <ScanStatusPill value={scan.status} />
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">
          {scan.mode} scan, started {scan.started}
          {scan.workspace && scan.workspace !== scan.domain ? ` in workspace ${scan.workspace}` : ""}
        </p>
        <div className="mt-5">
          <SeveritySpectrum findings={findings} />
        </div>
      </header>

      <Tabs value={tab} onValueChange={setTab} className="gap-5">
        <div className="overflow-x-auto overflow-y-hidden border-b pb-1.5">
          <TabsList variant="line" className="h-10 gap-1">
            {[
              ["overview", "Overview"],
              ["findings", `Findings ${findings.length}`],
              ["assets", `Assets ${assets.length}`],
              ["screenshots", files ? `Screenshots ${files.screenshots}` : "Screenshots"],
              ["output", files ? `Output ${formatNumber(files.files)}` : "Output"],
              ["reports", "Engine reports"],
            ].map(([value, label]) => (
              <TabsTrigger key={value} value={value} className="px-3 text-xs data-active:after:bg-brand">
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        <TabsContent value="overview" className="space-y-4">
          <Panel className="px-5 py-4">
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 xl:grid-cols-6">
              <Figure label="Hosts" value={formatNumber(assets.length)} />
              <Figure label="HTTP reachable" value={formatNumber(reachable)} />
              <Figure label="Open ports" value={formatNumber(ports)} />
              <Figure label="Technologies" value={formatNumber(tech.length)} />
              <Figure label="Screenshots" value={files ? formatNumber(files.screenshots) : "–"} />
              <Figure label="Stored output" value={files ? formatNumber(files.files) : "–"} hint={files ? formatBytes(files.bytes) : undefined} />
            </dl>
          </Panel>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <Panel>
              <PanelHeader title="Most severe findings" />
              {findings.length === 0 ? (
                <EmptyState title="No findings" description="This scan did not record any findings." />
              ) : (
                <ul className="divide-y">
                  {findings.slice(0, 8).map((f) => (
                    <li key={f.id}>
                      <Link to={findingPath(f.id)} className="flex items-center gap-3 px-5 py-3 hover:bg-surface-2">
                        <SeverityPill value={f.severity} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-medium text-foreground">{f.title}</span>
                          <span className="block truncate font-mono text-[11px] text-muted-foreground">{hostOf(f.assetId)}</span>
                        </span>
                        <span className="text-xs tabular-nums text-muted-foreground">{f.score}</span>
                      </Link>
                    </li>
                  ))}
                  {findings.length > 8 && (
                    <li>
                      <button
                        type="button"
                        onClick={() => setTab("findings")}
                        className="w-full px-5 py-3 text-left text-xs font-medium text-positive hover:bg-surface-2"
                      >
                        All {findings.length} findings
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </Panel>

            <div className="space-y-4">
              <Panel>
                <PanelHeader title="Technologies" />
                {tech.length === 0 ? (
                  <EmptyState title="None detected" description="No technology fingerprints for these hosts." />
                ) : (
                  <ul className="flex flex-wrap gap-1.5 p-5">
                    {tech.slice(0, 24).map(([t, n]) => (
                      <li key={t} className="flex items-center gap-1.5 rounded-md border bg-surface-2 px-2 py-1 text-xs">
                        {t}
                        <span className="tabular-nums text-muted-foreground">{n}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>

              {workspace && categories.length > 0 && (
                <Panel>
                  <PanelHeader title="Output by folder" />
                  <ul className="space-y-1 p-3">
                    {categories.map(([cat, n]) => (
                      <li key={cat}>
                        <button
                          type="button"
                          onClick={() => openFolder(cat)}
                          className="group grid w-full grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 rounded-md px-2 py-1.5 text-left text-xs hover:bg-surface-2"
                        >
                          <span className="truncate font-mono">{cat}</span>
                          <span className="h-1.5 overflow-hidden rounded-full bg-surface-3">
                            <span className="block h-full rounded-full bg-brand" style={{ width: `${Math.max(4, (n / maxCat) * 100)}%` }} />
                          </span>
                          <span className="tabular-nums text-muted-foreground">{formatNumber(n)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </Panel>
              )}
            </div>
          </div>

          {assets.length > 0 && (
            <Panel>
              <PanelHeader title="Hosts with the most findings" />
              <ul className="grid gap-px bg-border sm:grid-cols-2 xl:grid-cols-3">
                {[...assets]
                  .map((a) => [a, findings.filter((f) => f.assetId === a.id)] as const)
                  .filter(([, fs]) => fs.length > 0)
                  .sort((x, y) => y[1].length - x[1].length)
                  .slice(0, 6)
                  .map(([a, fs]) => (
                    <li key={a.id} className="bg-card">
                      <Link to={assetPath(a.id)} className="block px-5 py-3 hover:bg-surface-2">
                        <span className="block truncate font-mono text-xs text-foreground">{a.host}</span>
                        <span className="mt-1 flex gap-2">
                          {(["Critical", "High", "Medium", "Low"] as Severity[]).map((s) => {
                            const n = fs.filter((f) => f.severity === s).length
                            return n ? (
                              <span key={s} className={cn("text-[11px] tabular-nums text-muted-foreground")}>
                                {n} {s.toLowerCase()}
                              </span>
                            ) : null
                          })}
                        </span>
                      </Link>
                    </li>
                  ))}
              </ul>
            </Panel>
          )}
        </TabsContent>

        <TabsContent value="findings">
          <Panel className="overflow-x-auto">
            {findings.length ? (
              <FindingTable findings={findings} />
            ) : (
              <EmptyState title="No findings" description="This scan did not record any findings." />
            )}
          </Panel>
        </TabsContent>

        <TabsContent value="assets">
          <Panel className="overflow-x-auto">
            {assets.length ? <InventoryTable assets={assets} /> : <EmptyState title="No assets" description="This scan did not record any hosts." />}
          </Panel>
        </TabsContent>

        <TabsContent value="screenshots">{workspace ? <WorkspaceScreenshots workspace={workspace} /> : needsEngine}</TabsContent>

        <TabsContent value="output">
          {workspace ? (
            <Panel className="p-5">
              <WorkspaceFiles workspace={workspace} initialPath={folder} />
            </Panel>
          ) : (
            needsEngine
          )}
        </TabsContent>

        <TabsContent value="reports">{workspace ? <EngineReports workspace={workspace} /> : needsEngine}</TabsContent>
      </Tabs>
    </article>
  )
}
