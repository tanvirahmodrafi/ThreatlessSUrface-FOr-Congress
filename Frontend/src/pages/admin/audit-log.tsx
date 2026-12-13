import * as React from "react"
import { PageHeader, StatusDot } from "@/components/surface/primitives"
import { RecordTable, Stacked, type Column } from "@/components/surface/record-table"
import { useDebounced, useLoad, usePage, usePageSize } from "@/hooks/use-load"
import { listAuditLogs, type AuditLogEntry } from "@/lib/api/product"
import { timeAgo } from "@/lib/utils"


/** "api_key.created" reads as "API key created". */
function actionLabel(action: string) {
  const words = action.replace(/[._]/g, " ").replace(/\bapi\b/i, "API")
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The engine stores some details as JSON: {"reason":"wrong_password"} reads as "wrong password". */
function detailText(details: string) {
  if (!details.startsWith("{")) return details
  try {
    return Object.values(JSON.parse(details) as Record<string, unknown>)
      .map((v) => String(v).replace(/_/g, " "))
      .join(", ")
  } catch {
    return details
  }
}

/** What the action touched: a short id, plus any details the engine recorded. */
function subject(e: AuditLogEntry) {
  const id = /^[0-9a-f]{8}-/i.test(e.resource_id) ? e.resource_id.slice(0, 8) : e.resource_id
  return [[e.resource_type, id].filter(Boolean).join(":"), detailText(e.details ?? "")].filter(Boolean).join(" · ")
}

function exactTime(date: string) {
  return new Date(date).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
}

const COLUMNS: Column<AuditLogEntry>[] = [
  {
    header: "Event",
    className: "w-[38%]",
    cell: (e) => (
      <Stacked
        main={actionLabel(e.action)}
        sub={subject(e)}
        mono
        title={[e.action, e.resource_id, e.details].filter(Boolean).join("\n")}
      />
    ),
  },
  { header: "User", className: "w-[30%]", cell: (e) => <Stacked main={e.user_email || "System"} sub={e.ip_address} mono /> },
  {
    header: "Result",
    className: "w-[12%]",
    cell: (e) => (e.result === "ok" ? <StatusDot tone="positive">OK</StatusDot> : <StatusDot tone="negative">Failed</StatusDot>),
  },
  {
    header: "Time",
    className: "w-[20%] text-right",
    cell: (e) => <Stacked main={exactTime(e.created_at)} sub={timeAgo(e.created_at)} title={new Date(e.created_at).toLocaleString()} />,
  },
]

export default function AuditLogPage() {
  const [search, setSearch] = React.useState("")
  const email = useDebounced(search.trim())
  const [pageSize, setPageSize] = usePageSize()
  const [page, setPage] = usePage(email)

  const load = React.useCallback(
    () => listAuditLogs({ limit: pageSize, offset: page * pageSize, user_email: email || undefined }),
    [page, pageSize, email],
  )
  const { data, error, loading, refreshing, refresh } = useLoad(load)

  // From the first keystroke until the matching rows arrive.
  const pending = search.trim() !== email || (loading && !refreshing && email !== "")

  return (
    <>
      <PageHeader title="Audit log" description="Who did what, and when." />
      <RecordTable
        rows={data?.entries}
        total={data?.total ?? 0}
        columns={COLUMNS}
        rowKey={(e) => e.id}
        noun={["event", "events"]}
        loading={loading}
        refreshing={refreshing}
        error={error}
        onRefresh={refresh}
        search={{ value: search, onChange: setSearch, placeholder: "Search by email", pending }}
        page={page}
        onPage={setPage}
        pageSize={pageSize}
        onPageSize={setPageSize}
      />
    </>
  )
}
