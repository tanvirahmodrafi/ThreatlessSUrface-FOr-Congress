import * as React from "react"
import { useSearchParams } from "react-router"
import { Rows3Icon, Rows4Icon, XIcon } from "lucide-react"
import { toast } from "sonner"
import { AssetDetailDialog } from "@/components/assets/asset-detail-dialog"
import { AssetValueCell, ChipListCell, TechChip, TitleCell } from "@/components/assets/http-assets-table"
import { MultiSelect } from "@/components/surface/multi-select"
import { PageHeader, Pill, type Tone } from "@/components/surface/primitives"
import { nextSort, RecordTable, type Column, type Sort } from "@/components/surface/record-table"
import { Button } from "@/components/ui/button"
import { useDebounced, useLoad, usePage } from "@/hooks/use-load"
import { fetchAssetStats, fetchHttpAssets, fetchWorkspaces } from "@/lib/api/assets"
import type { HttpAsset, HttpAssetFilters } from "@/lib/api-types/asset"
import { STATUS_BANDS } from "@/lib/utils"
import { useOrg } from "@/providers/org-provider"

const PAGE_SIZES = [50, 100, 200, 500]
const STATUS_CODES = [
  [200, "200 OK"],
  [301, "301 Redirect"],
  [302, "302 Found"],
  [403, "403 Forbidden"],
  [404, "404 Not Found"],
  [500, "500 Server Error"],
] as const

const remarksOf = (a: HttpAsset) => (Array.isArray(a.remarks) ? a.remarks : a.remarks ? [a.remarks] : [])
const statusTone = (code: number): Tone =>
  code >= 500 ? "negative" : code >= 400 ? "warning" : code >= 300 ? "info" : code >= 200 ? "positive" : "neutral"

const dash = <span className="text-quiet">-</span>
const text = (value: string | number | undefined, mono?: boolean) =>
  value || value === 0 ? (
    <span className={mono ? "block truncate font-mono text-[11px]" : "block truncate"} title={String(value)}>
      {value}
    </span>
  ) : (
    dash
  )
const chips = (items: string[]) => (
  <ChipListCell items={items} render={(item, key) => <Pill key={key}>{item}</Pill>} />
)

interface AssetColumn extends Column<HttpAsset> {
  id: string
  /** What the column sorts by; without it the column does not sort. */
  value?: (a: HttpAsset) => string | number
  shown?: boolean
}

function column(id: string, header: string, width: number, cell: AssetColumn["cell"], extra?: Partial<AssetColumn>): AssetColumn {
  return { id, header, width, cell, sort: extra?.value ? id : undefined, ...extra }
}

const number = "text-right tabular-nums text-muted-foreground"
const date = (value?: Date) => text(value?.toLocaleString())

const COLUMNS: AssetColumn[] = [
  column("id", "ID", 90, (a) => text(a.id, true), { value: (a) => a.id }),
  column("workspace", "Workspace", 160, (a) => text(a.workspace), { value: (a) => a.workspace }),
  column("assetValue", "Asset Value", 340, (a) => <AssetValueCell data={a} />, { shown: true, value: (a) => a.assetValue || a.url }),
  column("url", "URL", 280, (a) => text(a.url, true), { value: (a) => a.url }),
  column("input", "Input", 180, (a) => text(a.input, true), { value: (a) => a.input }),
  column("scheme", "Scheme", 90, (a) => text(a.scheme, true), { value: (a) => a.scheme }),
  column("method", "Method", 90, (a) => text(a.method), { value: (a) => a.method }),
  column("path", "Path", 160, (a) => text(a.path, true), { value: (a) => a.path }),
  column("statusCode", "Status", 90, (a) => <Pill tone={statusTone(a.statusCode)}>{a.statusCode}</Pill>, {
    shown: true,
    value: (a) => a.statusCode,
  }),
  column("contentType", "Content Type", 180, (a) => text(a.contentType), { value: (a) => a.contentType }),
  column("contentLength", "Length", 100, (a) => (a.contentLength ?? 0).toLocaleString(), {
    shown: true,
    className: number,
    value: (a) => a.contentLength,
  }),
  column("title", "Title", 200, (a) => <TitleCell value={a.title} />, { shown: true, value: (a) => a.title ?? "" }),
  column("words", "Words", 90, (a) => a.words.toLocaleString(), { className: number, value: (a) => a.words }),
  column("lines", "Lines", 90, (a) => a.lines.toLocaleString(), { className: number, value: (a) => a.lines }),
  column("hostIp", "Host IP", 130, (a) => text(a.hostIp, true), { shown: true, value: (a) => a.hostIp ?? "" }),
  column("dnsRecords", "DNS Records", 200, (a) => chips(a.aRecords ?? [])),
  column("tls", "TLS", 100, (a) => text(a.tls), { value: (a) => a.tls ?? "" }),
  column("assetType", "Asset Type", 110, (a) => (a.assetType ? <Pill>{a.assetType}</Pill> : dash), { shown: true, value: (a) => a.assetType }),
  column("technologies", "Tech", 230, (a) => <ChipListCell items={a.technologies.map((t) => t.trim()).filter(Boolean)} render={TechChip} />, {
    shown: true,
    value: (a) => a.technologies.join(", "),
  }),
  column("responseTime", "Time", 100, (a) => text(a.responseTime), { value: (a) => a.responseTime ?? "" }),
  column("remarks", "Remarks", 180, (a) => chips(remarksOf(a)), { shown: true }),
  column("source", "Source", 120, (a) => text(a.source), { value: (a) => a.source }),
  column("createdAt", "Created At", 170, (a) => date(a.createdAt), { value: (a) => a.createdAt.getTime() }),
  column("updatedAt", "Updated At", 170, (a) => date(a.updatedAt), { value: (a) => a.updatedAt.getTime() }),
  column("lastSeenAt", "Last Seen At", 170, (a) => date(a.lastSeenAt), { value: (a) => a.lastSeenAt?.getTime() ?? 0 }),
]

