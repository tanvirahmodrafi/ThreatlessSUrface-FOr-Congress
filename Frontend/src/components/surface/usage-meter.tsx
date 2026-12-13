import { cn } from "@/lib/utils"

const TICKS = 32

/** How much of a limit is used, as a row of ticks. Amber from 80%, red once nothing is left. */
export function UsageMeter({ used, limit, label }: { used: number; limit: number; label: string }) {
  const share = limit > 0 ? Math.min(used / limit, 1) : 1
  // Any use at all shows, and the last tick fills only when the limit is reached.
  const filled = share >= 1 ? TICKS : Math.min(TICKS - 1, Math.ceil(share * TICKS))
  const color = share >= 1 ? "bg-negative" : share >= 0.8 ? "bg-warning" : "bg-primary"
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.max(limit, used)}
      aria-valuenow={used}
      aria-valuetext={`${used} of ${limit}`}
      className="flex h-3.5 gap-[3px]"
    >
      {Array.from({ length: TICKS }, (_, i) => (
        <span
          key={i}
          className={cn("flex-1 transition-colors duration-200 motion-reduce:transition-none", i < filled ? color : "bg-foreground/10")}
        />
      ))}
    </div>
  )
}
