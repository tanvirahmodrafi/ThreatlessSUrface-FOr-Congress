// State for the Threatless Surface pages. Live Tango engine data
// (lib/live/) drives everything. Scans start real flow runs and are
// tracked by polling them; triage decisions are persisted via the
// product API and cached locally (lib/live/annotations.ts).
//
// State changes go through one pure reducer so a scan finishing, the modal that
// follows it and the toast it raises always happen together. Anything impure
// (ids from Date.now(), validation messages, API calls) is resolved in the
// action helpers before dispatching, so React StrictMode's double-invoked
// reducer stays safe.

import * as React from "react"
import { toast } from "sonner"
import { parseRootDomain } from "./helpers"
import * as engine from "./live/engine"
import { triageAsset, triageFinding, setTriageWorkspace } from "./live/annotations"
import { AUTH_TYPE_BY_METHOD, guessRoot, hostOf, profileTags, toSurfaceData } from "./live/map"
import { EMPTY_DATA, useLiveData, type LiveSync } from "./live/use-live-data"
import { DEEP_LABELS, phaseIndex, phasesFor } from "./seed"
import type {
  Asset,
  AuthProfile,
  CredentialInput,
  DeepJob,
  Finding,
  LiveRun,
  ReportType,
  ScanDraft,
  SurfaceData,
} from "./types"

const DOMAIN_KEY = "tl-surface-domain"

function loadDomain(): string | null {
  try {
    return localStorage.getItem(DOMAIN_KEY) || null
  } catch {
    return null
  }
}

/** The slice of `data` that belongs to one root domain; `null` keeps everything. */
function scopeToDomain(data: SurfaceData, domain: string | null): SurfaceData {
  if (!domain) return data
  const under = (host: string) => {
    const h = hostOf(host)
    return h === domain || h.endsWith("." + domain)
  }
  const assets = data.assets.filter((a) => a.root === domain)
  const ids = new Set(assets.map((a) => a.id))
  return {
    ...data,
    domains: [domain],
    assets,
    findings: data.findings.filter((f) => ids.has(f.assetId)),
    scans: data.scans.filter((s) => under(s.domain)),
  }
}
const DEEP_STEPS = DEEP_LABELS.length
const RUN_POLL_MS = 3000
/** Polls in a row a finished scan may fail to load its hosts before it gives up. */
const HOST_LOAD_ATTEMPTS = 5

export type SurfaceModal =
  | { type: "scan-new"; mode: "Autopilot" | "Guided" }
  | { type: "scan-progress" }
  | { type: "scan-review" }
  | { type: "scan-finish" }
  | { type: "deep-start"; assetId: string }
  | { type: "deep-progress" }
  | { type: "deep-finish" }
  | { type: "auth-edit"; profileId?: string }
  | { type: "auth-test"; profileId: string }
  | { type: "add-asset" }
  | { type: "report-preview" }
  | null

export type ProfileInput = Pick<AuthProfile, "name" | "method" | "scope" | "role" | "endpoint" | "autoUse"> & {
  id?: string
}

interface Toast {
  seq: number
  kind: "success" | "info" | "error"
  message: string
}

interface State {
  data: SurfaceData
  scan: ScanDraft | null
  deep: DeepJob | null
  modal: SurfaceModal
  report: { type: ReportType; target: string | null }
  searchOpen: boolean
  toast: Toast | null
}

type Action =
  | { type: "modal"; modal: SurfaceModal }
  | { type: "search"; open: boolean }
  | { type: "report"; reportType: ReportType; target: string | null }
  | { type: "toast"; message: string; kind: Toast["kind"] }
  | { type: "asset/update"; id: string; patch: Partial<Asset> }
  | { type: "asset/add"; asset: Asset }
  | { type: "finding/update"; id: string; patch: Partial<Finding> }
  | { type: "profile/save"; profile: AuthProfile }
  | { type: "profile/delete"; id: string }
  | { type: "scan/start"; draft: ScanDraft }
  | { type: "scan/set"; scan: ScanDraft | null; modal?: SurfaceModal }
  | { type: "scan/draft-asset"; index: number; patch: Partial<Asset> }
  | { type: "scan/add-draft-asset"; asset: Asset }
  | { type: "scan/assess" }
  | { type: "deep/start"; assetId: string }
  | { type: "deep/set"; deep: DeepJob | null; modal?: SurfaceModal }

function withToast(state: State, message: string, kind: Toast["kind"] = "success"): State {
  return { ...state, toast: { seq: (state.toast?.seq ?? 0) + 1, kind, message } }
}

