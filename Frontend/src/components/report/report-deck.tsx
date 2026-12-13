// The reports that matter most, one at a time: its findings as a dial, what is wrong, and the way in.

import * as React from "react"
import { ArrowRightIcon, DownloadIcon } from "lucide-react"
import { HintButton } from "@/components/surface/hint-button"
import { Panel } from "@/components/surface/primitives"
import { issuesOf } from "@/lib/issues"
import { SEVERITIES } from "@/lib/report-hosts"
import type { Finding, Scan } from "@/lib/types"
import { cn } from "@/lib/utils"

/** Reports offered, and weaknesses shown of the picked one. */
const LISTED = 6
const WEAKNESSES = 4
const COLORS = ["var(--vivid-red)", "var(--vivid-amber)", "var(--vivid-blue)", "var(--vivid-grey)"]

export interface ReportRow {
  scan: Scan
  hosts: number
  findings: Finding[]
  total: number
  counts: { critical: number; high: number; medium: number; low: number }
}

const countsOf = ({ counts: c }: ReportRow) => [c.critical, c.high, c.medium, c.low]

const TICKS = 80
const SIZE = 240

/** Which severity each tick of the dial shows. Every severity found gets at least one. */
function ticksOf(report: ReportRow): number[] {
  const counts = countsOf(report)
  const sizes = counts.map((n) => (n ? Math.max(1, Math.round((n / report.total) * TICKS)) : 0))
  // Rounding can miss by a few, which the largest part hides best.
  sizes[sizes.indexOf(Math.max(...sizes))] += TICKS - sizes.reduce((sum, n) => sum + n, 0)
  return sizes.flatMap((n, s) => Array<number>(n).fill(s))
}

function Dial({ report }: { report: ReportRow }) {
  const ticks = ticksOf(report)
  return (
    <div className="relative mx-auto size-60 shrink-0">
      <svg aria-hidden viewBox={`0 0 ${SIZE} ${SIZE}`} className="size-full">
        {ticks.map((severity, i) => (
          <line
            key={i}
            x1={SIZE / 2}
            x2={SIZE / 2}
            y1={4}
            // The worse, the longer.
            y2={[34, 28, 22, 18][severity]}
            strokeWidth={4.5}
            strokeLinecap="round"
            transform={`rotate(${(i / TICKS) * 360} ${SIZE / 2} ${SIZE / 2})`}
            style={{ stroke: COLORS[severity], transitionDelay: `${i * 5}ms` }}
            className="transition-[stroke] duration-300 motion-reduce:transition-none"
          />
        ))}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-6xl leading-none font-semibold tracking-tight text-foreground tabular-nums">{report.total}</span>
        <span className="mt-2 text-[13px] text-muted-foreground">{report.total === 1 ? "finding" : "findings"}</span>
      </div>
    </div>
  )
}

/** The mix of severities as one thin bar. */
function Mix({ report }: { report: ReportRow }) {
  return (
    <span aria-hidden className="flex h-1 gap-0.5">
      {countsOf(report).map((n, i) => (n ? <span key={SEVERITIES[i]} className="rounded-full" style={{ flexGrow: n, background: COLORS[i] }} /> : null))}
    </span>
  )
}

export function ReportDeck({
  reports,
  onOpen,
  onDownload,
}: {
  /** Latest first. */
  reports: ReportRow[]
  onOpen: (scan: Scan) => void
  onDownload: (scan: Scan) => void
}) {
  const [picked, setPicked] = React.useState<string | null>(null)
  const worst = React.useMemo(() => {
    const latest = new Map<string, ReportRow>()
    // A deep scan covers one host, not the domain.
    for (const r of reports) if (r.total > 0 && r.scan.mode !== "Deep scan" && !latest.has(r.scan.domain)) latest.set(r.scan.domain, r)
    return [...latest.values()]
      .sort((a, b) => b.counts.critical - a.counts.critical || b.counts.high - a.counts.high || b.total - a.total)
      .slice(0, LISTED)
  }, [reports])
  const report = worst.find((r) => r.scan.id === picked) ?? worst[0]
  const issues = React.useMemo(
    () =>
      report
        ? issuesOf(report.findings)
            .sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || b.findings.length - a.findings.length)
            .slice(0, WEAKNESSES)
        : [],
    [report],
  )
  if (!report) return null

  return (
    <Panel className="mb-6 grid lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="grid min-w-0 items-center gap-x-10 gap-y-6 p-6 md:grid-cols-[auto_minmax(0,1fr)] lg:p-8">
        <Dial report={report} />
        <div
          key={report.scan.id}
          className="min-w-0 motion-safe:animate-in motion-safe:duration-400 motion-safe:ease-out motion-safe:fade-in motion-safe:slide-in-from-bottom-2"
        >
          <h2 className="font-mono text-xl font-semibold tracking-tight text-foreground [overflow-wrap:anywhere]">{report.scan.domain}</h2>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {report.hosts} {report.hosts === 1 ? "host" : "hosts"}, {report.scan.started}
          </p>
          <ul className="mt-5 space-y-2.5">
            {issues.map((issue) => (
              <li key={`${issue.severity} ${issue.title}`} className="flex items-baseline gap-3 text-[13px]">
                <span
                  role="img"
                  aria-label={issue.severity}
                  className="size-2 shrink-0 -translate-y-px rounded-[2px]"
                  style={{ background: COLORS[SEVERITIES.indexOf(issue.severity)] }}
                />
                <span className="min-w-0 text-foreground">{issue.title}</span>
              </li>
            ))}
          </ul>
          <div className="mt-6 flex gap-2">
            <HintButton hint="Read it here" onClick={() => onOpen(report.scan)}>
              Open report <ArrowRightIcon />
            </HintButton>
            <HintButton hint="Save this report as one HTML file" variant="outline" onClick={() => onDownload(report.scan)}>
              <DownloadIcon /> Download
            </HintButton>
          </div>
        </div>
      </div>
      <div className="flex flex-col border-t p-3 lg:border-t-0 lg:border-l">
        <h3 className="px-3 pt-2 pb-2 text-xs text-muted-foreground">Most at risk</h3>
        <ul className="flex flex-1 flex-col">
          {worst.map((r) => {
            const on = r === report
            return (
              <li key={r.scan.id} className="flex-1">
                <button
                  type="button"
                  aria-pressed={on}
                  aria-label={`${r.scan.domain}: ${SEVERITIES.map((s, i) => `${countsOf(r)[i]} ${s.toLowerCase()}`).join(", ")}`}
                  onClick={() => setPicked(r.scan.id)}
                  className={cn(
                    "flex size-full cursor-pointer flex-col justify-center gap-2 rounded-lg px-3 py-2 text-left outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring",
                    on && "bg-primary/12 hover:bg-primary/12",
                  )}
                >
                  <span className="flex w-full items-center justify-between gap-3 text-[13px]">
                    <span className={cn("truncate font-mono", on ? "font-semibold text-foreground" : "text-muted-foreground")}>{r.scan.domain}</span>
                    <span className="font-semibold text-foreground tabular-nums">{r.total}</span>
                  </span>
                  <Mix report={r} />
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </Panel>
  )
}
