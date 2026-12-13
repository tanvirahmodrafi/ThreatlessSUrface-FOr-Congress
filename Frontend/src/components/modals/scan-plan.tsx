// A running scan as a plan: one bar segment and one numbered row per step, joined by a rail that
// fills as the scan moves on, and what the engine is doing right now at the end.
// Adapted from Kokonut UI's AI Plan (MIT, kokonutui.com).

import { XIcon } from "lucide-react"
import { MotionConfig, motion } from "motion/react"
import { useRunLogs } from "@/lib/live/use-run-logs"
import { phaseSteps } from "@/lib/seed"
import { cn } from "@/lib/utils"
import { ScanActivity, Shimmer } from "./scan-activity"

const EASE_OUT = [0.23, 1, 0.32, 1] as const

/** Running moves, waiting and paused hold still, failed stops at the current step, done ticks them all. */
export type PlanState = "running" | "waiting" | "paused" | "failed" | "done"

type StepState = "done" | "current" | "failed" | "queued"

/** The number, a ring that turns while the step runs, then a tick that draws itself on a softly lit circle. */
function Node({ number, state, moving }: { number: number; state: StepState; moving: boolean }) {
  const ended = state === "done" || state === "failed"
  const shell = "absolute inset-0 flex items-center justify-center rounded-full transition-opacity duration-300"
  return (
    <span aria-hidden className="relative z-10 size-6 shrink-0">
      <span
        className={cn(
          shell,
          "border bg-card text-[11px] font-medium tabular-nums",
          state === "current" ? "border-primary/30 text-primary-fg" : "border-border-strong border-dashed text-quiet",
          ended && "opacity-0",
        )}
      >
        {number}
      </span>
      {state === "current" && moving && (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className="absolute inset-0 size-6 text-primary motion-safe:animate-spin"
        >
          <path d="M12 0.75A11.25 11.25 0 0 1 23.25 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      )}
      <span
        className={cn(
          shell,
          "bg-linear-to-b from-white/20 to-transparent text-white",
          // The green is capped, so the white tick reads on any theme colour.
          state === "failed"
            ? "bg-negative shadow-[inset_0_1px_0_rgb(255_255_255/0.25)]"
            : "bg-[oklch(from_var(--primary)_min(l,0.56)_c_h)] shadow-[inset_0_1px_0_rgb(255_255_255/0.25),0_0_6px_color-mix(in_oklab,var(--primary)_25%,transparent)]",
          !ended && "opacity-0",
        )}
      >
        {state === "failed" ? (
          <XIcon className="size-3" strokeWidth={3} />
        ) : (
          <svg viewBox="0 0 12 12" fill="none" className="size-3">
            <motion.path
              d="M2.5 6.2 5 8.6l4.5-5"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={false}
              animate={{ pathLength: state === "done" ? 1 : 0 }}
              transition={{ duration: 0.3, ease: EASE_OUT, delay: 0.1 }}
            />
          </svg>
        )}
      </span>
    </span>
  )
}

export function ScanPlan({
  phases,
  index,
  percent,
  state,
  steps,
  runUuid,
}: {
  phases: string[]
  /** The step being worked on. */
  index: number
  percent: number
  state: PlanState
  /** Live runs: completed/total workflow steps, split evenly across the phases. */
  steps?: { done: number; total: number }
  /** The engine run behind this scan, for its live output. */
  runUuid?: string
}) {
  const logs = useRunLogs(runUuid, state !== "failed" && state !== "done")
  const at = Math.min(index, phases.length - 1)
  const rows = phases.map((name, i) => {
    const [start, end] = steps ? phaseSteps(i, phases.length, steps.total) : [0, 0]
    const size = end - start
    const step: StepState = state === "done" || i < index ? "done" : i > index ? "queued" : state === "failed" ? "failed" : "current"
    const part = steps && size > 0 ? Math.min(1, Math.max(0, (steps.done - start) / size)) : 0
    return { name, step, size, filled: step === "done" ? 100 : part * 100 }
  })
  const headline = { running: phases[at], waiting: "Waiting for the engine to start", paused: "Paused", failed: "Stopped", done: "All steps done" }[state]

  return (
    <MotionConfig reducedMotion="user">
      <div className="mb-4 flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p role="status" className={cn("truncate text-sm font-semibold", state === "failed" ? "text-negative" : "text-foreground")}>
            {state === "running" ? <Shimmer>{headline}</Shimmer> : headline}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
            {state === "done" ? `${phases.length} of ${phases.length} steps` : `Step ${at + 1} of ${phases.length}`}
          </p>
        </div>
        <span className="text-lg font-semibold text-foreground tabular-nums">{percent}%</span>
      </div>

      {/* As wide as the work each step holds, so the filled part matches the percentage. */}
      <div role="progressbar" aria-label="Scan progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="flex gap-1">
        {rows.map((row) => (
          <span key={row.name} className="h-1.5 min-w-1 basis-0 rounded-full bg-foreground/10" style={{ flexGrow: row.size || 1 }}>
            <span
              className={cn(
                "block h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none",
                row.step === "failed" ? "bg-negative" : "bg-primary",
              )}
              style={{ width: `${row.filled}%` }}
            />
          </span>
        ))}
      </div>

      <ol className="mt-4">
        {rows.map((row, i) => (
          <li key={row.name} aria-current={row.step === "current" ? "step" : undefined} className="relative flex h-9 items-center gap-3 text-[13px]">
            {i < rows.length - 1 && (
              <span aria-hidden className="absolute top-[30px] -bottom-1.5 left-[11.5px] w-px bg-border-strong">
                <span
                  className={cn(
                    "block size-full origin-top bg-primary transition-transform duration-500 motion-reduce:transition-none",
                    row.step !== "done" && "scale-y-0",
                  )}
                />
              </span>
            )}
            <Node number={i + 1} state={row.step} moving={state === "running"} />
            <span
              className={cn(
                "min-w-0 flex-1 truncate",
                { done: "text-foreground", current: "font-semibold text-foreground", failed: "font-semibold text-negative", queued: "text-quiet" }[row.step],
              )}
            >
              {row.name}
            </span>
          </li>
        ))}
      </ol>

      {runUuid && state !== "failed" && !(logs.failed && logs.lines.length === 0) && (
        <ScanActivity lines={logs.lines} active={state === "running"} />
      )}
    </MotionConfig>
  )
}
