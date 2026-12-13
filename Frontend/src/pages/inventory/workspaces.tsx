import * as React from "react"
import { Link } from "react-router"
import { ArchiveIcon, DatabaseIcon, EyeIcon, FolderOpenIcon } from "lucide-react"
import { OptionSelect } from "@/components/surface/option-select"
import { PageHeader } from "@/components/surface/primitives"
import { nextSort, RecordTable, Stacked, type Column, type Sort } from "@/components/surface/record-table"
import { SeverityBlocks } from "@/components/surface/severity-blocks"
import { Button } from "@/components/ui/button"
import { useDebounced, useLoad, usePage, usePageSize } from "@/hooks/use-load"
import { fetchWorkspacesList } from "@/lib/api/assets"
import type { Workspace, WorkspaceSortField } from "@/lib/api-types/asset"
import { cn, formatNumber, sortWorkspaces } from "@/lib/utils"
import { useOrg } from "@/providers/org-provider"

const SOURCES = [
  { value: "all", label: "All sources" },
  { value: "local", label: "Local" },
  { value: "cloud", label: "Cloud" },
  { value: "imported", label: "Imported" },
] as const
type Source = (typeof SOURCES)[number]["value"]

const numeric = "w-[8%] text-right tabular-nums text-muted-foreground"

const COLUMNS: Column<Workspace>[] = [
  {
    header: "Name",
    sort: "name",
    className: "w-[23%]",
    cell: (w) => (
      <Stacked
        main={
          <Link to={`/inventory/workspaces/${w.name}`} className="rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
            {w.name}
          </Link>
        }
        sub={w.tags.join(", ")}
        title={w.tags.join(", ")}
      />
    ),
  },
  { header: "Assets", sort: "total_assets", className: numeric, cell: (w) => formatNumber(w.total_assets) },
  { header: "Subdomains", sort: "total_subdomains", className: "w-[11%] text-right tabular-nums text-muted-foreground", cell: (w) => formatNumber(w.total_subdomains) },
  { header: "URLs", sort: "total_urls", className: numeric, cell: (w) => formatNumber(w.total_urls) },
  { header: "Vulnerabilities", sort: "total_vulns", className: "w-[22%] pl-8", cell: (w) => (
      <SeverityBlocks
        counts={{ critical: w.vuln_critical, high: w.vuln_high, medium: w.vuln_medium, low: w.vuln_low, info: w.vuln_info }}
        total={w.total_vulns}
        noun={["vulnerability", "vulnerabilities"]}
      />
    ) },
  {
    header: "Risk",
    sort: "risk_score",
    className: "w-[9%]",
    cell: (w) => (
      <span className={cn("font-semibold tabular-nums", w.risk_score >= 75 ? "text-negative" : w.risk_score >= 50 ? "text-warning" : "text-muted-foreground")}>
        {Math.round(w.risk_score)}
      </span>
    ),
  },
  {
    header: "",
    className: "w-[10%] text-right",
    cell: (w) => (
      <span className="flex justify-end gap-1">
        {(
          [
            ["assets", EyeIcon],
            ["artifacts", ArchiveIcon],
          ] as const
        ).map(([page, Icon]) => (
          <Button key={page} asChild variant="ghost" size="icon-sm">
            <Link to={`/inventory/${page}?workspace=${encodeURIComponent(w.name)}`} aria-label={`View ${page} of ${w.name}`} title={`View ${page}`}>
              <Icon />
            </Link>
          </Button>
        ))}
      </span>
    ),
  },
]

export default function InventoryWorkspacesPage() {
  const orgId = useOrg().activeOrg?.uuid
  const [search, setSearch] = React.useState("")
  const [filesystem, setFilesystem] = React.useState(false)
  const [source, setSource] = React.useState<Source>("all")
  const [tag, setTag] = React.useState("all")
  const [hideEmpty, setHideEmpty] = React.useState(false)
  const [sort, setSort] = React.useState<Sort>({ field: "last_run", direction: "desc" })
  const [pageSize, setPageSize] = usePageSize()
  const query = useDebounced(search.trim())
  const [page, setPage] = usePage(`${orgId}|${query}|${filesystem}|${source}|${tag}|${hideEmpty}`)

  const load = React.useCallback(
    () =>
      // `org` is named so that switching org asks again.
      fetchWorkspacesList({
        offset: page * pageSize,
        limit: pageSize,
        search: query || undefined,
        filesystem,
        data_source: !filesystem && source !== "all" ? source : undefined,
        org: orgId,
      }),
    [page, pageSize, query, filesystem, source, orgId],
  )
  const { data, error, loading, refreshing, refresh } = useLoad(load)

  const tags = [...new Set(data?.items.flatMap((w) => w.tags))].sort((a, b) => a.localeCompare(b))
  const rows =
    data &&
    sortWorkspaces(
      data.items.filter((w) => !(hideEmpty && w.total_assets === 0) && (tag === "all" || w.tags.includes(tag))),
      sort.field as WorkspaceSortField,
      sort.direction,
    )

  return (
    <>
      <PageHeader
        title="Workspaces"
        description="One per target, with what each scan found."
        actions={
          <div className="flex rounded-lg border p-0.5" role="group" aria-label="Where to read from">
            {(
              [
                [false, "Database", DatabaseIcon],
                [true, "Filesystem", FolderOpenIcon],
              ] as const
            ).map(([value, label, Icon]) => (
              <Button
                key={label}
                size="sm"
                variant="ghost"
                aria-pressed={filesystem === value}
                className={cn(filesystem === value && "bg-primary/12 text-primary-fg hover:bg-primary/12 hover:text-primary-fg")}
                onClick={() => setFilesystem(value)}
              >
                <Icon /> {label}
              </Button>
            ))}
          </div>
        }
      />
      <RecordTable
        rows={rows}
        columns={COLUMNS}
        rowKey={(w) => w.id || w.name}
        noun={["workspace", "workspaces"]}
        loading={loading}
        refreshing={refreshing}
        error={error}
        onRefresh={refresh}
        search={{ value: search, onChange: setSearch, placeholder: "Search workspaces", pending: search.trim() !== query }}
        filters={
          <>
            <OptionSelect
              label="Filter by tag"
              className="w-32"
              value={tag}
              onChange={setTag}
              options={[{ value: "all", label: "All tags" }, ...tags]}
            />
            {!filesystem && <OptionSelect label="Filter by data source" className="w-32" value={source} onChange={setSource} options={SOURCES} />}
            <Button
              size="sm"
              variant="outline"
              aria-pressed={hideEmpty}
              className={cn("text-xs font-normal", hideEmpty && "border-primary text-primary-fg")}
              onClick={() => setHideEmpty((v) => !v)}
            >
              Hide zero assets
            </Button>
          </>
        }
        sort={sort}
        onSort={(field) => setSort((s) => nextSort(s, field))}
        page={page}
        onPage={setPage}
        total={data?.pagination.total}
        pageSize={pageSize}
        onPageSize={setPageSize}
      />
    </>
  )
}
