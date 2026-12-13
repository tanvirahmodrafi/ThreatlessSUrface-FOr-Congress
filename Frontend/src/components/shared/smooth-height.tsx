import * as React from "react"

/** Glides to the new height when its content changes. */
export function SmoothHeight({ children }: { children: React.ReactNode }) {
  const inner = React.useRef<HTMLDivElement>(null)
  const [height, setHeight] = React.useState<number>()
  React.useEffect(() => {
    const el = inner.current
    if (!el) return
    const observer = new ResizeObserver(() => setHeight(el.offsetHeight))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return (
    <div style={{ height }} className="overflow-clip transition-[height] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none">
      <div ref={inner}>{children}</div>
    </div>
  )
}
