import type { Finding, Severity } from "@/lib/types"
import { cn } from "@/lib/utils"

const ORDER: Severity[] = ["Critical", "High", "Medium", "Low"]

/** Same tones as SeverityPill, so the bar and the pills read as one system. */
const FILL: Record<Severity, string> = {
  Critical: "bg-negative",
  High: "bg-warning",
  Medium: "bg-info",
  Low: "bg-positive",
}

/**
 * The report's signature element: every finding of the scan laid end to end,
 * so posture reads at a glance before any table does.
 */
export function SeveritySpectrum({ findings }: { findings: Finding[] }) {
  const counts = ORDER.map((s) => [s, findings.filter((f) => f.severity === s).length] as const)
  const total = findings.length

  return (
    <div>
      <div
        className="flex h-11 w-full gap-1 overflow-hidden rounded-lg"
        role="img"
        aria-label={total ? counts.map(([s, n]) => `${n} ${s}`).join(", ") : "No findings"}
      >
        {total === 0 ? (
          <div className="flex flex-1 items-center rounded-lg bg-surface-3 px-4 text-xs text-muted-foreground">No findings</div>
        ) : (
          counts
            .filter(([, n]) => n > 0)
            .map(([s, n]) => (
              <div
                key={s}
                className={cn("flex min-w-10 items-center px-3 text-sm font-semibold text-card first:rounded-l-lg last:rounded-r-lg", FILL[s])}
                style={{ flexGrow: n }}
                title={`${s}: ${n}`}
              >
                {n}
              </div>
            ))
        )}
      </div>
      <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
        {counts.map(([s, n]) => (
          <div key={s} className="flex items-center gap-2 text-xs">
            <span className={cn("size-2 rounded-full", FILL[s])} aria-hidden />
            <dt className="text-muted-foreground">{s}</dt>
            <dd className="font-semibold tabular-nums text-foreground">{n}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
