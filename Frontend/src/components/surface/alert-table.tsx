import { Link } from "react-router"
import { Table, TableBody, TableHeader, TableRow } from "@/components/ui/table"
import type { AlertItem } from "@/lib/api/intelligence"
import { alertPath } from "@/lib/routes"
import { EmptyState, Pill, SeverityLabel } from "./primitives"
import { Td, Th } from "./tables"

function Severity({ item }: { item: AlertItem }) {
  const value = item.severity
  if (value === "Critical" || value === "High" || value === "Medium" || value === "Low") {
    return <SeverityLabel value={value} />
  }
  return <Pill>{item.pending?.length ? "Pending" : "Unknown"}</Pill>
}

export function AlertTable({ items, yesterday = false, emptyTitle = "No advisories", emptyDescription = "Published CVE advisories will appear here." }: {
  items: AlertItem[]
  yesterday?: boolean
  emptyTitle?: string
  emptyDescription?: string
}) {
  if (!items.length) return <EmptyState title={emptyTitle} description={emptyDescription} />
  return (
    <Table className="max-sm:table-fixed">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <Th>Advisory</Th>
          <Th className="hidden sm:table-cell">Published</Th>
          <Th className="hidden text-right sm:table-cell">Severity</Th>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item) => (
          <TableRow key={`${item.id}:${item.event_id ?? "history"}`}>
            <Td className="max-w-[620px] whitespace-normal max-sm:pr-5">
              <div className="flex items-start gap-2">
                <span className={item.unread ? "mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" : "size-1.5 shrink-0"} aria-label={item.unread ? "Unread" : undefined} />
                <div className="min-w-0 flex-1">
                  <Link to={alertPath(item.id) + (yesterday ? "?period=yesterday" : "")} className="font-mono text-[13px] font-semibold text-primary-fg hover:underline">
                    {item.id}
                  </Link>
                  <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground sm:hidden">
                    {new Date(item.published * 1000).toLocaleDateString()}
                    <Severity item={item} />
                  </div>
                  <p className="mt-1 line-clamp-2 text-[13px] leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{item.summary}</p>
                  {item.state === "REJECTED" && <Pill tone="warning" className="mt-1">Withdrawn</Pill>}
                  {item.pending?.length ? (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {item.pending.map((source) => <Pill key={source}>Pending {source === "nvd" ? "NVD" : source}</Pill>)}
                    </div>
                  ) : null}
                </div>
              </div>
            </Td>
            <Td className="hidden whitespace-nowrap text-muted-foreground sm:table-cell">{new Date(item.published * 1000).toLocaleDateString()}</Td>
            <Td className="hidden text-right sm:table-cell"><Severity item={item} /></Td>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
