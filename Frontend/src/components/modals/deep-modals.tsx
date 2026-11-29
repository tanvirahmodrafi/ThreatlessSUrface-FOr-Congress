// Continuum per-asset deep scan: authentication choice → progress → finish.

import * as React from "react"
import { useNavigate } from "react-router"
import { ArrowRightIcon, CircleCheckIcon, KeyRoundIcon, LayersIcon, LockIcon, TriangleAlertIcon, ZapIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { OptionSelect } from "@/components/surface/option-select"
import { Eyebrow, IconTile, Notice, ProfileStatusPill, ScopePill } from "@/components/surface/primitives"
import { assetById, findingsFor, matchedProfile, scopeCovers } from "@/lib/helpers"
import { assetPath, ROUTES } from "@/lib/routes"
import { DEEP_LABELS, DEEP_PHASES } from "@/lib/seed"
import { useSurface } from "@/lib/store"
import { AUTH_METHODS, type AuthMethod, type ProfileStatus } from "@/lib/types"
import { ChoiceCards, Field, Frame, PhaseList, ProgressHead } from "./frame"

type AuthMode = "none" | "profile" | "onetime"

export function DeepStart({ assetId }: { assetId: string }) {
  const { live, allData: data, closeModal, startDeep, testProfile } = useSurface()
  const [busy, setBusy] = React.useState(false)
  const asset = assetById(data, assetId)
  const match = matchedProfile(data.profiles, asset)
  const [mode, setMode] = React.useState<AuthMode>(match ? "profile" : "none")
  const [profileId, setProfileId] = React.useState(match?.id ?? "none")
  const [tested, setTested] = React.useState<ProfileStatus | null>(null)
  const [oneTimeMethod, setOneTimeMethod] = React.useState<AuthMethod>("Web login")
  if (!asset) return null

  const inScope = asset.scope === "In scope"
  const findings = findingsFor(data, asset.id)

  const test = async () => {
    const p = data.profiles.find((x) => x.id === profileId)
    const result: ProfileStatus =
      mode !== "profile" || !p ? "Inconclusive" : live ? await testProfile(p.id) : p.status
    setTested(result)
    if (result === "Verified") toast.success(live ? "Stored credentials are readable by the engine" : "Simulated authentication verified")
    else toast.warning("Authentication needs verification")
  }

  const start = async () => {
    if (!inScope) return void toast.error("Asset must be in scope")
    if (mode === "profile") {
      const p = data.profiles.find((x) => x.id === profileId)
      if (!p) return void toast.error("Choose a profile or continue unauthenticated")
      if (p.status !== "Verified") return void toast.error("Profile authentication must be verified before deep scanning")
      if (!scopeCovers(p.scope, asset.host)) return void toast.error("Profile scope does not cover this asset")
    }
    setBusy(true)
    const error = await startDeep(asset.id, mode === "profile" ? profileId : undefined)
    setBusy(false)
    if (error) toast.error(error)
  }

  return (
    <Frame
      title={live ? "Launch deep scan" : "Launch Continuum deep scan"}
      subtitle={`Asset: ${asset.host} · Context-assisted security assessment`}
      footer={
        <>
          <Button variant="outline" onClick={closeModal}>
            Cancel
          </Button>
          <Button onClick={start} disabled={!inScope || busy} title={inScope ? undefined : "Only in-scope assets may be deep-scanned"}>
            {busy ? "Starting..." : <>Start deep scan <ArrowRightIcon /></>}
          </Button>
        </>
      }
    >
      <Notice tone="positive" icon={LayersIcon} className="mb-5">
        Latest Tango asset context available: {asset.ports.length} ports, {asset.endpoints.length} endpoints, {asset.params.length}{" "}
        parameters, {findings.length} existing findings.
      </Notice>
      {!inScope && (
        <Notice tone="warning" icon={TriangleAlertIcon} className="mb-5">
          This asset is marked “{asset.scope}”. Only in-scope assets may be deep-scanned — change its scope on the asset page first.
        </Notice>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label className="text-xs">Asset scope</Label>
          <ScopePill value={asset.scope} />
        </div>
        <div className="flex flex-col gap-2">
          <Label className="text-xs">Authentication match</Label>
          <div className="text-xs">{match?.name ?? "No matching profile"}</div>
        </div>
      </div>
      <div className="my-5 border-t" />
      <div className="mb-3 text-sm font-semibold">Authentication for this scan</div>
      <ChoiceCards<AuthMode>
        label="Authentication for this scan"
        className={live ? "sm:grid-cols-2" : "sm:grid-cols-3"}
        value={mode}
        onChange={(m) => {
          setMode(m)
          setTested(null)
        }}
        choices={[
          { value: "none", icon: LockIcon, title: "Unauthenticated", description: "Assess externally reachable behaviour without credentials." },
          { value: "profile", icon: KeyRoundIcon, title: "Saved profile", description: "Use a reusable approved access profile." },
          ...(live
            ? []
            : [{ value: "onetime" as const, icon: ZapIcon, title: "One-time credentials", description: "Supply temporary credentials for this assessment only." }]),
        ]}
      />

      {mode === "profile" && (
        <Field
          className="mt-5"
          label="Select authentication profile"
          hint="The user can override a matched profile. Scope validation is required before actual scanning."
        >
          <OptionSelect
            value={profileId}
            label="Authentication profile"
            className="w-full"
            onChange={(v) => {
              setProfileId(v)
              setTested(null)
            }}
            options={[
              { value: "none", label: "No profile selected" },
              ...data.profiles.map((p) => ({ value: p.id, label: `${p.name} · ${p.status} · ${p.scope}` })),
            ]}
          />
        </Field>
      )}

      {mode === "onetime" && (
        // The secret inputs are uncontrolled and never read: one-time values stay inside this dialog.
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <Field label="Method">
            <OptionSelect<AuthMethod>
              value={oneTimeMethod}
              label="One-time method"
              className="w-full"
              onChange={setOneTimeMethod}
              options={AUTH_METHODS.filter((m) => m !== "OAuth 2.0")}
            />
          </Field>
          <Field label="Login / token identifier" htmlFor="onetime-user">
            <Input id="onetime-user" placeholder="qa-user" autoComplete="off" />
          </Field>
          <Field
            className="sm:col-span-2"
            label="Secret value (not persisted)"
            htmlFor="onetime-secret"
            hint="One-time values remain local to this temporary dialog and are not saved to a profile or sent to an API."
          >
            <Input id="onetime-secret" type="password" placeholder="Temporary value, not persisted" autoComplete="off" />
          </Field>
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        {tested ? (
          <ProfileStatusPill value={tested} />
        ) : (
          <span className="text-xs text-muted-foreground">{mode === "none" ? "No authentication supplied" : "Not yet tested"}</span>
        )}
        {mode !== "none" && (
          <Button size="sm" variant="outline" onClick={test}>
            <CircleCheckIcon /> Test authentication
          </Button>
        )}
      </div>
      <Notice tone="warning" icon={TriangleAlertIcon} className="mt-5">
        {live
          ? "Runs the url flow against this host on your Tango engine. It actively tests the target; only proceed with authorisation."
          : "Connect to the engine to run deep scans. This requires an active Tango server."}
      </Notice>
    </Frame>
  )
}

export function DeepProgress({ toBackground }: { toBackground: () => void }) {
  const { allData: data, deep, closeModal } = useSurface()
  const asset = assetById(data, deep?.assetId)
  if (!deep || !asset) return null
  const run = deep.live
  const percent = run ? run.percent : Math.min(100, Math.round(((deep.index + 1) / DEEP_LABELS.length) * 100))
  const failed = run && (run.status === "failed" || run.status === "cancelled")

  return (
    <Frame
      title={run ? "Deep assessment" : "Continuum deep assessment"}
      subtitle={`${asset.host} · AI-assisted security investigation`}
      footer={
        failed ? (
          <Button variant="outline" onClick={closeModal}>
            Close
          </Button>
        ) : (
          <Button variant="outline" onClick={toBackground}>
            Continue in background
          </Button>
        )
      }
    >
      <Eyebrow className="text-positive">Assessed using Tango context</Eyebrow>
      {!run && (
        <Notice tone="positive" icon={LayersIcon} className="mt-3 mb-5">
          Context loaded from the most recent Tango asset snapshot. Secrets are excluded from AI context.
        </Notice>
      )}
      <ProgressHead label={DEEP_LABELS[Math.min(deep.index, DEEP_LABELS.length - 1)]} percent={percent} />
      <PhaseList phases={DEEP_PHASES} index={deep.index} />
      {failed ? (
        <Notice tone="warning" className="mt-5">
          The run {run.status === "failed" ? "failed" : "was cancelled"}
          {run.error ? `: ${run.error}.` : "."} Check it under Engine → Scans.
        </Notice>
      ) : run ? (
        <Notice className="mt-5">
          Running the url flow on your Tango engine · run <span className="font-mono">{run.runUuid.slice(0, 8)}</span>.
        </Notice>
      ) : (
        <Notice className="mt-5">
          No engine connected. Start the Tango server to run deep scans.
        </Notice>
      )}
    </Frame>
  )
}

export function DeepFinish() {
  const { live, allData: data, deep, closeModal } = useSurface()
  const navigate = useNavigate()
  const asset = assetById(data, deep?.assetId)
  if (!asset) return null
  const go = (to: string) => {
    closeModal()
    navigate(to)
  }

  return (
    <Frame
      title="Deep assessment completed"
      subtitle={live ? `${asset.host} · New findings appear in the unified register.` : `${asset.host} · Continuum results are consolidated with Tango evidence.`}
      footer={
        <>
          <Button variant="outline" onClick={() => go(assetPath(asset.id))}>
            View asset intelligence
          </Button>
          <Button onClick={() => go(ROUTES.findings)}>
            View findings <ArrowRightIcon />
          </Button>
        </>
      }
    >
      <div className="flex items-center gap-3">
        <IconTile icon={CircleCheckIcon} className="size-10" />
        <div>
          <div className="text-sm font-semibold">Assessment results updated</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            {live
              ? "The asset profile, assessment log and findings register refresh from the engine."
              : "The asset profile, assessment log and unified findings register now reflect this simulated run."}
          </div>
        </div>
      </div>
      <Notice tone="positive" className="mt-5">
        {live
          ? "Scanner findings carry their detection confidence. Validate them before treating them as exploitable."
          : "Continuum confidence and findings must be supported by actual technical validation in production."}
      </Notice>
    </Frame>
  )
}
