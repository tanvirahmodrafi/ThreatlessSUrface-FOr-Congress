import * as React from "react"
import { Link } from "react-router"
import { Hint } from "@/components/surface/hint-button"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { usePageLabel } from "@/hooks/use-page-label"
import { BAR_GRID, BAR_ICON } from "@/lib/bar"
import { ROUTES } from "@/lib/routes"
import { useSurface } from "@/lib/store"
import { cn } from "@/lib/utils"
import { NotificationsMenu } from "./notifications-menu"
import { OrgSwitcher } from "./org-switcher"
import { SearchField, SearchIconButton } from "./search-shell"
import { ThemeToggle } from "./theme-toggle"
import { UserMenu } from "./user-menu"

const BAR_HEIGHT = 60
// Ignore jitter smaller than this, so a resting finger does not toggle the bar.
const MIN_MOVE = 6

/** Where the bar should be: hidden while reading down, back on the way up, flat at the very top. */
function useBarState() {
  const [state, setState] = React.useState({ hidden: false, raised: false })
  React.useEffect(() => {
    let last = window.scrollY
    const onScroll = () => {
      const y = window.scrollY
      const raised = y > 4
      const moved = Math.abs(y - last) >= MIN_MOVE
      const down = y > last
      if (moved) last = y
      setState((s) => {
        const hidden = y > BAR_HEIGHT && (moved ? down : s.hidden)
        return hidden === s.hidden && raised === s.raised ? s : { hidden, raised }
      })
    }
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [])
  return state
}

export function Topbar() {
  const { setSearchOpen } = useSurface()
  const label = usePageLabel()
  const { hidden, raised } = useBarState()

  return (
    <header
      className={cn(
        BAR_GRID,
        "sticky top-0 z-20 border-b",
        "transition-[translate,background-color] duration-300 ease-out motion-reduce:transition-none",
        // Same surface as the sidebar, so the two frame the page; at the top it settles into the page itself.
        raised ? "bg-sidebar" : "bg-background",
        hidden && "-translate-y-full",
        // Never slide away from an open menu or from keyboard focus.
        "has-focus-visible:translate-y-0 has-data-[state=open]:translate-y-0",
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <Hint text="Show or hide the menu">
          <SidebarTrigger className={cn(BAR_ICON, "-ml-2")} />
        </Hint>
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-baseline gap-2 text-sm">
          <Link
            to={ROUTES.workspaces}
            className="hidden rounded-sm text-quiet transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring sm:block"
          >
            Workspace
          </Link>
          <span aria-hidden className="hidden text-quiet/50 sm:block">
            /
          </span>
          <strong className="truncate font-semibold tracking-tight text-foreground">{label}</strong>
        </nav>
      </div>

      <SearchField label="Search assets, findings..." onClick={() => setSearchOpen(true)} />

      <div className="flex items-center justify-end gap-1">
        <OrgSwitcher className="mr-1 hidden rounded-md border-transparent bg-transparent shadow-none xl:flex dark:border-transparent dark:bg-transparent" />
        <SearchIconButton onClick={() => setSearchOpen(true)} />
        <Hint text="Switch light or dark">
          {/* The toggle keeps its own ref for its animation, so the hint sits around it. */}
          <span className="inline-flex">
            <ThemeToggle className={BAR_ICON} />
          </span>
        </Hint>
        <NotificationsMenu className={BAR_ICON} />
        <div className="ml-2 flex">
          <UserMenu />
        </div>
      </div>
    </header>
  )
}
