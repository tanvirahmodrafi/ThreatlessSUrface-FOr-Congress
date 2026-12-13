// What the two "start a scan" windows share: the dark launch panel, the two large choices
// and the one-line messages.

import * as React from "react"
import { CheckIcon, type LucideIcon } from "lucide-react"
import { RadioGroup } from "radix-ui"
import { cn } from "@/lib/utils"

export interface Pick<T extends string> {
  value: T
  title: string
  description: string
  icon: LucideIcon
}

function PickCard<T extends string>({ pick, selected }: { pick: Pick<T>; selected: boolean }) {
  return (
    <RadioGroup.Item
      value={pick.value}
      className={cn(
        "flex cursor-pointer flex-col rounded-xl border p-4 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
        selected ? "border-primary bg-primary/12 ring-1 ring-primary" : "bg-surface-2 hover:border-border-strong",
      )}
    >
      <span className="flex w-full items-center gap-3">
        <span
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-lg transition-colors",
            selected ? "bg-primary text-primary-foreground" : "bg-foreground/[0.07] text-muted-foreground",
          )}
        >
          <pick.icon className="size-5" />
        </span>
        <span className="text-base font-semibold text-foreground">{pick.title}</span>
        <span
          aria-hidden
          className={cn(
            "ml-auto flex size-4.5 items-center justify-center rounded-full border transition-colors",
            selected ? "border-primary bg-primary text-primary-foreground" : "border-border-strong",
          )}
        >
          {selected && <CheckIcon className="size-3" strokeWidth={3} />}
        </span>
      </span>
      <span className="mt-3 text-xs leading-[1.1rem] text-muted-foreground">{pick.description}</span>
    </RadioGroup.Item>
  )
}

/** Two large choices, side by side. */
export function PickCards<T extends string>({ value, onChange, label, picks }: { value: T; onChange: (value: T) => void; label: string; picks: Pick<T>[] }) {
  return (
    <RadioGroup.Root value={value} onValueChange={(v) => onChange(v as T)} aria-label={label} className="grid gap-3 sm:grid-cols-2">
      {picks.map((p) => (
        <PickCard key={p.value} pick={p} selected={p.value === value} />
      ))}
    </RadioGroup.Root>
  )
}

export interface LaunchStep {
  label: string
  /** The one that depends on the user. */
  yours?: boolean
}

/** A guided scan, the same in the window that starts it and the one where hosts are chosen. */
export const GUIDED_STEPS: LaunchStep[] = [
  { label: "Subdomain enumeration" },
  { label: "DNS and HTTP probing" },
  { label: "You choose the hosts", yours: true },
  { label: "Service mapping and crawling" },
  { label: "Exposure assessment" },
]

/** What is about to happen. Dark in both themes, so it stands apart from the form. */
export function LaunchPanel({
  target,
  label = "Target",
  placeholder,
  steps,
  at = 0,
  children,
}: {
  target?: string
  label?: string
  placeholder?: string
  steps: LaunchStep[]
  /** The step it stands at; those before it are done. */
  at?: number
  children: React.ReactNode
}) {
  return (
    <div className="dark hidden flex-col border-r bg-card text-foreground md:flex">
      <div className="px-6 pt-6 pb-5">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className={cn("mt-1.5 line-clamp-2 min-h-14 font-mono text-xl leading-7 font-semibold tracking-tight [overflow-wrap:anywhere]", target ? "text-foreground" : "text-foreground/25")}>
          {/* Breaks a long host at a dot, not inside a word. */}
          {(target ?? placeholder ?? "").split(/(?<=\.)/).map((part, i) => (
            <React.Fragment key={i}>
              {i > 0 && <wbr />}
              {part}
            </React.Fragment>
          ))}
        </p>
      </div>
      {children}
      <ol key={steps.map((s) => s.label).join()} className="flex flex-1 flex-col justify-center gap-4 p-6">
        {steps.map((step, i) => (
          <li
            key={step.label}
            style={{ animationDelay: `${i * 60}ms` }}
            className="flex items-baseline gap-3.5 text-[13px] motion-safe:animate-in motion-safe:duration-400 motion-safe:ease-out motion-safe:fill-mode-both motion-safe:fade-in motion-safe:slide-in-from-left-2"
          >
            <span className={cn("w-4 font-mono text-xs tabular-nums transition-colors", target || step.yours ? "text-primary" : "text-foreground/35")}>
              {i < at ? <CheckIcon aria-label="Done" className="size-3.5 translate-y-0.5" strokeWidth={3} /> : `0${i + 1}`}
            </span>
            <span className={cn("min-w-0 truncate", step.yours ? "font-semibold text-primary" : i < at ? "text-muted-foreground" : "text-foreground")}>{step.label}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

/** One line beside a label. */
export function Message({ id, icon: Icon, tone, alert, children }: { id?: string; icon: LucideIcon; tone: string; alert?: boolean; children: string }) {
  return (
    <p
      id={id}
      role={alert ? "alert" : undefined}
      className={cn(
        "flex min-w-0 items-center gap-1.5 text-xs motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in",
        alert ? "text-negative" : "text-muted-foreground",
      )}
    >
      <Icon className={cn("size-3.5 shrink-0", tone)} />
      <span className="truncate">{children}</span>
    </p>
  )
}
