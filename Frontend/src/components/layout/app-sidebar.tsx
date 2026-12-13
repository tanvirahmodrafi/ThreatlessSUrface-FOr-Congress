import * as React from "react"
import { Link, useLocation } from "react-router"
import { useAuth } from "@/providers/auth-provider"
import { hasMinRole } from "@/hooks/use-role-guard"
import {
  ArchiveIcon,
  BarChartBigIcon,
  BrainIcon,
  BuildingIcon,
  CheckIcon,
  ChevronRightIcon,
  ChevronsUpDownIcon,
  ClipboardCheckIcon,
  DatabaseIcon,
  FileTextIcon,
  FolderOpenIcon,
  GlobeIcon,
  KeyRoundIcon,
  LayoutGridIcon,
  LockIcon,
  GaugeIcon,
  PresentationIcon,
  PackageIcon,
  RadarIcon,
  ScanSearchIcon,
  ScrollTextIcon,
  SettingsIcon,
  ShieldAlertIcon,
  SquareFunctionIcon,
  UsersIcon,
  TriangleAlertIcon,  type LucideIcon,
} from "lucide-react"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useAlerts } from "@/hooks/use-alerts"
import { useServerStatus } from "@/hooks/use-server-status"
import { useSubmenuAim } from "@/hooks/use-submenu-aim"
import { isOpen } from "@/lib/helpers"
import { HOVER_TRAIL } from "@/lib/hover-trail"
import { getProductMode } from "@/lib/product-mode"
import { ROUTES } from "@/lib/routes"
import { useSurface } from "@/lib/store"
import { cn } from "@/lib/utils"
import { useOrg } from "@/providers/org-provider"
import { Wordmark } from "./wordmark"

interface NavItem {
  to: string
  label: string
  icon: LucideIcon
  /** Detail routes that should keep this item highlighted. */
  prefix?: string
}

const DASHBOARD: NavItem[] = [
  { to: ROUTES.overview, label: "Overview", icon: LayoutGridIcon },
  { to: ROUTES.attackSurface, label: "Attack surface", icon: GlobeIcon, prefix: "/assets" },
  { to: ROUTES.findings, label: "Findings", icon: TriangleAlertIcon, prefix: "/findings" },
  { to: ROUTES.assessments, label: "Scans", icon: RadarIcon },
  { to: ROUTES.alerts, label: "CVE alerts", icon: ShieldAlertIcon, prefix: ROUTES.alerts },
  { to: ROUTES.reports, label: "Reports", icon: FileTextIcon },
]

// The Tango engine: every page here talks to the live server.
const ENGINE_SCANS: NavItem[] = [
  { to: ROUTES.engine, label: "Statistics", icon: BarChartBigIcon },
  { to: ROUTES.scans, label: "Scans", icon: ScanSearchIcon },
  { to: ROUTES.schedules, label: "Schedules", icon: ClipboardCheckIcon },  { to: ROUTES.events, label: "Events", icon: ScrollTextIcon },
]

const INVENTORY: NavItem[] = [
  { to: ROUTES.orgs, label: "Orgs", icon: BuildingIcon },
  { to: ROUTES.workspaces, label: "Workspaces", icon: FolderOpenIcon, prefix: "/assets/workspaces" },
  { to: ROUTES.inventoryAssets, label: "Assets", icon: DatabaseIcon },
  { to: ROUTES.artifacts, label: "Artifacts", icon: ArchiveIcon },
  { to: ROUTES.vulnerabilities, label: "Vulnerabilities", icon: ShieldAlertIcon },
]

const SYSTEM: NavItem[] = [
  { to: ROUTES.utilities, label: "Utility functions", icon: SquareFunctionIcon },
  { to: ROUTES.llm, label: "LLM playground", icon: BrainIcon },
  { to: ROUTES.registry, label: "Registry", icon: PackageIcon },
]

