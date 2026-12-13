import * as React from "react"

interface Point {
  x: number
  y: number
}

// How long the pointer may stop making progress towards the submenu before the
// row under it takes over.
const IDLE_MS = 200
// Extra room around the triangle, in px, for an unsteady hand.
const SLACK = 10

const TRIGGER = '[data-slot="dropdown-menu-sub-trigger"][data-state="open"]'
const SUBMENU = '[data-slot="dropdown-menu-sub-content"][data-state="open"]'

function inTriangle(p: Point, a: Point, b: Point, c: Point) {
  const side = (u: Point, v: Point) => (p.x - v.x) * (u.y - v.y) - (u.x - v.x) * (p.y - v.y)
  const d = [side(a, b), side(b, c), side(c, a)]
  return !(d.some((n) => n < 0) && d.some((n) => n > 0))
}

/**
 * "Safe triangle" for hover submenus. Moving diagonally to a far submenu item
 * crosses sibling rows; those are ignored while the pointer is inside the
 * triangle between where it left the open row and the submenu's near edge, and
 * still getting closer. Radix has the same idea but gives up after a fixed
 * 300ms, which a slower diagonal outlasts.
 *
 * Spread `item` on every row of the parent menu.
 */
export function useSubmenuAim(menuOpen: boolean) {
  const apex = React.useRef<Point | null>(null)
  const last = React.useRef<Point>({ x: 0, y: 0 })
  const nearest = React.useRef(Infinity)
  const progressAt = React.useRef(0)
  const idleTimer = React.useRef<number | undefined>(undefined)

  /** Records the pointer and says whether it is heading for the open submenu. */
  const track = React.useCallback((p: Point) => {
    last.current = p
    const trigger = document.querySelector(TRIGGER)?.getBoundingClientRect()
    const sub = document.querySelector(SUBMENU)?.getBoundingClientRect()
    if (!trigger || !sub) {
      apex.current = null
      return false
    }
    const onRight = sub.left + sub.right > trigger.left + trigger.right
    const edge = onRight ? sub.left : sub.right
    const distance = Math.abs(edge - p.x)

    if (p.x >= trigger.left && p.x <= trigger.right && p.y >= trigger.top && p.y <= trigger.bottom) {
      apex.current = p
      nearest.current = distance
      progressAt.current = performance.now()
      return true
    }
    if (!apex.current) return false
    if (distance < nearest.current) {
      nearest.current = distance
      progressAt.current = performance.now()
    }
    if (performance.now() - progressAt.current > IDLE_MS) return false
    const start = { x: apex.current.x + (onRight ? -3 : 3), y: apex.current.y }
    return inTriangle(p, start, { x: edge, y: sub.top - SLACK }, { x: edge, y: sub.bottom + SLACK })
  }, [])

  // The path can leave the parent menu before it reaches a tall submenu, so
  // follow the pointer across the whole page while the menu is open.
  React.useEffect(() => {
    if (!menuOpen) return
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "mouse") track({ x: e.clientX, y: e.clientY })
    }
    document.addEventListener("pointermove", onMove, true)
    return () => {
      document.removeEventListener("pointermove", onMove, true)
      window.clearTimeout(idleTimer.current)
      apex.current = null
    }
  }, [menuOpen, track])

  const isAiming = React.useCallback(() => track(last.current), [track])

  const item = React.useMemo(
    () => ({
      // Radix skips its own handler when the event is already prevented.
      onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
        window.clearTimeout(idleTimer.current)
        const row = e.currentTarget
        const point = { x: e.clientX, y: e.clientY }
        if (e.pointerType !== "mouse" || row.matches(TRIGGER) || !track(point)) return
        e.preventDefault()
        // If the pointer comes to rest here, no further event would arrive to open this row.
        idleTimer.current = window.setTimeout(() => {
          if (!row.isConnected || !row.matches(":hover")) return
          row.dispatchEvent(
            new PointerEvent("pointermove", { bubbles: true, cancelable: true, pointerType: "mouse", clientX: point.x, clientY: point.y }),
          )
        }, IDLE_MS + 20)
      },
      onPointerLeave: (e: React.PointerEvent<HTMLElement>) => {
        if (e.pointerType === "mouse" && track({ x: e.clientX, y: e.clientY })) e.preventDefault()
      },
    }),
    [track],
  )

  return { item, isAiming }
}
