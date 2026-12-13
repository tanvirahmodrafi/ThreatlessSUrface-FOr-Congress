// A scan from its first step to its result. Choosing the hosts of a guided scan is in scan-review.tsx.

import * as React from "react"
import { useNavigate } from "react-router"
import { ArrowRightIcon, PauseIcon, PlayIcon } from "lucide-react"
import { MotionConfig, motion } from "motion/react"
import { toast } from "sonner"
import { cancelScan } from "@/lib/api/runs"
import { Button } from "@/components/ui/button"
import { Notice } from "@/components/surface/primitives"
import { FactStrip, FindingsLead, SeverityRows } from "@/components/surface/scan-summary"
import { reportPath, ROUTES } from "@/lib/routes"
import { phasesFor } from "@/lib/seed"
import { useSurface } from "@/lib/store"
import type { Asset, Finding, ScanDraft } from "@/lib/types"
import { Frame } from "./frame"
import { Typed } from "./scan-activity"
import { ScanPlan } from "./scan-plan"

/** How long the finished plan stays up, every step ticked, before the result takes its place. */
export const DONE_HOLD_MS = 1600

const EASE_OUT = [0.23, 1, 0.32, 1] as const

/** The end of a scan: its heading sits where the running step was, with what was found under it. */
function ScanResult({ scan }: { scan: ScanDraft }) {
  const { allData } = useSurface()
  const workspace = scan.live?.workspace
  const ids = new Set(scan.assets.map((a) => a.id))
  const findings = allData.findings.filter((f) => ids.has(f.assetId) || (!!workspace && f.detail?.workspace === workspace))
  const count = (holds: (a: Asset) => boolean) => scan.assets.filter(holds).length
  const facts: [string, number][] = [
    ["Subdomains", scan.assets.length],
    // Autopilot scans everything it finds, so only a guided scan has a choice to report.
    ...(scan.mode === "Guided" ? [["In scope", count((a) => a.scope === "In scope")] as [string, number]] : []),
    ["HTTP online", count((a) => a.reach === "HTTP reachable")],
  ]

  return <ScanOutcome findings={findings} facts={facts} />
}

/** The heading, what was found, and a few facts under it. */
export function ScanOutcome({ findings, facts }: { findings: Finding[]; facts: [string, number][] }) {
  return (
    <MotionConfig reducedMotion="user">
      <div role="status" className="mb-4 flex items-center gap-3">
        <span
          aria-hidden
          className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[oklch(from_var(--primary)_min(l,0.56)_c_h)] bg-linear-to-b from-white/20 to-transparent text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.25)]"
        >
          <svg viewBox="0 0 12 12" fill="none" className="size-3">
            <motion.path
              d="M2.5 6.2 5 8.6l4.5-5"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.3, ease: EASE_OUT, delay: 0.1 }}
            />
          </svg>
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-foreground">Scan complete</p>
          <div className="mt-0.5 text-xs text-muted-foreground">
            <Typed>{findings.length > 0 ? "Here is what it found." : "It found no weaknesses."}</Typed>
          </div>
        </div>
      </div>
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: EASE_OUT, delay: 0.15 }}
        className="overflow-hidden rounded-xl border"
      >
        <div className="grid gap-x-10 gap-y-6 p-6 sm:grid-cols-[auto_minmax(0,1fr)]">
          <FindingsLead severe={findings.filter((f) => f.severity === "Critical" || f.severity === "High").length} total={findings.length} />
          <SeverityRows findings={findings} />
        </div>
        <FactStrip className={facts.length === 3 ? "grid-cols-3" : "grid-cols-2"} facts={facts} />
      </motion.div>
    </MotionConfig>
  )
}

