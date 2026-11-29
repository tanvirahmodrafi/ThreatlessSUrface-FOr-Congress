import { Link, useLocation } from "react-router"
import { useAuth } from "@/providers/auth-provider"
import { hasMinRole } from "@/hooks/use-role-guard"
import {
  ArchiveIcon,
  BarChartBigIcon,
  BrainIcon,
  BuildingIcon,
  CheckIcon,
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar"
import { useServerStatus } from "@/hooks/use-server-status"
import { isOpen } from "@/lib/helpers"
import { getProductMode } from "@/lib/product-mode"
import { ROUTES } from "@/lib/routes"
import { useSurface } from "@/lib/store"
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

function NavGroup({ label, items, badge }: { label: string; items: NavItem[]; badge?: Record<string, number> }) {
  const { pathname } = useLocation()
  const { setOpenMobile } = useSidebar()
  return (
    <SidebarGroup>
      <SidebarGroupLabel className="eyebrow text-quiet">{label}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {items.map((item) => {
            const active = isActive(pathname, item)
            return (
              <SidebarMenuItem key={item.to}>
                <SidebarMenuButton
                  asChild
                  isActive={active}
                  className="h-9 font-medium data-[active=true]:font-semibold data-[active=true]:[&>svg]:text-brand"
                >
                  <Link to={item.to} onClick={() => setOpenMobile(false)}>
                    <item.icon />
                    <span>{item.label}</span>
                  </Link>
                </SidebarMenuButton>
                {badge?.[item.to] !== undefined && (
                  <SidebarMenuBadge className="rounded-md bg-surface-3 text-[10px] text-muted-foreground">
                    {badge[item.to]}
                  </SidebarMenuBadge>
                )}
              </SidebarMenuItem>
            )
          })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}

function ServerStatusCard() {
  const { up, version, license } = useServerStatus()
  const dot = up === null ? "bg-quiet" : up ? "bg-brand" : "bg-negative"
  const label =
    up === null ? "Checking engine..." : up ? "Engine healthy" : "Engine offline"
  return (
    <div className="rounded-lg border bg-card p-3">
      <div className="flex items-center gap-2 text-[11px] font-semibold text-foreground">
        <span className={`size-1.5 rounded-full ${dot}`} />
        {label}
      </div>
      <div className="mt-1.5 text-[11px] text-quiet">
        Tango {version ? <span className="font-mono">{version}</span> : "engine"}
        {license ? ` · ${license}` : ""}
      </div>
      <div className="text-[11px] text-quiet">
        {up ? "Connected to the API" : "Check the API endpoint in Settings"}
      </div>
    </div>
  )
}

/** "Acme Corp" → "AC"; a single word gives its first two letters. */
function initials(name: string) {
  const words = name.split(/\s+/).filter(Boolean)
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2)).toUpperCase()
}

/** Scopes the Command Center pages to one root domain, or all of them. */
function DomainSwitcher({ org }: { org: string }) {
  const { live, allData, domain, setDomain } = useSurface()
  const { domains } = allData
  const count = `${domains.length} root domain${domains.length === 1 ? "" : "s"}`
  const title = domain ?? org
  const subtitle = domain ? `${org} · Tango engine` : live ? `${count} · Tango engine` : "Offline"
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="mx-2 mb-2 flex items-center gap-3 rounded-lg border bg-surface-2 p-2.5 text-left transition-colors hover:bg-surface-3 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-[#25322b] text-xs font-extrabold text-[#ddf5e5]">
            {initials(title)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-semibold text-foreground">{title}</div>
            <div className="truncate text-[11px] text-quiet">{subtitle}</div>
          </div>
          <ChevronsUpDownIcon className="size-3.5 shrink-0 text-quiet" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-96 w-[var(--radix-dropdown-menu-trigger-width)] min-w-56 overflow-y-auto">
        <DropdownMenuItem onSelect={() => setDomain(null)}>
          <span className="flex-1 truncate">All root domains</span>
          <span className="text-[11px] text-quiet">{domains.length}</span>
          {!domain && <CheckIcon className="size-3.5 text-brand" />}
        </DropdownMenuItem>
        {domains.length > 0 && <DropdownMenuSeparator />}
        {domains.length > 0 && <DropdownMenuLabel className="eyebrow text-quiet">Root domains</DropdownMenuLabel>}
        {domains.map((d) => (
          <DropdownMenuItem key={d} onSelect={() => setDomain(d)}>
            <GlobeIcon className="size-3.5 text-quiet" />
            <span className="flex-1 truncate">{d}</span>
            {domain === d && <CheckIcon className="size-3.5 text-brand" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const ORGANIZATION: NavItem[] = [
  { to: ROUTES.orgs, label: "Organizations", icon: BuildingIcon },
  { to: ROUTES.workspaces, label: "Workspaces", icon: FolderOpenIcon, prefix: "/assets/workspaces" },
]

export function AppSidebar() {
  const { live, data } = useSurface()
  const { user } = useAuth()
  const isAdmin = hasMinRole(user?.role, "admin")
  const open = data.findings.filter(isOpen).length
  const org = data.organization || (live ? "All organisations" : "Workspace")
  const mode = getProductMode()

  return (
    <Sidebar>
      <SidebarHeader className="gap-5 border-b px-5 py-5">
        <Link to={ROUTES.overview} aria-label="Threatless Surface home">
          <Wordmark className="w-[150px]" />
          <div className="mt-1.5 text-[9px] font-extrabold tracking-[0.32em] text-positive uppercase">
            Surface <span className="ml-1 tracking-widest text-quiet">/ CTEM</span>
          </div>
        </Link>
      </SidebarHeader>
      <SidebarContent className="pt-3">
        <DomainSwitcher org={org} />
        <NavGroup label="Dashboard" items={DASHBOARD} badge={{ [ROUTES.findings]: open }} />
        {mode === "tango" && <NavGroup label="Engine" items={ENGINE_SCANS} />}
        <NavGroup label={mode === "tango" ? "Inventory" : "Organization"} items={mode === "tango" ? INVENTORY : ORGANIZATION} />
        {mode === "tango" && <NavGroup label="System" items={SYSTEM} />}
        {isAdmin && <NavGroup label="Admin" items={ADMIN} />}
        <NavGroup label="Configuration" items={CONFIGURATION} />
      </SidebarContent>
      <SidebarFooter className="gap-3 border-t p-3">
        <ServerStatusCard />
      </SidebarFooter>
    </Sidebar>
  )
}
