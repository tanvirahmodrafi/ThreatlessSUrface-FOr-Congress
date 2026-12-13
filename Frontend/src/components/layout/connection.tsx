// What people see when the app cannot get its data.

import * as React from "react"
import { RotateCwIcon, WifiOffIcon } from "lucide-react"
import { DeadEnd } from "@/components/shared/dead-end"
import { HintButton } from "@/components/surface/hint-button"
import { isOffline, readableError } from "@/lib/api/errors"
import { cn } from "@/lib/utils"

interface Props {
  error: string
  onRetry: () => Promise<void>
}

function RetryButton({ onRetry, className, ...props }: { onRetry: Props["onRetry"]; className?: string; size?: "sm" }) {
  const [busy, setBusy] = React.useState(false)
  return (
    <HintButton
      hint="It also tries again by itself"
      disabled={busy}
      className={className}
      onClick={() => {
        setBusy(true)
        void onRetry().finally(() => setBusy(false))
      }}
      {...props}
    >
      <RotateCwIcon className={cn(busy && "animate-spin")} /> Try again
    </HintButton>
  )
}

/** Floats at the bottom, so the page under it stays as it was. */
export function ConnectionPill({ error, since, onRetry }: Props & { since: Date }) {
  return (
    <div className="pointer-events-none fixed inset-x-4 bottom-5 z-40 flex justify-center">
      <div
        role="status"
        className="pointer-events-auto flex items-center gap-3 rounded-full border bg-popover py-2 pr-2 pl-4 text-[13px] text-popover-foreground shadow-xl motion-safe:animate-in motion-safe:duration-300 motion-safe:fade-in motion-safe:slide-in-from-bottom-3"
      >
        <WifiOffIcon className="size-4 shrink-0 text-warning" />
        <span className="font-semibold">{isOffline(error) ? "Connection lost" : "Could not update"}</span>
        <span className="hidden text-muted-foreground tabular-nums sm:inline">
          Showing data from {since.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
        </span>
        <RetryButton onRetry={onRetry} size="sm" className="rounded-full px-3" />
      </div>
    </div>
  )
}

/** In place of the page, when nothing was ever loaded. */
export function NoConnection({ error, onRetry }: Props) {
  const offline = isOffline(error)
  return (
    <DeadEnd mark={offline ? "Offline" : "Error"} title={offline ? "Can't reach the server" : "Could not load your data"} tone="text-(--vivid-red)" detail={offline ? undefined : readableError(error)}>
      <RetryButton onRetry={onRetry} className="h-11 px-5" />
    </DeadEnd>
  )
}
