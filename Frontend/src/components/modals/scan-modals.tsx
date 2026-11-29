// Tango scan wizard: start → progress → (guided: scope review / add host →
// progress) → finish.

import * as React from "react"
import { useNavigate } from "react-router"
import { ArrowRightIcon, CircleCheckIcon, PauseIcon, PlayIcon, PlusIcon, ShieldIcon, SlidersHorizontalIcon, StopCircleIcon, ZapIcon } from "lucide-react"
import { toast } from "sonner"
import { cancelScan } from "@/lib/api/runs"
import { listScanProfiles, type ScanProfile } from "@/lib/api/profiles"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableHeader, TableRow } from "@/components/ui/table"
import { OptionSelect } from "@/components/surface/option-select"
import { Notice, ReachPill } from "@/components/surface/primitives"
import { Td, Th } from "@/components/surface/tables"
import { ROUTES } from "@/lib/routes"
import { phasesFor } from "@/lib/seed"
import { useSurface } from "@/lib/store"
import { useRunLogs } from "@/lib/live/use-run-logs"
import type { Priority, Scope } from "@/lib/types"
import { ChoiceCards, Field, Frame, PhaseList, ProgressHead, Stepper } from "./frame"

type Mode = "Autopilot" | "Guided"

export function ScanNew({ initialMode }: { initialMode: Mode }) {
  const { live, startScan, closeModal } = useSurface()
  const [domain, setDomain] = React.useState("")
  const [mode, setMode] = React.useState<Mode>(initialMode)
  const [profiles, setProfiles] = React.useState<ScanProfile[]>([])
  const [profile, setProfile] = React.useState("full")
  const [busy, setBusy] = React.useState(false)

  React.useEffect(() => {
    let alive = true
    listScanProfiles()
      .then((list) => {
        if (!alive) return
        setProfiles(list)
        const preferred = list.find((p) => p.default) ?? list[0]
        if (preferred) setProfile(preferred.name)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  const profileOptions = profiles.length
    ? profiles.map((p) => ({ value: p.name, label: p.default ? `${p.name} · default` : p.name }))
    : [{ value: "full", label: "full · default" }]
  const selectedProfile = profiles.find((p) => p.name === profile)

  const start = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (busy) return
    setBusy(true)
    const error = await startScan(domain, mode, profile)
    setBusy(false)
    if (error) toast.error(error)
  }

  return (
    <form onSubmit={start}>
      <Frame
        title="Start a new assessment"
        subtitle="Choose how Tango discovers and assesses your external attack surface."
        footer={
          <>
            <Button type="button" variant="outline" onClick={closeModal}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Starting..." : <>Start {mode.toLowerCase()} scan <ArrowRightIcon /></>}
            </Button>
          </>
        }
      >
        <Field
          label="Verified root domain"
          htmlFor="scan-domain"
          hint={
            live
              ? "Tango will actively scan this domain and its subdomains. Only scan domains you own or are authorised to test."
              : "Only scan domains you own or have authorised rules of engagement for."
          }
        >
          <Input
            id="scan-domain"
            autoFocus
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            placeholder="example.com"
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
        <ChoiceCards
          label="Scan mode"
          className="my-5 sm:grid-cols-2"
          value={mode}
          onChange={setMode}
          choices={[
            {
              value: "Autopilot",
              icon: ZapIcon,
              title: "Autopilot scan",
              description: "Hands-off discovery and authorised Tango mapping. The platform applies approved scope rules automatically.",
            },
            {
              value: "Guided",
              icon: SlidersHorizontalIcon,
              title: "Guided scan",
              description: "Run discovery first, review assets and priorities, then launch selected-subdomain mapping.",
            },
          ]}
        />
        <Field
          label="Scan profile"
          htmlFor="scan-profile"
          hint={
            selectedProfile?.description ??
            "Tuning preset for speed, stealth and coverage. Tunes rate and reach, not methodology quality."
          }
        >
          <OptionSelect
            label="Scan profile"
            value={profile}
            onChange={setProfile}
            options={profileOptions}
            className="w-full"
          />
        </Field>
        <Notice tone={live ? "warning" : "positive"} icon={ShieldIcon}>
          {live
            ? `Runs the ${mode === "Guided" ? "domain-lite flow, then domain-list-recon on the subdomains you approve" : "full general flow"} on your Tango engine. You need explicit authorisation for every target.`
            : "Discovery is simulated. A production scan would require explicit authorisation and enforce target boundaries at each stage."}
        </Notice>
      </Frame>
    </form>
  )
}

/** Live engine step output for an active run, streamed over SSE. Progressive
 *  enhancement over the poller: if the stream is unavailable the progress above
 *  still updates, so this simply renders nothing. */
function LiveLogConsole({ runUuid, active }: { runUuid: string; active: boolean }) {
  const { lines, connected, failed } = useRunLogs(runUuid, active)
  const boxRef = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    const el = boxRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lines])

  if (failed && lines.length === 0) return null

  return (
    <div className="mt-5 overflow-hidden rounded-lg border bg-surface-2">
      <div className="flex items-center justify-between border-b px-3 py-2">
        <span className="text-xs font-semibold">Live engine output</span>
        <span className="flex items-center gap-1.5 text-[11px] text-quiet">
          <span className="size-1.5 rounded-full" style={{ background: connected ? "var(--positive)" : "var(--quiet)" }} />
          {connected ? "streaming" : "connecting…"}
        </span>
      </div>
      <div ref={boxRef} className="max-h-56 overflow-y-auto px-3 py-2 font-mono text-[11px] leading-relaxed">
        {lines.length === 0 ? (
          <div className="py-6 text-center text-quiet">Waiting for the engine to emit output…</div>
        ) : (
          lines.map((l) => (
            <div key={l.seq} className="flex gap-2 break-all whitespace-pre-wrap">
              {l.step ? <span className="shrink-0 text-quiet">{l.step}</span> : null}
              <span style={l.stream === "stderr" ? { color: "var(--warning)" } : undefined}>{l.line}</span>
            </div>
          ))
        )}
      </div>
    </div>
  )
}

export function ScanProgress({ toBackground }: { toBackground: () => void }) {
  const { scan, closeModal, pauseScan, resumeScan } = useSurface()
  const [cancelling, setCancelling] = React.useState(false)
  const [pausing, setPausing] = React.useState(false)
  if (!scan) return null
  const phases = phasesFor(scan.mode, scan.phase)
  const run = scan.live
  const percent = run ? run.percent : Math.min(100, Math.round(((scan.index + 1) / phases.length) * 100))
  const failed = run && (run.status === "failed" || run.status === "cancelled")
  const paused = run && run.status === "paused"
  const streaming = !!run && !failed && run.status !== "completed"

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
      title={`${scan.mode} scan · Tango`}
      subtitle={
        scan.mode === "Guided"
          ? `${scan.domain} · Step ${scan.phase === "discovery" ? "1 of 2" : "2 of 2"}`
          : `${scan.domain} · End-to-end external attack surface mapping`
      }
      footer={
        failed ? (
          <Button variant="outline" onClick={closeModal}>
            Close
          </Button>
        ) : (
          <div className="flex gap-2">
            {run?.runUuid ? (
              paused ? (
                <Button onClick={handleResume} disabled={pausing}>
                  <PlayIcon className="size-4" />
                  {pausing ? "Resuming…" : "Resume"}
                </Button>
              ) : (
                <Button variant="outline" onClick={handlePause} disabled={pausing || run.status === "queued"}>
                  <PauseIcon className="size-4" />
                  {pausing ? "Pausing…" : "Pause"}
                </Button>
              )
            ) : null}
            {run?.runUuid ? (
              <Button variant="destructive" onClick={handleCancel} disabled={cancelling}>
                <StopCircleIcon className="size-4" />
                {cancelling ? "Cancelling…" : "Cancel scan"}
              </Button>
            ) : null}
            <Button variant="outline" onClick={toBackground}>
              Run in background
            </Button>
          </div>
        )
      }
    >
      <Stepper middle={scan.phase === "discovery" ? "Discovery" : "Assessment"} />
      <ProgressHead
        label={
          paused
            ? "Paused"
            : run?.status === "queued"
              ? "Waiting for the engine to start the run"
              : phases[Math.min(scan.index, phases.length - 1)]
        }
        percent={percent}
      />
      <PhaseList phases={phases} index={scan.index} steps={run?.total ? { done: run.done ?? 0, total: run.total } : undefined} />
      {failed ? (
        <Notice tone="warning" className="mt-5">
          The run {run.status === "failed" ? "failed" : "was cancelled"}
          {run.error ? `: ${run.error}.` : "."} Check it under Engine → Scans.
        </Notice>
      ) : paused ? (
        <Notice tone="warning" className="mt-5">
          Scan paused · run <span className="font-mono">{run.runUuid.slice(0, 8)}</span>. The engine finished any in-flight steps and is
          holding. Resume to continue, or run it in the background.
        </Notice>
      ) : run ? (
        <Notice className="mt-5">
          Running on your Tango engine · run <span className="font-mono">{run.runUuid.slice(0, 8)}</span>. Progress comes from completed
          workflow steps; you can close this and follow it under Assessments.
        </Notice>
      ) : (
        <Notice className="mt-5">This is a deterministic simulation. No DNS, HTTP, scanner or cloud operations are performed.</Notice>
      )}
      {run?.runUuid && streaming ? <LiveLogConsole runUuid={run.runUuid} active={streaming} /> : null}
    </Frame>
  )
}

