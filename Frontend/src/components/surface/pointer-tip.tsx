// A small card that follows the pointer over a chart and says what it is on.

import type * as React from "react"
import { createPortal } from "react-dom"

const WIDTH = 248
const GAP = 16

export interface Point {
  x: number
  y: number
}

export function PointerTip({ at, action, children }: { at: Point; /** What a click does. */ action: string; children: React.ReactNode }) {
  const left = at.x + GAP + WIDTH > window.innerWidth ? at.x - GAP - WIDTH : at.x + GAP
  return createPortal(
    <div
      aria-hidden
      style={{ left, top: at.y + GAP, width: WIDTH }}
      className="pointer-events-none fixed z-50 rounded-lg border bg-popover p-3 text-[13px] text-popover-foreground shadow-lg motion-safe:animate-in motion-safe:duration-150 motion-safe:fade-in"
    >
      {children}
      <p className="mt-2.5 border-t pt-2 text-xs text-muted-foreground">{action}</p>
    </div>,
    document.body,
  )
}
