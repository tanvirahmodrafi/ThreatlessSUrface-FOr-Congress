// Small layout and status building blocks shared by every page, built on the
// shadcn Card, Badge and Alert primitives.

import * as React from "react"
import { RadarIcon, SearchIcon, SparklesIcon, type LucideIcon } from "lucide-react"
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
        {eyebrow && <Eyebrow className="mb-2 text-positive">{eyebrow}</Eyebrow>}
        <h1 className="text-2xl font-semibold tracking-tight text-foreground [overflow-wrap:anywhere] md:text-3xl">{title}</h1>
        {description && <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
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
  positive: "border-brand/25 bg-brand/8 text-foreground",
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
      {Icon && <Icon className={tone === "warning" ? "text-warning" : "text-positive"} />}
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
  positive: "border-brand/20 bg-brand/10 text-positive",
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

const SEVERITY_TONE: Record<Severity | Priority, Tone> = {
  Critical: "negative",
  High: "warning",
  Medium: "info",
  Low: "positive",
}

export function SeverityPill({ value }: { value: Severity | Priority }) {
  return <Pill tone={SEVERITY_TONE[value]}>{value}</Pill>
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

export function ScanStatusPill({ value }: { value: ScanStatus }) {
  const tone: Tone =
    value === "Completed" ? "positive" : value === "Failed" || value === "Cancelled" ? "negative" : value === "Queued" ? "neutral" : "warning"
  return <Pill tone={tone}>{value}</Pill>
}

export function ProfileStatusPill({ value }: { value: ProfileStatus }) {
  const tone: Tone = value === "Verified" ? "positive" : value === "Inconclusive" ? "warning" : "negative"
  return <Pill tone={tone}>{value}</Pill>
}

export function EngineLabel({ engine }: { engine: Engine }) {
  const Icon = engine === "Continuum" ? SparklesIcon : RadarIcon
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      <Icon className="size-3.5 text-positive" />
      {engine}
    </span>
  )
}

/** Square tinted icon used on cards and dialogs. */
export function IconTile({ icon: Icon, className }: { icon: LucideIcon; className?: string }) {
  return (
    <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand/12 text-positive", className)}>
      <Icon className="size-[18px]" />
    </span>
  )
}

export function PaginationBar({
  page,
  totalPages,
  onPage,
  showing,
  total,
}: {
  page: number
  totalPages: number
  onPage: (p: number) => void
  showing: number
  total: number
}) {
  if (totalPages <= 1) return null
  return (
    <div className="flex items-center justify-between border-t px-5 py-2">
      <span className="text-[11px] text-quiet">
        Showing {showing} of {total}
      </span>
      <div className="flex items-center gap-1">
        <button
          className="rounded px-2 py-1 text-[11px] text-muted-foreground hover:bg-surface-2 disabled:opacity-40"
          disabled={page === 0}
          onClick={() => onPage(page - 1)}
        >
          Prev
        </button>
        <span className="px-2 text-[11px] text-quiet tabular-nums">
          {page + 1} / {totalPages}
        </span>
        <button
          className="rounded px-2 py-1 text-[11px] text-muted-foreground hover:bg-surface-2 disabled:opacity-40"
          disabled={page >= totalPages - 1}
          onClick={() => onPage(page + 1)}
        >
          Next
        </button>
      </div>
    </div>
  )
}

function Bar({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded bg-muted", className)} />
}

export function PageSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <Bar className="h-7 w-48" />
        <div className="flex gap-2">
          <Bar className="h-9 w-28" />
          <Bar className="h-9 w-32" />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Card key={i} className="p-5">
            <Bar className="mb-2 h-3 w-24" />
            <Bar className="h-8 w-16" />
          </Card>
        ))}
      </div>
      <Card className="divide-y">
        <div className="px-5 py-3">
          <Bar className="h-4 w-32" />
        </div>
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-4 px-5 py-3">
            <Bar className="h-4 w-32" />
            <Bar className="h-4 w-48" />
            <Bar className="h-4 w-20" />
            <Bar className="ml-auto h-4 w-16" />
          </div>
        ))}
      </Card>
    </div>
  )
}
