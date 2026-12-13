// The whole scan in one picture: every host that has findings, flowing into how serious they are.

import * as React from "react"
import { FlowWaves } from "@/components/surface/flow-waves"
import { PointerTip, type Point } from "@/components/surface/pointer-tip"
import { SeverityLabel } from "@/components/surface/primitives"
import { useRestingHover } from "@/hooks/use-resting-hover"
import { reportFlow } from "@/lib/report-flow"
import type { ReportHost } from "@/lib/report-hosts"
import type { Severity } from "@/lib/types"
import { cn } from "@/lib/utils"

/** Findings named in the tooltip. */
const TITLES = 3

export function ExposureMap({
  flow,
  hosts,
  active,
  onActive,
}: {
  flow: NonNullable<ReturnType<typeof reportFlow>>
  hosts: ReportHost[]
  active: ReportHost
  /** The name of the last host pointed at, focused or clicked. It stays active afterwards. */
  onActive: (name: string) => void
}) {
  const { left, right, bands, height, restName } = flow
  const { enter, stop } = useRestingHover(onActive)
  const [spot, setSpot] = React.useState<{ from?: string; to?: string } | null>(null)
  const [at, setAt] = React.useState<Point | null>(null)
  const point = (next: { from?: string; to?: string }) => ({
    onPointerEnter: () => {
      setSpot(next)
      if (next.from && next.from !== restName) enter(next.from)
    },
    onPointerLeave: () => {
      setSpot(null)
      stop()
    },
  })
  const host = hosts.find((h) => h.name === spot?.from)
  const findings = host?.findings.filter((f) => !spot?.to || f.severity === spot.to) ?? []

  return (
    <div
      role="group"
      aria-label="Findings by host and severity"
      className="grid grid-cols-[minmax(6rem,17.5rem)_minmax(0,1fr)_7.5rem]"
      style={{ height }}
      onPointerMove={(e) => setAt(e.pointerType === "touch" ? null : { x: e.clientX, y: e.clientY })}
      onPointerLeave={() => setAt(null)}
    >
      <div className="relative">
        {left.map((e) => {
          const on = e.name === active.name
          const style = { top: e.y, height: e.height }
          const row = "absolute inset-x-0 flex items-center gap-3 rounded-sm px-2.5 text-left text-[13px]"
          const count = <span className="ml-auto font-semibold text-foreground tabular-nums">{e.count}</span>
          if (e.name === restName)
            return (
              <div key={e.name} style={style} className={cn(row, "text-muted-foreground")} {...point({ from: e.name })}>
                {e.name} {count}
              </div>
            )
          return (
            <button
              key={e.name}
              type="button"
              aria-pressed={on}
              aria-label={`${e.name}: ${e.count} ${e.count === 1 ? "finding" : "findings"}`}
              style={style}
              onFocus={() => onActive(e.name)}
              onClick={() => onActive(e.name)}
              {...point({ from: e.name })}
              className={cn(
                row,
                "cursor-pointer outline-none hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring",
                on && "bg-primary/12 hover:bg-primary/12",
              )}
            >
              <span className={cn("truncate font-mono text-xs", on ? "font-semibold text-foreground" : "text-muted-foreground")}>{e.name}</span>
              {count}
            </button>
          )
        })}
      </div>
      <FlowWaves
        id="report"
        height={height}
        bands={bands}
        opacity={(b) => {
          const lit = spot ? (!spot.from || b.from === spot.from) && (!spot.to || b.to === spot.to) : b.from === active.name
          return lit ? "opacity-100" : spot ? "opacity-10 dark:opacity-15" : "opacity-50 dark:opacity-60"
        }}
        handlers={(b) => ({ ...point({ from: b.from, to: b.to }), onClick: () => b.from !== restName && onActive(b.from) })}
      />
      <div className="relative">
        {right.map((e) => (
          <div key={e.name} style={{ top: e.y, height: e.height }} className="absolute inset-x-0 flex items-center gap-2 px-2.5 text-[13px]" {...point({ to: e.name })}>
            <SeverityLabel value={e.name as Severity} />
            <span className="ml-auto font-semibold text-foreground tabular-nums">{e.count}</span>
          </div>
        ))}
      </div>
      {host && at && (
        <PointerTip at={at} action="Click to see this host">
          <p className="font-mono text-xs font-medium [overflow-wrap:anywhere]">{host.name}</p>
          <p className="mt-2 flex items-center justify-between">
            <span>
              <span className="text-xl font-semibold tabular-nums">{findings.length}</span>{" "}
              <span className="text-muted-foreground">{findings.length === 1 ? "finding" : "findings"}</span>
            </span>
            {spot?.to && <SeverityLabel value={spot.to as Severity} />}
          </p>
          <ul className="mt-1.5 space-y-1 text-xs leading-4 text-muted-foreground">
            {findings.slice(0, TITLES).map((f) => (
              <li key={f.id}>{f.title}</li>
            ))}
            {findings.length > TITLES && <li>{findings.length - TITLES} more</li>}
          </ul>
        </PointerTip>
      )}
    </div>
  )
}
