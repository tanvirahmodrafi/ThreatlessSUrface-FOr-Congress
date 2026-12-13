// The compact table behind the admin lists: search, filters, loading, errors and paging in one place.

import * as React from "react"
import { ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, ChevronRightIcon, ChevronsUpDownIcon, LoaderIcon, RefreshCwIcon, SearchIcon } from "lucide-react"
import { Hint, HintButton } from "@/components/surface/hint-button"
import { LoadingLine } from "@/components/shared/page-load"
import { OptionSelect } from "@/components/surface/option-select"
import { PaginationBar, Panel } from "@/components/surface/primitives"
import { Td, Th } from "@/components/surface/tables"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableHeader, TableRow } from "@/components/ui/table"
import { PAGE_SIZES, useSlow } from "@/hooks/use-load"
import { cn } from "@/lib/utils"

export interface Column<T> {
  header: string
  /** Shown in place of `header`, such as a tick box for every row. */
  head?: React.ReactNode
  cell: (row: T) => React.ReactNode
  /** Width and alignment, for the heading and the cells. Widths keep columns still between pages. */
  className?: string
  /** Name to sort by; the heading becomes a button when the table has `onSort`. */
  sort?: string
  /** Fixed pixel width, for tables whose columns can be switched on and off. */
  width?: number
}

export interface Sort {
  field: string
  direction: "asc" | "desc"
}

/** Click a heading: ascending first, then flip. */
export function nextSort(current: Sort, field: string): Sort {
  return { field, direction: current.field === field && current.direction === "asc" ? "desc" : "asc" }
}