const ADMIN: NavItem[] = [
  { to: ROUTES.adminUsers, label: "Users", icon: UsersIcon },
  { to: ROUTES.adminApiKeys, label: "API keys", icon: LockIcon },
  { to: ROUTES.adminAuditLog, label: "Audit log", icon: ScrollTextIcon },
  { to: ROUTES.adminPlan, label: "Plan", icon: GaugeIcon },
  { to: ROUTES.adminDocs, label: "Docs page", icon: PresentationIcon },
]

const CONFIGURATION: NavItem[] = [
  { to: ROUTES.authentication, label: "Auth profiles", icon: KeyRoundIcon },
  { to: ROUTES.settings, label: "Settings", icon: SettingsIcon },
]

function isActive(pathname: string, item: NavItem) {
  if (pathname === item.to) return true
  if (item.to === ROUTES.overview) return false
  // "/assets/workspaces/..." belongs to Workspaces, not the Surface asset pages.
  if (item.prefix === "/assets" && pathname.startsWith("/assets/workspaces")) return false
  return pathname.startsWith(item.to + "/") || (!!item.prefix && pathname.startsWith(item.prefix))
}

const ROW = cn(HOVER_TRAIL, "h-8 gap-2.5 rounded-md px-2.5 text-[13px]")

function NavList({ items, badge }: { items: NavItem[]; badge?: Record<string, number> }) {
  const { pathname } = useLocation()
  const { setOpenMobile } = useSidebar()
  const activeIndex = items.findIndex((item) => isActive(pathname, item))
  return (
    <SidebarMenu className="relative">
      {/* One highlight per list that glides to the active row. Rows are h-8 with no gap, hence 2rem each. */}
      <li
        aria-hidden
        className={cn(
          "absolute inset-x-0 top-0 h-8 rounded-md bg-sidebar-accent transition-[transform,opacity] duration-350 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
          activeIndex < 0 && "opacity-0",
        )}
        style={{ transform: `translateY(${Math.max(activeIndex, 0) * 2}rem)` }}
      />
      {items.map((item, i) => {
        const active = i === activeIndex
        const count = badge?.[item.to]
        return (
          <SidebarMenuItem key={item.to}>
            <SidebarMenuButton asChild isActive={active} className={cn(ROW, "data-active:bg-transparent data-[active=true]:[&>svg]:text-primary")}>
              <Link to={item.to} aria-current={active ? "page" : undefined} onClick={() => setOpenMobile(false)}>
                <item.icon />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {!!count && (
                  <span className="shrink-0 rounded-full bg-surface-3 px-1.5 text-[11px] leading-[18px] font-medium text-foreground tabular-nums">
                    {count.toLocaleString("en-US")}
                  </span>
                )}
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        )
      })}
    </SidebarMenu>
  )
}

const SECTION_KEY = "tl-sidebar-section"

function loadSection(): string | null {
  try {
    return localStorage.getItem(SECTION_KEY)
  } catch {
    return null
  }
}

function saveSection(label: string | null) {
  try {
    localStorage.setItem(SECTION_KEY, label ?? "")
  } catch {
    // Storage may be unavailable; the section still opens for this session.
  }
}

interface Section {
  label: string
  items: NavItem[]
}

/** Foldable groups, one open at a time so the list stays short. Visiting a page opens its group. */
function NavSections({ sections }: { sections: Section[] }) {
  const { pathname } = useLocation()
  const current = sections.find((s) => s.items.some((item) => isActive(pathname, item)))?.label ?? null
  const [open, setOpen] = React.useState(() => current ?? loadSection())
  const [lastCurrent, setLastCurrent] = React.useState(current)
  if (current !== lastCurrent) {
    setLastCurrent(current)
    if (current) setOpen(current)
  }
  return sections.map((section) => (
    <NavSection
      key={section.label}
      {...section}
      hasActive={section.label === current}
      open={section.label === open}
      onOpenChange={(next) => {
        const label = next ? section.label : null
        setOpen(label)
        saveSection(label)
      }}
    />
  ))
}

