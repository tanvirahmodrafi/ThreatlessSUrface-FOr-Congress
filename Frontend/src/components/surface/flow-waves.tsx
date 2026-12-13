// The waves of a flow graph, from green on the left to the colour of the severity they end in.

import type * as React from "react"
import { FLOW_WIDTH, REACHABLE, type FlowBand } from "@/lib/flow"
import { SEVERITIES } from "@/lib/report-hosts"
import { cn } from "@/lib/utils"

const COLORS = ["var(--vivid-red)", "var(--vivid-amber)", "var(--vivid-blue)", "var(--vivid-grey)"]

export function FlowWaves({
  id,
  height,
  bands,
  opacity,
  handlers,
}: {
  /** Tells the colours of two graphs on one page apart. */
  id: string
  height: number
  bands: FlowBand[]
  /** Classes that light up or dim a wave. */
  opacity: (band: FlowBand) => string
  handlers: (band: FlowBand) => Pick<React.SVGProps<SVGGElement>, "onPointerEnter" | "onPointerLeave" | "onClick">
}) {
  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${FLOW_WIDTH} ${height}`}
      preserveAspectRatio="none"
      className="size-full motion-safe:animate-[stream-in_1s_cubic-bezier(0.23,1,0.32,1)_both]"
    >
      <defs>
        {SEVERITIES.map((s, i) => (
          <linearGradient key={s} id={`${id}-${s}`} gradientUnits="userSpaceOnUse" x1="0" x2={FLOW_WIDTH} y1="0" y2="0">
            <stop offset="0.1" stopColor="var(--vivid-green)" />
            {s === "Critical" && <stop offset="0.55" stopColor="var(--vivid-mid)" />}
            <stop offset="0.9" stopColor={COLORS[i]} />
          </linearGradient>
        ))}
      </defs>
      {bands.map((band, i) => (
        <g
          key={`${band.from} ${band.to}`}
          {...handlers(band)}
          className={cn("cursor-pointer transition-opacity duration-200 motion-reduce:transition-none", opacity(band))}
        >
          {band.thin && <path d={band.middle} fill="none" stroke="transparent" strokeWidth={REACHABLE} />}
          <path d={band.area} fill={`url(#${id}-${band.to})`} />
          <path
            d={band.middle}
            fill="none"
            stroke="var(--vivid-line)"
            strokeOpacity={0.75}
            strokeWidth={1.25}
            strokeDasharray="16 104"
            className="motion-safe:animate-[stream-flow_3.5s_linear_infinite]"
            style={{ animationDelay: `${i * -0.9}s` }}
          />
        </g>
      ))}
    </svg>
  )
}
