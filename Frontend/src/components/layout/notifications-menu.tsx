import * as React from "react"
import { Link } from "react-router"
import { BellIcon, CheckIcon, CircleAlertIcon, ClockIcon, TriangleAlertIcon, type LucideIcon } from "lucide-react"
import { HintButton } from "@/components/surface/hint-button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useAlerts } from "@/hooks/use-alerts"
import { isOpen } from "@/lib/helpers"
import { HOVER_TRAIL } from "@/lib/hover-trail"
import { alertPath, findingPath, ROUTES } from "@/lib/routes"
import { useSurface } from "@/lib/store"
import type { ScanStatus, SurfaceData } from "@/lib/types"
import { cn } from "@/lib/utils"

interface Notification {
  id: string
  to: string
  icon: LucideIcon
  tone: string
  title: string
  subject: string
}

const SCAN_EVENTS: Partial<Record<ScanStatus, { title: string; icon: LucideIcon; tone: string }>> = {
  "Awaiting scope review": { title: "Scope review needed", icon: ClockIcon, tone: "text-warning" },
  Failed: { title: "Scan failed", icon: CircleAlertIcon, tone: "text-negative" },
  Completed: { title: "Scan completed", icon: CheckIcon, tone: "text-positive" },
}
// TEMPORARY: long list on the dev server, to try out scrolling. Set back to 3 each.
const MAX_SCANS = import.meta.env.DEV ? 20 : 3
const MAX_FINDINGS = import.meta.env.DEV ? 20 : 3

/** Scan notifications are derived from the scans and findings already loaded. */
function buildNotifications(data: SurfaceData): Notification[] {
  const hosts = new Map(data.assets.map((a) => [a.id, a.host]))
  // Scans arrive newest first; those needing action go above the ones that just finished.
  const scans = data.scans
    .filter((s) => SCAN_EVENTS[s.status])
    .sort((a, b) => Number(a.status === "Completed") - Number(b.status === "Completed"))
    .slice(0, MAX_SCANS)
    .map((s) => ({
      // The status is part of the id, so a scan that changes state notifies again.
      id: `scan:${s.id}:${s.status}`,
      to: ROUTES.assessments,
      ...SCAN_EVENTS[s.status]!,
      subject: s.domain,
    }))
  const findings = data.findings
    .filter((f) => f.severity === "Critical" && isOpen(f))
    .sort((a, b) => b.firstSeen.localeCompare(a.firstSeen))
    .slice(0, MAX_FINDINGS)
    .map((f) => ({
      id: `finding:${f.id}`,
      to: findingPath(f.id),
      icon: TriangleAlertIcon,
      tone: "text-negative",
      title: f.title,
      subject: hosts.get(f.assetId) ?? "",
    }))
  return [...scans, ...findings]
}

interface Marks {
  read: string[]
  cleared: string[]
}

const MARKS_KEY = "tl-notifications-2"

function loadMarks(): Marks {
  try {
    const raw = JSON.parse(localStorage.getItem(MARKS_KEY) ?? "{}") as Partial<Marks> | null
    return {
      read: Array.isArray(raw?.read) ? raw.read : [],
      cleared: Array.isArray(raw?.cleared) ? raw.cleared : [],
    }
  } catch {
    return { read: [], cleared: [] }
  }
}

