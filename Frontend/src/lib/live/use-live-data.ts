import * as React from "react"
import { getActiveOrg, ORG_CHANGED_EVENT } from "@/lib/api/active-org"
import type { SurfaceData } from "@/lib/types"
import { loadAnnotations, saveAnnotations, type Annotations } from "./annotations"
import {
  engineError,
  fetchAllAssets,
  fetchAllVulns,
  fetchAuthProfiles,
  fetchCtemScans,
  fetchRuns,
  fetchWorkspaces,
  type EngineRun,
} from "./engine"
import { toSurfaceData, type EngineSnapshot } from "./map"

const ACTIVE_POLL_MS = 10_000
const IDLE_POLL_MS = 60_000
const RETRY_MS = 10_000

const ACTIVE_STATUSES = new Set(["pending", "running", "queued", "paused", "awaiting_input"])

export const EMPTY_DATA: SurfaceData = { organization: "", domains: [], assets: [], findings: [], scans: [], profiles: [] }

export interface LiveSync {
  loading: boolean
  error: string | null
  updatedAt: Date | null
}

/** Pulls everything the Surface pages show from the engine in one pass. */
export async function loadSnapshot(): Promise<EngineSnapshot> {
  const optional = <T,>(p: Promise<T[]>) => p.catch(() => [] as T[])
  const workspaces = (await fetchWorkspaces()).map((w) => w.name).filter(Boolean)
  const [assets, vulns, scans, runs, profiles] = await Promise.all([
    fetchAllAssets(workspaces),
    fetchAllVulns(workspaces),
    optional(fetchCtemScans()),
    optional(fetchRuns()),
    optional(fetchAuthProfiles()),
  ])
  return { organization: getActiveOrg()?.name ?? "All organisations", assets, vulns, scans, runs, profiles }
}

/** Serialises the set of active run statuses so a string comparison detects transitions. */
function runFingerprint(runs: EngineRun[]): string {
  return runs
    .filter((r) => ACTIVE_STATUSES.has(r.status))
    .map((r) => `${r.run_uuid}:${r.status}:${r.completed_steps}`)
    .sort()
    .join("|")
}

export function useLiveData(enabled: boolean) {
  const [snap, setSnap] = React.useState<EngineSnapshot | null>(null)
  const [notes, setNotes] = React.useState<Annotations>(loadAnnotations)
  const [sync, setSync] = React.useState<LiveSync>({ loading: enabled, error: null, updatedAt: null })
  const inflight = React.useRef<Promise<void> | null>(null)
  const queued = React.useRef<Promise<void> | null>(null)
  const snapRef = React.useRef(snap)
  const lastFingerprintRef = React.useRef("")
  const failedRef = React.useRef(false)

  React.useEffect(() => {
    snapRef.current = snap
  }, [snap])

  const load = React.useCallback(
    (): Promise<void> =>
      loadSnapshot()
        .then((s) => {
          setSnap(s)
          snapRef.current = s
          failedRef.current = false
          lastFingerprintRef.current = runFingerprint(s.runs)
          setSync({ loading: false, error: null, updatedAt: new Date() })
        })
        .catch((e) => {
          failedRef.current = true
          setSync((prev) => ({ ...prev, loading: false, error: engineError(e, "Could not reach the Tango engine") }))
        }),
    [],
  )

  const refresh = React.useCallback((): Promise<void> => {
    if (!enabled) return Promise.resolve()
    const start = () => {
      inflight.current = load().finally(() => {
        inflight.current = null
      })
      return inflight.current
    }
    if (inflight.current) {
      queued.current ??= inflight.current.then(() => {
        queued.current = null
        return start()
      })
      return queued.current
    }
    return start()
  }, [enabled, load])

  React.useEffect(() => {
    if (!enabled) return
    void refresh()
    let timer: ReturnType<typeof setTimeout>

    const schedule = () => {
      const cur = snapRef.current
      const hasActive = cur?.runs.some((r) => ACTIVE_STATUSES.has(r.status)) ||
        cur?.scans.some((s) => s.status === "running" || s.status === "pending")
      const ms = failedRef.current ? RETRY_MS : hasActive ? ACTIVE_POLL_MS : IDLE_POLL_MS
      timer = setTimeout(async () => {
        if (document.visibilityState !== "visible") {
          schedule()
          return
        }
        // After a failure only a full load will do.
        if (hasActive && !failedRef.current) {
          // Fast path: fetch only runs (1 API call) and promote to a full
          // refresh when a run changes state (completes, fails, etc.).
          try {
            const runs = await fetchRuns().catch(() => [] as EngineRun[])
            const fp = runFingerprint(runs)
            if (fp !== lastFingerprintRef.current) {
              lastFingerprintRef.current = fp
              // A run transitioned; pull everything so assets/findings update.
              await refresh()
            } else if (snapRef.current) {
              // No state change; just update progress counters in place.
              setSnap((prev) => prev ? { ...prev, runs } : prev)
              snapRef.current = snapRef.current ? { ...snapRef.current, runs } : snapRef.current
            }
          } catch {
            // Network glitch; skip this tick.
          }
        } else {
          await refresh()
        }
        schedule()
      }, ms)
    }
    schedule()

    const onOrg = () => {
      setSync((prev) => ({ ...prev, loading: true }))
      void refresh()
    }
    window.addEventListener(ORG_CHANGED_EVENT, onOrg)
    return () => {
      clearTimeout(timer)
      window.removeEventListener(ORG_CHANGED_EVENT, onOrg)
    }
  }, [enabled, refresh])

  const updateNotes = React.useCallback((fn: (n: Annotations) => Annotations) => {
    setNotes((prev) => {
      const next = fn(prev)
      saveAnnotations(next)
      return next
    })
  }, [])

  const data = React.useMemo(() => (snap ? toSurfaceData(snap, notes) : EMPTY_DATA), [snap, notes])
  return { data, snap, notes, updateNotes, sync, refresh }
}
