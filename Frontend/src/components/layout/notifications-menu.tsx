import * as React from "react"
import { Link } from "react-router"
import { BellIcon, CheckIcon, CircleAlertIcon, ClockIcon, InfoIcon, TriangleAlertIcon, type LucideIcon } from "lucide-react"
import { HintButton } from "@/components/surface/hint-button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { isOpen } from "@/lib/helpers"
import { HOVER_TRAIL } from "@/lib/hover-trail"
import type { AppNotification, NotificationLevel } from "@/lib/api/notifications"
import { useServerNotifications } from "@/lib/live/use-server-notifications"
import { findingPath, ROUTES } from "@/lib/routes"
import { useSurface } from "@/lib/store"
import type { ScanStatus, SurfaceData } from "@/lib/types"
import { cn } from "@/lib/utils"

interface Notification {
  id: string
  /** In-app path, or an https URL when `external`; null when there is nowhere to go. */
  to: string | null
  external?: boolean
  icon: LucideIcon
  tone: string
  title: string
  subject: string
  /** Set for notifications stored on the server; read state lives there, not in localStorage. */
  server?: { uuid: string; read: boolean }
}

const LEVEL_STYLE: Record<NotificationLevel, { icon: LucideIcon; tone: string }> = {
  critical: { icon: TriangleAlertIcon, tone: "text-negative" },
  warning: { icon: CircleAlertIcon, tone: "text-warning" },
  info: { icon: InfoIcon, tone: "text-muted-foreground" },
}

/** Server notifications: threat-intel alerts and admin broadcasts. */
function fromServer(n: AppNotification): Notification {
  const style = LEVEL_STYLE[n.level] ?? LEVEL_STYLE.info
  const link = n.link ?? ""
  // The server only accepts an app path or an https URL; CVE-match alerts carry
  // none, and every match is a finding.
  const inApp = link.startsWith("/") && !link.startsWith("//")
  const to = inApp || link.startsWith("https://") ? link : n.kind === "cve_match" ? ROUTES.findings : null
  return {
    id: `srv:${n.uuid}`,
    to,
    external: !inApp && link.startsWith("https://"),
    ...style,
    title: n.title,
    subject: n.body ?? "",
    server: { uuid: n.uuid, read: Boolean(n.read_at) },
  }
}

const SCAN_EVENTS: Partial<Record<ScanStatus, { title: string; icon: LucideIcon; tone: string }>> = {
  "Awaiting scope review": { title: "Scope review needed", icon: ClockIcon, tone: "text-warning" },
  Failed: { title: "Scan failed", icon: CircleAlertIcon, tone: "text-negative" },
  Completed: { title: "Scan completed", icon: CheckIcon, tone: "text-positive" },
}
// TEMPORARY: long list on the dev server, to try out scrolling. Set back to 3 each.
const MAX_SCANS = import.meta.env.DEV ? 20 : 3
const MAX_FINDINGS = import.meta.env.DEV ? 20 : 3

/** Scan and finding notifications are derived from the data already loaded; their read state is per browser. */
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
  const [open, setOpen] = React.useState(false)
  const [marks, setMarks] = React.useState(loadMarks)

  const server = useServerNotifications()

  const all = React.useMemo(() => buildNotifications(allData), [allData])
  const serverItems = React.useMemo(() => server.items.map(fromServer), [server.items])
  const local = all.filter((n) => !marks.cleared.includes(n.id))
  const items = [...serverItems, ...local]
  const localUnread = local.filter((n) => !marks.read.includes(n.id)).length
  const unread = localUnread + server.unread
  const isUnread = (n: Notification) => (n.server ? !n.server.read : !marks.read.includes(n.id))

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
    if (next) return
    if (localUnread > 0) update({ ...marks, read: all.map((n) => n.id) })
    if (server.unread > 0) server.markAllRead()
  }
  const clearAll = () => {
    update({ ...marks, cleared: all.map((n) => n.id) })
    if (serverItems.length > 0) server.dismissAll()
  }
  const select = (n: Notification) => {
    if (n.server && !n.server.read) server.markRead(n.server.uuid)
    onOpenChange(false)
  }

  const loading = sync.loading && !sync.updatedAt
  const textButton =
    "rounded-sm text-xs text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <HintButton hint={unread ? `Notifications, ${unread} unread` : "Notifications"}
          variant="ghost"
          size="icon"
          className={cn(className, "data-[state=open]:bg-muted data-[state=open]:text-foreground")}
          aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
        >
          <span className="relative">
            <BellIcon className="size-4" />
            {unread > 0 && <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-primary ring-2 ring-background" />}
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
            <button type="button" className={cn(textButton, "ml-auto")} onClick={clearAll}>
              Clear all
            </button>
          )}
        </div>

        {items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-8 pt-6 pb-10 text-center">
            <p className="text-[13px] text-muted-foreground">
              {loading ? "Loading..." : sync.error ? "Could not load notifications" : "No notifications"}
            </p>
            {all.length > 0 && (
              <button type="button" className={textButton} onClick={() => update({ ...marks, cleared: [] })}>
                Show cleared
              </button>
            )}
          </div>
        ) : (
          <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-1.5">
            {items.map((n) => {
              const row = cn(HOVER_TRAIL, "flex w-full items-center gap-3 rounded-lg bg-popover px-2.5 py-2 text-left outline-none hover:bg-accent focus-visible:bg-accent")
              const content = (
                <>
                  <n.icon className={cn("size-4 shrink-0", n.tone)} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-foreground">{n.title}</span>
                    <span className="block truncate text-xs text-quiet" title={n.server ? n.subject : undefined}>
                      {n.subject}
                    </span>
                  </span>
                  {isUnread(n) && (
                    <span className="size-1.5 shrink-0 rounded-full bg-primary">
                      <span className="sr-only">New</span>
                    </span>
                  )}
                </>
              )
              return (
                <li key={n.id}>
                  {n.to && n.external ? (
                    <a href={n.to} target="_blank" rel="noopener noreferrer" onClick={() => select(n)} className={row}>
                      {content}
                    </a>
                  ) : n.to ? (
                    <Link to={n.to} onClick={() => select(n)} className={row}>
                      {content}
                    </Link>
                  ) : (
                    <button type="button" onClick={() => select(n)} className={row}>
                      {content}
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  )
}
