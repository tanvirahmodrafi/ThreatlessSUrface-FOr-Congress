import * as React from "react"
import { fetchRun, type EngineRun } from "./engine"

const POLL_MS = 4000

/** A run and how far it is, asked for again every few seconds while it is on screen. */
export function useRunProgress(runUuid: string | undefined) {
  const [run, setRun] = React.useState<EngineRun | null>(null)
  React.useEffect(() => {
    if (!runUuid) return
    let current = true
    const poll = () => void fetchRun(runUuid).then((r) => current && r && setRun(r))
    poll()
    const timer = setInterval(poll, POLL_MS)
    return () => {
      current = false
      clearInterval(timer)
    }
  }, [runUuid])
  return run?.run_uuid === runUuid ? run : null
}
