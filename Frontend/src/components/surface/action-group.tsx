// Closely related buttons in one frame, under one shared word: "New scan: Guided | Autopilot".

import type { LucideIcon } from "lucide-react"
import { HintButton } from "@/components/surface/hint-button"

export interface GroupAction {
  label: string
  icon: LucideIcon
  /** Shown on hover. While disabled, say how to enable it. */
  hint: string
  onClick: () => void
  disabled?: boolean
  /** The one most people want. */
  main?: boolean
}

export function ActionGroup({ label, actions }: { label: string; actions: GroupAction[] }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1 rounded-xl border bg-card p-1">
      <span aria-hidden className="pr-2 pl-3 text-[13px] text-muted-foreground">
        {label}
      </span>
      {actions.map(({ label: text, icon: Icon, hint, onClick, disabled, main }) => (
        <HintButton key={text} hint={hint} disabled={disabled} variant={main ? "default" : "secondary"} className="px-4 font-semibold" onClick={onClick}>
          <Icon /> {text}
        </HintButton>
      ))}
    </div>
  )
}
