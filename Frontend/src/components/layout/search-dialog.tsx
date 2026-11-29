import * as React from "react"
import { useNavigate } from "react-router"
import { ServerIcon, TriangleAlertIcon } from "lucide-react"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { SeverityPill } from "@/components/surface/primitives"
import { assetPath, findingPath } from "@/lib/routes"
import { useSurface } from "@/lib/store"

/** ⌘K / Ctrl+K quick search across assets and findings. */
export function SearchDialog() {
  const { data, searchOpen, setSearchOpen } = useSurface()
  const navigate = useNavigate()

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

  const go = (to: string) => {
    setSearchOpen(false)
    navigate(to)
  }

  return (
    <CommandDialog
      open={searchOpen}
      onOpenChange={setSearchOpen}
      title="Search"
      description="Search assets or exposures"
      className="sm:max-w-xl"
    >
      <Command>
        <CommandInput placeholder="Search assets or exposures..." />
        <CommandList className="max-h-96">
          <CommandEmpty>Nothing found. Search another host or finding.</CommandEmpty>
          <CommandGroup heading="Assets">
            {data.assets.map((a) => (
              <CommandItem key={a.id} value={`asset ${a.host} ${a.ip}`} onSelect={() => go(assetPath(a.id))}>
                <ServerIcon />
                <span className="font-mono text-xs">{a.host}</span>
              </CommandItem>
            ))}
          </CommandGroup>
          <CommandGroup heading="Findings">
            {data.findings.map((f) => (
              <CommandItem key={f.id} value={`finding ${f.id} ${f.title}`} onSelect={() => go(findingPath(f.id))}>
                <TriangleAlertIcon />
                <span className="flex-1 truncate text-xs">{f.title}</span>
                <SeverityPill value={f.severity} />
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