function NavSection({
  label,
  items,
  hasActive,
  open,
  onOpenChange,
}: Section & { hasActive: boolean; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger
        className={cn(
          ROW,
          "group/section flex w-full items-center text-left outline-none hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-inset",
          hasActive && !open ? "font-medium text-sidebar-accent-foreground" : "text-quiet",
        )}
      >
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <ChevronRightIcon className="size-3.5 shrink-0 transition-transform duration-300 ease-out group-data-[state=open]/section:rotate-90 motion-reduce:transition-none" />
      </CollapsibleTrigger>
      <CollapsibleContent className="pb-1.5">
        <NavList items={items} />
      </CollapsibleContent>
    </Collapsible>
  )
}

/** "Healthy" only means the server answers; the tooltip says so. */
function ServerStatus() {
  const { up, version } = useServerStatus()
  const { sync } = useSurface()
  const dot = up === null ? "bg-quiet" : up ? "bg-positive" : "bg-negative"
  const label = up === null ? "Checking engine..." : up ? "Engine healthy" : "Engine offline"
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="flex w-full cursor-default items-start gap-2.5 rounded-md px-2.5 py-1.5 text-left text-xs text-quiet outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <span className={cn("mt-[5px] size-1.5 shrink-0 rounded-full", dot)} />
          <span className="min-w-0 flex-1 leading-4">
            <span className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate text-sidebar-foreground">{label}</span>
              {version && <span className="max-w-24 truncate font-mono text-[10px]">{version}</span>}
            </span>
          </span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" align="start" className="block">
        {up === false ? (
          <p>The scanning server is not answering. Check the API endpoint in Settings.</p>
        ) : (
          <p>{up ? "The scanning server is answering." : "Contacting the scanning server."}</p>
        )}
        {sync.updatedAt && (
          <p className="mt-1 tabular-nums opacity-70">Data updated {sync.updatedAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</p>
        )}
      </TooltipContent>
    </Tooltip>
  )
}

const HOVER_OPEN_MS = 100
// Long enough to cross the gap between the button and the menu.
const HOVER_CLOSE_MS = 220

/**
 * Opens a dropdown on mouse hover; touch and keyboard keep the normal behaviour.
 * React sends pointer events through portals, so one wrapper around the menu
 * covers the button, the menu and its submenus.
 */
function useHoverMenu() {
  const [open, setOpen] = React.useState(false)
  const { item, isAiming } = useSubmenuAim(open)
  const timer = React.useRef<number | undefined>(undefined)
  const triggerRef = React.useRef<HTMLButtonElement>(null)
  // Set only when hover opened the menu: what had focus before the menu took it.
  const focusBefore = React.useRef<Element | null>(null)
  React.useEffect(() => () => window.clearTimeout(timer.current), [])

  const onEnter = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return
    window.clearTimeout(timer.current)
    if (open) return
    timer.current = window.setTimeout(() => {
      focusBefore.current = document.activeElement
      setOpen(true)
    }, HOVER_OPEN_MS)
  }
  const onLeave = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return
    window.clearTimeout(timer.current)
    const close = () => {
      // A diagonal to a tall submenu can pass outside the menu; wait for it to arrive.
      if (isAiming()) timer.current = window.setTimeout(close, HOVER_CLOSE_MS)
      else setOpen(false)
    }
    timer.current = window.setTimeout(close, HOVER_CLOSE_MS)
  }

  return {
    item,
    root: {
      open,
      onOpenChange: (next: boolean) => {
        window.clearTimeout(timer.current)
        setOpen(next)
      },
    },
    wrapper: { onPointerEnter: onEnter, onPointerLeave: onLeave },
    trigger: {
      ref: triggerRef,
      // Hover already opened it; a click out of habit must not close it again.
      onPointerDown: (e: React.PointerEvent) => {
        if (open && e.pointerType === "mouse") e.preventDefault()
      },
    },
    content: {
      onInteractOutside: (e: Event) => {
        if (triggerRef.current?.contains(e.target as Node)) e.preventDefault()
      },
      onCloseAutoFocus: (e: Event) => {
        const previous = focusBefore.current
        focusBefore.current = null
        if (!previous) return
        e.preventDefault()
        // Give focus back, unless the user has already moved it elsewhere.
        if (document.activeElement === document.body && previous instanceof HTMLElement) previous.focus({ preventScroll: true })
      },
    },
  }
}

