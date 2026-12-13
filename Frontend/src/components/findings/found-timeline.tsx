// Days as bars that swell under the pointer, one row per severity or host. A bar is coloured when
// something was found that day.

import * as React from "react"
import { Link } from "react-router"
import { clamp, useSwell } from "@/hooks/use-swell"
import { dayNumber, dayText, todayNumber } from "@/lib/days"
import { SEVERITIES } from "@/lib/report-hosts"
import type { Finding } from "@/lib/types"
import { cn } from "@/lib/utils"

const MIN_DAYS = 45
const MAX_DAYS = 90

const COLORS = ["bg-(--vivid-red)", "bg-(--vivid-amber)", "bg-(--vivid-blue)", "bg-foreground/45"]

export interface TimelineRow {
  name: string
  /** Where the name links to. */
  to?: string
  /** At the right end, above the bars. */
  note: React.ReactNode
  findings: Finding[]
}

export function FoundTimeline({
  title,
  rows,
  mono,
  picked,
  onPick,
  aside,
}: {
  title: string
  rows: TimelineRow[]
  /** Rows are named after hosts. */
  mono?: boolean
  /** The day kept lit, as a day number. */
  picked?: number | null
  /** Clicking a day picks it, clicking it again lets go. Leave out when there is nothing to narrow down. */
  onPick?: (day: number | null) => void
  /** At the right end of the heading. */
  aside?: React.ReactNode
}) {
  const [hovered, setHovered] = React.useState<number | null>(null)
  const today = todayNumber()

  // Found on a day, by row. Dates are in UTC, so "today" there can be a day ahead of here.
  const found = React.useMemo(
    () =>
      rows.map((row) => {
        const days = new Map<number, Finding[]>()
        for (const f of row.findings) {
          const day = dayNumber(f.firstSeen)
          if (day === null) continue
          const at = Math.min(day, today)
          days.set(at, [...(days.get(at) ?? []), f])
        }
        return days
      }),
    [rows, today],
  )
  const oldest = Math.min(today, ...found.flatMap((days) => [...days.keys()]))
  const count = clamp(today - oldest + 1, MIN_DAYS, MAX_DAYS)
  const start = today - count + 1
  const earlier = found.reduce((sum, days) => sum + [...days].reduce((n, [day, list]) => n + (day < start ? list.length : 0), 0), 0)

  const { box, focusOn, barAt } = useSwell(count)
  const resting = picked == null || picked < start ? null : picked - start
  React.useEffect(() => focusOn(resting), [focusOn, resting])

  const shown = hovered ?? resting
  const onDay = (i: number) => found.flatMap((days) => days.get(start + i) ?? [])
  const list = shown === null ? [] : onDay(shown)
  const summary =
    shown === null
      ? "Hover a day to see what was found"
      : `${dayText(start + shown)}: ${list.length === 0 ? "nothing found" : `${list.length} found, ${list[0].title}${list.length > 1 ? ` and ${list.length - 1} more` : ""}`}`

  const move = (i: number | null) => {
    if (i === hovered) return
    setHovered(i)
    focusOn(i ?? resting)
  }

  const pick = (i: number) => {
    if (!onPick) return
    if (i === resting) onPick(null)
    else if (onDay(i).length > 0) onPick(start + i)
  }

  return (
    <div className="p-6">
      <div className={cn("flex flex-wrap justify-between gap-x-6 gap-y-1", aside ? "min-h-8 items-center" : "items-baseline")}>
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        <div className="flex min-w-0 items-center gap-4">
          <p aria-live="polite" className={cn("min-w-0 truncate text-[13px] tabular-nums", list.length > 0 ? "text-foreground" : "text-muted-foreground")}>
            {summary}
          </p>
          {aside}
        </div>
      </div>
      <div
        ref={box}
        role="slider"
        tabIndex={0}
        aria-label={`${title}, the last ${count} days. Use the arrow keys to move between days.`}
        aria-valuemin={1}
        aria-valuemax={count}
        aria-valuenow={(shown ?? count - 1) + 1}
        aria-valuetext={summary}
        className={cn(
          "mt-5 space-y-4 rounded-md motion-safe:animate-in motion-safe:duration-500 motion-safe:ease-out motion-safe:fade-in motion-safe:slide-in-from-bottom-3 outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-card",
          onPick && "cursor-pointer",
        )}
        onPointerMove={(e) => move(barAt(e.clientX))}
        onPointerLeave={() => move(null)}
        onBlur={() => move(null)}
        onClick={(e) => {
          if (!(e.target as HTMLElement).closest("a")) pick(barAt(e.clientX))
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return
          const from = shown ?? count - 1
          const step = { ArrowLeft: -1, ArrowRight: 1, Home: -count, End: count }[e.key]
          if (step !== undefined) move(clamp(from + step, 0, count - 1))
          else if (e.key === "Enter" || e.key === " ") pick(from)
          else if (e.key === "Escape") onPick?.(null)
          else return
          e.preventDefault()
        }}
      >
        {rows.map((row, r) => (
          <div key={row.name}>
            <div className="mb-1.5 flex items-center justify-between gap-4 text-xs">
              {row.to ? (
                <Link to={row.to} className="truncate rounded-sm font-mono font-medium text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                  {row.name}
                </Link>
              ) : (
                <span className={cn("truncate font-medium text-foreground", mono && "font-mono")}>{row.name}</span>
              )}
              <span className="shrink-0 text-muted-foreground tabular-nums">{row.note}</span>
            </div>
            <div data-bars className="flex h-8 gap-[3px]">
              {Array.from({ length: count }, (_, i) => {
                const findings = found[r].get(start + i)
                return (
                  <span
                    key={i}
                    aria-hidden
                    className={cn(
                      "min-w-0 grow basis-0 rounded-[2px] transition-opacity duration-150 motion-reduce:transition-none",
                      findings ? COLORS[SEVERITIES.indexOf(findings[0].severity)] : "bg-foreground/10",
                      shown !== null && i !== shown && "opacity-50",
                    )}
                  />
                )
              })}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between gap-4 text-xs text-quiet">
        <span>
          {dayText(start)}
          {earlier > 0 && `, ${earlier} found before this`}
        </span>
        <span>Today</span>
      </div>
    </div>
  )
}