function setScanStatus(data: SurfaceData, id: string, status: SurfaceData["scans"][number]["status"]): SurfaceData {
  return { ...data, scans: data.scans.map((s) => (s.id === id ? { ...s, status } : s)) }
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "modal":
      return { ...state, modal: action.modal }
    case "search":
      return { ...state, searchOpen: action.open }
    case "report":
      return { ...state, report: { type: action.reportType, target: action.target } }
    case "toast":
      return withToast(state, action.message, action.kind)

    case "asset/update":
      return {
        ...state,
        data: { ...state.data, assets: state.data.assets.map((a) => (a.id === action.id ? { ...a, ...action.patch } : a)) },
      }
    case "asset/add":
      return { ...state, data: { ...state.data, assets: [...state.data.assets, action.asset] } }
    case "finding/update":
      return {
        ...state,
        data: {
          ...state.data,
          findings: state.data.findings.map((f) => (f.id === action.id ? { ...f, ...action.patch } : f)),
        },
      }

    case "profile/save": {
      const exists = state.data.profiles.some((p) => p.id === action.profile.id)
      const profiles = exists
        ? state.data.profiles.map((p) => (p.id === action.profile.id ? action.profile : p))
        : [action.profile, ...state.data.profiles]
      return { ...state, data: { ...state.data, profiles } }
    }
    case "profile/delete":
      return { ...state, data: { ...state.data, profiles: state.data.profiles.filter((p) => p.id !== action.id) } }
    case "scan/start": {
      const { draft } = action
      const d = state.data
      return {
        ...state,
        scan: draft,
        modal: { type: "scan-progress" },
        data: {
          ...d,
          domains: d.domains.includes(draft.domain) ? d.domains : [...d.domains, draft.domain],
          scans: [
            {
              id: draft.id,
              domain: draft.domain,
              mode: draft.mode,
              engine: "Tango",
              status: "Running",
              started: new Date().toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }),
              assets: draft.assets.length,
              findings: 0,
            },
            ...d.scans,
          ],
        },
      }
    }
    case "scan/set":
      return { ...state, scan: action.scan, ...(action.modal !== undefined ? { modal: action.modal } : {}) }
    case "scan/draft-asset":
      if (!state.scan) return state
      return {
        ...state,
        scan: {
          ...state.scan,
          assets: state.scan.assets.map((a, i) => (i === action.index ? { ...a, ...action.patch } : a)),
        },
      }
    case "scan/add-draft-asset":
      if (!state.scan) return state
      return { ...state, scan: { ...state.scan, assets: [...state.scan.assets, action.asset] } }
    case "scan/assess":
      if (!state.scan) return state
      return {
        ...state,
        scan: { ...state.scan, phase: "assessment", index: 0, running: true },
        data: setScanStatus(state.data, state.scan.id, "Running"),
        modal: { type: "scan-progress" },
      }

    case "deep/start":
      return { ...state, deep: { assetId: action.assetId, index: 0, running: true }, modal: { type: "deep-progress" } }
    case "deep/set":
      return { ...state, deep: action.deep, ...(action.modal !== undefined ? { modal: action.modal } : {}) }
  }
}

function initialState(): State {
  return {
    data: EMPTY_DATA,
    scan: null,
    deep: null,
    modal: null,
    report: { type: "organisation", target: null },
    searchOpen: false,
    toast: null,
  }
}

/** Returns an error message to show, or null on success. */
type Result = string | null

export interface SurfaceStore {
  /** True when connected to a live Tango engine. */
  live: boolean
  sync: LiveSync
  refresh: () => Promise<void>

  /** Data scoped to the selected root domain (everything when none is selected). */
  data: SurfaceData
  /** Unscoped data, for detail pages reached by id and the domain switcher. */
  allData: SurfaceData
  /** Selected root domain, or null for all of them. */
  domain: string | null
  setDomain: (domain: string | null) => void
  scan: ScanDraft | null
  deep: DeepJob | null
  modal: SurfaceModal
  report: State["report"]
  searchOpen: boolean

  openModal: (m: SurfaceModal) => void
  closeModal: () => void
  setSearchOpen: (open: boolean) => void
  setReport: (type: ReportType, target?: string | null) => void

  updateAsset: (id: string, patch: Partial<Asset>) => void
  addInventoryAsset: (host: string) => Result
  updateFinding: (id: string, patch: Partial<Finding>) => void
  saveProfile: (p: ProfileInput, credentials?: CredentialInput) => Promise<Result>
  deleteProfile: (id: string) => Promise<Result>
  testProfile: (id: string) => Promise<AuthProfile["status"]>

