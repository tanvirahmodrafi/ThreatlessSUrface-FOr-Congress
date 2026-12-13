// Everything the scans found, narrowing to what is really dangerous. The stream is drawn to scale.

import { Hint } from "@/components/surface/hint-button"
import { curve, type Point } from "@/lib/curve"
import { cn } from "@/lib/utils"

export interface Stage {
  label: string
  count: number
}

const W = 1200
const H = 132
/** Thinnest the stream gets while a stage still holds something. */
const THIN = 5
/** Where the lines inside the stream run, from its top (0) to its bottom (1). */
const LINES = [0.14, 0.32, 0.5, 0.68, 0.86]

export function ExposureStream({ stages, picked, onPick }: { stages: Stage[]; picked: number; onPick: (stage: number) => void }) {
  const most = Math.max(1, ...stages.map((s) => s.count))
  const wide = W / stages.length
  const heights = stages.map((s) => (s.count === 0 ? 1 : Math.max(THIN, (s.count / most) * H)))
  /** Runs level through the first half of every stage, then eases into the next. */
  const along = (part: number): Point[] =>
    heights.flatMap((h, i): Point[] => {
      const y = (H - h) / 2 + h * part
      return [
        [i * wide, y],
        [i === heights.length - 1 ? W : (i + 0.5) * wide, y],
      ]
    })

  return (
    <div className="relative grid grid-cols-2 lg:grid-cols-4">
      {stages.map((stage, i) => (
        <Hint key={stage.label} text="List what to fix here">
          <button
            type="button"
            aria-pressed={picked === i}
            onClick={() => onPick(i)}
            className={cn(
              "relative border-t px-6 pt-5 pb-5 text-left outline-none transition-colors hover:bg-foreground/[0.025] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset lg:pb-[10.5rem] lg:not-first:border-l",
              picked === i && "bg-foreground/[0.04] hover:bg-foreground/[0.04]",
            )}
          >
            <span
              className={cn(
                "block text-4xl leading-none font-semibold tracking-tight tabular-nums",
                i === stages.length - 1 && stage.count > 0 ? "text-negative" : "text-foreground",
              )}
            >
              {stage.count.toLocaleString("en-US")}
            </span>
            <span className={cn("mt-2 block text-[13px]", picked === i ? "font-semibold text-foreground" : "text-muted-foreground")}>{stage.label}</span>
            {picked === i && <span aria-hidden className="absolute inset-x-0 -top-px h-0.5 bg-primary" />}
          </button>
        </Hint>
      ))}
      <svg
        aria-hidden
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-x-0 bottom-5 hidden h-[132px] w-full motion-safe:animate-[stream-in_1.1s_cubic-bezier(0.23,1,0.32,1)_both] lg:block"
      >
        <defs>
          <linearGradient id="stream" x1="0" x2="1">
            <stop offset="0" stopColor="var(--vivid-green)" stopOpacity="0.55" />
            <stop offset="0.38" stopColor="var(--vivid-green)" />
            <stop offset="0.64" stopColor="var(--vivid-mid)" />
            <stop offset="0.86" stopColor="var(--vivid-red)" />
          </linearGradient>
        </defs>
        <path d={`${curve(along(0))}L${curve(along(1).reverse()).slice(1)}Z`} fill="url(#stream)" />
        {LINES.map((part, i) => (
          <path
            key={part}
            d={curve(along(part))}
            fill="none"
            stroke="var(--card)"
            strokeOpacity={0.5}
            strokeWidth={1.25}
            strokeDasharray="26 94"
            className="motion-safe:animate-[stream-flow_4s_linear_infinite]"
            style={{ animationDelay: `${i * -1.7}s` }}
          />
        ))}
      </svg>
    </div>
  )
}
