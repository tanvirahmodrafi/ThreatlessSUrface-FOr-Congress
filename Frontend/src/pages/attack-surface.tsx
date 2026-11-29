import * as React from "react"
import { PlusIcon, SearchIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { OptionSelect } from "@/components/surface/option-select"
import { EmptyState, PageHeader, PageSkeleton, PaginationBar, Panel, StatsStrip } from "@/components/surface/primitives"
import { InventoryTable } from "@/components/surface/tables"
import { DistributionBar } from "@/components/surface/distribution-bar"
import { findingsFor } from "@/lib/helpers"
import { useSurface } from "@/lib/store"
import type { Priority, Scope } from "@/lib/types"

const PRIORITY_RANK: Record<string, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 }

export function AttackSurfacePage() {
  const { live, sync, data, openModal, updateAsset } = useSurface()
  const [search, setSearch] = React.useState("")
  const [scope, setScope] = React.useState("All")
  const [domain, setDomain] = React.useState("All")
  const [assetType, setAssetType] = React.useState("All")
  const [sort, setSort] = React.useState("priority")
  const [selected, setSelected] = React.useState<Set<string>>(new Set())
  const [page, setPage] = React.useState(0)
  const PAGE_SIZE = 50

  const domainOptions = React.useMemo(
    () => [{ value: "All", label: "All domains" }, ...data.domains.map((d) => ({ value: d, label: d }))],
    [data.domains],
  )

  const typeOptions = React.useMemo(() => {
    const types = Array.from(new Set(data.assets.map((a) => a.classify).filter(Boolean))).sort()
    return [{ value: "All", label: "All types" }, ...types.map((t) => ({ value: t, label: t }))]
  }, [data.assets])

  React.useEffect(() => setPage(0), [search, scope, domain, assetType, sort])

  const needle = search.toLowerCase()
  const filtered = data.assets.filter(
    (a) =>
      `${a.host} ${a.ip} ${a.technologies.join(" ")}`.toLowerCase().includes(needle) &&
      (scope === "All" || a.scope === scope) &&
      (domain === "All" || a.root === domain) &&
      (assetType === "All" || a.classify === assetType),
  )

  const assets = React.useMemo(() => {
    const sorted = [...filtered]
    switch (sort) {
      case "priority":
        sorted.sort((a, b) => (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9))
        break
      case "hostname":
        sorted.sort((a, b) => a.host.localeCompare(b.host))
        break
      case "findings":
        sorted.sort((a, b) => findingsFor(data, b.id).length - findingsFor(data, a.id).length)
        break
      case "discovered":
        sorted.sort((a, b) => (b.discovered || "").localeCompare(a.discovered || ""))
        break
    }
    return sorted
  }, [filtered, sort, data])

  const totalPages = Math.ceil(assets.length / PAGE_SIZE)
  const pagedAssets = assets.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleAll = () => {
    if (selected.size === assets.length) setSelected(new Set())
    else setSelected(new Set(assets.map((a) => a.id)))
  }

  const bulkSetScope = (value: Scope) => {
    for (const id of selected) updateAsset(id, { scope: value })
    toast.success(`Set ${selected.size} asset${selected.size === 1 ? "" : "s"} to "${value}"`)
    setSelected(new Set())
  }

  const bulkSetPriority = (value: Priority) => {
    for (const id of selected) updateAsset(id, { priority: value })
    toast.success(`Set ${selected.size} asset${selected.size === 1 ? "" : "s"} to "${value}" priority`)
    setSelected(new Set())
  }

  const newThisWeek = React.useMemo(() => {
    const weekAgo = new Date()
    weekAgo.setDate(weekAgo.getDate() - 7)
    return data.assets.filter((a) => {
      if (!a.discovered) return false
      return new Date(a.discovered) >= weekAgo
    }).length
  }, [data.assets])

  if (sync.loading) return <PageSkeleton rows={8} />

  return (
    <>
      <PageHeader
        title="Attack surface"
        actions={
          <>
            <Button variant="outline" onClick={() => openModal({ type: "add-asset" })}>
              <PlusIcon /> Add asset
            </Button>
            <Button onClick={() => openModal({ type: "scan-new", mode: "Autopilot" })}>
              <PlusIcon /> New scan
            </Button>
          </>
        }
      />
      <StatsStrip
        items={[
          ["Discovered assets", data.assets.length],
          ["In scope", data.assets.filter((a) => a.scope === "In scope").length],
          ["Awaiting review", data.assets.filter((a) => a.scope === "Review").length],
          ["New this week", newThisWeek],
        ]}
      />
      <DistributionBar
        title="Assets by priority"
        totalLabel="assets"
        segments={[
          { label: "Critical", count: data.assets.filter((a) => a.priority === "Critical").length, color: "var(--negative)" },
          { label: "High", count: data.assets.filter((a) => a.priority === "High").length, color: "var(--warning)" },
          { label: "Medium", count: data.assets.filter((a) => a.priority === "Medium").length, color: "var(--info)" },
          { label: "Low", count: data.assets.filter((a) => a.priority === "Low").length, color: "var(--positive)" },
        ]}
      />
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-quiet" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search hostname, IP, tech..."
                aria-label="Search assets"
                className="h-8 w-64 pl-8 text-xs"
              />
            </div>
            <OptionSelect
              value={scope}
              onChange={setScope}
              label="Filter by scope"
              className="w-36"
              options={[{ value: "All", label: "All scope" }, "In scope", "Out of scope", "Review"]}
            />
            {domainOptions.length > 2 && (
              <OptionSelect
                value={domain}
                onChange={setDomain}
                label="Filter by domain"
                className="w-44"
                options={domainOptions}
              />
            )}
            {typeOptions.length > 2 && (
              <OptionSelect
                value={assetType}
                onChange={setAssetType}
                label="Filter by type"
                className="w-40"
                options={typeOptions}
              />
            )}
            <OptionSelect
              value={sort}
              onChange={setSort}
              label="Sort by"
              className="w-36"
              options={[
                { value: "priority", label: "Priority" },
                { value: "hostname", label: "Hostname" },
                { value: "findings", label: "Findings" },
                { value: "discovered", label: "Discovered" },
              ]}
            />
          </div>
          <span className="text-[11px] text-quiet">{assets.length} assets</span>
        </div>

        {/* Bulk action bar */}
        {assets.length > 0 && (
          <div className="flex items-center gap-3 border-b px-5 py-2">
            <Checkbox
              checked={selected.size === assets.length && assets.length > 0}
              onCheckedChange={toggleAll}
              aria-label="Select all assets"
            />
            {selected.size > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">{selected.size} selected</span>
                <span className="text-xs text-muted-foreground">Scope:</span>
                {(["In scope", "Out of scope", "Review"] as Scope[]).map((s) => (
                  <Button key={s} size="sm" variant="outline" className="h-6 text-[11px]" onClick={() => bulkSetScope(s)}>
                    {s}
                  </Button>
                ))}
                <span className="ml-2 text-xs text-muted-foreground">Priority:</span>
                {(["Critical", "High", "Medium", "Low"] as Priority[]).map((p) => (
                  <Button key={p} size="sm" variant="outline" className="h-6 text-[11px]" onClick={() => bulkSetPriority(p)}>
                    {p}
                  </Button>
                ))}
              </div>
            ) : (
              <span className="text-xs text-muted-foreground">Select assets for bulk actions</span>
            )}
          </div>
        )}

        {assets.length ? (
          <InventoryTable assets={pagedAssets} selected={selected} onToggle={toggle} />
        ) : data.assets.length === 0 ? (
          <EmptyState
            title="No assets discovered yet"
            description="Start an assessment to enumerate subdomains, probe services and build your external inventory."
          />
        ) : (
          <EmptyState title="No matching assets" description="Adjust your filters to see other assets in your inventory." />
        )}
        <PaginationBar page={page} totalPages={totalPages} onPage={setPage} showing={pagedAssets.length} total={assets.length} />
        <div className="flex flex-wrap justify-between gap-2 border-t px-5 py-3 text-[11px] text-quiet">
          <span>
            {assets.length} of {data.assets.length} assets
          </span>
          <span>{live ? "Tango engine inventory · one row per hostname" : "No engine connected"}</span>
        </div>
      </Panel>
    </>
  )
}