  startScan: (domain: string, mode: "Autopilot" | "Guided", profile?: string) => Promise<Result>
  updateDraftAsset: (index: number, patch: Partial<Asset>) => void
  addDraftAsset: (host: string) => Result
  startGuidedAssessment: () => Promise<Result>
  /** Reopens scope review for a guided scan whose discovery finished earlier. */
  resumeScanReview: (scanId: string) => Promise<Result>
  /** Reopens the progress dialog for a scan that was sent to the background. */
  resumeScanProgress: (scanId: string) => Promise<Result>
  /** Pauses the active scan's run; the engine finishes in-flight steps and holds. */
  pauseScan: () => Promise<Result>
  /** Resumes the active scan's paused run from where it stopped. */
  resumeScan: () => Promise<Result>
  startDeep: (assetId: string, profileId?: string) => Promise<Result>
  startBatchDeep: (assetIds: string[], profileId?: string) => Promise<Result>
  /** Clear this browser's cached triage notes and local data. */
  clearLocal: () => void
}

const SurfaceContext = React.createContext<SurfaceStore | null>(null)

export function useSurface(): SurfaceStore {
  const ctx = React.useContext(SurfaceContext)
  if (!ctx) throw new Error("useSurface must be used inside <SurfaceProvider>")
  return ctx
}

function liveRun(scanUuid: string, runUuid: string, workspace: string): LiveRun {
  return { scanUuid, runUuid, workspace, percent: 0, status: "queued" }
}

function runStatus(s: string | undefined): LiveRun["status"] {
  if (s === "completed" || s === "failed" || s === "cancelled") return s
  if (s === "paused") return "paused"
  return s === "pending" || s === "queued" || !s ? "queued" : "running"
}

/**
 * A guided draft's asset list: every host under the domain, from the scan's
 * workspace database plus anything already in the inventory.
 */
async function discoveredAssets(workspace: string, domain: string, known: Asset[]): Promise<Asset[]> {
  const rows = await engine.fetchAssets(workspace)
  const fresh = toSurfaceData(
    { organization: "", assets: rows, vulns: [], scans: [], runs: [], profiles: [] },
    { assets: {}, findings: {}, added: {}, profiles: {} },
  ).assets
  const under = (a: Asset) => a.host === domain || a.host.endsWith("." + domain)
  const byHost = new Map<string, Asset>()
  // Inventory entries win: they carry priority derived from findings and the user's notes.
  for (const a of [...fresh.filter(under), ...known.filter(under)]) byHost.set(a.host, { ...a, scope: "In scope" })
  return [...byHost.values()].sort((a, b) => a.host.localeCompare(b.host))
}

function manualAsset(host: string, root: string): Asset {
  return {
    id: host,
    host,
    root,
    scope: "In scope",
    priority: "Medium",
    classify: "User provided",
    reach: "No HTTP response",
    ip: "—",
    provider: "—",
    technologies: [],
    discovered: "",
    lastSeen: "",
    ports: [],
    dns: [],
    endpoints: [],
    params: [],
    content: [],
    owner: "Unassigned",
    deepDone: false,
  }
}

/** Credential keys the engine stores for each method. The engine encrypts them at rest. */
function credentialsFor(method: ProfileInput["method"], c: CredentialInput): Record<string, string> | null {
  const v = (k: string) => (c[k] ?? "").trim()
  switch (method) {
    case "Session cookies":
      return v("cookie") ? { cookie: v("cookie") } : null
    case "Bearer token":
      return v("token") ? { token: v("token") } : null
    case "HTTP Basic":
      return v("username") && v("password") ? { username: v("username"), password: v("password") } : null
    case "OAuth 2.0":
      return v("client_id") && v("client_secret")
        ? { token_url: v("token_url"), client_id: v("client_id"), client_secret: v("client_secret"), scope: v("scope") }
        : null
    case "API key":
    case "Custom headers":
      return v("header") && v("value") ? { [v("header")]: v("value") } : null
    default:
      return null
  }
}

