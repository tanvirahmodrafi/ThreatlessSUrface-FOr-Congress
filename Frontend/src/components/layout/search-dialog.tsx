import * as React from "react"
import { useNavigate } from "react-router"
import { ServerIcon, TriangleAlertIcon } from "lucide-react"
import { CommandGroup, CommandItem } from "@/components/ui/command"
import { SeverityLabel } from "@/components/surface/primitives"
import { SEARCH_GROUP, SEARCH_ROW } from "@/lib/bar"
import { assetPath, findingPath } from "@/lib/routes"
import { useSurface } from "@/lib/store"
import { SearchWindow } from "./search-shell"

// Rows shown per group: a short preview before typing, then enough to pick from
// without drawing hundreds of rows on every keystroke.
const PREVIEW = 5
const MAX_RESULTS = 30

/** Keeps rows containing every typed word. */
function search<T>(rows: T[], query: string, text: (row: T) => string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return rows.slice(0, PREVIEW)
  const found: T[] = []
  for (const row of rows) {
    const haystack = text(row).toLowerCase()
    if (words.every((w) => haystack.includes(w)) && found.push(row) === MAX_RESULTS) break
  }
  return found
}

/** ⌘K / Ctrl+K quick search across assets and findings. */
export function SearchDialog() {
  const { data, searchOpen, setSearchOpen } = useSurface()
  const navigate = useNavigate()
  const [query, setQuery] = React.useState("")

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setSearchOpen(true)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [setSearchOpen])

  const close = () => {
    setSearchOpen(false)
    setQuery("")
  }

  const go = (to: string) => {
    close()
    navigate(to)
  }

  const assets = React.useMemo(() => search(data.assets, query, (a) => `${a.host} ${a.ip}`), [data.assets, query])
  const findings = React.useMemo(() => search(data.findings, query, (f) => `${f.id} ${f.title} ${f.severity}`), [data.findings, query])

  return (
    <SearchWindow
      open={searchOpen}
      onOpenChange={(open) => (open ? setSearchOpen(true) : close())}
      title="Search"
      description="Search assets or exposures"
      placeholder="Search assets or exposures..."
      empty="Nothing found. Search another host or finding."
      query={query}
      onQuery={setQuery}
    >
          {assets.length > 0 && <CommandGroup heading="Assets" className={SEARCH_GROUP}>
            {assets.map((a) => (
              <CommandItem key={a.id} value={`asset ${a.host} ${a.ip}`} onSelect={() => go(assetPath(a.id))} className={SEARCH_ROW}>
                <ServerIcon className="text-quiet" />
                <span className="min-w-0 flex-1 truncate">{a.host}</span>
                <span className="font-mono text-xs text-quiet">{a.ip}</span>
              </CommandItem>
            ))}
          </CommandGroup>}
          {findings.length > 0 && <CommandGroup heading="Findings" className={SEARCH_GROUP}>
            {findings.map((f) => (
              <CommandItem key={f.id} value={`finding ${f.id} ${f.title}`} onSelect={() => go(findingPath(f.id))} className={SEARCH_ROW}>
                <TriangleAlertIcon className="text-quiet" />
                <span className="min-w-0 flex-1 truncate">{f.title}</span>
                <SeverityLabel value={f.severity} />
              </CommandItem>
            ))}
          </CommandGroup>}
    </SearchWindow>
  )
}
