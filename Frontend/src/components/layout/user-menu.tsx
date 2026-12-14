import * as React from "react"
import { Link } from "react-router"
import { BookOpenIcon, CircleUserRoundIcon, KeyRoundIcon, LogOutIcon, SettingsIcon } from "lucide-react"
import { ChangePasswordDialog } from "@/components/shared/change-password-dialog"
import { HintButton } from "@/components/surface/hint-button"
import { GithubIcon } from "@/components/icons/github-icon"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ROUTES } from "@/lib/routes"
import { useAuth } from "@/providers/auth-provider"

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("")
}

export function UserMenu() {
  const { user, logout } = useAuth()
  const displayName = user?.username ?? user?.email ?? ""
  const [changingPassword, setChangingPassword] = React.useState(false)
  // The local guest (sign-in switched off) has no password to change.
  const canChangePassword = !!user && user.uuid !== "guest"

  return (
    <>
      {/* Mounted with the menu, so a required change opens right after sign-in. */}
      <ChangePasswordDialog open={changingPassword} onClose={() => setChangingPassword(false)} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <HintButton hint="Account"
            variant="ghost"
            className="size-8 rounded-full p-0 ring-2 ring-transparent transition-shadow duration-300 hover:ring-border data-[state=open]:ring-border"
            aria-label="User menu"
          >
            <Avatar className="size-8">
              <AvatarFallback className="bg-surface-3 text-[11px] font-bold">
                {displayName ? initials(displayName) : <CircleUserRoundIcon className="size-4" />}
              </AvatarFallback>
            </Avatar>
          </HintButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={10} className="w-56">
          {user && (
            <DropdownMenuLabel className="pt-2 pb-2.5">
              <div className="truncate text-[15px] leading-5 font-semibold tracking-tight text-foreground">{displayName}</div>
              {user.email && user.email !== displayName && <div className="truncate text-xs font-normal text-quiet">{user.email}</div>}
            </DropdownMenuLabel>
          )}
          <DropdownMenuItem asChild>
            <Link to={ROUTES.settings}>
              <SettingsIcon />
              Settings
            </Link>
          </DropdownMenuItem>
          {canChangePassword && (
            <DropdownMenuItem onSelect={() => setChangingPassword(true)}>
              <KeyRoundIcon />
              Change password
            </DropdownMenuItem>
          )}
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
          <DropdownMenuItem variant="destructive" onClick={logout}>
            <LogOutIcon />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}
