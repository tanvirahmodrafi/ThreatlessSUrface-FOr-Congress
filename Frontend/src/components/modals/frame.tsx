// Shared dialog furniture: the frame every modal renders into, form fields,
// the scan progress readout and the radio choice cards.

import * as React from "react"
import { CheckIcon, CircleCheckIcon, ClockIcon, Loader2Icon, type LucideIcon } from "lucide-react"
import { DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { phaseSteps } from "@/lib/seed"
import { cn } from "@/lib/utils"

export function Frame({
  title,
  subtitle,
  children,
  footer,
}: {
  title: React.ReactNode
  subtitle: React.ReactNode
  children: React.ReactNode
  footer?: React.ReactNode
}) {
  return (
    <>
      <div className="border-b px-6 pt-6 pr-12 pb-5">
        <DialogTitle className="text-xl font-semibold tracking-tight">{title}</DialogTitle>
        <DialogDescription className="mt-1.5 text-xs [overflow-wrap:anywhere]">{subtitle}</DialogDescription>
      </div>
      <div className="max-h-[65vh] overflow-y-auto px-6 py-5">{children}</div>
      {footer && <div className="flex flex-wrap justify-end gap-2 border-t bg-surface-2 px-6 py-4">{footer}</div>}
    </>
  )
}

export function Field({
  label,
  hint,
  htmlFor,
  className,
  children,
}: {
  label: React.ReactNode
  hint?: React.ReactNode
  htmlFor?: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <Label htmlFor={htmlFor} className="text-xs">
        {label}
      </Label>
      {children}
      {hint && <div className="text-[11px] leading-relaxed text-quiet">{hint}</div>}
    </div>
  )
}

export function ProgressHead({ label, percent }: { label: string; percent: number }) {
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <span className="text-sm font-semibold text-foreground">{label}</span>
        <span className="text-sm text-positive tabular-nums">{percent}%</span>
      </div>
      <Progress value={percent} className="h-1.5" aria-label="Scan progress" />
    </>
  )
}

export function PhaseList({
  phases,
  index,
  steps,
}: {
  phases: string[]
  index: number
  /** Live runs: completed/total workflow steps, split evenly across the phases. */
  steps?: { done: number; total: number }
}) {
  return (
    <ol className="mt-6 flex flex-col gap-1">
      {phases.map((p, i) => {
        const done = i < index
        const active = i === index
        let status = done ? "Done" : active ? "Processing..." : "Queued"
        if (steps) {
          const [start, end] = phaseSteps(i, phases.length, steps.total)
          const size = end - start
          const finished = Math.min(size, Math.max(0, steps.done - start))
          status = done
            ? `${size} of ${size} steps done`
            : active
              ? `${finished} of ${size} done · ${size - finished} left`
              : `${size} steps queued`
        }
        const Icon = done ? CircleCheckIcon : active ? Loader2Icon : ClockIcon
        return (
          <li
            key={p}
            className={cn(
              "flex items-center gap-3 rounded-md px-3 py-2 text-xs",
              active && "bg-brand/10 text-foreground",
              !done && !active && "text-quiet",
            )}
          >
            <Icon className={cn("size-4", done && "text-positive", active && "animate-spin text-positive")} />
            <span>{p}</span>
            <span className="ml-auto text-[11px] text-quiet tabular-nums">{status}</span>
          </li>
        )
      })}
    </ol>
  )
}

export function Stepper({ middle }: { middle: string }) {
  const circle = "flex size-6 items-center justify-center rounded-full border text-[10px]"
  return (
    <div className="mb-6 flex items-center gap-3 text-xs">
      <div className="flex items-center gap-2 text-foreground">
        <span className={cn(circle, "border-brand bg-brand text-brand-ink")}>
          <CheckIcon className="size-3" />
        </span>
        Target
      </div>
      <div className="h-px flex-1 bg-border" />
      <div className="flex items-center gap-2 font-semibold text-foreground">
        <span className={cn(circle, "border-brand text-positive")}>
          <Loader2Icon className="size-3 animate-spin" />
        </span>
        {middle}
      </div>
      <div className="h-px flex-1 bg-border" />
      <div className="flex items-center gap-2 text-quiet">
        <span className={circle}>3</span>
        Results
      </div>
    </div>
  )
}

export interface Choice<T extends string> {
  value: T
  title: string
  description: string
  icon: LucideIcon
}

/** A radio group drawn as selectable cards. */
export function ChoiceCards<T extends string>({
  value,
  onChange,
  choices,
  label,
  className,
}: {
  value: T
  onChange: (value: T) => void
  choices: Choice<T>[]
  label: string
  className?: string
}) {
  return (
    <RadioGroup value={value} onValueChange={(v) => onChange(v as T)} aria-label={label} className={cn("gap-3", className)}>
      {choices.map((c) => {
        const id = `choice-${label}-${c.value}`.replace(/\s+/g, "-")
        const selected = c.value === value
        return (
          <Label
            key={c.value}
            htmlFor={id}
            className={cn(
              "flex cursor-pointer flex-col items-start gap-2 rounded-lg border bg-surface-2 p-4 font-normal transition-colors hover:border-border-strong",
              selected && "border-brand bg-brand/8 ring-1 ring-brand",
            )}
          >
            <div className="flex w-full items-center gap-2">
              <c.icon className="size-4 text-positive" />
              <span className="text-sm font-semibold text-foreground">{c.title}</span>
              <RadioGroupItem id={id} value={c.value} className="ml-auto" />
            </div>
            <span className="text-xs leading-relaxed text-muted-foreground">{c.description}</span>
          </Label>
        )
      })}
    </RadioGroup>
  )
}
