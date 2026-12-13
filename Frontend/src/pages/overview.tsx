import * as React from "react"
import { Link, useNavigate } from "react-router"
import {
  AlertCircleIcon,
  ArrowRightIcon,
  FileTextIcon,
  Loader2Icon,
  PlusIcon,
  RadarIcon,
  SettingsIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableHeader, TableRow } from "@/components/ui/table"
import {
  EmptyState,
  Eyebrow,
  EvidencePill,
  Notice,
  PageSkeleton,
  Panel,
  PanelHeader,
  ReachPill,
  ScanStatusPill,
  ScopePill,
  SeverityPill,
} from "@/components/surface/primitives"
import { Td, Th } from "@/components/surface/tables"
import { isOpen } from "@/lib/helpers"
import { assetPath, findingPath, ROUTES } from "@/lib/routes"
import { useSurface } from "@/lib/store"
import type { Finding } from "@/lib/types"
import { cn } from "@/lib/utils"
import { fetchVulnerabilities, fetchVulnerabilitySummary, vulnToFinding } from "@/lib/api/vulnerabilities"
import type { VulnerabilitySummary } from "@/lib/api-types/vulnerability"
import {
  fetchScoredAssets,
  fetchWorkspaces,
  fetchCtemScans,
  type EngineAsset,
  type EngineWorkspace,
  type EngineScan,
} from "@/lib/live/engine"
import { fetchSystemStats } from "@/lib/api/stats"
import type { SystemStats } from "@/lib/api-types/stats"
import { useAlerts } from "@/hooks/use-alerts"
import { AlertTable } from "@/components/surface/alert-table"

