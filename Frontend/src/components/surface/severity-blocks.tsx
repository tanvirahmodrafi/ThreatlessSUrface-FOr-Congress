// One block per finding, worst first, then the total in brackets. Hover a colour for its count.

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn, formatNumber } from "@/lib/utils"

const COLORS = {
  critical: "bg-negative",
  high: "bg-warning",
  medium: "bg-info",
  low: "bg-foreground/35",
  info: "bg-foreground/15",
}

export type BlockSeverity = keyof typeof COLORS

/** Blocks shown at most. Past this, one block stands for several. */
const MAX_BLOCKS = 24

function Row({ count, unit, color }: { count: number; unit: number; color: string }) {
  return Array.from({ length: Math.ceil(count / unit) }, (_, i) => (
    // The gaps are padding, so the pointer never falls between two blocks.
    <span key={i} aria-hidden className="pr-0.5">
      <span className={cn("block h-3.5 w-1", color)} />
    </span>
  ))
}

export function SeverityBlocks({
  counts,
  total,
  noun,
}: {
  counts: Partial<Record<BlockSeverity, number>>
  total: number
  noun: [one: string, many: string]
}) {
  if (!total) return <span className="text-quiet">-</span>
  const unit = Math.ceil(total / MAX_BLOCKS)
  return (
    <span className="flex items-center">
      {(Object.keys(COLORS) as BlockSeverity[]).map((severity) => {
        const count = counts[severity]
        if (!count) return null
        const hint = `${formatNumber(count)} ${severity} ${count === 1 ? noun[0] : noun[1]}`
        return (
          <Tooltip key={severity}>
            <TooltipTrigger asChild>
              <span className="flex py-1.5">
                <Row count={count} unit={unit} color={COLORS[severity]} />
                <span className="sr-only">{hint}</span>
              </span>
            </TooltipTrigger>
            <TooltipContent>{hint}</TooltipContent>
          </Tooltip>
        )
      })}
      <span className="ml-1.5 text-muted-foreground tabular-nums">({formatNumber(total)})</span>
    </span>
  )
}
