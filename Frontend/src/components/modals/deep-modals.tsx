// A deep scan from its first step to its result, in one window.

import * as React from "react"
import { useNavigate } from "react-router"
import { ArrowRightIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Notice } from "@/components/surface/primitives"
import { assetById, findingsFor } from "@/lib/helpers"
import { assetPath, ROUTES } from "@/lib/routes"
import { DEEP_LABELS, DEEP_PHASES } from "@/lib/seed"
import { useSurface } from "@/lib/store"
import { Frame } from "./frame"
import { DONE_HOLD_MS, ScanOutcome } from "./scan-modals"
import { ScanPlan } from "./scan-plan"

export function DeepProgress({ toBackground }: { toBackground: () => void }) {
  const { allData: data, deep, closeModal } = useSurface()
  const navigate = useNavigate()
  const asset = assetById(data, deep?.assetId)
  const run = deep?.live
  const failed = run && (run.status === "failed" || run.status === "cancelled")
  const complete = !!run && !deep.running && !failed
  const [held, setHeld] = React.useState(complete)
  React.useEffect(() => {
    if (!complete) return
    const timer = setTimeout(() => setHeld(true), DONE_HOLD_MS)
    return () => clearTimeout(timer)
  }, [complete])
  if (!deep || !asset) return null

  const percent = complete ? 100 : run ? run.percent : Math.min(100, Math.round(((deep.index + 1) / DEEP_LABELS.length) * 100))
  const go = (to: string) => {
    closeModal()
    navigate(to)
  }

  return (
    <Frame
      title="Deep scan"
      subtitle={asset.host}
      footer={
        complete ? (
          <>
            <Button variant="outline" onClick={() => go(assetPath(asset.id))}>
              View host
            </Button>
            <Button onClick={() => go(`${ROUTES.findings}?q=${encodeURIComponent(asset.host)}`)}>
              View findings <ArrowRightIcon />
            </Button>
          </>
        ) : failed ? (
          <Button variant="outline" onClick={closeModal}>
            Close
          </Button>
        ) : (
          <Button onClick={toBackground}>Run in background</Button>
        )
      }
    >
      {complete && held ? (
        <ScanOutcome
          findings={findingsFor(data, asset.id)}
          facts={[
            ["Open ports", asset.ports.length],
            ["Pages", asset.endpoints.length],
            ["Inputs", asset.params.length],
          ]}
        />
      ) : (
        <ScanPlan
          phases={DEEP_PHASES}
          index={deep.index}
          percent={percent}
          state={complete ? "done" : failed ? "failed" : run?.status === "queued" ? "waiting" : run?.status === "paused" ? "paused" : "running"}
          runUuid={run?.runUuid}
        />
      )}
      {failed && (
        <Notice tone="warning" className="mt-4">
          {run.error || (run.status === "failed" ? "The scan failed." : "The scan was cancelled.")}
        </Notice>
      )}
    </Frame>
  )
}
