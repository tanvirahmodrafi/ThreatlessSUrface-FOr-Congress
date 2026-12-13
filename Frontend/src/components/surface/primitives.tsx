// Small layout and status building blocks shared by every page, built on the
// shadcn Card, Badge and Alert primitives.

import * as React from "react"
import { Link } from "react-router"
import { ArrowRightIcon, ChevronLeftIcon, ChevronRightIcon, CircleCheckIcon, CircleDashedIcon, CirclePauseIcon, CircleSlashIcon, CircleXIcon, LoaderCircleIcon, RadarIcon, SearchIcon, SparklesIcon, type LucideIcon } from "lucide-react"
import { HintButton } from "@/components/surface/hint-button"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Card } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import type { Engine, EvidenceState, Priority, ProfileStatus, Scope, ScanStatus, Severity, WorkflowState } from "@/lib/types"

export function Eyebrow({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("eyebrow text-quiet", className)} {...props} />
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string
  title: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0 max-w-3xl">
        {eyebrow && <Eyebrow className="mb-2 text-primary-fg">{eyebrow}</Eyebrow>}
        <h1 className="text-2xl font-semibold tracking-tight text-foreground [overflow-wrap:anywhere] md:text-3xl">{title}</h1>
        {description && <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

const DOT_TONES = {
  positive: "bg-positive",
  negative: "bg-negative",
  warning: "bg-warning",
  info: "bg-info",
  quiet: "bg-quiet",
}

/** A status as a coloured dot and a word. */
export function StatusDot({ tone, children }: { tone: keyof typeof DOT_TONES; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", DOT_TONES[tone])} />
      {children}
    </span>
  )
}

/** A Card with no default padding, so tables can run edge to edge. */
export function Panel({ className, ...props }: React.ComponentProps<typeof Card>) {
  return <Card className={cn("gap-0 py-0 ring-border", className)} {...props} />
}

export function PanelHeader({
  title,
  description,
  action,
}: {
  title: string
  description?: string
  action?: React.ReactNode
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b px-5 py-4">
      <div className="min-w-0">
        <div className="text-sm font-semibold text-foreground">{title}</div>
        {description && <div className="mt-0.5 text-xs text-muted-foreground">{description}</div>}
      </div>
      {action}
    </div>
  )
}

export function StatsStrip({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <div className="mb-5 grid grid-cols-2 overflow-hidden rounded-xl border bg-card md:grid-cols-4">
      {items.map(([label, value], i) => (
        <div
          key={label}
          className={cn(
            "flex flex-col gap-1 px-5 py-4",
            i % 2 === 1 && "border-l",
            i >= 2 && "border-t md:border-t-0",
            i === 2 && "md:border-l",
          )}
        >
          <span className="text-xs text-muted-foreground">{label}</span>
          <strong className="text-2xl font-semibold tabular-nums text-foreground">{value}</strong>
        </div>
      ))}
    </div>
  )
}

const NOTICE_TONES = {
  neutral: "border-border bg-surface-2 text-muted-foreground",
  positive: "border-positive/25 bg-positive/8 text-foreground",
  warning: "border-warning/30 bg-warning/8 text-foreground",
}

export function Notice({
  tone = "neutral",
  icon: Icon,
  className,
  children,
}: {
  tone?: keyof typeof NOTICE_TONES
  icon?: LucideIcon
  className?: string
  children: React.ReactNode
}) {
  return (
    <Alert className={cn("px-4 py-3", NOTICE_TONES[tone], className)}>
      {Icon && <Icon className={tone === "neutral" ? "text-primary" : tone === "warning" ? "text-warning" : "text-positive"} />}
      <AlertDescription className="text-xs leading-relaxed text-inherit">{children}</AlertDescription>
    </Alert>
  )
}

export function KeyValue({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-dashed py-2.5 last:border-b-0">
      <span className="shrink-0 text-xs text-muted-foreground">{label}</span>
      <span className={cn("text-right text-xs text-foreground [overflow-wrap:anywhere]", mono && "font-mono")}>{value}</span>
    </div>
  )
}

export function EmptyState({
  title,
  description,
  icon: Icon = SearchIcon,
}: {
  title: string
  description: string
  icon?: LucideIcon
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <Icon className="size-7 text-quiet" />
      <strong className="text-sm text-foreground">{title}</strong>
      <p className="max-w-xs text-xs text-muted-foreground">{description}</p>
    </div>
  )
}

// ---- Status pills -------------------------------------------------------------

export type Tone = "negative" | "warning" | "info" | "positive" | "neutral"

const TONE_CLASSES: Record<Tone, string> = {
  negative: "border-negative/20 bg-negative/10 text-negative",
  warning: "border-warning/20 bg-warning/10 text-warning",
  info: "border-info/20 bg-info/10 text-info",
  positive: "border-positive/20 bg-positive/10 text-positive",
  neutral: "border-border bg-surface-3 text-muted-foreground",
}

export function Pill({ tone = "neutral", className, ...props }: React.ComponentProps<typeof Badge> & { tone?: Tone }) {
  return (
    <Badge
      variant="outline"
      className={cn("h-5 rounded-md px-1.5 text-[10px] font-semibold", TONE_CLASSES[tone], className)}
      {...props}
    />
  )
}

const SEVERITY: Record<Severity | Priority, { level: number; color: string }> = {
  Critical: { level: 4, color: "bg-negative" },
  High: { level: 3, color: "bg-warning" },
  Medium: { level: 2, color: "bg-info" },
  Low: { level: 1, color: "bg-quiet" },
}

/** Severity as a signal: the more bars, the worse. The count says it without the colour. */
function SeverityBars({ value }: { value: Severity | Priority }) {
  const { level, color } = SEVERITY[value]
  return (
    <span aria-hidden className="flex h-3 shrink-0 items-end gap-0.5">
      {[1, 2, 3, 4].map((bar) => (
        <span key={bar} className={cn("w-[3px]", bar <= level ? color : "bg-foreground/15")} style={{ height: `${bar * 25}%` }} />
      ))}
    </span>
  )
}

export function SeverityLabel({ value }: { value: Severity | Priority }) {
  return (
    <span className="inline-flex items-center gap-2 text-xs whitespace-nowrap">
      <SeverityBars value={value} />
      <span className={SEVERITY[value].level >= 3 ? "font-semibold text-foreground" : "text-muted-foreground"}>{value}</span>
    </span>
  )
}

export function ScopePill({ value }: { value: Scope }) {
  return <Pill tone={value === "In scope" ? "positive" : value === "Review" ? "warning" : "negative"}>{value}</Pill>
}

export function ReachPill({ reachable, long }: { reachable: boolean; long?: boolean }) {
  return (
    <Pill tone={reachable ? "positive" : "neutral"}>
      {reachable ? (long ? "HTTP reachable" : "HTTP online") : long ? "No HTTP response" : "No HTTP"}
    </Pill>
  )
}

export function EvidencePill({ value }: { value: EvidenceState }) {
  return <Pill tone={value === "Validated" || value === "Observed" ? "positive" : "neutral"}>{value}</Pill>
}

export function ConfidencePill({ value }: { value: string }) {
  const v = value.toLowerCase()
  const tone: Tone = v === "certain" || v === "confirmed" ? "positive" : v === "firm" ? "info" : v === "tentative" ? "warning" : "neutral"
  return <Pill tone={tone}>{value}</Pill>
}

export function WorkflowPill({ value }: { value: WorkflowState }) {
  return <Pill tone={value === "Resolved" ? "positive" : "neutral"}>{value}</Pill>
}

const SCAN_STATUS: Record<ScanStatus, { icon: LucideIcon; color: string; label?: string; strong?: boolean }> = {
  Completed: { icon: CircleCheckIcon, color: "text-positive" },
  Running: { icon: LoaderCircleIcon, color: "text-info motion-safe:animate-spin", strong: true },
  Queued: { icon: CircleDashedIcon, color: "text-quiet" },
  "Awaiting scope review": { icon: CirclePauseIcon, color: "text-warning", label: "Awaiting review", strong: true },
  Failed: { icon: CircleXIcon, color: "text-negative", strong: true },
  Cancelled: { icon: CircleSlashIcon, color: "text-quiet" },
}

/** How a scan stands: its own icon per state, so colour is never the only sign. Finished business is quieter than open business. */
export function ScanStatusLabel({ value }: { value: ScanStatus }) {
  const { icon: Icon, color, label, strong } = SCAN_STATUS[value]
  return (
    <span className="inline-flex items-center gap-2 text-xs whitespace-nowrap" title={value}>
      <Icon aria-hidden className={cn("size-4 shrink-0", color)} />
      <span className={strong ? "font-semibold text-foreground" : "text-muted-foreground"}>{label ?? value}</span>
    </span>
  )
}

export function ProfileStatusPill({ value }: { value: ProfileStatus }) {
  const tone: Tone = value === "Verified" ? "positive" : value === "Inconclusive" ? "warning" : "negative"
  return <Pill tone={tone}>{value}</Pill>
}

export function EngineLabel({ engine }: { engine: Engine }) {
  const Icon = engine === "Continuum" ? SparklesIcon : RadarIcon
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      <Icon className="size-3.5 text-primary" />
      {engine}
    </span>
  )
}

/** Small "go there" link for panel headers and setting rows. */
export function PanelLink({ to, hint, children }: { to: string; hint: string; children: React.ReactNode }) {
  return (
    <HintButton hint={hint} asChild variant="ghost" size="sm" className="shrink-0 text-xs text-primary-fg hover:text-primary-fg">
      <Link to={to}>
        {children} <ArrowRightIcon />
      </Link>
    </HintButton>
  )
}

/** Square tinted icon used on cards and dialogs. */
export function IconTile({ icon: Icon, className }: { icon: LucideIcon; className?: string }) {
  return (
    <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary", className)}>
      <Icon className="size-[18px]" />
    </span>
  )
}

/** Page numbers to offer: first, last and the ones around the current page; null marks a gap. */
function pageNumbers(page: number, totalPages: number): (number | null)[] {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i)
  // Near either end the window widens, so the bar keeps the same length on every page.
  const start = Math.min(Math.max(page - 1, 1), totalPages - 6)
  const from = page <= 3 ? 1 : page >= totalPages - 4 ? totalPages - 5 : start
  const to = page <= 3 ? 4 : page >= totalPages - 4 ? totalPages - 2 : page + 1
  const middle = Array.from({ length: to - from + 1 }, (_, i) => from + i)
  return [0, ...(from > 1 ? [null] : []), ...middle, ...(to < totalPages - 2 ? [null] : []), totalPages - 1]
}

