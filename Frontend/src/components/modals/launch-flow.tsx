// The moving graphics of the dark launch panel, drawn from real counts.

import { MotionConfig, motion } from "motion/react"
import { curve } from "@/lib/curve"
import { cn } from "@/lib/utils"

const W = 304
const ROW = 36
/** Where the waves start, right of their names. */
const FROM = 136
const THIN = 3
const THICK = 24

/** A few named amounts flowing together. Wider where there is more. `calm` keeps it green: nothing is attacked. */
export function Converge({ known, calm }: { known: [string, number][]; calm?: boolean }) {
  const H = ROW * known.length
  const most = Math.max(1, ...known.map(([, n]) => n))
  const widths = known.map(([, n]) => (n ? THIN + (THICK - THIN) * Math.sqrt(n / most) : 0))
  // They end stacked, at half their width, in the middle of the right edge.
  const ends = widths.map((w) => w / 2)
  const total = ends.reduce((a, b) => a + b, 0)
  const tops = ends.map((_, i) => (H - total) / 2 + ends.slice(0, i).reduce((a, b) => a + b, 0))

  return (
    <div className="relative" style={{ height: H }}>
      <svg aria-hidden viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 size-full motion-safe:animate-[stream-in_1s_cubic-bezier(0.23,1,0.32,1)_both]">
        <defs>
          <linearGradient id="converge" gradientUnits="userSpaceOnUse" x1={FROM} x2={W}>
            <stop offset="0" stopColor="var(--vivid-green)" />
            <stop offset="0.5" stopColor={calm ? "var(--vivid-green)" : "var(--vivid-mid)"} />
            <stop offset="0.85" stopColor={calm ? "var(--vivid-green)" : "var(--vivid-red)"} />
          </linearGradient>
        </defs>
        {known.map(([name], i) => {
          if (!widths[i]) return null
          const along = (part: number) => {
            const start = ROW * (i + 0.5) + widths[i] * (part - 0.5)
            const end = tops[i] + ends[i] * part
            return [[FROM, start], [FROM + 24, start], [W - 34, end], [W, end]] as [number, number][]
          }
          return (
            <g key={name} className="motion-safe:animate-in motion-safe:duration-500 motion-safe:fade-in">
              <path d={`${curve(along(0))}L${curve(along(1).reverse()).slice(1)}Z`} fill="url(#converge)" />
              <path
                d={curve(along(0.5))}
                fill="none"
                stroke="var(--vivid-line)"
                strokeWidth={1.25}
                strokeDasharray="14 46"
                className="motion-safe:animate-[stream-flow_2s_linear_infinite]"
                style={{ animationDelay: `${i * -0.45}s` }}
              />
            </g>
          )
        })}
      </svg>
      <dl className="relative pl-6" style={{ width: FROM - 10 }}>
        {known.map(([name, n]) => (
          <div key={name} style={{ height: ROW }} className={cn("flex items-center justify-between text-[13px]", !n && "opacity-45")}>
            <dt className="text-muted-foreground">{name}</dt>
            <dd className="font-semibold text-foreground tabular-nums">{n}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

const SPLIT_ROW = 42
/** Height of the stream before it splits. */
const SPLIT_IN = 92
const SPLIT_TO = 164

/** One stream splitting by choice. The branches grow and shrink as the choices change. */
export function Split({ parts }: { parts: { label: string; count: number; color: string }[] }) {
  const H = SPLIT_ROW * parts.length
  const total = Math.max(1, parts.reduce((n, p) => n + p.count, 0))
  const shares = parts.map((p) => p.count / total)
  return (
    <MotionConfig reducedMotion="user">
      <div className="relative" style={{ height: H }}>
        <svg aria-hidden viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 size-full motion-safe:animate-[stream-in_1s_cubic-bezier(0.23,1,0.32,1)_both]">
          {parts.map((p, i) => {
            const before = shares.slice(0, i).reduce((a, b) => a + b, 0)
            const wide = p.count ? Math.max(THIN, shares[i] * 34) : 0
            const along = (part: number) => {
              const start = (H - SPLIT_IN) / 2 + (before + shares[i] * part) * SPLIT_IN
              const end = SPLIT_ROW * (i + 0.5) + wide * (part - 0.5)
              return [[0, start], [30, start], [SPLIT_TO - 22, end], [SPLIT_TO, end]] as [number, number][]
            }
            const move = { type: "spring", duration: 0.6, bounce: 0.1 } as const
            const band = `${curve(along(0))}L${curve(along(1).reverse()).slice(1)}Z`
            return (
              <g key={p.label}>
                <linearGradient id={`split-${i}`} gradientUnits="userSpaceOnUse" x1={20} x2={SPLIT_TO - 20}>
                  <stop offset="0" stopColor="var(--vivid-green)" />
                  <stop offset="1" stopColor={p.color} />
                </linearGradient>
                <motion.path initial={false} animate={{ d: band }} transition={move} fill={`url(#split-${i})`} />
                <motion.path
                  initial={false}
                  animate={{ d: curve(along(0.5)), opacity: p.count ? 1 : 0 }}
                  transition={move}
                  fill="none"
                  stroke="var(--vivid-line)"
                  strokeWidth={1.25}
                  strokeDasharray="14 46"
                  className="motion-safe:animate-[stream-flow_2s_linear_infinite]"
                  style={{ animationDelay: `${i * -0.45}s` }}
                />
              </g>
            )
          })}
        </svg>
        <dl aria-live="polite" className="relative ml-auto pr-6" style={{ width: W - SPLIT_TO - 12 }}>
          {parts.map((p) => (
            <div key={p.label} style={{ height: SPLIT_ROW }} className={cn("flex items-center justify-between text-[13px] transition-opacity", !p.count && "opacity-45")}>
              <dt className="text-muted-foreground">{p.label}</dt>
              <dd className="text-base font-semibold text-foreground tabular-nums">{p.count}</dd>
            </div>
          ))}
        </dl>
      </div>
    </MotionConfig>
  )
}