/** Organisations, each opening to its root domains. */
function ScopeSwitcher({ org }: { org: string }) {
  const { live, allData, domain, setDomain } = useSurface()
  const { orgs, activeOrg, selectOrg } = useOrg()
  const { isMobile } = useSidebar()
  const menu = useHoverMenu()

  // Only the selected organisation's data is loaded. Where it is, trust it over
  // the workspace names, which can include entries that are not root domains.
  const domainsOf = (o: (typeof orgs)[number]) => {
    const names = o.stats?.workspaces ?? []
    if (!live) return names
    if (activeOrg?.uuid === o.uuid) return allData.domains
    return activeOrg ? names : names.filter((n) => allData.domains.includes(n))
  }
  const listed = new Set(orgs.flatMap(domainsOf))
  const unlisted = live ? allData.domains.filter((d) => !listed.has(d)) : []

  const pick = (o: { uuid: string; name: string } | null, d: string | null) => {
    setDomain(d)
    // Under "All organisations" the domain is already loaded, so there is nothing to switch.
    if (d && !activeOrg && allData.domains.includes(d)) return
    selectOrg(o && { uuid: o.uuid, name: o.name })
  }

  const title = domain ?? org
  const count = allData.domains.length
  const subtitle = domain ? org : live ? `${count} root domain${count === 1 ? "" : "s"}` : "Offline"
  return (
    <div {...menu.wrapper}>
      <DropdownMenu {...menu.root}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            {...menu.trigger}
            title={domain ? `${domain} (${org})` : undefined}
            // Set apart from the page links by type alone: a heading with a quiet second line, no icon or box.
            className={cn(
              HOVER_TRAIL,
              "group/scope flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left outline-none hover:bg-sidebar-accent/60 focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-inset data-[state=open]:bg-sidebar-accent/60",
            )}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] leading-5 font-semibold tracking-tight text-foreground">{title}</span>
              <span className="block truncate text-xs leading-4 text-quiet">{subtitle}</span>
            </span>
            <ChevronsUpDownIcon className="size-3.5 shrink-0 text-quiet transition-colors group-hover/scope:text-foreground" />
          </button>
        </DropdownMenuTrigger>
        {/* To the side on desktop, so hovering past the button never covers the links below it. */}
        <DropdownMenuContent side={isMobile ? "bottom" : "right"} align="start" sideOffset={6} className="w-56" {...menu.content}>
          <DropdownMenuItem {...menu.item} onSelect={() => pick(null, null)}>
            <span className="flex-1 truncate">All organisations</span>
            {!activeOrg && !domain && <CheckIcon className="size-3.5 text-primary" />}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {orgs.map((o) => {
            const domains = domainsOf(o)
            const isCurrent = activeOrg?.uuid === o.uuid
            const selected = domain ? domains.includes(domain) : isCurrent
            return (
              <DropdownMenuSub key={o.uuid}>
                <DropdownMenuSubTrigger {...menu.item}>
                  <span className={cn("min-w-0 flex-1 truncate", selected && "font-medium")}>{o.name}</span>
                  <span className="text-[11px] text-quiet tabular-nums">{domains.length}</span>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="max-h-80 w-60 overflow-y-auto">
                  <DropdownMenuItem onSelect={() => pick(o, null)}>
                    <span className="flex-1 truncate">All of {o.name}</span>
                    {isCurrent && !domain && <CheckIcon className="size-3.5 text-primary" />}
                  </DropdownMenuItem>
                  {domains.length > 0 && <DropdownMenuSeparator />}
                  {domains.map((d) => (
                    <DomainItem key={d} name={d} selected={domain === d} onSelect={() => pick(o, d)} />
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )
          })}
          {unlisted.length > 0 && (
            <>
              {orgs.length > 0 && <DropdownMenuSeparator />}
              <DropdownMenuLabel className="text-xs font-normal text-quiet">Other domains</DropdownMenuLabel>
              {unlisted.map((d) => (
                <DomainItem key={d} {...menu.item} name={d} selected={domain === d} onSelect={() => setDomain(d)} />
              ))}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

function DomainItem({ name, selected, ...props }: { name: string; selected: boolean } & React.ComponentProps<typeof DropdownMenuItem>) {
  return (
    <DropdownMenuItem {...props}>
      <GlobeIcon className="size-3.5 text-quiet" />
      <span className="min-w-0 flex-1 truncate" title={name}>{name}</span>
      {selected && <CheckIcon className="size-3.5 text-primary" />}
    </DropdownMenuItem>
  )
}

const ORGANIZATION: NavItem[] = [
  { to: ROUTES.orgs, label: "Organizations", icon: BuildingIcon },
  { to: ROUTES.workspaces, label: "Workspaces", icon: FolderOpenIcon, prefix: "/assets/workspaces" },
]

/**
 * Keeps the wheel inside the sidebar. `overscroll-contain` alone is not enough:
 * it does nothing over the header and footer, or while the list is too short to scroll.
 */
function containWheel(list: HTMLDivElement | null) {
  const sidebar = list?.parentElement
  if (!list || !sidebar) return
  const onWheel = (e: WheelEvent) => {
    if (e.ctrlKey) return // browser zoom
    const canScroll =
      list.contains(e.target as Node) &&
      (e.deltaY < 0 ? list.scrollTop > 0 : list.scrollTop + list.clientHeight < list.scrollHeight - 1)
    if (!canScroll) e.preventDefault()
  }
  sidebar.addEventListener("wheel", onWheel, { passive: false })
  return () => sidebar.removeEventListener("wheel", onWheel)
}

export function AppSidebar() {
  const { enabled, unread } = useAlerts()
  const { live, data } = useSurface()
  const { user } = useAuth()
  const isAdmin = hasMinRole(user?.role, "admin")
  const open = data.findings.filter(isOpen).length
  const org = data.organization || (live ? "All organisations" : "Workspace")
  const mode = getProductMode()
  const sections: Section[] = [
    ...(mode === "tango"
      ? [
          { label: "Engine", items: ENGINE_SCANS },
          { label: "Inventory", items: INVENTORY },
          { label: "System", items: SYSTEM },
        ]
      : [{ label: "Organization", items: ORGANIZATION }]),
    ...(isAdmin ? [{ label: "Admin", items: ADMIN }] : []),
    { label: "Configuration", items: CONFIGURATION },
  ]

  return (
    <Sidebar>
      <SidebarHeader className="px-4.5 pt-6 pb-0">
        <Link to={ROUTES.overview} aria-label="Threatless Surface home">
          <Wordmark className="w-[150px]" />
          <div className="mt-1.5 text-[9px] font-extrabold tracking-[0.32em] text-positive uppercase">
            Surface <span className="ml-1 tracking-widest text-quiet">/ CTEM</span>
          </div>
        </Link>
      </SidebarHeader>
      <SidebarContent ref={containWheel} className="overscroll-contain px-2 pt-7 pb-4">
        <ScopeSwitcher org={org} />
        <div className="mt-5">
          <NavList
            items={enabled ? DASHBOARD : DASHBOARD.filter((item) => item.to !== ROUTES.alerts)}
            badge={{ [ROUTES.findings]: open, [ROUTES.alerts]: unread }}
          />
        </div>
        <div className="mt-4">
          <NavSections sections={sections} />
        </div>
      </SidebarContent>
      <SidebarFooter>
        <ServerStatus />
      </SidebarFooter>
    </Sidebar>
  )
}