const COLUMN_OPTIONS = COLUMNS.map((c) => ({ value: c.id, label: c.header }))
const lower = (list: string[] | undefined) => new Set(list?.map((v) => v.trim().toLowerCase()))

/** The server ignores some of these filters, so the loaded page is filtered here as well. */
function matches(a: HttpAsset, f: HttpAssetFilters) {
  const q = f.search?.toLowerCase()
  if (q && ![a.url, a.title, a.assetValue, a.hostIp].join(" ").toLowerCase().includes(q)) return false
  if (f.statusCodes?.length && !f.statusCodes.includes(a.statusCode)) return false
  const any = (wanted: string[] | undefined, have: (string | undefined)[]) => {
    if (!wanted?.length) return true
    const set = lower(wanted)
    return have.some((v) => set.has(String(v ?? "").trim().toLowerCase()))
  }
  return (
    any(f.technologies, a.technologies) &&
    any(f.assetTypes, [a.assetType]) &&
    any(f.sources, [a.source]) &&
    any(f.remarks, remarksOf(a))
  )
}

export default function InventoryAssetsPage() {
  const orgId = useOrg().activeOrg?.uuid
  const [params] = useSearchParams()
  // Workspace names; empty means all of them. `?workspace=a,b` stays linkable.
  const [workspaces, setWorkspaces] = React.useState<string[]>(() =>
    (params.get("workspace") ?? "").split(",").map((v) => v.trim()).filter(Boolean),
  )
  const [search, setSearch] = React.useState("")
  const [filters, setFilters] = React.useState<HttpAssetFilters>({})
  const [visible, setVisible] = React.useState(() => COLUMNS.filter((c) => c.shown).map((c) => c.id))
  const [sort, setSort] = React.useState<Sort>({ field: "", direction: "asc" })
  const [dense, setDense] = React.useState(false)
  const [pageSize, setPageSize] = React.useState(50)
  const [selected, setSelected] = React.useState<HttpAsset | null>(null)
  const [open, setOpen] = React.useState(false)

  const query = useDebounced(search.trim())
  const key = JSON.stringify([orgId, workspaces, query, filters])
  const [page, setPage] = usePage(key)

  // Another org has other workspaces, so a picked one no longer applies.
  const [pickedIn, setPickedIn] = React.useState(orgId)
  if (pickedIn !== orgId) {
    setPickedIn(orgId)
    setWorkspaces([])
  }

  const loadOptions = React.useCallback(
    () => Promise.all([fetchWorkspaces({ org: orgId }), fetchAssetStats(workspaces)]),
    [orgId, workspaces],
  )
  const { data: options, error: optionsError } = useLoad(loadOptions)
  React.useEffect(() => {
    if (optionsError) toast.error("Failed to load the filter choices", { description: optionsError })
  }, [optionsError])

  const load = React.useCallback(
    () =>
      // The org is added by the http layer; it is listed below so that switching asks again.
      fetchHttpAssets(workspaces, { page: page + 1, pageSize, filters: { ...filters, search: query || undefined } }),
    [workspaces, page, pageSize, filters, query, orgId], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const { data, error, loading, refreshing, refresh } = useLoad(load)

  const [names, stats] = options ?? []
  const choices = (values: string[] | undefined) => (values ?? []).map((v) => ({ value: v, label: v }))
  const set = <K extends keyof HttpAssetFilters>(name: K, value: string[] | number[]) =>
    setFilters((f) => ({ ...f, [name]: value.length ? value : undefined }))

  let rows = data?.data.filter((a) => matches(a, { ...filters, search: query }))
  const sortValue = COLUMNS.find((c) => c.id === sort.field)?.value
  if (rows && sortValue) {
    const way = sort.direction === "asc" ? 1 : -1
    rows = [...rows].sort((a, b) => {
      const [x, y] = [sortValue(a), sortValue(b)]
      return way * (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y)))
    })
  }

  const filtering = !!search || Object.values(filters).some(Boolean)
  // Several workspaces cannot be told apart without the column that names them.
  const pickWorkspaces = (next: string[]) => {
    if (workspaces.length <= 1 && next.length > 1) setVisible((v) => (v.includes("workspace") ? v : [...v, "workspace"]))
    setWorkspaces(next)
  }

  return (
    <>
      <PageHeader
        title="Assets"
        description="Every web asset the scans have seen."
        actions={
          rows?.length ? (
            <div className="flex flex-wrap gap-1.5" aria-label="Status codes on this page">
              {STATUS_BANDS.map((b) => (
                <Pill key={b.label} tone={statusTone(b.min)} className="tabular-nums">
                  {b.label} {rows.filter((a) => a.statusCode >= b.min && a.statusCode < b.max).length}
                </Pill>
              ))}
            </div>
          ) : null
        }
      />
      <RecordTable
        rows={rows}
        columns={COLUMNS.filter((c) => visible.includes(c.id))}
        rowKey={(a) => a.id}
        noun={["asset", "assets"]}
        loading={loading}
        refreshing={refreshing}
        error={error}
        onRefresh={refresh}
        search={{ value: search, onChange: setSearch, placeholder: "Search URL, title or host", pending: search.trim() !== query }}
        filters={
          <>
            <MultiSelect
              label="Workspaces"
              options={choices(names?.map((w) => w.name))}
              selected={workspaces}
              onChange={pickWorkspaces}
            />
            <MultiSelect
              label="Status"
              options={STATUS_CODES.map(([value, label]) => ({ value: String(value), label }))}
              selected={(filters.statusCodes ?? []).map(String)}
              onChange={(v) => set("statusCodes", v.map(Number))}
            />
            <MultiSelect label="Tech" options={choices(stats?.technologies)} selected={filters.technologies ?? []} onChange={(v) => set("technologies", v)} />
            <MultiSelect label="Type" options={choices(stats?.assetTypes)} selected={filters.assetTypes ?? []} onChange={(v) => set("assetTypes", v)} />
            <MultiSelect label="Sources" options={choices(stats?.sources)} selected={filters.sources ?? []} onChange={(v) => set("sources", v)} />
            <MultiSelect label="Remarks" options={choices(stats?.remarks)} selected={filters.remarks ?? []} onChange={(v) => set("remarks", v)} />
            {filtering && (
              <Button
                variant="ghost"
                size="sm"
                className="text-xs text-muted-foreground"
                onClick={() => {
                  setSearch("")
                  setFilters({})
                }}
              >
                <XIcon /> Clear
              </Button>
            )}
            <MultiSelect label="Columns" min={1} options={COLUMN_OPTIONS} selected={visible} onChange={setVisible} />
            <Button
              variant="ghost"
              size="icon-sm"
              aria-pressed={dense}
              aria-label="Compact rows"
              title={dense ? "Comfortable rows" : "Compact rows"}
              onClick={() => setDense((d) => !d)}
            >
              {dense ? <Rows4Icon /> : <Rows3Icon />}
            </Button>
          </>
        }
        dense={dense}
        sort={sort}
        onSort={(field) => setSort((s) => nextSort(s, field))}
        onRowClick={(a) => {
          setSelected(a)
          setOpen(true)
        }}
        page={page}
        onPage={setPage}
        total={data?.pagination.totalItems}
        pageSize={pageSize}
        onPageSize={setPageSize}
        pageSizes={PAGE_SIZES}
      />
      <AssetDetailDialog asset={selected} open={open} onOpenChange={setOpen} />
    </>
  )
}
