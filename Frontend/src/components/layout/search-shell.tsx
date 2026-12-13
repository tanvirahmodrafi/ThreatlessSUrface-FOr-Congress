// The search button and search window shared by the main top bar and the docs page.

import * as React from "react"
import { Command as CommandPrimitive } from "cmdk"
import { SearchIcon } from "lucide-react"
import { HintButton } from "@/components/surface/hint-button"
import { Command, CommandDialog, CommandEmpty, CommandList } from "@/components/ui/command"
import { BAR_ICON, SEARCH_KEYS } from "@/lib/bar"
import { cn } from "@/lib/utils"

/** The search field in the middle of a top bar. Opens the search window. */
export function SearchField({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="hidden h-9 w-full items-center gap-2.5 rounded-md border bg-surface-2 px-3 text-left text-[13px] text-quiet transition-colors outline-none hover:border-foreground/25 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:flex"
    >
      <SearchIcon className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <kbd className="shrink-0 font-mono text-[11px]">{SEARCH_KEYS}</kbd>
    </button>
  )
}

/** The same on narrow screens, where the field does not fit. */
export function SearchIconButton({ onClick }: { onClick: () => void }) {
  return (
    <HintButton hint="Search" variant="ghost" size="icon" className={cn(BAR_ICON, "md:hidden")} aria-label="Search" onClick={onClick}>
      <SearchIcon className="size-4" />
    </HintButton>
  )
}

export function SearchWindow({
  open,
  onOpenChange,
  title,
  description,
  placeholder,
  empty,
  query,
  onQuery,
  filter,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  placeholder: string
  empty: string
  query: string
  onQuery: (query: string) => void
  /** Let the list filter itself by each item's value and keywords. */
  filter?: boolean
  children: React.ReactNode
}) {
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title={title} description={description} className="sm:max-w-2xl">
      {/* Pointer selection is off: cmdk selects the row under the mouse and scrolls it into
          view, which fights the wheel. Hover is plain CSS; arrow keys still select. */}
      <Command shouldFilter={!!filter} disablePointerSelection className="rounded-2xl! p-0">
        <div className="flex h-14 items-center gap-3 px-5">
          <SearchIcon className="size-5 shrink-0 text-quiet" />
          <CommandPrimitive.Input
            value={query}
            onValueChange={onQuery}
            placeholder={placeholder}
            className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-quiet"
          />
          <button
            type="button"
            aria-label="Close search"
            onClick={() => onOpenChange(false)}
            className="-mr-1.5 shrink-0 rounded-md border px-2 py-1 text-[11px] leading-4 text-quiet transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:bg-muted/60"
          >
            Esc
          </button>
        </div>
        <CommandList className="max-h-[min(26rem,60vh)] scroll-py-2 overscroll-contain border-t pt-2">
          <CommandEmpty className="py-14 text-muted-foreground">{empty}</CommandEmpty>
          {children}
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
