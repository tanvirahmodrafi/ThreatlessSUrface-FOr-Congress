import * as React from "react"
import { useTheme } from "@/components/theme-provider"

let renderSeq = 0

// Drawing is slow enough to feel, so finished diagrams are kept for the next time they appear.
const drawn = new Map<string, { id: string; svg: string }>()
const MAX_DRAWN = 40

/** A copy with its own id, because the same diagram can be on the page twice. */
function copyOf(key: string) {
  const hit = drawn.get(key)
  return hit ? hit.svg.replaceAll(hit.id, `docs-mermaid-${++renderSeq}`) : null
}

const TYPING_PAUSE_MS = 300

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
  const key = `${resolvedTheme}\n${code}`
  const [svg, setSvg] = React.useState<string | null>(() => copyOf(key))
  // What `svg` shows, so a remembered diagram is not drawn again.
  const shownKey = React.useRef(svg ? key : null)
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
    if (shownKey.current === key) {
      setError(null)
      return
    }
    const copy = copyOf(key)
    if (copy) {
      shownKey.current = key
      setSvg(copy)
      setError(null)
      return
    }
    let cancelled = false
    const draw = async () => {
      try {
        const { default: mermaid } = await import("mermaid")
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: resolvedTheme === "dark" ? "dark" : "neutral",
          fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif",
        })
        const id = `docs-mermaid-${++renderSeq}`
        const { svg } = await mermaid.render(id, code)
        if (drawn.size >= MAX_DRAWN) drawn.clear()
        drawn.set(key, { id, svg })
        if (!cancelled) {
          shownKey.current = key
          setSvg(svg)
          setError(null)
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      }
    }
    // The first drawing starts at once; a later one is an edit, and waits for a pause in typing.
    const timer = setTimeout(() => void draw(), shownKey.current ? TYPING_PAUSE_MS : 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [visible, key, code, resolvedTheme])

  return (
    <div ref={ref} className="my-4 overflow-x-auto rounded-xl border bg-card p-4 break-inside-avoid">
      {error ? (
        <div className="space-y-2">
          <p className="text-xs text-destructive">Diagram could not be rendered: {error}</p>
          <pre className="overflow-x-auto font-mono text-xs text-muted-foreground">{code}</pre>
        </div>
      ) : svg ? (
        <div
          className="flex justify-center motion-safe:animate-in motion-safe:duration-300 motion-safe:fade-in [&_svg]:h-auto [&_svg]:max-w-full"
          role="img"
          aria-label="Diagram"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : (
        <div className="h-48" />
      )}
    </div>
  )
}
