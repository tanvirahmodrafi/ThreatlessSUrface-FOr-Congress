// Live step output for a running workflow, streamed over SSE from
// GET /tango/api/runs/:id/logs. EventSource cannot set an Authorization
// header, so auth rides the `tango_session` cookie the browser sends on
// same-origin requests (the dev proxy and the served UI are same-origin);
// the engine's UnifiedAuth falls back to that cookie when no Bearer is present.

import * as React from "react"
import { getHttpBaseURL } from "@/lib/api/http"
import { API_PREFIX } from "@/lib/api/prefix"

export interface RunLogLine {
  seq: number
  step: string
  line: string
  stream: string
  timestamp: number
}

/** Keep only the most recent lines so a long run cannot grow the DOM without bound. */
const MAX_LINES = 400
/** Give up (and stop EventSource's own retry loop) after this many failed attempts with no data. */
const MAX_ERRORS = 3

export interface RunLogsState {
  lines: RunLogLine[]
  connected: boolean
  /** True once the stream gave up after repeated failures (e.g. the backend has no stream for this run). */
  failed: boolean
}

export function useRunLogs(runUuid: string | undefined, enabled: boolean): RunLogsState {
  const [lines, setLines] = React.useState<RunLogLine[]>([])
  const [connected, setConnected] = React.useState(false)
  const [failed, setFailed] = React.useState(false)

  React.useEffect(() => {
    if (!runUuid || !enabled) return
    setLines([])
    setConnected(false)
    setFailed(false)

    const url = `${getHttpBaseURL()}${API_PREFIX}/runs/${encodeURIComponent(runUuid)}/logs`
    let es: EventSource | null = null
    let seq = 0
    let errorCount = 0

    try {
      es = new EventSource(url, { withCredentials: true })
    } catch {
      setFailed(true)
      return
    }

    es.onopen = () => {
      errorCount = 0
      setConnected(true)
    }

    es.onmessage = (ev) => {
      errorCount = 0
      let msg: Record<string, unknown>
      try {
        msg = JSON.parse(ev.data)
      } catch {
        return
      }
      if (msg.type === "connected") {
        setConnected(true)
        return
      }
      const entry: RunLogLine = {
        seq: seq++,
        step: String(msg.step ?? ""),
        line: String(msg.line ?? ""),
        stream: String(msg.stream ?? "stdout"),
        timestamp: Number(msg.timestamp ?? 0),
      }
      setLines((prev) => {
        const base = prev.length >= MAX_LINES ? prev.slice(prev.length - MAX_LINES + 1) : prev
        return [...base, entry]
      })
    }

    es.onerror = () => {
      setConnected(false)
      errorCount += 1
      // EventSource auto-reconnects; stop it once a run clearly has no reachable
      // stream so a dead endpoint does not retry every few seconds forever.
      if (errorCount >= MAX_ERRORS) {
        setFailed(true)
        es?.close()
      }
    }

    return () => {
      es?.close()
    }
  }, [runUuid, enabled])

  return { lines, connected, failed }
}
