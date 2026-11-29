import * as React from "react"
import { Link, useNavigate } from "react-router"
import { ChevronRightIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { assetById, findingsFor } from "@/lib/helpers"
import { assetPath, findingPath } from "@/lib/routes"
import { useSurface } from "@/lib/store"
import type { Asset, Finding } from "@/lib/types"
import { cn } from "@/lib/utils"
import { EngineLabel, EvidencePill, Pill, ReachPill, ScopePill, SeverityPill, WorkflowPill } from "./primitives"

export function Th({ className, ...props }: React.ComponentProps<typeof TableHead>) {
  return (
    <TableHead
      className={cn("h-9 bg-surface-2 text-[10px] font-semibold tracking-wider text-quiet uppercase first:pl-5 last:pr-5", className)}
      {...props}
    />
  )
}

export function Td({ className, ...props }: React.ComponentProps<typeof TableCell>) {
  return <TableCell className={cn("py-3 text-xs first:pl-5 last:pr-5", className)} {...props} />
}

/** A row that navigates on click; the title cell also holds a real link for keyboard users. */
function LinkRow({ to, children }: { to: string; children: React.ReactNode }) {
  const navigate = useNavigate()
  return (
    <TableRow
      className="cursor-pointer"
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("a,button,[role=combobox]")) return
        navigate(to)
      }}
    >
      {children}
    </TableRow>
  )
}

export function InventoryTable({
  assets,
  selected,
  onToggle,
}: {
  assets: Asset[]
  selected?: Set<string>
  onToggle?: (id: string) => void
}) {
  const { data } = useSurface()
  const selectable = !!selected && !!onToggle
  return (
    <Table className="min-w-[920px]">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          {selectable && <Th className="w-10" />}
          <Th>Asset / subdomain</Th>
          <Th>Reachability</Th>
          <Th>IP address</Th>
          <Th>Technologies</Th>
          <Th>Scope</Th>
          <Th>Priority</Th>
          <Th>Findings</Th>
          <Th className="w-8" />
        </TableRow>
      </TableHeader>
      <TableBody>
        {assets.map((a) => (
          <LinkRow key={a.id} to={assetPath(a.id)}>
            {selectable && (
              <Td>
                <Checkbox
                  checked={selected.has(a.id)}
                  onCheckedChange={() => onToggle(a.id)}
                  onClick={(e) => e.stopPropagation()}
                  aria-label={`Select ${a.host}`}
                />
              </Td>
            )}
            <Td>
              <Link to={assetPath(a.id)} className="font-mono text-xs font-medium text-foreground hover:underline">
                {a.host}
              </Link>
              <div className="mt-0.5 text-[11px] text-quiet">
                {a.classify} · {a.provider}
              </div>
            </Td>
            <Td>
              <ReachPill reachable={a.reach === "HTTP reachable"} />
            </Td>
            <Td className="font-mono">{a.ip}</Td>
            <Td>
              <div className="flex items-center gap-1">
                {a.technologies.slice(0, 2).map((t) => (
                  <Badge key={t} variant="secondary" className="h-5 rounded-md text-[10px]">
                    {t}
                  </Badge>
                ))}
                {a.technologies.length > 2 && <span className="text-[11px] text-quiet">+{a.technologies.length - 2}</span>}
              </div>
            </Td>
            <Td>
              <ScopePill value={a.scope} />
            </Td>
            <Td>
              <SeverityPill value={a.priority} />
            </Td>
            <Td className="tabular-nums text-foreground">{findingsFor(data, a.id).length}</Td>
            <Td>
              <ChevronRightIcon className="size-4 text-quiet" />
            </Td>
          </LinkRow>
        ))}
      </TableBody>
    </Table>
  )
}

export function FindingTable({
  findings,
  selected,
  onToggle,
  dupCounts,
}: {
  findings: Finding[]
  selected?: Set<string>
  onToggle?: (id: string) => void
  dupCounts?: Map<string, number>
}) {
  const { data } = useSurface()
  const selectable = !!selected && !!onToggle
  return (
    <Table className="min-w-[960px]">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          {selectable && <Th className="w-10" />}
          <Th>Finding / exposure</Th>
          <Th>Severity</Th>
          <Th>Affected asset</Th>
          <Th>Source</Th>
          <Th>Evidence state</Th>
          <Th>Workflow</Th>
          <Th className="w-8" />
        </TableRow>
      </TableHeader>
      <TableBody>
        {findings.map((f) => (
          <LinkRow key={f.id} to={findingPath(f.id)}>
            {selectable && (
              <Td>
                <Checkbox
                  checked={selected.has(f.id)}
                  onCheckedChange={() => onToggle(f.id)}
                  onClick={(e) => e.stopPropagation()}
                  aria-label={`Select ${f.title}`}
                />
              </Td>
            )}
            <Td className="max-w-[340px] whitespace-normal">
              <div className="flex items-center gap-1.5">
                <Link to={findingPath(f.id)} className="text-xs font-medium text-foreground hover:underline">
                  {f.title}
                </Link>
                {dupCounts && (dupCounts.get(`${f.title}::${f.severity}::${f.category}`) ?? 0) > 1 && (
                  <Badge variant="secondary" className="h-4 shrink-0 rounded px-1 text-[9px]">
                    {dupCounts.get(`${f.title}::${f.severity}::${f.category}`)}x
                  </Badge>
                )}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-quiet">
                {f.id} · {f.category}
              </div>
            </Td>
            <Td>
              <SeverityPill value={f.severity} />
            </Td>
            <Td className="font-mono">{assetById(data, f.assetId)?.host || f.assetId || "–"}</Td>
            <Td>
              <EngineLabel engine={f.source} />
            </Td>
            <Td>
              <EvidencePill value={f.validation} />
            </Td>
            <Td>
              <WorkflowPill value={f.status} />
            </Td>
            <Td>
              <ChevronRightIcon className="size-4 text-quiet" />
            </Td>
          </LinkRow>
        ))}
      </TableBody>
    </Table>
  )
}

/** Generic read-only table for the asset detail tabs. */
export function RecordTable({
  columns,
  rows,
  mono = [],
}: {
  columns: string[]
  rows: React.ReactNode[][]
  mono?: number[]
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          {columns.map((c) => (
            <Th key={c}>{c}</Th>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r, i) => (
          <TableRow key={i}>
            {r.map((cell, j) => (
              <Td key={j} className={cn(mono.includes(j) && "font-mono text-foreground")}>
                {cell}
              </Td>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

export function StatusCodePill({ code }: { code: number }) {
  return <Pill tone={code === 200 ? "positive" : code === 401 ? "warning" : "neutral"}>{code}</Pill>
}
