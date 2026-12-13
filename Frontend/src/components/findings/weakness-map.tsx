// What was found: one column per severity, its weaknesses most common first, each filled as far as its count.

import * as React from "react"
import { Hint } from "@/components/surface/hint-button"
import { SeverityLabel } from "@/components/surface/primitives"
import { issuesOf } from "@/lib/issues"
import { SEVERITIES } from "@/lib/report-hosts"
import type { Finding, Severity } from "@/lib/types"
import { cn } from "@/lib/utils"

/** Weaknesses listed per severity. */
const ROWS = 5
const COLORS = ["var(--vivid-red)", "var(--vivid-amber)", "var(--vivid-blue)", "var(--muted-foreground)"]

export function WeaknessMap({
  findings,
  picked,
  onPick,
  onSeverity,
  aside,
}: {
  findings: Finding[]
  /** Title of the weakness the list is narrowed to. */
  picked: string
  onPick: (title: string) => void
  /** Show every finding of one severity. */
  onSeverity: (severity: Severity) => void
  /** At the right end of the heading. */
  aside?: React.ReactNode
}) {
  const { columns, most } = React.useMemo(() => {
    const issues = issuesOf(findings)
    const columns = SEVERITIES.map((severity) => {
      const own = issues.filter((i) => i.severity === severity).sort((a, b) => b.findings.length - a.findings.length)
      const total = own.reduce((sum, i) => sum + i.findings.length, 0)
      return { severity, total, rows: own.slice(0, ROWS), more: Math.max(0, own.length - ROWS) }
    })
    return { columns, most: Math.max(1, ...issues.map((i) => i.findings.length)) }
  }, [findings])

  return (
    <div>
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-6 gap-y-2 px-6 pt-6 pb-5">
        <h2 className="text-sm font-semibold text-foreground">What was found</h2>
        {aside}
      </div>
      <div className="grid gap-px border-t bg-border motion-safe:animate-in motion-safe:duration-500 motion-safe:ease-out motion-safe:fade-in motion-safe:slide-in-from-bottom-3 sm:grid-cols-2 xl:grid-cols-4">
        {columns.map(({ severity, total, rows, more }, c) => (
          <section key={severity} aria-label={`${severity}: ${total} findings`} className="min-w-0 bg-card px-4 py-5">
            <div className="flex items-center justify-between px-2">
              <SeverityLabel value={severity} />
              <span className="text-2xl leading-none font-semibold text-foreground tabular-nums">{total}</span>
            </div>
            <ul className="mt-4 space-y-1">
              {rows.map((issue, i) => {
                const on = issue.title === picked
                return (
                  <li key={issue.title}>
                    <button
                      type="button"
                      aria-pressed={on}
                      aria-label={`${issue.title}: ${issue.findings.length} found`}
                      onClick={() => onPick(on ? "" : issue.title)}
                      className={cn(
                        "group relative flex w-full cursor-pointer items-center gap-3 overflow-hidden rounded-md p-2 text-left text-[13px] leading-[1.15rem] outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        on && "ring-1 ring-foreground/40 ring-inset",
                      )}
                    >
                      <span
                        aria-hidden
                        style={{ width: `${(issue.findings.length / most) * 100}%`, background: COLORS[c], animationDelay: `${(c * ROWS + i) * 25}ms` }}
                        className={cn(
                          "absolute inset-y-0 left-0 origin-left rounded-md transition-opacity duration-150 motion-safe:animate-[fill-in_0.6s_cubic-bezier(0.23,1,0.32,1)_both] motion-reduce:transition-none",
                          on ? "opacity-35" : "opacity-15 group-hover:opacity-30",
                        )}
                      />
                      <span className="relative min-w-0 flex-1 text-foreground [overflow-wrap:anywhere]">{issue.title}</span>
                      <span className="relative font-semibold text-foreground tabular-nums">{issue.findings.length}</span>
                    </button>
                  </li>
                )
              })}
              {rows.length === 0 && <li className="p-2 text-[13px] text-quiet">None found</li>}
            </ul>
            {more > 0 && (
              <Hint text={`List every ${severity.toLowerCase()} finding`}>
                <button
                  type="button"
                  onClick={() => onSeverity(severity)}
                  className="mt-2 cursor-pointer rounded-sm px-2 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {more} more
                </button>
              </Hint>
            )}
          </section>
        ))}
      </div>
    </div>
  )
}
