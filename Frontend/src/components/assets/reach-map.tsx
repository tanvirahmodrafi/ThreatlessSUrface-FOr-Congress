// Every host once, flowing from the most sensitive thing it leaves open to how critical it is.

import * as React from "react"
import { FlowWaves } from "@/components/surface/flow-waves"
import { PointerTip, type Point } from "@/components/surface/pointer-tip"
import { SeverityLabel } from "@/components/surface/primitives"
import { flowOf, type FlowEnd } from "@/lib/flow"
import { SEVERITIES } from "@/lib/report-hosts"
import type { Asset, Priority } from "@/lib/types"
import { cn } from "@/lib/utils"

const H = 236

const PORTS: [reach: string, ports: number[]][] = [
  ["Databases", [1433, 1521, 3306, 5432, 5984, 6379, 9200, 11211, 27017]],
  ["Remote access", [21, 22, 23, 139, 445, 3389, 5900]],
]
const WEB = [80, 443, 3000, 8000, 8080, 8443, 8888]
const REACHES = [...PORTS.map(([name]) => name), "Other services", "Web only", "Nothing open"]

/** What each kind means, for the tooltip. */
const MEANING: Record<string, string> = {
  Databases: "A database answers to anyone on the internet.",
  "Remote access": "A remote login or file share answers to anyone on the internet.",
  "Other services": "Something other than a website answers.",
  "Web only": "Only a website answers.",
  "Nothing open": "No open port was found.",
}

/** The most sensitive kind of service a host leaves open. */
export function reachOf({ ports }: Asset): string {
  if (ports.length === 0) return "Nothing open"
  const sensitive = PORTS.find(([, list]) => ports.some((p) => list.includes(p)))
  if (sensitive) return sensitive[0]
  return ports.every((p) => WEB.includes(p)) ? "Web only" : "Other services"
}

/** A wave, or one end of the map when only one side is named. */
interface Spot {
  from?: string
  to?: string
}

/** What the pointer is on. */
function Tip({ spot, at, assets, pressed }: { spot: Spot; at: Point; assets: Asset[]; pressed: boolean }) {
  const inFrom = assets.filter((a) => !spot.from || reachOf(a) === spot.from)
  const hosts = inFrom.filter((a) => !spot.to || a.priority === spot.to)
  return (
    <PointerTip at={at} action={pressed ? "Click to show every host again" : hosts.length === 1 ? "Click to show it below" : "Click to list them below"}>
      <p className="flex items-center justify-between gap-3">
        <span className="font-medium">{spot.from ?? "Priority"}</span>
        {spot.to && <SeverityLabel value={spot.to as Priority} />}
      </p>
      <p className="mt-2 tabular-nums">
        <span className="text-xl font-semibold">{hosts.length}</span>
        <span className="ml-1.5 text-muted-foreground">{spot.from && spot.to ? `of ${inFrom.length} hosts` : hosts.length === 1 ? "host" : "hosts"}</span>
      </p>
      {spot.from && <p className="mt-1 text-xs leading-4 text-muted-foreground">{MEANING[spot.from]}</p>}
    </PointerTip>
  )
}

export function ReachMap({
  assets,
  reach,
  onReach,
  priority,
  onPriority,
}: {
  assets: Asset[]
  /** The picked end on each side, if any. */
  reach: string | null
  onReach: (reach: string | null) => void
  priority: string | null
  onPriority: (priority: string | null) => void
}) {
  const [hovered, setHovered] = React.useState<Spot | null>(null)
  const [at, setAt] = React.useState<Point | null>(null)
  const { left, right, bands } = React.useMemo(() => {
    const pairs = new Map<string, number>()
    for (const a of assets) {
      const key = `${reachOf(a)}|${a.priority}`
      pairs.set(key, (pairs.get(key) ?? 0) + 1)
    }
    const count = (from: string, to: string) => pairs.get(`${from}|${to}`) ?? 0
    return flowOf(REACHES, SEVERITIES, count, H)
  }, [assets])

  /** Pointing at an end wins over what is picked. */
  const lit = (band: { from: string; to: string }) =>
    hovered
      ? (!hovered.from || band.from === hovered.from) && (!hovered.to || band.to === hovered.to)
      : (!reach || band.from === reach) && (!priority || band.to === priority)
  const isPicked = (spot: Spot) =>
    spot.from && spot.to ? reach === spot.from && priority === spot.to : spot.from ? reach === spot.from : priority === spot.to
  const point = (spot: Spot) => ({
    onPointerEnter: () => setHovered(spot),
    onPointerLeave: () => setHovered(null),
  })
  const resting = !hovered && !reach && !priority

  const end = (e: FlowEnd, side: "left" | "right") => {
    const spot: Spot = side === "left" ? { from: e.name } : { to: e.name }
    const pressed = isPicked(spot)
    const pick = side === "left" ? onReach : onPriority
    return (
      <button
        key={e.name}
        type="button"
        aria-pressed={pressed}
        aria-label={`${e.name}: ${e.count} hosts`}
        onClick={() => pick(pressed ? null : e.name)}
        {...point(spot)}
        onFocus={() => setHovered(spot)}
        onBlur={() => setHovered(null)}
        style={{ top: e.y, height: e.height }}
        className={cn(
          "absolute inset-x-0 flex items-center gap-2 rounded-sm px-2.5 text-left text-[13px] outline-none hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring",
          pressed && "bg-primary/12 hover:bg-primary/12",
        )}
      >
        {side === "left" ? <span className={cn("truncate", pressed ? "font-semibold text-foreground" : "text-muted-foreground")}>{e.name}</span> : <SeverityLabel value={e.name as Priority} />}
        <span className="ml-auto font-semibold text-foreground tabular-nums">{e.count}</span>
      </button>
    )
  }

  return (
    <div className="min-w-0">
      <div className="mb-2.5 flex justify-between px-2.5 text-xs text-muted-foreground">
        <span>Open to the internet</span>
        <span>Priority</span>
      </div>
      <div
        className="grid grid-cols-[9.5rem_minmax(0,1fr)_7.5rem]"
        style={{ height: H }}
        onPointerMove={(e) => setAt(e.pointerType === "touch" ? null : { x: e.clientX, y: e.clientY })}
        onPointerLeave={() => setAt(null)}
      >
        <div className="relative">{left.map((e) => end(e, "left"))}</div>
        <FlowWaves
          id="reach"
          height={H}
          bands={bands}
          opacity={(b) => (resting ? "opacity-65 dark:opacity-90" : lit(b) ? "opacity-100" : "opacity-10 dark:opacity-15")}
          handlers={(b) => ({
            ...point({ from: b.from, to: b.to }),
            onClick: () => {
              const picked = isPicked({ from: b.from, to: b.to })
              onReach(picked ? null : b.from)
              onPriority(picked ? null : b.to)
            },
          })}
        />
        <div className="relative">{right.map((e) => end(e, "right"))}</div>
      </div>
      {hovered && at && <Tip spot={hovered} at={at} assets={assets} pressed={isPicked(hovered)} />}
    </div>
  )
}
