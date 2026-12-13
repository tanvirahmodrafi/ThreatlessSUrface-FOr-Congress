// The shape of a flow graph: waves from the names on the left to the names on the right, as thick
// as what they share. Used on screen and in the report file.

import { curve } from "./curve"

/** Width the waves are drawn in. Stretch it to whatever fits. */
export const FLOW_WIDTH = 600
const GAP = 8
/** Every end is at least this tall, so its label fits. */
const MIN = 22
/** Every wave is at least this thick, so a single item can still be seen. */
const THIN = 4
/** Waves thinner than this can be pointed at from a little further away. */
export const REACHABLE = 16

export interface FlowEnd {
  name: string
  count: number
  y: number
  height: number
}

export interface FlowBand {
  from: string
  to: string
  count: number
  thin: boolean
  area: string
  /** The line halfway, for the moving dashes. */
  middle: string
}

export function flowOf(lefts: readonly string[], rights: readonly string[], count: (from: string, to: string) => number, height: number) {
  /** Stacks the names that hold anything, as tall as their share. */
  const stack = (names: readonly string[], countOf: (name: string) => number): FlowEnd[] => {
    const used = names.map((name) => ({ name, count: countOf(name) })).filter((e) => e.count > 0)
    const total = used.reduce((sum, e) => sum + e.count, 0)
    const free = height - GAP * (used.length - 1) - MIN * used.length
    let y = 0
    return used.map((e) => {
      const end = { ...e, y, height: MIN + (free * e.count) / total }
      y += end.height + GAP
      return end
    })
  }
  const left = stack(lefts, (from) => rights.reduce((sum, to) => sum + count(from, to), 0))
  const right = stack(rights, (to) => lefts.reduce((sum, from) => sum + count(from, to), 0))

  // How much of each end its waves have used up so far.
  const used = new Map<FlowEnd, number>()
  /** Every wave gets the minimum, and shares what is left of its end by its count. */
  const take = (end: FlowEnd, waves: number, items: number) => {
    const thin = Math.min(THIN, end.height / waves)
    const size = thin + ((end.height - thin * waves) * items) / end.count
    const top = end.y + (used.get(end) ?? 0)
    used.set(end, (used.get(end) ?? 0) + size)
    return [top, top + size] as const
  }
  const bands = left.flatMap((from) =>
    right.flatMap((to): FlowBand[] => {
      const items = count(from.name, to.name)
      if (!items) return []
      const [a, b] = take(from, right.filter((t) => count(from.name, t.name)).length, items)
      const [c, d] = take(to, left.filter((f) => count(f.name, to.name)).length, items)
      return [
        {
          from: from.name,
          to: to.name,
          count: items,
          thin: Math.min(b - a, d - c) < REACHABLE,
          area: `${curve([[0, a], [FLOW_WIDTH, c]])}L${curve([[FLOW_WIDTH, d], [0, b]]).slice(1)}Z`,
          middle: curve([[0, (a + b) / 2], [FLOW_WIDTH, (c + d) / 2]]),
        },
      ]
    }),
  )
  // Thin waves last, so a thick one never covers them.
  bands.sort((a, b) => b.count - a.count)
  return { left, right, bands }
}