export function ScanReview({ toBackground }: { toBackground: () => void }) {
  const { scan, openModal, updateDraftAsset, startGuidedAssessment } = useSurface()
  const [busy, setBusy] = React.useState(false)
  if (!scan) return null
  const count = (s: Scope) => scan.assets.filter((a) => a.scope === s).length

  return (
    <Frame
      title="Review discovered assets"
      subtitle={`Guided scan · ${scan.domain} · Decide which subdomains Tango may assess.`}
      footer={
        <>
          <Button variant="outline" onClick={toBackground}>
            Finish later
          </Button>
          <Button
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              const error = await startGuidedAssessment()
              setBusy(false)
              if (error) toast.error(error)
            }}
          >
            {busy ? "Starting..." : <>Start surface assessment <ArrowRightIcon /></>}
          </Button>
        </>
      }
    >
      <Notice tone="positive" icon={CircleCheckIcon} className="mb-5">
        Discovery completed. {scan.assets.length} subdomains available. Review scope and assign priorities before mapping.
      </Notice>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <strong className="text-sm">Discovered subdomains</strong>
        <Button size="sm" variant="outline" onClick={() => openModal({ type: "guided-add" })}>
          <PlusIcon /> Add missing asset
        </Button>
      </div>
      <div className="overflow-hidden rounded-lg border">
        <Table className="min-w-[640px]">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <Th>Asset</Th>
              <Th>HTTP</Th>
              <Th>IP</Th>
              <Th>Scope</Th>
              <Th>Priority</Th>
            </TableRow>
          </TableHeader>
          <TableBody>
            {scan.assets.length === 0 && (
              <TableRow>
                <Td colSpan={5} className="py-6 text-center">
                  Discovery recorded no subdomains. Add the hosts you want assessed.
                </Td>
              </TableRow>
            )}
            {scan.assets.map((a, i) => (
              <TableRow key={a.id}>
                <Td className="font-mono text-foreground">{a.host}</Td>
                <Td>
                  <ReachPill reachable={a.reach === "HTTP reachable"} />
                </Td>
                <Td className="font-mono">{a.ip}</Td>
                <Td>
                  <OptionSelect<Scope>
                    value={a.scope}
                    label={`Scope for ${a.host}`}
                    className="w-32"
                    options={["In scope", "Review", "Out of scope"]}
                    onChange={(scope) => updateDraftAsset(i, { scope })}
                  />
                </Td>
                <Td>
                  <OptionSelect<Priority>
                    value={a.priority}
                    label={`Priority for ${a.host}`}
                    className="w-28"
                    options={["Critical", "High", "Medium", "Low"]}
                    onChange={(priority) => updateDraftAsset(i, { priority })}
                  />
                </Td>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="mt-4 text-xs text-muted-foreground">
        {count("In scope")} in scope · {count("Review")} need review · {count("Out of scope")} excluded
      </div>
    </Frame>
  )
}

export function GuidedAdd() {
  const { scan, openModal, addDraftAsset } = useSurface()
  const [host, setHost] = React.useState("")
  if (!scan) return null

  const add = (e: React.FormEvent) => {
    e.preventDefault()
    const error = addDraftAsset(host)
    if (error) return void toast.error(error)
    openModal({ type: "scan-review" })
    toast.success("Missing asset added")
  }

  return (
    <form onSubmit={add}>
      <Frame
        title="Add a missing subdomain"
        subtitle="Append an authorised asset to the discovery result before the Tango mapping workflow."
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => openModal({ type: "scan-review" })}>
              Back to review
            </Button>
            <Button type="submit">Add asset</Button>
          </>
        }
      >
        <Field
          label="Hostname"
          htmlFor="manual-host"
          hint="The hostname must belong to the selected root domain and be within approved scope."
        >
          <Input
            id="manual-host"
            autoFocus
            value={host}
            onChange={(e) => setHost(e.target.value)}
            placeholder={`internal-tools.${scan.domain}`}
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
      </Frame>
    </form>
  )
}

