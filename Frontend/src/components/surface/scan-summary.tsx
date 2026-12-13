// The card above the assessment lists: how much serious trouble the scans found, where it sits, and how the scans went.

import type * as React from "react"
import { Hint } from "@/components/surface/hint-button"
import { ScanPulse } from "@/components/scans/scan-pulse"
import { Panel } from "@/components/surface/primitives"
import type { Finding, Scan } from "@/lib/types"
import { cn } from "@/lib/utils"

const n = (value: number) => value.toLocaleString("en-US")

/** Blocks in a full row. */
const ROWS = 14

export interface StatusShare {
  label: string
  count: number
  /** CSS colour. */
  color: string
}

/** The number that leads a card, and what it counts. */
export function Lead({ value, label, sub }: { value: number; label: string; sub: string }) {
  return (
    <div className="flex flex-col justify-center">
      <span className="text-5xl leading-none font-semibold tracking-tight text-foreground">{n(value)}</span>
      <span className="mt-3 text-sm font-semibold text-foreground">{label}</span>
      <span className="mt-1 text-sm text-muted-foreground">{sub}</span>
    </div>
  )
}

export function FindingsLead({ severe, total }: { severe: number; total: number }) {
  return <Lead value={severe} label="Critical and high findings" sub={`${n(total)} ${total === 1 ? "finding" : "findings"} in total`} />
}

/** A row of blocks, `filled` of them lit. */
function Blocks({ filled, color }: { filled: number; color: string }) {
  return (
    <div aria-hidden className="flex h-3 gap-0.5">
      {Array.from({ length: ROWS }, (_, i) => (
        <span key={i} className={cn("flex-1", i < filled ? color : "bg-foreground/[0.06]")} />
      ))}
    </div>
  )
}

/** The slim row of facts along the bottom of a card. Set the columns with `className`. */
export function FactStrip({ facts, className }: { facts: [label: string, value: React.ReactNode][]; className: string }) {
  return (
    <dl className={cn("grid gap-px border-t bg-border", className)}>
      {facts.map(([label, value]) => (
        <div key={label} className="flex items-center justify-between gap-2 bg-card px-6 py-3 text-[13px]">
          <dt className="truncate text-muted-foreground">{label}</dt>
          <dd className="truncate font-semibold text-foreground tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** One row of blocks per severity, most serious first. */
export function SeverityRows({ findings }: { findings: Finding[] }) {
  const rows = (["Critical", "High", "Medium", "Low"] as const).map((label) => ({ label, count: findings.filter((f) => f.severity === label).length }))
  // How many one block stands for, so the longest row always fits.
  const unit = Math.max(1, Math.ceil(Math.max(...rows.map((r) => r.count)) / ROWS))
  return (
    <ul className="flex min-w-0 flex-col justify-center gap-3">
      {rows.map(({ label, count }) => (
        <li key={label} className="grid grid-cols-[3.5rem_minmax(0,1fr)_2rem] items-center gap-3 text-[13px]">
          <span className="text-muted-foreground">{label}</span>
          <Blocks filled={Math.ceil(count / unit)} color={label === "Critical" || label === "High" ? "bg-negative" : "bg-foreground/45"} />
          <span className="text-right font-semibold text-foreground tabular-nums">{n(count)}</span>
        </li>
      ))}
    </ul>
  )
}

/** The row of counts along the bottom of a card; pressing one narrows the table below to it. */
export function FilterStrip({ items }: { items: (StatusShare & { pressed: boolean; onPress: () => void })[] }) {
  return (
    <div className="grid grid-cols-2 gap-px border-t bg-border lg:grid-cols-4">
      {items.map((s) => (
        <Hint key={s.label} text={s.pressed ? "Show all again" : "Show only these"}>
          <button
            type="button"
            aria-pressed={s.pressed}
            onClick={s.onPress}
            className={cn(
              "flex items-center gap-2.5 bg-card px-6 py-3 text-left text-[13px] outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              s.pressed && "bg-[color-mix(in_oklab,var(--primary)_12%,var(--card))] hover:bg-[color-mix(in_oklab,var(--primary)_12%,var(--card))]",
            )}
          >
            <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ background: s.count > 0 ? s.color : "var(--quiet)" }} />
            <span className="truncate text-muted-foreground">{s.label}</span>
            <span className="ml-auto font-semibold text-foreground tabular-nums">{n(s.count)}</span>
          </button>
        </Hint>
      ))}
    </div>
  )
}

export function ScanSummary({
  severe,
  total,
  scans,
  onScan,
  statuses,
  status,
  onStatus,
}: {
  /** Critical and high findings, over every domain. */
  severe: number
  total: number
  /** Latest first. */
  scans: Scan[]
  onScan: (scan: Scan) => void
  statuses: StatusShare[]
  /** The status the list is filtered to, if any. */
  status: string
  onStatus: (label: string) => void
}) {
  return (
    <Panel className="mb-6">
      <div className="grid gap-x-10 gap-y-6 p-6 lg:grid-cols-[14rem_minmax(0,1fr)]">
        <FindingsLead severe={severe} total={total} />
        {scans.length > 0 ? (
          <ScanPulse scans={scans} onPick={onScan} />
        ) : (
          <p className="flex min-h-28 items-center text-sm text-muted-foreground">Findings show up here after your first scan.</p>
        )}
      </div>
      <FilterStrip items={statuses.map((s) => ({ ...s, pressed: status === s.label, onPress: () => onStatus(s.label) }))} />
    </Panel>
  )
}