/** A scan from start to result, in one window. */
export function ScanProgress({ toBackground }: { toBackground: () => void }) {
  const { scan, closeModal, pauseScan, resumeScan } = useSurface()
  const [cancelling, setCancelling] = React.useState(false)
  const [pausing, setPausing] = React.useState(false)
  const navigate = useNavigate()
  const complete = scan?.phase === "complete"
  const [held, setHeld] = React.useState(complete)
  React.useEffect(() => {
    if (!complete) return
    const timer = setTimeout(() => setHeld(true), DONE_HOLD_MS)
    return () => clearTimeout(timer)
  }, [complete])
  if (!scan) return null
  const go = (to: string) => {
    closeModal()
    navigate(to)
  }
  const run = scan.live
  const failed = run && (run.status === "failed" || run.status === "cancelled")
  const phases = phasesFor(scan.mode, scan.phase)
  const percent = complete ? 100 : run ? run.percent : Math.min(100, Math.round(((scan.index + 1) / phases.length) * 100))
  const paused = run && run.status === "paused"

  async function handleCancel() {
    if (!run?.runUuid) return
    setCancelling(true)
    try {
      const ok = await cancelScan(run.runUuid)
      toast[ok ? "success" : "error"](ok ? "Scan cancelled" : "Failed to cancel scan")
    } catch {
      toast.error("Failed to cancel scan")
    } finally {
      setCancelling(false)
    }
  }

  async function handlePause() {
    setPausing(true)
    const error = await pauseScan()
    setPausing(false)
    if (error) toast.error(error)
    else toast.success("Scan paused")
  }

  async function handleResume() {
    setPausing(true)
    const error = await resumeScan()
    setPausing(false)
    if (error) toast.error(error)
    else toast.success("Scan resumed")
  }

  return (
    <Frame
      title={`${scan.mode} scan`}
      subtitle={
        scan.mode === "Guided"
          ? `${scan.domain}, ${scan.phase === "discovery" ? "finding subdomains" : complete ? "finished" : "scanning what you chose"}`
          : scan.domain
      }
      footer={
        complete ? (
          <>
            <Button variant="outline" onClick={() => go(ROUTES.attackSurface)}>
              View assets
            </Button>
            <Button onClick={() => go(reportPath(scan.id))}>
              View report <ArrowRightIcon />
            </Button>
          </>
        ) : failed ? (
          <Button variant="outline" onClick={closeModal}>
            Close
          </Button>
        ) : (
          <>
            {run?.runUuid && (
              <>
                {/* Away from the others, so it is never pressed by accident. */}
                <Button variant="ghost" className="mr-auto text-negative hover:text-negative" onClick={handleCancel} disabled={cancelling}>
                  {cancelling ? "Cancelling…" : "Cancel scan"}
                </Button>
                {paused ? (
                  <Button onClick={handleResume} disabled={pausing}>
                    <PlayIcon />
                    {pausing ? "Resuming…" : "Resume"}
                  </Button>
                ) : (
                  <Button variant="outline" onClick={handlePause} disabled={pausing || run.status === "queued"}>
                    <PauseIcon />
                    {pausing ? "Pausing…" : "Pause"}
                  </Button>
                )}
              </>
            )}
            {/* Focused first, so a stray Enter never cancels the scan. */}
            <Button autoFocus variant={paused ? "outline" : "default"} onClick={toBackground}>
              Run in background
            </Button>
          </>
        )
      }
    >
      {complete && held ? (
        <ScanResult scan={scan} />
      ) : (
        <ScanPlan
          phases={phases}
          index={scan.index}
          percent={percent}
          state={complete ? "done" : failed ? "failed" : paused ? "paused" : run?.status === "queued" ? "waiting" : "running"}
          steps={run?.total ? { done: run.done ?? 0, total: run.total } : undefined}
          runUuid={run?.runUuid}
        />
      )}
      {failed ? (
        <Notice tone="warning" className="mt-4">
          {run.error || (run.status === "failed" ? "The scan failed." : "The scan was cancelled.")}
        </Notice>
      ) : (
        !run && <Notice className="mt-4">This is a simulation. Nothing is really scanned.</Notice>
      )}
    </Frame>
  )
}