export function ScanFinish() {
  const { live, scan, closeModal } = useSurface()
  const navigate = useNavigate()
  if (!scan) return null
  const stats: [string, number][] = [
    ["Subdomains", scan.assets.length],
    ["In scope", scan.assets.filter((a) => a.scope === "In scope").length],
    ["HTTP reachable", scan.assets.filter((a) => a.reach === "HTTP reachable").length],
  ]
  const go = (to: string) => {
    closeModal()
    navigate(to)
  }

  return (
    <Frame
      title="Surface assessment complete"
      subtitle={`Tango has produced a consolidated inventory and technical reconnaissance for ${scan.domain}.`}
      footer={
        <>
          <Button variant="outline" onClick={() => go(ROUTES.assessments)}>
            View assessments
          </Button>
          <Button onClick={() => go(ROUTES.attackSurface)}>
            Explore discovered assets <ArrowRightIcon />
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-3">
        {stats.map(([label, value]) => (
          <div key={label} className="rounded-lg border bg-surface-2 p-4">
            <div className="text-xs text-muted-foreground">{label}</div>
            <div className="mt-1 text-3xl font-semibold tabular-nums">{value}</div>
          </div>
        ))}
      </div>
      <Notice tone="positive" icon={CircleCheckIcon} className="mt-5">
        {scan.mode} scan completed. Results are now part of your unified asset inventory.{" "}
        {live ? "Start a deep scan from any in-scope asset." : "Launch Continuum from any eligible asset."}
      </Notice>
    </Frame>
  )
}