function SeverityDonut({ summary }: { summary: VulnerabilitySummary }) {
  const segments = [
    { label: "Critical", count: summary.bySeverity.critical, color: "var(--negative)" },
    { label: "High", count: summary.bySeverity.high, color: "var(--warning)" },
    { label: "Medium", count: summary.bySeverity.medium, color: "var(--info)" },
    { label: "Low", count: summary.bySeverity.low, color: "var(--positive)" },
    { label: "Info", count: summary.bySeverity.info, color: "var(--quiet)" },
  ]
  const total = segments.reduce((s, seg) => s + seg.count, 0) || 1
  let offset = 0
  const radius = 40
  const circumference = 2 * Math.PI * radius
  return (
    <div className="flex items-center gap-6">
      <svg viewBox="0 0 100 100" className="size-32 shrink-0" role="img" aria-label="Severity breakdown">
        {segments.map((seg) => {
          const dash = (seg.count / total) * circumference
          const gap = circumference - dash
          const currentOffset = offset
          offset += dash
          if (seg.count === 0) return null
          return (
            <circle
              key={seg.label}
              cx="50"
              cy="50"
              r={radius}
              fill="none"
              stroke={seg.color}
              strokeWidth="12"
              strokeDasharray={`${dash} ${gap}`}
              strokeDashoffset={-currentOffset}
              strokeLinecap="butt"
              transform="rotate(-90 50 50)"
            />
          )
        })}
        <text x="50" y="47" textAnchor="middle" fontSize="18" fontWeight="700" fill="var(--foreground)" className="tabular-nums">
          {summary.securityTotal}
        </text>
        <text x="50" y="60" textAnchor="middle" fontSize="8" fill="var(--quiet)">
          FINDINGS
        </text>
      </svg>
      <div className="grid gap-2">
        {segments.map((seg) => (
          <div key={seg.label} className="flex items-center gap-2 text-xs">
            <span className="size-2.5 rounded-full" style={{ background: seg.color }} />
            <span className="text-muted-foreground">{seg.label}</span>
            <span className="font-semibold tabular-nums">{seg.count}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function PanelLink({ to, children }: { to: string; children: React.ReactNode }) {
  return (
    <Button asChild variant="ghost" size="sm" className="text-xs text-positive hover:text-positive">
      <Link to={to}>
        {children} <ArrowRightIcon />
      </Link>
    </Button>
  )
}

/** Maps an attack-surface score (0–100, higher = more exposed) to a brand-token
 *  color and a plain-language band for the executive read. */
function scoreBand(score: number): { color: string; label: string } {
  if (score >= 75) return { color: "var(--negative)", label: "Critical" }
  if (score >= 50) return { color: "var(--warning)", label: "Elevated" }
  if (score >= 25) return { color: "var(--info)", label: "Moderate" }
  return { color: "var(--positive)", label: "Low" }
}

const CTEM_PHASES = ["discovery", "scoping", "easm", "triage", "deep_scan", "reporting"] as const
const PHASE_LABEL: Record<string, string> = {
  discovery: "Discovery",
  scoping: "Scoping",
  easm: "EASM",
  triage: "Triage",
  deep_scan: "Deep scan",
  reporting: "Reporting",
  complete: "Complete",
}

/** Status word + brand-token color for a CTEM scan's lifecycle state. */
function scanState(status: string): { label: string; color: string } {
  switch (status) {
    case "running":
      return { label: "Running", color: "var(--info)" }
    case "awaiting_input":
      return { label: "Awaiting input", color: "var(--warning)" }
    case "completed":
      return { label: "Completed", color: "var(--positive)" }
    case "failed":
      return { label: "Failed", color: "var(--negative)" }
    case "cancelled":
      return { label: "Cancelled", color: "var(--negative)" }
    default:
      return { label: "Pending", color: "var(--quiet)" }
  }
}

/** Workspaces ranked by attack-surface risk score - the portfolio (CISO) view. */
function WorkspaceRiskPortfolio({ workspaces }: { workspaces: EngineWorkspace[] }) {
  const ranked = [...workspaces].sort((a, b) => b.risk_score - a.risk_score).slice(0, 6)
  return (
    <div className="grid gap-3.5 px-5 pt-3 pb-5">
      {ranked.map((w) => {
        const score = Math.round(w.risk_score)
        const band = scoreBand(score)
        const severe = w.vuln_critical + w.vuln_high
        return (
          <div key={w.name} className="grid grid-cols-[1fr_auto] items-center gap-4">
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-mono text-xs font-medium">{w.name}</span>
                <span className="shrink-0 text-[10px] font-semibold tracking-wide uppercase" style={{ color: band.color }}>
                  {band.label}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3">
                <span className="block h-full rounded-full" style={{ width: `${Math.max(4, score)}%`, background: band.color }} />
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-quiet">
                <span>{w.total_assets.toLocaleString("en-US")} assets</span>
                {severe > 0 && <span style={{ color: "var(--warning)" }}>· {severe} high/critical</span>}
              </div>
            </div>
            <span className="w-8 text-right font-mono text-base font-semibold tabular-nums" style={{ color: band.color }}>
              {score}
            </span>
          </div>
        )
      })}
    </div>
  )
}

/** Per-scan CTEM phase tracker (discovery -> reporting) for active and recent scans. */
function CtemPipeline({ scans }: { scans: EngineScan[] }) {
  const shown = [...scans]
    .sort((a, b) => {
      const rank = (s: EngineScan) => (s.status === "running" || s.status === "awaiting_input" ? 0 : 1)
      if (rank(a) !== rank(b)) return rank(a) - rank(b)
      return (b.updated_at || b.created_at || "").localeCompare(a.updated_at || a.created_at || "")
    })
    .slice(0, 4)
  return (
    <div className="grid gap-4 px-5 pt-3 pb-5">
      {shown.map((s) => {
        const total = s.total_phases || CTEM_PHASES.length
        const done = s.status === "completed" ? total : s.completed_phases ?? 0
        const active = s.status === "running" || s.status === "awaiting_input" ? done : -1
        const st = scanState(s.status)
        return (
          <div key={s.scan_uuid}>
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="truncate font-mono text-xs font-medium">{s.target}</span>
              <span className="shrink-0 text-[10px] font-semibold tracking-wide uppercase" style={{ color: st.color }}>
                {s.mode} · {st.label}
              </span>
            </div>
            <div
              className="flex gap-1"
              role="img"
              aria-label={`${PHASE_LABEL[s.phase] ?? s.phase}, ${done} of ${total} phases complete`}
            >
              {CTEM_PHASES.map((p, i) => (
                <span
                  key={p}
                  className="h-1.5 flex-1 rounded-full"
                  style={{ background: i < done ? "var(--positive)" : i === active ? st.color : "var(--surface-3)" }}
                  title={PHASE_LABEL[p]}
                />
              ))}
            </div>
            <div className="mt-1.5 flex justify-between text-[11px] text-quiet">
              <span>{PHASE_LABEL[s.phase] ?? s.phase}</span>
              <span className="tabular-nums">
                {done}/{total} phases
              </span>
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function OverviewPage() {
  const { items: alerts, enabled: alertsEnabled, error: alertsError, refresh: refreshAlerts } = useAlerts()
  const { data, sync, openModal, setReport } = useSurface()
  const navigate = useNavigate()
  const [vulnSummary, setVulnSummary] = React.useState<VulnerabilitySummary | null>(null)
  const [recentFindings, setRecentFindings] = React.useState<Finding[]>([])
  const [scoredAssets, setScoredAssets] = React.useState<EngineAsset[] | null>(null)
  const [workspaces, setWorkspaces] = React.useState<EngineWorkspace[] | null>(null)
  const [ctemScans, setCtemScans] = React.useState<EngineScan[] | null>(null)
  const [stats, setStats] = React.useState<SystemStats | null>(null)

  React.useEffect(() => {
    fetchVulnerabilitySummary()
      .then(setVulnSummary)
      .catch(() => {})
    fetchVulnerabilities({ pageSize: 20 })
      .then((res) => {
        const mapped = res.data
          .filter((v) => v.severity !== "info")
          .map(vulnToFinding)
          .filter((f) => f.severity === "Critical" || f.severity === "High")
          .slice(0, 5)
        setRecentFindings(mapped)
      })
      .catch(() => {})
    fetchScoredAssets(6)
      .then(setScoredAssets)
      .catch(() => setScoredAssets([]))
    fetchWorkspaces()
      .then(setWorkspaces)
      .catch(() => setWorkspaces([]))
    fetchCtemScans()
      .then(setCtemScans)
      .catch(() => setCtemScans([]))
    fetchSystemStats()
      .then(setStats)
      .catch(() => {})
  }, [])

  if (sync.loading) return <PageSkeleton />

  const open = data.findings.filter(isOpen)
  const critical = stats?.vulnerabilities.critical ?? vulnSummary?.bySeverity.critical ?? open.filter((f) => f.severity === "Critical").length
  const high = stats?.vulnerabilities.high ?? vulnSummary?.bySeverity.high ?? open.filter((f) => f.severity === "High").length
  const reviews = data.assets.filter((a) => a.scope === "Review").length
  const recent = [...data.assets].sort((a, b) => (b.discovered || "").localeCompare(a.discovered || "")).slice(0, 4)
  const lastScan = data.scans.find((s) => s.status === "Completed")
  const activeScans = data.scans.filter((s) => s.status === "Running" || s.status === "Queued")
  const total = critical + high || 1

  const openFindings = stats?.vulnerabilities.security_total ?? (vulnSummary ? vulnSummary.securityTotal : open.length)
  const assetTotal = stats?.assets.total ?? data.assets.length
  const subdomainCount = stats?.assets.subdomains ?? 0
  const httpCount = stats?.assets.http ?? 0

  const metrics: { label: string; value: number; meta: string; onClick?: () => void }[] = [
    { label: "External assets", value: assetTotal, meta: `${subdomainCount.toLocaleString("en-US")} subdomains · ${data.domains.length} root domain${data.domains.length === 1 ? "" : "s"}`, onClick: () => navigate(ROUTES.attackSurface) },
    { label: "Live web services", value: httpCount, meta: "HTTP-reachable endpoints", onClick: () => navigate(ROUTES.attackSurface) },
    { label: "Security findings", value: openFindings, meta: `${critical} critical · ${high} high`, onClick: () => navigate(ROUTES.findings) },
    { label: "In-scope assets", value: data.assets.filter((a) => a.scope === "In scope").length, meta: `${reviews} awaiting review` },
    { label: "Active scans", value: activeScans.length, meta: activeScans.length ? "Currently executing" : "No scans running", onClick: () => navigate(ROUTES.assessments) },
  ]

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">Overview</h1>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => {
              setReport("organisation")
              openModal({ type: "report-preview" })
            }}
          >
            <FileTextIcon /> Export report
          </Button>
          <Button onClick={() => openModal({ type: "scan-new", mode: "Autopilot" })}>
            <PlusIcon /> New assessment
          </Button>
        </div>
      </div>

      {/* Engine offline banner */}
      {sync.error && (
        <div className="mb-4 flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3">
          <AlertCircleIcon className="mt-0.5 size-5 shrink-0 text-destructive" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-destructive">Engine unreachable</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{sync.error}</p>
          </div>
          <Button variant="outline" size="sm" asChild>
            <Link to={ROUTES.settings}>
              <SettingsIcon className="mr-1.5 size-3.5" /> Settings
            </Link>
          </Button>
        </div>
      )}

      {/* Active scan banner */}
      {activeScans.length > 0 && (
        <div className="mb-4 flex items-center gap-3 rounded-lg border border-positive/30 bg-positive/5 px-4 py-3">
          <Loader2Icon className="size-5 shrink-0 animate-spin text-positive" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-positive">
              {activeScans.length} scan{activeScans.length > 1 ? "s" : ""} running
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {activeScans.map((s) => `${s.mode} on ${s.domain}`).join(", ")}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => navigate(ROUTES.assessments)}>
            View scans
          </Button>
        </div>
      )}

      {/* Hero */}
      <Panel className="relative mb-4 grid overflow-hidden lg:grid-cols-[1.5fr_1fr]">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-52 -bottom-52 h-[330px] w-[700px] opacity-60"
          style={{
            background:
              "repeating-radial-gradient(circle at center, transparent 0, transparent 29px, var(--border) 30px, transparent 31px)",
          }}
        />
        <div className="relative p-7 md:p-8">
          {data.assets.length === 0 && data.scans.length === 0 ? (
            <>
              <h2 className="max-w-xl text-2xl leading-tight font-semibold tracking-tight md:text-[27px]">
                Welcome to Threatless Surface.
              </h2>
              <p className="mt-3 max-w-lg text-sm leading-relaxed text-muted-foreground">
                Start by scanning a root domain. Tango will enumerate subdomains, fingerprint services, and surface
                vulnerabilities across your external attack surface.
              </p>
              <div className="mt-5 flex flex-wrap gap-3">
                <Button onClick={() => openModal({ type: "scan-new", mode: "Autopilot" })}>
                  <RadarIcon /> Start your first scan
                </Button>
                <Button variant="outline" onClick={() => openModal({ type: "scan-new", mode: "Guided" })}>
                  <SlidersHorizontalIcon /> Guided mode
                </Button>
              </div>
            </>
          ) : (
            <>
              <h2 className="max-w-xl text-2xl leading-tight font-semibold tracking-tight md:text-[27px]">
                {critical} critical exposure{critical === 1 ? "" : "s"} require{critical === 1 ? "s" : ""} your attention.
              </h2>
              <p className="mt-3 max-w-lg text-sm leading-relaxed text-muted-foreground">
                <strong className="text-foreground">{data.assets.length} external assets</strong> across {data.domains.length} root domain
                {data.domains.length === 1 ? "" : "s"}.
              </p>
              <div className="mt-5 flex flex-wrap gap-3">
                <Button onClick={() => navigate(ROUTES.findings)}>
                  Investigate findings <ArrowRightIcon />
                </Button>
                <Button variant="outline" onClick={() => navigate(ROUTES.attackSurface)}>
                  Explore attack surface
                </Button>
              </div>
            </>
          )}
        </div>
        <div className="relative flex flex-col justify-center border-t p-7 lg:border-t-0 lg:border-l">
          <Eyebrow>Exposure priority</Eyebrow>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-5xl font-semibold tracking-tighter tabular-nums">{String(critical + high).padStart(2, "0")}</span>
            <span className="text-xs font-semibold text-quiet">HIGH / CRITICAL</span>
          </div>
          <div className="mt-4 flex h-1.5 overflow-hidden rounded-full bg-surface-3">
            <span className="bg-negative" style={{ width: `${Math.max(3, (critical / total) * 100)}%` }} />
            <span className="bg-warning" style={{ width: `${(high / total) * 100}%` }} />
          </div>
          <div className="mt-3 flex justify-between text-[11px] text-quiet">
            <span>{critical} critical</span>
            <span>{high} high</span>
          </div>
          <div className="mt-5 text-[11px] text-quiet">
            {lastScan ? `Latest completed assessment · ${lastScan.started}` : "No completed assessment yet"}
          </div>
        </div>
      </Panel>

      {/* Metrics */}
      <div className="mb-4 grid grid-cols-2 gap-4 xl:grid-cols-5">
        {metrics.map((m) => (
          <Panel
            key={m.label}
            className={cn("p-5", m.onClick && "cursor-pointer transition-colors hover:bg-surface-2")}
            onClick={m.onClick}
          >
            <div className="text-xs text-muted-foreground">{m.label}</div>
            <div className="mt-2 text-3xl font-semibold tracking-tight tabular-nums">{m.value.toLocaleString("en-US")}</div>
            <div className="mt-1 text-[11px] text-quiet">{m.meta}</div>
          </Panel>
        ))}
      </div>

      {alertsEnabled && (
        <>
          {alertsError && (
            <Notice tone="warning" className="mb-4">
              <span className="flex flex-wrap items-center justify-between gap-3">
                <span>Could not refresh CVE advisories. Showing the latest available data.</span>
                <Button size="sm" variant="outline" onClick={() => void refreshAlerts()}>Retry</Button>
              </span>
            </Notice>
          )}
          <Panel className="mb-4">
            <PanelHeader
              title="Latest CVE advisories"
              description="Public vulnerability updates"
              action={<PanelLink to={ROUTES.alerts}>All alerts</PanelLink>}
            />
            <AlertTable items={alerts} emptyTitle="No advisories yet" emptyDescription="Published CVE advisories will appear here." />
          </Panel>
        </>
      )}

      {/* Portfolio risk + CTEM assessment pipeline (live /workspaces, /scans) */}
      <div className="mb-4 grid gap-4 xl:grid-cols-[1.3fr_1fr]">
        <Panel>
          <PanelHeader
            title="Portfolio risk"
            description="Workspaces ranked by attack-surface risk score"
            action={<PanelLink to={ROUTES.attackSurface}>Attack surface</PanelLink>}
          />
          {workspaces === null ? (
            <div className="grid gap-3.5 px-5 pt-3 pb-5">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-9 animate-pulse rounded-md bg-surface-3" />
              ))}
            </div>
          ) : workspaces.length === 0 ? (
            <EmptyState title="No workspaces yet" description="Run an assessment to build your portfolio." icon={RadarIcon} />
          ) : (
            <WorkspaceRiskPortfolio workspaces={workspaces} />
          )}
        </Panel>
        <Panel>
          <PanelHeader
            title="CTEM pipeline"
            description={
              stats
                ? `${stats.runs.running} running · ${stats.runs.completed}/${stats.runs.total} runs completed`
                : "Live assessment phases across active scans"
            }
            action={<PanelLink to={ROUTES.assessments}>All activity</PanelLink>}
          />
          {ctemScans === null ? (
            <div className="grid gap-4 px-5 pt-3 pb-5">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-12 animate-pulse rounded-md bg-surface-3" />
              ))}
            </div>
          ) : ctemScans.length === 0 ? (
            <EmptyState title="No assessments yet" description="Start an autopilot or guided scan." icon={RadarIcon} />
          ) : (
            <CtemPipeline scans={ctemScans} />
          )}
        </Panel>
      </div>

      {/* Top exposed assets by attack-surface score (live /assets/scored) */}
      <Panel className="mb-4">
        <PanelHeader
          title="Top exposed assets"
          description="Highest attack-surface score across your external perimeter"
          action={<PanelLink to={ROUTES.attackSurface}>Attack surface</PanelLink>}
        />
        <div className="px-5 pt-3 pb-5">
          {scoredAssets === null ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-10 animate-pulse rounded-md bg-surface-3" />
              ))}
            </div>
          ) : scoredAssets.length === 0 ? (
            <EmptyState
              title="No scored assets yet"
              description="Run an assessment to score and rank your attack surface."
              icon={RadarIcon}
            />
          ) : (
            <div className="grid gap-x-8 gap-y-3.5 sm:grid-cols-2">
              {scoredAssets.map((a) => {
                const score = Math.round(a.attack_surface_score ?? 0)
                const band = scoreBand(score)
                return (
                  <div key={a.id} className="grid grid-cols-[1fr_auto] items-center gap-4">
                    <div className="min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-xs font-medium">{a.asset_value}</span>
                        <span className="shrink-0 text-[10px] font-semibold tracking-wide uppercase" style={{ color: band.color }}>
                          {band.label}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3">
                        <span className="block h-full rounded-full" style={{ width: `${Math.max(4, score)}%`, background: band.color }} />
                      </div>
                    </div>
                    <span className="w-8 text-right font-mono text-base font-semibold tabular-nums" style={{ color: band.color }}>
                      {score}
                    </span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </Panel>

      <div className="mb-4 grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Panel>
          <PanelHeader
            title="Risk posture"
            description="Findings by severity from all assessments"
            action={<PanelLink to={ROUTES.findings}>All findings</PanelLink>}
          />
          <div className="px-5 pt-4 pb-5">
            {vulnSummary && vulnSummary.securityTotal > 0 ? (
              <SeverityDonut summary={vulnSummary} />
            ) : (
              <div className="flex h-32 items-center justify-center text-sm text-muted-foreground">
                No vulnerability data yet. Run an assessment to populate.
              </div>
            )}
          </div>
        </Panel>
        <Panel>
          <PanelHeader
            title="Recent critical findings"
            description="Latest high-impact exposures requiring investigation"
            action={<PanelLink to={ROUTES.findings}>All findings</PanelLink>}
          />
          {recentFindings.length > 0 ? (
            <ul className="divide-y">
              {recentFindings.map((f) => (
                <li key={f.id} className="flex items-center gap-3 px-5 py-3">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-surface-3 text-warning">
                    <TriangleAlertIcon className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <Link to={findingPath(f.id)} className="line-clamp-1 text-xs font-medium hover:underline">
                      {f.title}
                    </Link>
                    <div className="flex items-center gap-1.5 truncate font-mono text-[11px] text-quiet">
                      {f.assetId} <EvidencePill value={f.validation} />
                    </div>
                  </div>
                  <SeverityPill value={f.severity} />
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No critical findings" description="No high-impact exposures detected yet." icon={ShieldCheckIcon} />
          )}
        </Panel>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel>
          <PanelHeader
            title="Recently observed assets"
            description="New and changing systems on the external perimeter"
            action={<PanelLink to={ROUTES.attackSurface}>Open inventory</PanelLink>}
          />
          <Table className="min-w-[520px]">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <Th>Asset</Th>
                <Th>Reachability</Th>
                <Th>Scope</Th>
                <Th>Priority</Th>
              </TableRow>
            </TableHeader>
            <TableBody>
              {recent.length === 0 && (
                <TableRow>
                  <Td colSpan={4} className="py-8 text-center">
                    No assets yet. Start an assessment to discover your perimeter.
                  </Td>
                </TableRow>
              )}
              {recent.map((a) => (
                <TableRow key={a.id} className="cursor-pointer" onClick={() => navigate(assetPath(a.id))}>
                  <Td>
                    <Link to={assetPath(a.id)} className="font-mono text-xs font-medium hover:underline">
                      {a.host}
                    </Link>
                    <div className="text-[11px] text-quiet">{a.classify}</div>
                  </Td>
                  <Td>
                    <ReachPill reachable={a.reach === "HTTP reachable"} />
                  </Td>
                  <Td>
                    <ScopePill value={a.scope} />
                  </Td>
                  <Td>
                    <SeverityPill value={a.priority} />
                  </Td>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Panel>
        <Panel>
          <PanelHeader
            title="Assessment activity"
            description="Latest CTEM scans on your Tango engine"
            action={<PanelLink to={ROUTES.assessments}>All activity</PanelLink>}
          />
          {data.scans.length === 0 && (
            <EmptyState title="No assessments yet" description="Start an autopilot or guided scan to populate this feed." icon={RadarIcon} />
          )}
          <ul className="divide-y">
            {data.scans.slice(0, 5).map((s) => {
              const Icon = s.engine === "Continuum" ? SparklesIcon : RadarIcon
              return (
                <li key={s.id} className="flex items-center gap-3 px-5 py-3">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-surface-3 text-positive">
                    <Icon className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium">
                      {s.mode} &middot; {s.domain}
                    </div>
                    <div className="text-[11px] text-quiet">
                      {s.engine} &middot; {s.started} &middot; {s.assets} asset{s.assets === 1 ? "" : "s"}
                    </div>
                  </div>
                  <ScanStatusPill value={s.status} />
                </li>
              )
            })}
          </ul>
        </Panel>
      </div>
    </>
  )
}
