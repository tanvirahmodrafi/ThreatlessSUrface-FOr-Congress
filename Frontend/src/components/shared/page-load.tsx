// How every page loads: nothing when it is quick, a thin line at the top when it is slow,
// and one slide-up that plays on the real page.

import type * as React from "react"
import { useSlow } from "@/hooks/use-load"

export function LoadingLine() {
  const slow = useSlow(true)
  if (!slow) return null
  return (
    <div role="progressbar" aria-label="Loading" className="fixed inset-x-0 top-0 z-[60] h-0.5 overflow-hidden bg-primary/15">
      <div className="h-full w-full bg-primary motion-safe:w-1/3 motion-safe:animate-[loading-line_1s_ease-in-out_infinite]" />
    </div>
  )
}

export function PageEnter({ children }: { children: React.ReactNode }) {
  return (
    <div className="motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-400 motion-safe:ease-out">
      {children}
    </div>
  )
}
