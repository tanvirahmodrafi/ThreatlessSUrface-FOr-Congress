// The scans as two waves along one line, oldest first: hosts checked above it, findings below, on one scale.

import * as React from "react"
import { PointerTip, type Point } from "@/components/surface/pointer-tip"
import { clamp } from "@/hooks/use-swell"
import { curve } from "@/lib/curve"
import type { Scan } from "@/lib/types"
import { cn } from "@/lib/utils"

/** More scans than this get too close together to point at. */
const SHOWN = 40
const W = 600
/** Height of each half, in pixels. */
const HALF = 88

const isLive = (s: Scan) => s.status === "Running" || s.status === "Queued"
const isBroken = (s: Scan) => s.status === "Failed" || s.status === "Cancelled"

/** The edge of a wave, a closed shape down to the middle line, and the line halfway for the moving dashes. */
function wave(heights: number[], side: 1 | -1) {
  const at = (share: number) => {
    const points = heights.map((h, i): [number, number] => [((i + 0.5) / heights.length) * W, HALF - side * h * share])
    // Level out to both edges, so the wave spans the whole card.
    return curve([[0, points[0][1]], ...points, [W, points[points.length - 1][1]]])
  }
  return { edge: at(1), area: `${at(1)}L${W},${HALF}L0,${HALF}Z`, middle: at(0.5) }
}

const WAVES = [
  { key: "hosts", side: 1, color: "var(--vivid-green)" },
  { key: "findings", side: -1, color: "var(--vivid-red)" },
] as const

export function ScanPulse({
  scans,
  onPick,
}: {
  /** Latest first. */
  scans: Scan[]
  onPick: (scan: Scan) => void
}) {
  const [active, setActive] = React.useState<number | null>(null)
  const [at, setAt] = React.useState<Point | null>(null)
  const shown = React.useMemo(() => scans.slice(0, SHOWN).reverse(), [scans])
  const count = shown.length
  const { heights, waves } = React.useMemo(() => {
    const most = Math.max(1, ...shown.flatMap((s) => [s.assets, s.findings]))
    // A square root keeps small scans visible next to a huge one.
    const height = (n: number) => Math.max(3, Math.sqrt(n / most) * (HALF - 8))
    const heights = { hosts: shown.map((s) => height(s.assets)), findings: shown.map((s) => height(s.findings)) }
    return { heights, waves: WAVES.map((w) => ({ ...w, ...wave(heights[w.key], w.side) })) }
  }, [shown])

  const scan = active === null ? undefined : shown[active]
  const x = (i: number) => `${((i + 0.5) / count) * 100}%`
  const under = (e: React.PointerEvent | React.MouseEvent) => {
    const box = e.currentTarget.getBoundingClientRect()
    return clamp(Math.floor(((e.clientX - box.left) / box.width) * count), 0, count - 1)
  }
  const leave = () => {
    setActive(null)
    setAt(null)
  }

  return (
    <div className="min-w-0">
      <div className="mb-3 flex gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="size-2 rounded-[2px] bg-(--vivid-green)" /> Hosts checked
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="size-2 rounded-[2px] bg-(--vivid-red)" /> Findings
        </span>
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label="Scans, oldest first. Use the arrow keys to move between them, and Enter to list the scans of that domain."
        aria-valuemin={1}
        aria-valuemax={count}
        aria-valuenow={(active ?? count - 1) + 1}
        aria-valuetext={scan ? `${scan.domain}, ${scan.started}, ${scan.status}: ${scan.assets} hosts, ${scan.findings} findings` : `${count} scans`}
        style={{ height: HALF * 2 }}
        className="relative cursor-pointer rounded-md outline-none select-none focus-visible:ring-2 focus-visible:ring-ring"
        onPointerMove={(e) => {
          setActive(under(e))
          setAt(e.pointerType === "touch" ? null : { x: e.clientX, y: e.clientY })
        }}
        onPointerLeave={leave}
        onBlur={leave}
        onClick={(e) => onPick(shown[under(e)])}
        onKeyDown={(e) => {
          const step = { ArrowLeft: -1, ArrowRight: 1, Home: -count, End: count }[e.key]
          if (step !== undefined) setActive(active === null ? count - 1 : clamp(active + step, 0, count - 1))
          else if (e.key === "Enter" && scan) onPick(scan)
          else return
          e.preventDefault()
        }}
      >
        <svg
          aria-hidden
          viewBox={`0 0 ${W} ${HALF * 2}`}
          preserveAspectRatio="none"
          className="absolute inset-0 size-full motion-safe:animate-[stream-in_1s_cubic-bezier(0.23,1,0.32,1)_both]"
        >
          <defs>
            {waves.map((w) => (
              <linearGradient key={w.key} id={`pulse-${w.key}`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={HALF} y2={HALF - w.side * HALF}>
                <stop offset="0" stopColor={w.color} className="[stop-opacity:0.85] dark:[stop-opacity:1]" />
                <stop offset="1" stopColor={w.color} className="[stop-opacity:0.3] dark:[stop-opacity:0.55]" />
              </linearGradient>
            ))}
          </defs>
          {waves.map((w) => (
            <g key={w.key}>
              <path d={w.area} fill={`url(#pulse-${w.key})`} />
              <path d={w.edge} fill="none" stroke={w.color} strokeWidth={1.75} vectorEffect="non-scaling-stroke" />
              <path
                d={w.middle}
                fill="none"
                stroke="var(--vivid-line)"
                strokeOpacity={0.75}
                strokeWidth={1.25}
                strokeDasharray="16 104"
                className="motion-safe:animate-[stream-flow_3.5s_linear_infinite]"
              />
            </g>
          ))}
          <line x1="0" x2={W} y1={HALF} y2={HALF} stroke="var(--card)" strokeWidth={2} />
        </svg>
        {/* Scans that did not finish, or have not yet. */}
        {shown.map((s, i) =>
          isBroken(s) || isLive(s) ? (
            <span
              key={s.id}
              aria-hidden
              style={{ left: x(i) }}
              className={cn(
                "pointer-events-none absolute top-1/2 size-2.5 -translate-1/2 rounded-full border-2",
                isBroken(s) ? "border-foreground/60 bg-card" : "border-card bg-foreground motion-safe:animate-pulse",
              )}
            />
          ) : null,
        )}
        {scan && active !== null && (
          <div aria-hidden className="pointer-events-none absolute inset-y-0" style={{ left: x(active) }}>
            <span className="absolute inset-y-0 w-px -translate-x-1/2 bg-foreground/40" />
            {waves.map((w) => (
              <span
                key={w.key}
                style={{ top: HALF - w.side * heights[w.key][active], background: w.color }}
                className="absolute size-3 -translate-1/2 rounded-full border-2 border-card shadow-sm"
              />
            ))}
          </div>
        )}
      </div>
      <div className="mt-2 flex justify-between text-xs text-quiet">
        <span>{shown[0].started}</span>
        <span>Latest scan</span>
      </div>
      {scan && at && (
        <PointerTip at={at} action="Click to list the scans of this domain">
          <p className="truncate font-mono font-medium">{scan.domain}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {scan.status}, {scan.started}
          </p>
          <p className="mt-2 flex gap-5 tabular-nums">
            <span>
              <span className="text-xl font-semibold">{scan.assets}</span> <span className="text-muted-foreground">{scan.assets === 1 ? "host" : "hosts"}</span>
            </span>
            <span>
              <span className="text-xl font-semibold">{scan.findings}</span> <span className="text-muted-foreground">{scan.findings === 1 ? "finding" : "findings"}</span>
            </span>
          </p>
        </PointerTip>
      )}
    </div>
  )
}
