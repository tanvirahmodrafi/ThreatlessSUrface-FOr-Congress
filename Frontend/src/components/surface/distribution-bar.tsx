export interface DistSegment {
  label: string
  count: number
  /** CSS color, e.g. a brand token var(--negative). */
  color: string
}

/**
 * A premium stacked distribution bar with an always-present legend, so color is
 * never the only signal (per the dataviz rules). Zero-count segments drop out of
 * the bar but stay in the legend for context. Segment colors are brand severity
 * tokens, matching the Overview dashboard.
 */
export function DistributionBar({
  title,
  segments,
  totalLabel = "total",
}: {
  title?: string
  segments: DistSegment[]
  totalLabel?: string
}) {
  const sum = segments.reduce((s, seg) => s + seg.count, 0)
  const denom = sum || 1
  return (
    <div className="mb-5 rounded-xl border bg-card p-5">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        {title ? <span className="text-xs font-semibold text-muted-foreground">{title}</span> : <span />}
        <span className="text-xs text-quiet tabular-nums">
          {sum.toLocaleString("en-US")} {totalLabel}
        </span>
      </div>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-surface-3" role="img" aria-label={title}>
        {segments.map((seg) =>
          seg.count > 0 ? (
            <span
              key={seg.label}
              className="h-full"
              style={{ width: `${(seg.count / denom) * 100}%`, background: seg.color }}
              title={`${seg.label}: ${seg.count}`}
            />
          ) : null,
        )}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
        {segments.map((seg) => (
          <div key={seg.label} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px]" style={{ background: seg.color }} />
            <span className="text-xs text-muted-foreground">{seg.label}</span>
            <span className="text-xs font-semibold tabular-nums text-foreground">{seg.count.toLocaleString("en-US")}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