export function SurfaceProvider({ children }: { children: React.ReactNode }) {
  const live = true
  const [state, dispatch] = React.useReducer(reducer, undefined, initialState)
  const liveData = useLiveData(live)

  // Action helpers validate against the latest state without being recreated
  // on every change.
  const ref = React.useRef({ state, liveData })
  // Consecutive failures to read a finished scan's hosts; see the run poller.
  const hostLoadFailures = React.useRef(0)
  React.useEffect(() => {
    ref.current = { state, liveData }
  }, [state, liveData])

  React.useEffect(() => {
    if (!state.toast) return
    if (state.toast.kind === "success") toast.success(state.toast.message)
    else if (state.toast.kind === "error") toast.error(state.toast.message)
    else toast.info(state.toast.message)
  }, [state.toast])

  const scanRunning = state.scan?.running ?? false
  const deepRunning = state.deep?.running ?? false

  const scanRun = scanRunning ? state.scan?.live?.runUuid : undefined
  React.useEffect(() => {
    if (!scanRun) return
    let stopped = false
    const poll = async () => {
      const run = await engine.fetchRun(scanRun)
      const cur = ref.current.state.scan
      if (stopped || !run || !cur?.live || cur.live.runUuid !== scanRun) return
      const status = runStatus(run.status)
      const percent = run.total_steps > 0 ? Math.min(100, Math.round((run.completed_steps / run.total_steps) * 100)) : 0
      const lr: LiveRun = { ...cur.live, status, percent, done: run.completed_steps, total: run.total_steps, error: run.error_message || undefined }
      const index = phaseIndex(run.completed_steps, run.total_steps, phasesFor(cur.mode, cur.phase).length)
      const watching = ref.current.state.modal?.type === "scan-progress"

      if (status === "queued" || status === "running" || status === "paused") {
        dispatch({ type: "scan/set", scan: { ...cur, index, live: lr } })
        return
      }
      if (status === "failed" || status === "cancelled") {
        void engine.endScan(cur.id, status).catch(() => {})
        void ref.current.liveData.refresh()
        dispatch({ type: "scan/set", scan: { ...cur, running: false, live: lr } })
        if (!watching) dispatch({ type: "toast", kind: "error", message: `${cur.mode} scan of ${cur.domain} ${status}` })
        return
      }
      await ref.current.liveData.refresh()
      let found: Asset[]
      try {
        found = await discoveredAssets(lr.workspace, cur.domain, ref.current.liveData.data.assets)
        hostLoadFailures.current = 0
      } catch {
        // The run is done but its hosts did not load (a rate limit, a blip).
        // Falling back to an empty list would show "no hosts found", so try
        // again on the next poll, and only give up after a few attempts.
        hostLoadFailures.current += 1
        if (hostLoadFailures.current < HOST_LOAD_ATTEMPTS) return
        hostLoadFailures.current = 0
        found = cur.assets
        dispatch({ type: "toast", kind: "error", message: `Could not load the hosts found on ${cur.domain}. Refresh to try again.` })
      }
      // Keep the scope decisions made at review; the reload only knows what was discovered.
      const decided = new Map(cur.assets.map((a) => [a.host, a.scope]))
      const assets = found.map((a) => ({ ...a, scope: decided.get(a.host) ?? a.scope }))
      if (cur.mode === "Guided" && cur.phase === "discovery") {
        dispatch({
          type: "scan/set",
          scan: { ...cur, phase: "review", index: 0, running: false, assets, live: lr },
          ...(watching ? { modal: { type: "scan-review" } as const } : {}),
        })
        if (!watching) dispatch({ type: "toast", kind: "info", message: "Discovery complete — review scope from Assessments" })
        return
      }
      void engine.completeScan(cur.id).catch(() => {})
      dispatch({
        type: "scan/set",
        scan: { ...cur, phase: "complete", running: false, assets, live: { ...lr, percent: 100, done: lr.total } },
        ...(watching ? { modal: { type: "scan-finish" } as const } : {}),
      })
      if (!watching) dispatch({ type: "toast", kind: "success", message: `Tango assessment of ${cur.domain} complete` })
    }
    void poll()
    const t = setInterval(() => void poll(), RUN_POLL_MS)
    return () => {
      stopped = true
      clearInterval(t)
    }
  }, [scanRun])

  const deepRun = deepRunning ? state.deep?.live?.runUuid : undefined
  React.useEffect(() => {
    if (!deepRun) return
    let stopped = false
    const poll = async () => {
      const run = await engine.fetchRun(deepRun)
      const cur = ref.current.state.deep
      if (stopped || !run || !cur?.live || cur.live.runUuid !== deepRun) return
      const status = runStatus(run.status)
      const percent = run.total_steps > 0 ? Math.min(100, Math.round((run.completed_steps / run.total_steps) * 100)) : 0
      const lr: LiveRun = { ...cur.live, status, percent, done: run.completed_steps, total: run.total_steps, error: run.error_message || undefined }
      const index = Math.min(DEEP_STEPS - 1, Math.floor((percent / 100) * DEEP_STEPS))
      const watching = ref.current.state.modal?.type === "deep-progress"
      if (status === "queued" || status === "running" || status === "paused") {
        dispatch({ type: "deep/set", deep: { ...cur, index, live: lr } })
        return
      }
      void ref.current.liveData.refresh()
      if (status !== "completed") {
        if (cur.live?.scanUuid) void engine.endScan(cur.live.scanUuid, status).catch(() => {})
        dispatch({ type: "deep/set", deep: { ...cur, running: false, live: lr } })
        if (!watching) dispatch({ type: "toast", kind: "error", message: `Deep scan ${status}` })
        return
      }
      if (cur.live?.scanUuid) void engine.completeScan(cur.live.scanUuid).catch(() => {})
      dispatch({
        type: "deep/set",
        deep: { ...cur, index: DEEP_STEPS - 1, running: false, live: { ...lr, percent: 100 } },
        ...(watching ? { modal: { type: "deep-finish" } as const } : {}),
      })
      if (!watching) dispatch({ type: "toast", kind: "success", message: "Deep scan complete" })
    }
    void poll()
    const t = setInterval(() => void poll(), RUN_POLL_MS)
    return () => {
      stopped = true
      clearInterval(t)
    }
  }, [deepRun])

  const actions = React.useMemo(() => {
    const get = () => ref.current.state
    const live$ = () => ref.current.liveData
    const data = () => live$().data

    const shared = {
      openModal: (modal: SurfaceModal) => dispatch({ type: "modal", modal }),
      closeModal: () => dispatch({ type: "modal", modal: null }),
      setSearchOpen: (open: boolean) => dispatch({ type: "search", open }),
      setReport: (reportType: ReportType, target: string | null = null) => dispatch({ type: "report", reportType, target }),
      updateDraftAsset: (index: number, patch: Partial<Asset>) => dispatch({ type: "scan/draft-asset", index, patch }),
    }

    const note: ReturnType<typeof useLiveData>["updateNotes"] = (fn) => live$().updateNotes(fn)

    /** Runs an engine call, refreshing data afterwards and returning a user-facing error on failure. */
    const attempt = async (fn: () => Promise<void>, fallback: string): Promise<Result> => {
      try {
        await fn()
        void live$().refresh()
        return null
      } catch (e) {
        return engine.engineError(e, fallback)
      }
    }

    return {
      ...shared,
      updateAsset: (id: string, patch: Partial<Asset>) => {
        const { scope, priority, owner } = patch
        const keep = Object.fromEntries(Object.entries({ scope, priority, owner }).filter(([, v]) => v !== undefined))
        note((n) => ({ ...n, assets: { ...n.assets, [id]: { ...n.assets[id], ...keep } } }))
        const asset = data().assets.find((a) => a.id === id)
        const ws = asset?.workspace || get().scan?.live?.workspace || ""
        if (ws) setTriageWorkspace(ws)
        void triageAsset(id, keep)
      },

      addInventoryAsset: (input: string): Result => {
        const host = hostOf(input)
        const known = data()
        if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(host)) return "Enter a valid hostname"
        if (known.assets.some((a) => a.host === host)) return "That host is already in the inventory"
        const root = known.domains.find((d) => host.endsWith("." + d)) ?? guessRoot(host)
        note((n) => ({ ...n, added: { ...n.added, [root]: [...(n.added[root] ?? []), host] } }))
        return null
      },

      updateFinding: (id: string, patch: Partial<Finding>) => {
        const { status, owner, due } = patch
        const keep = Object.fromEntries(Object.entries({ status, owner, due }).filter(([, v]) => v !== undefined))
        note((n) => ({ ...n, findings: { ...n.findings, [id]: { ...n.findings[id], ...keep } } }))
        const finding = data().findings.find((f) => f.id === id)
        const ws = finding?.detail?.workspace || get().scan?.live?.workspace || ""
        if (ws) setTriageWorkspace(ws)
        void triageFinding(id, keep)
      },

      saveProfile: async (p: ProfileInput, credentials: CredentialInput = {}): Promise<Result> => {
        const name = p.name.trim()
        const scope = p.scope.trim().toLowerCase()
        if (!name || !scope) return "Profile name and scope are required"
        if (!/^(?:\*\.)?(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(scope)) return "Use a valid hostname or wildcard scope"
        const authType = AUTH_TYPE_BY_METHOD[p.method]
        if (!authType) return `The engine cannot store ${p.method} profiles yet`
        const creds = credentialsFor(p.method, credentials)
        const existing = p.id ? live$().snap?.profiles.find((x) => String(x.id) === p.id) : undefined
        if (!existing && !creds) return "Enter the credentials for this method"
        const role = p.role.trim() || "Standard user"
        const endpoint = p.endpoint.trim()
        const body = {
          name,
          auth_type: authType,
          target_domains: [scope],
          tags: profileTags(role, endpoint, p.method, existing?.tags),
          auto_approved: p.autoUse,
          ...(creds ? { credentials: creds } : {}),
        }
        return attempt(async () => {
          if (existing) await engine.updateAuthProfile(existing.id, body)
          else await engine.createAuthProfile(body)
          // Changed credentials invalidate the last check.
          if (existing && creds) note((n) => ({ ...n, profiles: Object.fromEntries(Object.entries(n.profiles).filter(([k]) => k !== p.id)) }))
        }, "Could not save the profile")
      },

      deleteProfile: (id: string) => attempt(() => engine.deleteAuthProfile(Number(id)), "Could not delete the profile"),

      testProfile: async (id: string): Promise<AuthProfile["status"]> => {
        try {
          const r = await engine.testAuthProfile(Number(id))
          const status = r.valid ? "Verified" : "Failed"
          note((n) => ({ ...n, profiles: { ...n.profiles, [id]: { status, lastTest: new Date().toLocaleString() } } }))
          return status
        } catch {
          return "Inconclusive"
        }
      },

      startScan: async (input: string, mode: "Autopilot" | "Guided", profile?: string): Promise<Result> => {
        const { domain, error } = parseRootDomain(input)
        if (!domain) return error ?? "Invalid domain"
        let scan: engine.EngineScan | null = null
        try {
          scan = await engine.createCtemScan(domain, mode === "Guided" ? "guided" : "autopilot")
          const runUuid = await engine.startFlow(
            mode === "Guided" ? engine.FLOWS.discovery : engine.FLOWS.autopilot,
            domain,
            undefined,
            profile,
          )
          // Autopilot runs the full general flow, which begins at discovery; link it
          // there, not at easm (the engine advances the phase as the run proceeds).
          await engine.linkRun(scan.scan_uuid, runUuid, "discovery")
          dispatch({
            type: "scan/start",
            draft: {
              id: scan.scan_uuid,
              domain,
              mode,
              phase: mode === "Guided" ? "discovery" : "assessment",
              assets: [],
              index: 0,
              running: true,
              live: liveRun(scan.scan_uuid, runUuid, scan.workspace),
            },
          })
          void live$().refresh()
          return null
        } catch (e) {
          // Do not leave a scan record behind that no run will ever complete.
          if (scan) await engine.cancelCtemScan(scan.scan_uuid).catch(() => undefined)
          return engine.engineError(e, "Could not start the scan")
        }
      },

      addDraftAsset: (input: string): Result => {
        const { scan } = get()
        if (!scan) return "No scan in progress"
        const host = hostOf(input)
        if (!host || !host.endsWith("." + scan.domain)) return "Enter a subdomain within the selected root domain"
        if (scan.assets.some((a) => a.host === host)) return "That asset is already listed"
        dispatch({ type: "scan/add-draft-asset", asset: manualAsset(host, scan.domain) })
        return null
      },

      startGuidedAssessment: async (): Promise<Result> => {
        const scan = get().scan
        if (!scan?.live) return "No guided scan is waiting for review"
        const scoped = scan.assets.filter((a) => a.scope === "In scope").map((a) => a.host)
        if (!scoped.length) return "Include at least one authorised asset before continuing"
        const excluded = scan.assets.filter((a) => a.scope === "Out of scope").map((a) => a.host)
        try {
          await engine.scopeScan(scan.id, scoped, excluded)
          // Keep the priorities chosen during review.
          note((n) => {
            const assets = { ...n.assets }
            for (const a of scan.assets) assets[a.host] = { ...assets[a.host], priority: a.priority, scope: a.scope }
            return { ...n, assets }
          })
          const path = await engine.uploadHostList(scoped, `${scan.domain}-scope.txt`)
          // The target is the uploaded file's path, so name the workspace after the
          // domain or the results land in one named after the upload.
          const runUuid = await engine.startFlow(engine.FLOWS.easm, path, { space_name: scan.domain })
          await engine.linkRun(scan.id, runUuid, "easm")
          dispatch({
            type: "scan/set",
            scan: { ...scan, phase: "assessment", index: 0, running: true, live: liveRun(scan.id, runUuid, scan.live.workspace) },
            modal: { type: "scan-progress" },
          })
          void live$().refresh()
          return null
        } catch (e) {
          return engine.engineError(e, "Could not start the assessment")
        }
      },

      resumeScanReview: async (scanId: string): Promise<Result> => {
        const cur = get().scan
        if (cur?.id === scanId && cur.phase === "review") {
          dispatch({ type: "modal", modal: { type: "scan-review" } })
          return null
        }
        const s = data().scans.find((x) => x.id === scanId)
        if (!s || s.status !== "Awaiting scope review" || !s.workspace) return "Scope review is not available for this scan"
        try {
          const assets = await discoveredAssets(s.workspace, s.domain, data().assets)
          dispatch({
            type: "scan/set",
            scan: {
              id: s.id,
              domain: s.domain,
              mode: "Guided",
              phase: "review",
              assets,
              index: 0,
              running: false,
              live: { ...liveRun(s.id, s.runUuid ?? "", s.workspace), status: "completed", percent: 100 },
            },
            modal: { type: "scan-review" },
          })
          return null
        } catch (e) {
          return engine.engineError(e, "Could not load the discovered assets")
        }
      },

      resumeScanProgress: async (scanId: string): Promise<Result> => {
        // Still tracking it: just bring the dialog back.
        const cur = get().scan
        if (cur && (cur.id === scanId || cur.live?.runUuid === scanId) && (cur.phase === "discovery" || cur.phase === "assessment")) {
          dispatch({ type: "modal", modal: { type: "scan-progress" } })
          return null
        }
        const job = get().deep
        if (job?.running && (job.live?.scanUuid === scanId || job.live?.runUuid === scanId)) {
          dispatch({ type: "modal", modal: { type: "deep-progress" } })
          return null
        }

        // Otherwise (a reload, or a run started elsewhere) pick the run up again;
        // the run pollers take it from here.
        const s = data().scans.find((x) => x.id === scanId)
        if (!s?.runUuid || (s.status !== "Running" && s.status !== "Queued")) return "Progress is not available for this run"
        const run = await engine.fetchRun(s.runUuid)
        if (!run) return "Could not load the run from the engine"
        const workspace = s.workspace ?? run.workspace ?? ""
        const percent = run.total_steps > 0 ? Math.min(100, Math.round((run.completed_steps / run.total_steps) * 100)) : 0
        const lr: LiveRun = {
          ...liveRun(s.id, s.runUuid, workspace),
          status: runStatus(run.status),
          percent,
          done: run.completed_steps,
          total: run.total_steps,
        }

        if (s.mode === "Deep scan") {
          const asset = data().assets.find((a) => a.host === s.domain)
          if (!asset) return "The asset behind this deep scan is not in the inventory"
          const index = Math.min(DEEP_STEPS - 1, Math.floor((percent / 100) * DEEP_STEPS))
          dispatch({ type: "deep/set", deep: { assetId: asset.id, index, running: true, live: lr }, modal: { type: "deep-progress" } })
          return null
        }
        const phase = run.workflow_name === engine.FLOWS.discovery ? "discovery" : "assessment"
        dispatch({
          type: "scan/set",
          scan: {
            id: s.id,
            domain: s.domain,
            mode: s.mode,
            phase,
            assets: [],
            index: phaseIndex(run.completed_steps, run.total_steps, phasesFor(s.mode, phase).length),
            running: true,
            live: lr,
          },
          modal: { type: "scan-progress" },
        })
        return null
      },

      pauseScan: async (): Promise<Result> => {
        const cur = get().scan
        const runUuid = cur?.live?.runUuid
        if (!cur?.live || !runUuid) return "No running scan to pause"
        try {
          await engine.pauseRun(runUuid)
          dispatch({ type: "scan/set", scan: { ...cur, live: { ...cur.live, status: "paused" } } })
          return null
        } catch (e) {
          return engine.engineError(e, "Could not pause the scan")
        }
      },

      resumeScan: async (): Promise<Result> => {
        const cur = get().scan
        const runUuid = cur?.live?.runUuid
        if (!cur?.live || !runUuid) return "No paused scan to resume"
        try {
          await engine.resumeRun(runUuid)
          dispatch({ type: "scan/set", scan: { ...cur, live: { ...cur.live, status: "running" } } })
          return null
        } catch (e) {
          return engine.engineError(e, "Could not resume the scan")
        }
      },

      startDeep: async (assetId: string, profileId?: string): Promise<Result> => {
        const asset = data().assets.find((a) => a.id === assetId)
        if (!asset) return "Asset not found"
        const profile = profileId ? live$().snap?.profiles.find((p) => String(p.id) === profileId) : undefined

        // Check plan limits before starting
        let incrementUsage: (() => Promise<unknown>) | null = null
        try {
          const { checkDeepScanLimit, incrementDeepScanUsage } = await import("@/lib/api/product")
          const limit = await checkDeepScanLimit()
          if (!limit.allowed) return `Deep scan limit reached (${limit.used}/${limit.limit} this period)`
          incrementUsage = incrementDeepScanUsage
        } catch {
          // Plan check failed (no product layer or not configured) - proceed anyway
        }

        let scan: engine.EngineScan | null = null
        try {
          scan = await engine.createCtemScan(asset.host, "guided", { kind: "deep_scan" })
          await engine.triageScan(scan.scan_uuid, [asset.host], profile?.id)
          const runParams: Record<string, string> = {
            space_name: asset.root || asset.host,
          }

          // Resolve auth profile to header file for authenticated scanning.
          // nuclei's -H reads header:value lines from a file.
          if (profile) {
            try {
              const headers = await engine.getAuthProfileHeaders(Number(profile.id))
              if (Object.keys(headers).length > 0) {
                const headerPath = await engine.uploadAuthHeaders(headers, `auth-${profile.id}.txt`)
                runParams.extraNuclei = `-H '${headerPath}'`
              }
            } catch {
              // Auth header resolution is best-effort
            }
          }

          // The url flow takes the host itself, not a host-list file.
          const runUuid = await engine.startFlow(engine.FLOWS.deep, asset.host, runParams)
          await engine.linkRun(scan.scan_uuid, runUuid, "deep_scan")
          if (incrementUsage) await incrementUsage().catch(() => {})
          dispatch({
            type: "deep/set",
            deep: { assetId, index: 0, running: true, live: liveRun(scan.scan_uuid, runUuid, scan.workspace) },
            modal: { type: "deep-progress" },
          })
          void live$().refresh()
          return null
        } catch (e) {
          if (scan) await engine.cancelCtemScan(scan.scan_uuid).catch(() => undefined)
          return engine.engineError(e, "Could not start the deep scan")
        }
      },

      startBatchDeep: async (assetIds: string[], profileId?: string): Promise<Result> => {
        if (assetIds.length === 0) return "No assets selected"
        const assets = assetIds.map((id) => data().assets.find((a) => a.id === id)).filter(Boolean)
        if (assets.length === 0) return "Selected assets not found"

        // Check plan limits for the batch
        try {
          const { checkDeepScanLimit } = await import("@/lib/api/product")
          const limit = await checkDeepScanLimit()
          if (limit.remaining < assets.length) {
            return `Not enough deep scans remaining (${limit.remaining} left, ${assets.length} requested)`
          }
        } catch {
          // Plan check failed - proceed anyway
        }

        const errors: string[] = []
        let started = 0
        for (const asset of assets) {
          if (!asset) continue
          const err = await actions.startDeep(asset.id, profileId)
          if (err) errors.push(`${asset.host}: ${err}`)
          else started++
        }

        if (errors.length > 0 && started === 0) return errors.join("; ")
        if (errors.length > 0) return `Started ${started}/${assets.length} scans. Failures: ${errors.join("; ")}`
        return null
      },

      clearLocal: () => note(() => ({ assets: {}, findings: {}, added: {}, profiles: {} })),
    }
  }, [live])

  const [picked, setPicked] = React.useState<string | null>(loadDomain)
  const setDomain = React.useCallback((d: string | null) => {
    setPicked(d)
    try {
      if (d) localStorage.setItem(DOMAIN_KEY, d)
      else localStorage.removeItem(DOMAIN_KEY)
    } catch {
      // Storage unavailable: the choice just lasts for this page load.
    }
  }, [])

  const allData = liveData.data
  // A remembered domain that is no longer in the data (or not loaded yet) shows everything.
  const domain = picked && allData.domains.includes(picked) ? picked : null
  const data = React.useMemo(() => scopeToDomain(allData, domain), [allData, domain])

  const value: SurfaceStore = {
    live,
    sync: liveData.sync,
    refresh: liveData.refresh,
    data,
    allData,
    domain,
    setDomain,
    scan: state.scan,
    deep: state.deep,
    modal: state.modal,
    report: state.report,
    searchOpen: state.searchOpen,
    ...actions,
  }

  return <SurfaceContext.Provider value={value}>{children}</SurfaceContext.Provider>
}