export function PaginationBar({
  page,
  totalPages,
  onPage,
  showing,
  total,
  sizePicker,
}: {
  page: number
  totalPages: number
  onPage: (p: number) => void
  /** Optional rows-per-page control, shown next to the range. */
  sizePicker?: React.ReactNode
  /** Rows on this page. */
  showing: number
  total: number
}) {
  if (totalPages <= 1 && !sizePicker) return null
  const last = page >= totalPages - 1
  // Only the last page can be short, so it is counted back from the end.
  const first = last ? total - showing + 1 : page * showing + 1
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-2 border-t px-5 py-2.5">
      <div className="flex items-center gap-4">
        {sizePicker}
        <span className="text-xs text-quiet tabular-nums">
          {first.toLocaleString("en-US")}-{(first + showing - 1).toLocaleString("en-US")} of {total.toLocaleString("en-US")}
        </span>
      </div>
      <div className={cn("flex items-center gap-0.5", totalPages <= 1 && "hidden")}>
        <HintButton hint="Previous page" variant="ghost" size="icon-sm" aria-label="Previous page" disabled={page === 0} onClick={() => onPage(page - 1)}>
          <ChevronLeftIcon />
        </HintButton>
        {pageNumbers(page, totalPages).map((p, i) =>
          p === null ? (
            <span key={`gap-${i}`} aria-hidden className="w-7 text-center text-xs text-quiet">
              ...
            </span>
          ) : (
            <HintButton hint={`Go to page ${p + 1}`}
              key={p}
              variant="ghost"
              size="sm"
              aria-label={`Page ${p + 1}`}
              aria-current={p === page ? "page" : undefined}
              className={cn(
                "min-w-7 px-1.5 text-xs tabular-nums",
                p === page ? "bg-primary/12 text-primary-fg hover:bg-primary/12 hover:text-primary-fg" : "text-muted-foreground",
              )}
              onClick={() => onPage(p)}
            >
              {p + 1}
            </HintButton>
          ),
        )}
        <HintButton hint="Next page" variant="ghost" size="icon-sm" aria-label="Next page" disabled={last} onClick={() => onPage(page + 1)}>
          <ChevronRightIcon />
        </HintButton>
      </div>
    </nav>
  )
}
