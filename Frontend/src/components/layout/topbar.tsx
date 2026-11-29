import { Link } from "react-router"
import {
  BellIcon,
  BookOpenIcon,
  ChevronRightIcon,
  CircleUserRoundIcon,
  LogOutIcon,
  MoonIcon,
  SearchIcon,
  SettingsIcon,
  SunIcon,
} from "lucide-react"
import { useTheme } from "@/components/theme-provider"
import { toast } from "sonner"
import { GithubIcon } from "@/components/icons/github-icon"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Separator } from "@/components/ui/separator"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { usePageLabel } from "@/hooks/use-page-label"
import { ROUTES } from "@/lib/routes"
import { useSurface } from "@/lib/store"
import { useAuth } from "@/providers/auth-provider"
import { OrgSwitcher } from "./org-switcher"

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("")
}

export function Topbar() {
  const { setSearchOpen } = useSurface()
  const { user, logout } = useAuth()
  const { theme, setTheme } = useTheme()
  const dark = theme === "dark"
  const label = usePageLabel()
  const displayName = user?.username ?? user?.email ?? ""

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b bg-background/95 px-4 backdrop-blur md:px-8">
      <div className="flex min-w-0 items-center gap-3">
        <SidebarTrigger />
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-xs text-quiet">
          <span>Workspace</span>
          <ChevronRightIcon className="size-3" />
          <strong className="truncate font-semibold text-foreground">{label}</strong>
        </nav>
      </div>
      <div className="flex items-center gap-2">
        <OrgSwitcher className="hidden lg:flex" />
        <Button
          variant="outline"
          className="hidden h-9 w-56 justify-start gap-2 text-xs font-normal text-quiet sm:flex"
          onClick={() => setSearchOpen(true)}
        >
          <SearchIcon className="size-3.5" />
          Search assets, findings...
          <kbd className="ml-auto rounded border bg-surface-3 px-1.5 text-[10px]">⌘ K</kbd>
        </Button>
        <Button variant="outline" size="icon" className="size-9 sm:hidden" aria-label="Search" onClick={() => setSearchOpen(true)}>
          <SearchIcon />
        </Button>
        <Button
          variant="outline"
          size="icon"
          className="size-9"
          aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
          onClick={() => setTheme(dark ? "light" : "dark")}
        >
          {dark ? <SunIcon /> : <MoonIcon />}
        </Button>
        <Button
          variant="outline"
          size="icon"
          className="size-9"
          aria-label="Notifications"
          onClick={() => toast("No new operational alerts.")}
        >
          <BellIcon />
        </Button>
        <Separator orientation="vertical" className="mx-1 h-6!" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" className="size-8 rounded-full p-0" aria-label="User menu">
              <Avatar className="size-8">
                <AvatarFallback className="bg-surface-3 text-[11px] font-bold">
                  {displayName ? initials(displayName) : <CircleUserRoundIcon className="size-4" />}
                </AvatarFallback>
              </Avatar>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            {user && (
              <>
                <DropdownMenuLabel>
                  <div className="flex flex-col gap-0.5">
                    <span className="text-sm font-medium text-foreground">{displayName}</span>
                    <span className="text-xs font-normal text-muted-foreground">{user.email}</span>
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem asChild>
              <Link to={ROUTES.settings}>
                <SettingsIcon />
                Settings
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <a href="https://docs.tango.org/" target="_blank" rel="noopener noreferrer">
                <BookOpenIcon />
                Documentation
              </a>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <a href="https://github.com/ThreatlessHQ/tango" target="_blank" rel="noopener noreferrer">
                <GithubIcon className="size-4" />
                GitHub
              </a>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={logout}>
              <LogOutIcon />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  )
}
