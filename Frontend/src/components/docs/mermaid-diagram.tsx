import * as React from "react"
import { useTheme } from "@/components/theme-provider"
import { Skeleton } from "@/components/ui/skeleton"

let renderSeq = 0

/**
 * Renders a Mermaid diagram. Mermaid is ~1 MB, so it is imported only once a
 * diagram scrolls near the viewport; a visitor reading the pitch never pays
 * for it. `securityLevel: "strict"` makes Mermaid sanitise labels, which
 * matters because diagram source is admin-editable content.
 */
export function MermaidDiagram({ code }: { code: string }) {
  const { resolvedTheme } = useTheme()
  const ref = React.useRef<HTMLDivElement>(null)
  const [visible, setVisible] = React.useState(false)
  const [svg, setSvg] = React.useState<string | null>(null)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true)
          io.disconnect()
        }
      },
      { rootMargin: "400px" },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])

  React.useEffect(() => {
    if (!visible) return
    let cancelled = false
    void (async () => {
      try {
        const { default: mermaid } = await import("mermaid")
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: resolvedTheme === "dark" ? "dark" : "neutral",
          fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif",
        })
        const { svg } = await mermaid.render(`docs-mermaid-${++renderSeq}`, code)
        if (!cancelled) {
          setSvg(svg)
          setError(null)
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [visible, code, resolvedTheme])

  return (
    <div ref={ref} className="my-4 overflow-x-auto rounded-xl border bg-card p-4 break-inside-avoid">
      {error ? (
        <div className="space-y-2">
          <p className="text-xs text-destructive">Diagram could not be rendered: {error}</p>
          <pre className="overflow-x-auto font-mono text-xs text-muted-foreground">{code}</pre>
        </div>
      ) : svg ? (
        <div
          className="flex justify-center [&_svg]:h-auto [&_svg]:max-w-full"
          role="img"
          aria-label="Diagram"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : (
        <Skeleton className="h-48 w-full" />
      )}
    </div>
  )
}
