// Rows of bars that swell under the pointer. Motion adapted from Kokonut UI's Uptime Card (MIT, kokonutui.com).

import * as React from "react"

/** How much wider the bar under the pointer gets, and how far the swell spreads, in bars. */
const MAGNIFY = 3
const SPREAD = 2.2
/** Bars ease toward their width at this rate, per second. */
const EASE = 20

export const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v))

/** Target widths: a swell around the focus, flat without one. */
const swell = (count: number, focus: number | null) =>
  Array.from({ length: count }, (_, i) => (focus === null ? 1 : 1 + MAGNIFY * Math.exp(-(((i - focus) / SPREAD) ** 2))))

/** The bar under `x` (0 to 1) when bars have these widths. */
function barUnder(widths: number[], x: number) {
  let left = x * widths.reduce((sum, w) => sum + w, 0)
  const i = widths.findIndex((w) => (left -= w) <= 0)
  return i < 0 ? widths.length - 1 : i
}

/**
 * Put `box` around the rows and `data-bars` on each row of `count` bars; they all grow together.
 * Widths go straight to the page, so moving never re-renders.
 */
export function useSwell(count: number) {
  const box = React.useRef<HTMLDivElement>(null)
  const sim = React.useRef({ widths: [] as number[], target: [] as number[], frame: 0, last: 0 })

  const focusOn = React.useCallback(
    (focus: number | null) => {
      const s = sim.current
      if (s.widths.length !== count) s.widths = swell(count, null)
      s.target = swell(count, focus)
      const paint = () => {
        for (const row of box.current?.querySelectorAll<HTMLElement>("[data-bars]") ?? []) {
          for (let i = 0; i < row.children.length; i++) (row.children[i] as HTMLElement).style.flexGrow = s.widths[i].toFixed(3)
        }
      }
      const tick = (now: number) => {
        const k = 1 - Math.exp(-EASE * (s.last ? Math.min((now - s.last) / 1000, 1 / 30) : 1 / 60))
        s.last = now
        const moving = s.widths.some((w, i) => Math.abs(s.target[i] - w) > 0.002)
        s.widths = moving ? s.widths.map((w, i) => w + (s.target[i] - w) * k) : [...s.target]
        paint()
        s.frame = moving ? requestAnimationFrame(tick) : 0
        if (!moving) s.last = 0
      }
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
        s.widths = [...s.target]
        paint()
      } else if (!s.frame) s.frame = requestAnimationFrame(tick)
    },
    [count],
  )

  React.useEffect(() => {
    const s = sim.current
    return () => {
      cancelAnimationFrame(s.frame)
      s.frame = 0
    }
  }, [])

  /** The bar under the pointer, found against the swollen bars. */
  const barAt = (clientX: number) => {
    const bars = box.current?.querySelector("[data-bars]")?.getBoundingClientRect()
    if (!bars) return 0
    const x = clamp((clientX - bars.left) / bars.width, 0, 1)
    let i = Math.round(x * (count - 1))
    // A few passes, so the swell ends up centred on the bar the pointer is on.
    for (let pass = 0; pass < 3; pass++) i = barUnder(swell(count, i), x)
    return i
  }

  return { box, focusOn, barAt }
}