export function RecordTable<T>({
  rows,
  columns,
  rowKey,
  noun,
  loading,
  refreshing,
  error,
  onRefresh,
  search,
  filters,
  page,
  onPage,
  pageSize,
  onPageSize,
  total: serverTotal,
  pageSizes = PAGE_SIZES,
  sort,
  onSort,
  onRowClick,
  dense,
  groupBy,
  groupAction,
  pinned,
  rowClassName,
  action,
}: {
  /** Undefined until the first load finishes. */
  rows: T[] | undefined
  columns: Column<T>[]
  rowKey: (row: T) => React.Key
  /** Singular and plural, for the count and the empty message. */
  noun: [one: string, many: string]
  loading: boolean
  /** The user pressed refresh: the rows dim until the new ones are in. */
  refreshing: boolean
  error: string | null
  onRefresh: () => void
  /** `pending` marks a search the server has not answered yet. */
  search: { value: string; onChange: (value: string) => void; placeholder: string; pending?: boolean }
  filters?: React.ReactNode
  page: number
  onPage: (page: number) => void
  pageSize: number
  onPageSize: (size: number) => void
  /** Set when the server does the paging: `rows` is then one page out of this many. */
  total?: number
  pageSizes?: number[]
  sort?: Sort
  onSort?: (field: string) => void
  /** Clicks on buttons and links inside the row are left alone. */
  onRowClick?: (row: T) => void
  /** Tighter rows. */
  dense?: boolean
  /** Rows with the same value sit under one heading that folds. `rows` must already be in that order. */
  groupBy?: (row: T) => string
  /** A button at the right end of a heading, for every row of the group, also those on other pages. */
  groupAction?: (rows: T[]) => React.ReactNode
  /** A row kept above the rest on every page, outside the count. */
  pinned?: T
  rowClassName?: (row: T) => string | undefined
  /** The main button for the picked rows, at the right end of the toolbar. */
  action?: React.ReactNode
}) {
  const total = serverTotal ?? rows?.length ?? 0
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  // Deleting the last row of the last page must not leave an empty page behind.
  const current = Math.min(page, totalPages - 1)
  // Rows this page holds, known before the server has sent them.
  const expected = Math.min(pageSize, total - current * pageSize)
  const changeSize = (size: number) => {
    onPageSize(size)
    // Stay on the page that holds the row now at the top.
    onPage(Math.floor((current * pageSize) / size))
  }
  const slow = useSlow(loading)
  const busy = refreshing || slow
  // A table that had to wait for its rows fades in with them.
  const [waited] = React.useState(!rows)
  const visible = serverTotal === undefined ? rows?.slice(current * pageSize, (current + 1) * pageSize) : rows
  const [folded, setFolded] = React.useState<ReadonlySet<string>>(new Set())
  const toggleGroup = (name: string) =>
    setFolded((prev) => {
      const next = new Set(prev)
      if (!next.delete(name)) next.add(name)
      return next
    })
  const cellPadding = dense ? "py-1" : "py-2"
  const minWidth = columns.reduce((sum, c) => sum + (c.width ?? 0), 0)

  const bodyRow = (row: T) => (
    <TableRow
      key={rowKey(row)}
      className={cn(onRowClick && "cursor-pointer", rowClassName?.(row))}
      onClick={
        onRowClick &&
        ((e) => {
          if (!(e.target as HTMLElement).closest("a,button,[role=checkbox],[role=menuitem]")) onRowClick(row)
        })
      }
    >
      {columns.map((c) => (
        <Td key={c.header} className={cn(cellPadding, c.className)}>
          {c.cell(row)}
        </Td>
      ))}
    </TableRow>
  )

  if (!rows && !error) return <LoadingLine />

  return (
    <Panel className={cn(waited && "motion-safe:animate-in motion-safe:duration-400 motion-safe:fade-in")}>
      {busy && <LoadingLine />}
      <div className="flex flex-wrap items-center gap-2 border-b px-5 py-3">
        <div className="relative w-full sm:w-64">
          <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-quiet">
            {search.pending ? <LoaderIcon className="size-3.5 animate-spin" /> : <SearchIcon className="size-3.5" />}
          </span>
          <Input
            type="search"
            value={search.value}
            onChange={(e) => search.onChange(e.target.value)}
            placeholder={search.placeholder}
            aria-label={search.placeholder}
            className="pl-8 text-xs md:text-xs"
          />
        </div>
        {filters}
        <span className="ml-auto text-xs text-quiet tabular-nums">
          {rows && `${total.toLocaleString("en-US")} ${total === 1 ? noun[0] : noun[1]}`}
        </span>
        <HintButton hint="Refresh" variant="ghost" size="icon-sm" aria-label="Refresh" disabled={refreshing} onClick={onRefresh}>
          <RefreshCwIcon className={cn(refreshing && "animate-spin")} />
        </HintButton>
        {action}
      </div>

      {error && (
        <div role="alert" className="flex items-center justify-between gap-3 border-b bg-negative/8 px-5 py-2.5 text-xs">
          <span className="min-w-0 truncate">
            Could not load {noun[1]}: {error}
          </span>
          <HintButton hint="Load the list again" variant="ghost" size="sm" disabled={loading} onClick={onRefresh}>
            Try again
          </HintButton>
        </div>
      )}

      {visible && (
        <Table className="min-w-[44rem] table-fixed" style={minWidth ? { minWidth } : undefined}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {columns.map((c) => (
                <Th
                  key={c.header}
                  className={c.className}
                  style={c.width ? { width: c.width } : undefined}
                  aria-sort={sort && c.sort === sort.field ? (sort.direction === "asc" ? "ascending" : "descending") : undefined}
                >
                  {c.sort && onSort ? (
                    <Hint text={`Sort by ${c.header.toLowerCase()}`}>
                      <button
                        type="button"
                        onClick={() => onSort(c.sort as string)}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-sm tracking-[inherit] uppercase outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                          sort?.field === c.sort && "text-foreground",
                        )}
                      >
                        {c.header}
                        {sort?.field !== c.sort ? (
                          <ChevronsUpDownIcon className="size-3 opacity-40" />
                        ) : sort.direction === "asc" ? (
                          <ArrowUpIcon className="size-3 text-primary" />
                        ) : (
                          <ArrowDownIcon className="size-3 text-primary" />
                        )}
                      </button>
                    </Hint>
                  ) : (
                    (c.head ?? c.header)
                  )}
                </Th>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody aria-busy={loading} className={cn("transition-opacity duration-300 motion-reduce:transition-none", busy && "opacity-40")}>
            {visible && pinned && bodyRow(pinned)}
            {visible
              ? visible.map((row, i) => {
                  if (!groupBy) return bodyRow(row)
                  const group = groupBy(row)
                  const open = !folded.has(group)
                  const first = i === 0 || groupBy(visible[i - 1]) !== group
                  const members = first ? (rows ?? []).filter((r) => groupBy(r) === group) : []
                  return (
                    <React.Fragment key={rowKey(row)}>
                      {first && (
                        <TableRow className="bg-surface-2/60 hover:bg-surface-2/60">
                          <Td colSpan={columns.length} className="py-1">
                            <div className="flex min-h-7 items-center justify-between gap-3">
                              <Hint text={open ? "Hide these rows" : "Show these rows"}>
                                <button
                                  type="button"
                                  aria-expanded={open}
                                  onClick={() => toggleGroup(group)}
                                  className="inline-flex items-center gap-2 rounded-sm py-0.5 font-mono text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                  {open ? <ChevronDownIcon className="size-3.5" /> : <ChevronRightIcon className="size-3.5" />}
                                  {group}
                                  <span className="text-quiet tabular-nums">{members.length}</span>
                                </button>
                              </Hint>
                              {groupAction?.(members)}
                            </div>
                          </Td>
                        </TableRow>
                      )}
                      {open && bodyRow(row)}
                    </React.Fragment>
                  )
                })
              : null}
            {visible?.length === 0 && (
              <TableRow className="hover:bg-transparent">
                <Td colSpan={columns.length} className="py-12 text-center text-muted-foreground">
                  No {noun[1]} found
                </Td>
              </TableRow>
            )}
          </TableBody>
        </Table>
      )}

      <PaginationBar
        page={current}
        totalPages={totalPages}
        onPage={onPage}
        showing={expected}
        total={total}
        sizePicker={
          total > pageSizes[0] && (
            <label className="flex items-center gap-2 text-xs text-quiet">
              Rows
              <OptionSelect
                labelOnHover
                label="Rows per page"
                className="w-16"
                value={String(pageSize)}
                options={pageSizes.map(String)}
                onChange={(v) => changeSize(Number(v))}
              />
            </label>
          )
        }
      />
    </Panel>
  )
}

/** Two related facts in one cell: the main one, and a quieter one under it. */
export function Stacked({
  main,
  sub,
  mono,
  title,
}: {
  main: React.ReactNode
  sub?: React.ReactNode
  /** Monospaced second line, for ids and addresses. */
  mono?: boolean
  title?: string
}) {
  return (
    <div className="min-w-0 leading-4" title={title}>
      <div className="truncate text-[13px] font-medium text-foreground">{main}</div>
      {sub && <div className={cn("mt-0.5 truncate text-quiet", mono ? "font-mono text-[11px]" : "text-xs")}>{sub}</div>}
    </div>
  )
}
