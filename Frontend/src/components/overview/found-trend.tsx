// New findings per day, with the pointer reading out one day.
// Adapted from Kokonut UI's Metric Card (MIT, kokonutui.com).

import * as React from "react"
import { Panel } from "@/components/surface/primitives"
import { Segmented } from "@/components/surface/segmented"
import { curve, type Point } from "@/lib/curve"
import { dayNumber, dayText, todayNumber } from "@/lib/days"
import { isSevere } from "@/lib/issues"
import type { Finding } from "@/lib/types"
import { cn } from "@/lib/utils"

const W = 600
const H = 150
const RANGES = [
  { value: "7", label: "7D" },
  { value: "30", label: "30D" },
  { value: "90", label: "90D" },
] as const
type Range = (typeof RANGES)[number]["value"]

const sum = (list: number[]) => list.reduce((a, b) => a + b, 0)

export function FoundTrend({ findings }: { findings: Finding[] }) {
  const [range, setRange] = React.useState<Range>("30")
  const [hovered, setHovered] = React.useState<number | null>(null)
  const days = Number(range)
  const today = todayNumber()
  const start = today - days + 1

  const { total, severe, before } = React.useMemo(() => {
    const total = new Array<number>(days).fill(0)
    const severe = new Array<number>(days).fill(0)
    let earlier = 0
    let oldest = today
    for (const f of findings) {
      const day = dayNumber(f.firstSeen)
      if (day === null) continue
      oldest = Math.min(oldest, day)
      // Dates are in UTC, so "today" there can be a day ahead of here.
      const i = Math.min(day, today) - start
      if (i >= 0) {
        total[i]++
        if (isSevere(f)) severe[i]++
      } else if (i >= -days) earlier++
    }
    // Only compared with a period that has been scanned from its first day.
    return { total, severe, before: oldest <= start - days ? earlier : 0 }
  }, [findings, days, today, start])

  const at = hovered !== null && hovered < days ? hovered : null
  const top = Math.max(1, ...total)
  const x = (i: number) => (i / (days - 1)) * W
  const y = (count: number) => H - 2 - (count / top) * (H - 12)
  const line = (counts: number[]) => curve(counts.map((c, i): Point => [x(i), y(c)]))
  const change = before > 0 ? Math.round(((sum(total) - before) / before) * 100) : null
  const move = (i: number) => setHovered(Math.min(days - 1, Math.max(0, i)))

  return (
    <Panel className="p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-foreground">New findings</h2>
          <p className="mt-3 flex items-baseline gap-2.5">
            <span className="text-4xl leading-none font-semibold tracking-tight text-foreground tabular-nums">{at === null ? sum(total) : total[at]}</span>
            <span className="text-[13px] text-muted-foreground tabular-nums">
              {at !== null ? (
                dayText(start + at)
              ) : change !== null ? (
                <>
                  <span className={cn("font-semibold", change > 0 ? "text-negative" : "text-positive")}>
                    {change > 0 && "+"}
                    {change}%
                  </span>{" "}
                  on the {days} days before
                </>
              ) : (
                `in ${days} days`
              )}
            </span>
          </p>
        </div>
        <Segmented label="Period" value={range} options={RANGES} onChange={setRange} />
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label={`New findings per day, last ${days} days. Use the arrow keys to move between days.`}
        aria-valuemin={1}
        aria-valuemax={days}
        aria-valuenow={(at ?? days - 1) + 1}
        aria-valuetext={at === null ? `${sum(total)} in ${days} days` : `${dayText(start + at)}: ${total[at]} found, ${severe[at]} critical or high`}
        className="relative mt-5 h-[150px] cursor-crosshair rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect()
          move(Math.round(((e.clientX - box.left) / box.width) * (days - 1)))
        }}
        onPointerLeave={() => setHovered(null)}
        onBlur={() => setHovered(null)}
        onKeyDown={(e) => {
          const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
          if (!step) return
          e.preventDefault()
          move((at ?? days - 1) + step)
        }}
      >
        <svg
          key={range}
          aria-hidden
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="size-full motion-safe:animate-[stream-in_0.8s_cubic-bezier(0.23,1,0.32,1)_both]"
        >
          <defs>
            <linearGradient id="found" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="var(--primary)" stopOpacity="0.32" />
              <stop offset="1" stopColor="var(--primary)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <line x1="0" x2={W} y1={H - 1} y2={H - 1} className="stroke-border" vectorEffect="non-scaling-stroke" />
          <path d={`${line(total)}L${W} ${H}L0 ${H}Z`} fill="url(#found)" />
          <path d={line(total)} fill="none" stroke="var(--primary)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
          <path d={line(severe)} fill="none" stroke="var(--negative)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
        </svg>
        {at !== null && (
          <span aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-foreground/30" style={{ left: `${(at / (days - 1)) * 100}%` }}>
            {[total[at], severe[at]].map((count, i) => (
              <span
                key={i}
                className={cn("absolute left-1/2 size-2.5 -translate-1/2 rounded-full ring-2 ring-card", i ? "bg-negative" : "bg-primary")}
                style={{ top: `${(y(count) / H) * 100}%` }}
              />
            ))}
          </span>
        )}
      </div>
      <div className="mt-3 flex items-center justify-between gap-4 text-xs text-quiet">
        <span>{dayText(start)}</span>
        <span className="flex gap-4 text-muted-foreground tabular-nums">
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="h-0.5 w-3 bg-primary" /> All
          </span>
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="h-0.5 w-3 bg-negative" /> Critical and high
            <span className="font-semibold text-foreground">{at === null ? sum(severe) : severe[at]}</span>
          </span>
        </span>
        <span>Today</span>
      </div>
    </Panel>
  )
}