export function NotificationsMenu({ className }: { className?: string }) {
  const { allData, sync } = useSurface()
  const alerts = useAlerts()
  const [open, setOpen] = React.useState(false)
  const [marks, setMarks] = React.useState(loadMarks)

  const all = React.useMemo(() => buildNotifications(allData), [allData])
  const items = all.filter((n) => !marks.cleared.includes(n.id))
  const unread = items.filter((n) => !marks.read.includes(n.id)).length

  const totalUnread = unread + alerts.unread

  const update = (next: Marks) => {
    setMarks(next)
    try {
      localStorage.setItem(MARKS_KEY, JSON.stringify(next))
    } catch {
      // Storage may be unavailable; the marks still apply for this session.
    }
  }
  // Seen once the panel closes, so the dots stay visible while it is being read.
  const onOpenChange = (next: boolean) => {
    setOpen(next)
    if (!next && unread > 0) update({ ...marks, read: all.map((n) => n.id) })
  }

  const loading = sync.loading && !sync.updatedAt
  const textButton =
    "rounded-sm text-xs text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <HintButton hint={totalUnread ? `Notifications, ${totalUnread} unread` : "Notifications"}
          variant="ghost"
          size="icon"
          className={cn(className, "data-[state=open]:bg-muted data-[state=open]:text-foreground")}
          aria-label={totalUnread ? `Notifications, ${totalUnread} unread` : "Notifications"}
        >
          <span className="relative">
            <BellIcon className="size-4" />
            {totalUnread > 0 && <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-primary ring-2 ring-background" />}
          </span>
        </HintButton>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={10}
        collisionPadding={12}
        className="flex max-h-[min(26rem,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-xl p-0 shadow-xl"
      >
        <div className="flex items-baseline gap-2 px-4 pt-4 pb-3">
          <h2 className="text-[15px] font-semibold tracking-tight">Notifications</h2>
          {items.length > 0 && (
            <button type="button" className={cn(textButton, "ml-auto")} onClick={() => update({ ...marks, cleared: all.map((n) => n.id) })}>
              {alerts.enabled ? "Clear scan notices" : "Clear all"}
            </button>
          )}
        </div>

        <div className="min-h-0 overflow-y-auto overscroll-contain">
          {alerts.enabled && (
            <section className="border-b px-1.5 pb-2" aria-label="CVE alerts">
              <Link to={ROUTES.alerts} onClick={() => onOpenChange(false)} className="flex justify-between px-2.5 py-1 text-xs font-medium text-primary-fg hover:underline">
                <span>All CVE alerts</span><span>{alerts.unread} unread</span>
              </Link>
              {alerts.error && <p className="px-2.5 py-1 text-xs text-warning">Could not refresh CVE alerts.</p>}
              {alerts.items.map((item) => (
                <Link key={item.id} to={alertPath(item.id)} onClick={() => onOpenChange(false)}
                  className={cn(HOVER_TRAIL, "flex items-center gap-2 rounded-lg px-2.5 py-2 hover:bg-accent focus-visible:bg-accent")}>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-medium">{item.id}</span>
                    <span className="block truncate text-xs text-quiet">{item.summary}</span>
                  </span>
                  {item.unread && <span className="size-1.5 rounded-full bg-primary"><span className="sr-only">Unread</span></span>}
                </Link>
              ))}
            </section>
          )}
          {items.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-8 pt-6 pb-10 text-center">
              <p className="text-[13px] text-muted-foreground">
                {loading ? "Loading..." : sync.error ? "Could not load notifications" : alerts.enabled ? "No scan notifications" : "No notifications"}
              </p>
              {all.length > 0 && (
                <button type="button" className={textButton} onClick={() => update({ ...marks, cleared: [] })}>
                  Show cleared
                </button>
              )}
            </div>
          ) : (
            <ul className="px-1.5 pb-1.5">
              {items.map((n) => (
                <li key={n.id}>
                  <Link
                    to={n.to}
                    onClick={() => onOpenChange(false)}
                    className={cn(HOVER_TRAIL, "flex items-center gap-3 rounded-lg bg-popover px-2.5 py-2 outline-none hover:bg-accent focus-visible:bg-accent")}
                  >
                    <n.icon className={cn("size-4 shrink-0", n.tone)} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-foreground">{n.title}</span>
                      <span className="block truncate text-xs text-quiet">{n.subject}</span>
                    </span>
                    {!marks.read.includes(n.id) && (
                      <span className="size-1.5 shrink-0 rounded-full bg-primary">
                        <span className="sr-only">New</span>
                      </span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
