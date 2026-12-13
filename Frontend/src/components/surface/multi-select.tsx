import * as React from "react"
import { ChevronsUpDownIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

export interface MultiOption {
  value: string
  label: string
}

/** A filter that takes several values from a list, with a search box once the list is long. */
export function MultiSelect({
  label,
  options,
  selected,
  onChange,
  min = 0,
  className,
}: {
  label: string
  options: readonly MultiOption[]
  selected: readonly string[]
  onChange: (selected: string[]) => void
  /** How many must stay ticked. Above zero the list is a chooser, not a filter. */
  min?: number
  className?: string
}) {
  const [query, setQuery] = React.useState("")
  const chosen = new Set(selected)
  const shown = options.filter((o) => o.label.toLowerCase().includes(query.trim().toLowerCase()))
  const count = min === 0 ? selected.length : 0

  return (
    <Popover onOpenChange={() => setQuery("")}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className={cn("gap-1.5 text-xs font-normal", count > 0 && "border-primary", className)}>
          {label}
          {count > 0 && <span className="font-medium text-primary-fg tabular-nums">{count}</span>}
          <ChevronsUpDownIcon className="size-3.5 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-60 p-0">
        {options.length > 8 && (
          <div className="border-b p-2">
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search..." aria-label={`Search ${label}`} className="h-8 text-xs" />
          </div>
        )}
        <div className="max-h-64 overflow-y-auto p-1">
          {shown.map((o) => (
            <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-muted">
              <Checkbox
                checked={chosen.has(o.value)}
                disabled={chosen.has(o.value) && selected.length <= min}
                onCheckedChange={(on) => onChange(on === true ? [...selected, o.value] : selected.filter((v) => v !== o.value))}
              />
              <span className="min-w-0 truncate">{o.label}</span>
            </label>
          ))}
          {shown.length === 0 && <p className="py-4 text-center text-xs text-quiet">Nothing to choose</p>}
        </div>
        {count > 0 && (
          <div className="border-t p-1">
            <Button variant="ghost" size="sm" className="w-full text-xs" onClick={() => onChange([])}>
              Clear
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
