// The four user roles: their names, access levels and colours, wherever a role is shown or picked.

import * as React from "react"
import { RadioGroup as RadioGroupPrimitive } from "radix-ui"
import { cn } from "@/lib/utils"

interface RoleInfo {
  value: string
  label: string
  can: string
  /** Tokens in index.css, worked out from the theme's primary colour. */
  text: string
  /** The bar marking the picked row. */
  bar: string
}

// Lowest access first: the position is the level the meter shows.
const ROLES: RoleInfo[] = [
  {
    value: "viewer",
    label: "Viewer",
    can: "Read only",
    text: "text-muted-foreground",
    bar: "before:bg-muted-foreground",
  },
  {
    value: "analyst",
    label: "Analyst",
    can: "Run scans, triage findings",
    text: "text-role-analyst",
    bar: "before:bg-role-analyst",
  },
  {
    value: "admin",
    label: "Admin",
    can: "Manage users and keys",
    text: "text-role-admin",
    bar: "before:bg-role-admin",
  },
  {
    value: "super_admin",
    label: "Super admin",
    can: "Full control",
    text: "text-primary-fg",
    bar: "before:bg-primary",
  },
]

/** Access level as one to four filled bars, in the colour of the surrounding text. */
function AccessMeter({ role, className }: { role: string; className?: string }) {
  const level = ROLES.findIndex((r) => r.value === role) + 1
  return (
    <span aria-hidden className={cn("flex shrink-0 items-center gap-[2px]", className)}>
      {ROLES.map((r, i) => (
        <span key={r.value} className={cn("h-3 w-[3px] bg-current", i >= level && "opacity-20")} />
      ))}
    </span>
  )
}

export function RoleBadge({ role }: { role: string }) {
  const info = ROLES.find((r) => r.value === role)
  if (!info) return <span className="text-muted-foreground">{role}</span>
  return (
    <span className="inline-flex items-center gap-2.5 text-[13px] font-medium text-foreground">
      <AccessMeter role={role} className={info.text} />
      {info.label}
    </span>
  )
}

/** Role filter entries, with "All roles" first. */
export const ROLE_FILTER_OPTIONS = [
  { value: "all", label: "All roles" },
  ...ROLES.map((r) => ({
    value: r.value,
    label: (
      <span className="flex items-center gap-2.5">
        <AccessMeter role={r.value} className={r.text} />
        {r.label}
      </span>
    ) as React.ReactNode,
  })),
]

/** One list, lowest access to highest. Only the picked role takes its colour. Arrow keys move. */
export function RolePicker({
  value,
  onChange,
  canGrantSuperAdmin,
}: {
  value: string
  onChange: (role: string) => void
  /** The server lets only a super admin hand out that role. */
  canGrantSuperAdmin: boolean
}) {
  return (
    <RadioGroupPrimitive.Root value={value} onValueChange={onChange} aria-label="Role" className="divide-y overflow-hidden rounded-lg border">
      {ROLES.map((r) => {
        const locked = r.value === "super_admin" && !canGrantSuperAdmin && value !== r.value
        return (
          <RadioGroupPrimitive.Item
            key={r.value}
            value={r.value}
            disabled={locked}
            title={locked ? "Only a super admin can give this role" : undefined}
            className={cn(
              "group/role relative flex h-10 w-full items-center gap-3 px-3.5 text-left outline-none",
              "before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:opacity-0 data-[state=checked]:before:opacity-100",
              "hover:bg-accent/50 focus-visible:bg-accent data-[state=checked]:bg-accent disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent",
              r.bar,
            )}
          >
            <AccessMeter role={r.value} className={value === r.value ? r.text : "text-quiet"} />
            <span className="text-[13px] font-medium text-muted-foreground group-data-[state=checked]/role:font-semibold group-data-[state=checked]/role:text-foreground">
              {r.label}
            </span>
            <span className="ml-auto truncate text-xs text-quiet group-data-[state=checked]/role:text-muted-foreground">{r.can}</span>
          </RadioGroupPrimitive.Item>
        )
      })}
    </RadioGroupPrimitive.Root>
  )
}
