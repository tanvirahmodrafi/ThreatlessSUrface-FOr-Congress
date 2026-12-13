// What the scanner is doing: the scan in progress, step by step with its output, then the latest ones.
// The step list is adapted from Kokonut UI's AI Loading (MIT, kokonutui.com).

import * as React from "react"
import { useNavigate } from "react-router"
import { CheckIcon, RadarIcon } from "lucide-react"
import { toast } from "sonner"
import { logMessage, Shimmer, Typed } from "@/components/modals/scan-activity"
import { EmptyState, Panel, PanelHeader, PanelLink, ScanStatusLabel } from "@/components/surface/primitives"
import { FLOWS } from "@/lib/live/engine"
import { useRunLogs } from "@/lib/live/use-run-logs"
import { useRunProgress } from "@/lib/live/use-run-progress"
import { reportPath, ROUTES } from "@/lib/routes"
import { AUTOPILOT_PHASES, DEEP_LABELS, DISCOVERY_PHASES, GUIDED_ASSESSMENT_PHASES, phaseIndex } from "@/lib/seed"
import { useSurface } from "@/lib/store"
import type { Scan } from "@/lib/types"
import { cn } from "@/lib/utils"

const LATEST = 6
/** Fewer when a scan in progress takes the room. */
const LATEST_BELOW = 1
const LOG_LINES = 3

function phasesOf(scan: Scan, flow: string | undefined) {
  if (scan.mode === "Deep scan") return DEEP_LABELS
  if (scan.mode === "Autopilot") return AUTOPILOT_PHASES
  return flow === FLOWS.easm ? GUIDED_ASSESSMENT_PHASES : DISCOVERY_PHASES
}

function StepIcon({ state, moving }: { state: "done" | "current" | "next"; moving: boolean }) {
  return (
    <span aria-hidden className="flex size-4 shrink-0 items-center justify-center text-primary">
      {state === "done" && <CheckIcon className="size-3.5" />}
      {state === "current" && <span className={cn("size-3.5 rounded-full border-[1.5px] border-primary/25 border-t-primary", moving && "motion-safe:animate-spin")} />}
      {state === "next" && <span className="size-1.5 rounded-full bg-border-strong" />}
    </span>
  )
}

function LiveScan({ scan, onOpen }: { scan: Scan; onOpen: () => void }) {
  const run = useRunProgress(scan.runUuid)
  const { lines } = useRunLogs(scan.runUuid, true)
  const phases = phasesOf(scan, run?.workflow_name)
  const total = run?.total_steps ?? 0
  const at = phaseIndex(run?.completed_steps ?? 0, total, phases.length)
  const percent = total > 0 ? Math.min(100, Math.round(((run?.completed_steps ?? 0) / total) * 100)) : 0
  const paused = run?.status === "paused"

  return (
    <button
      type="button"
      onClick={onOpen}
      className="block w-full px-5 py-4 text-left outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <span className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-sm font-semibold">
          {paused ? `Paused on ${scan.domain}` : <Shimmer>{`Scanning ${scan.domain}`}</Shimmer>}
        </span>
        <span className="text-lg leading-none font-semibold text-foreground tabular-nums">{percent}%</span>
      </span>
      <span className="mt-3 block">
        {phases.map((name, i) => {
          const state = i < at ? "done" : i === at ? "current" : "next"
          return (
            <span key={name} className="relative block">
              {i < phases.length - 1 && (
                <span aria-hidden className={cn("absolute top-[22px] -bottom-1.5 left-[7.5px] w-px", state === "done" ? "bg-primary/60" : "bg-border-strong")} />
              )}
              <span className="flex h-7 items-center gap-3">
                <StepIcon state={state} moving={!paused} />
                <span className={cn("truncate text-[13px]", { done: "text-muted-foreground", current: "font-medium text-foreground", next: "text-quiet" }[state])}>{name}</span>
              </span>
              {state === "current" && lines.length > 0 && (
                <span className="block pb-1.5 pl-7 font-mono text-[11px] leading-5 text-muted-foreground">
                  {lines.slice(-LOG_LINES).map((l) => (
                    <Typed key={l.seq}>{logMessage(l)}</Typed>
                  ))}
                </span>
              )}
            </span>
          )
        })}
      </span>
    </button>
  )
}

export function ScannerCard() {
  const { data, resumeScanProgress, resumeScanReview } = useSurface()
  const navigate = useNavigate()
  const [opening, setOpening] = React.useState(false)

  const resume = async (open: (id: string) => Promise<string | null>, id: string) => {
    if (opening) return
    setOpening(true)
    const error = await open(id)
    setOpening(false)
    if (error) toast.error(error)
  }
  const open = (s: Scan) => {
    if (s.status === "Running" || s.status === "Queued") void resume(resumeScanProgress, s.id)
    else if (s.status === "Awaiting scope review") void resume(resumeScanReview, s.id)
    else navigate(s.status === "Completed" ? reportPath(s.id) : `${ROUTES.assessments}?status=Failed`)
  }

  const live = data.scans.find((s) => s.status === "Running") ?? data.scans.find((s) => s.status === "Queued")
  // A scan that waits for the user comes before the finished ones.
  const waits = (s: Scan) => Number(s.status === "Awaiting scope review")
  const latest = data.scans
    .filter((s) => s !== live)
    .sort((a, b) => waits(b) - waits(a))
    .slice(0, live ? LATEST_BELOW : LATEST)

  return (
    <Panel>
      <PanelHeader title="Scanner" action={<PanelLink to={ROUTES.assessments} hint="Every scan you have run">All scans</PanelLink>} />
      {data.scans.length === 0 && <EmptyState title="No scans yet" description="Start one to see it work here." icon={RadarIcon} />}
      {live && <LiveScan key={live.id} scan={live} onOpen={() => open(live)} />}
      <ul className={cn("divide-y", live && "border-t")}>
        {latest.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              onClick={() => open(s)}
              className="flex w-full items-center justify-between gap-4 px-5 py-3 text-left outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <span className="min-w-0">
                <span className="block truncate font-mono text-xs leading-5 text-foreground">{s.domain}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {s.mode}, {s.started}
                </span>
              </span>
              <ScanStatusLabel value={s.status} />
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  )
}
