import * as React from "react"
import { listAuditLogs, type AuditLogEntry } from "@/lib/api/product"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card"
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from "@/components/ui/table"
import {
  ScrollTextIcon,
  RefreshCcwIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  SearchIcon,
} from "lucide-react"
import { toast } from "sonner"

const PAGE_SIZE = 50

function resultBadge(result: string) {
  return (
    <Badge variant={result === "ok" ? "outline" : "destructive"}>
      {result}
    </Badge>
  )
}

function formatTime(d: string) {
  return new Date(d).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
}

export default function AuditLogPage() {
  const [entries, setEntries] = React.useState<AuditLogEntry[]>([])
  const [total, setTotal] = React.useState(0)
  const [isLoading, setIsLoading] = React.useState(true)
  const [offset, setOffset] = React.useState(0)
  const [filterEmail, setFilterEmail] = React.useState("")
  const [searchInput, setSearchInput] = React.useState("")

  const load = React.useCallback(async (off: number, email?: string) => {
    setIsLoading(true)
    try {
      const result = await listAuditLogs({
        limit: PAGE_SIZE,
        offset: off,
        user_email: email || undefined,
      })
      setEntries(result.entries)
      setTotal(result.total)
    } catch (err) {
      toast.error("Failed to load audit logs", {
        description: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setIsLoading(false)
    }
  }, [])

  React.useEffect(() => {
    load(offset, filterEmail)
  }, [load, offset, filterEmail])

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault()
    setOffset(0)
    setFilterEmail(searchInput)
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <ScrollTextIcon className="size-5 text-brand" />
              <div>
                <CardTitle>Audit Log</CardTitle>
                <CardDescription>
                  Security events and user actions
                </CardDescription>
              </div>
            </div>
            <Button variant="outline" size="sm" onClick={() => load(offset, filterEmail)} disabled={isLoading}>
              <RefreshCcwIcon className="size-3.5" />
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={handleSearch} className="flex items-center gap-2">
            <div className="relative flex-1">
              <SearchIcon className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
              <Input
                placeholder="Filter by email..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className="pl-9"
              />
            </div>
            <Button type="submit" variant="secondary" size="sm">
              Filter
            </Button>
            {filterEmail && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => { setSearchInput(""); setFilterEmail(""); setOffset(0) }}
              >
                Clear
              </Button>
            )}
          </form>

          {isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Time</TableHead>
                  <TableHead>User</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Resource</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead>IP</TableHead>
                  <TableHead>Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {entries.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                      {formatTime(e.created_at)}
                    </TableCell>
                    <TableCell className="text-xs">{e.user_email || "-"}</TableCell>
                    <TableCell>
                      <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{e.action}</code>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {e.resource_type}{e.resource_id ? `:${e.resource_id.slice(0, 8)}` : ""}
                    </TableCell>
                    <TableCell>{resultBadge(e.result)}</TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">{e.ip_address}</TableCell>
                    <TableCell className="max-w-48 truncate text-xs text-muted-foreground" title={e.details}>
                      {e.details || "-"}
                    </TableCell>
                  </TableRow>
                ))}
                {entries.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center text-muted-foreground py-8">
                      No audit log entries found
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          )}

          <div className="flex items-center justify-between">
            <p className="text-xs text-muted-foreground">
              {entries.length > 0
                ? `Showing ${offset + 1} - ${offset + entries.length} of ${total}`
                : "No entries"}
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              >
                <ChevronLeftIcon className="size-4" />
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={offset + entries.length >= total}
                onClick={() => setOffset(offset + PAGE_SIZE)}
              >
                <ChevronRightIcon className="size-4" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
