// The stop in a guided scan: which of the hosts it found may be scanned.

import * as React from "react"
import { ArrowRightIcon, CircleAlertIcon, CircleCheckIcon, PlusIcon } from "lucide-react"
import { toast } from "sonner"
import { OptionSelect } from "@/components/surface/option-select"
import { SeverityLabel, StatusDot } from "@/components/surface/primitives"
import { Segmented } from "@/components/surface/segmented"
import { Button } from "@/components/ui/button"
import { DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { parseRootDomain } from "@/lib/helpers"
import { useSurface } from "@/lib/store"
import type { Asset, Priority, Scope } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Split } from "./launch-flow"
import { GUIDED_STEPS, LaunchPanel, Message } from "./launch-parts"

const SCOPES = [
  { value: "In scope", label: "In", main: true },
  { value: "Review", label: "Review" },
  { value: "Out of scope", label: "Out" },
] as const satisfies readonly { value: Scope; label: string; main?: boolean }[]

const PRIORITIES = (["Critical", "High", "Medium", "Low"] as const).map((value) => ({ value, label: <SeverityLabel value={value} /> }))

/** A host the scan missed, typed in above the list. */
function AddHost({ domain, hosts, onAdded }: { domain: string; hosts: string[]; onAdded: (host: string) => void }) {
  const { addDraftAsset } = useSurface()
  const [input, setInput] = React.useState("")
  const [checked, setChecked] = React.useState(false)
  const host = parseRootDomain(input).domain
  const problem = !host ? `Try something like api.${domain}` : !host.endsWith(`.${domain}`) ? `It must end in .${domain}` : hosts.includes(host) ? "Already in the list" : null
  const invalid = checked && !!problem

  const add = (e: React.FormEvent) => {
    e.preventDefault()
    if (problem || !host) return setChecked(true)
    const error = addDraftAsset(host)
    if (error) return void toast.error(error)
    setInput("")
    setChecked(false)
    onAdded(host)
  }

  return (
    <form onSubmit={add} noValidate>
      <div className="mb-2 flex h-4 items-center justify-between gap-4">
        <Label htmlFor="missed-host" className="shrink-0 text-xs">
          Add a missed host
        </Label>
        {invalid && (
          <Message id="missed-host-note" icon={CircleAlertIcon} tone="text-negative" alert>
            {problem}
          </Message>
        )}
        {!problem && (
          <Message icon={CircleCheckIcon} tone="text-positive">
            Ready to add
          </Message>
        )}
      </div>
      <div className="flex gap-2">
        <Input
          id="missed-host"
          value={input}
          onChange={(e) => {
            setInput(e.target.value)
            setChecked(false)
          }}
          aria-invalid={invalid}
          aria-describedby={invalid ? "missed-host-note" : undefined}
          placeholder={`api.${domain}`}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className="h-11 px-3.5 font-mono text-sm md:text-sm"
        />
        <Button type="submit" variant="outline" className="h-11 px-4">
          <PlusIcon /> Add
        </Button>
      </div>
    </form>
  )
}

function HostRow({ asset, fresh, onChange }: { asset: Asset; fresh: boolean; onChange: (patch: Partial<Asset>) => void }) {
  const out = asset.scope === "Out of scope"
  const online = asset.reach === "HTTP reachable"
  return (
    <li
      ref={fresh ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
      className={cn("flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3 transition-colors sm:flex-nowrap", asset.scope === "In scope" && "bg-primary/6")}
    >
      <div className={cn("w-full min-w-0 transition-opacity sm:flex-1", out && "opacity-45")}>
        <p className="truncate font-mono text-[13px] font-medium text-foreground" title={asset.host}>
          {asset.host}
        </p>
        <div className="mt-1 flex items-center gap-3 text-xs text-muted-foreground">
          <StatusDot tone={online ? "positive" : "quiet"}>{online ? "Online" : "No website"}</StatusDot>
          <span className="truncate font-mono">{asset.ip}</span>
        </div>
      </div>
      <OptionSelect<Priority>
        value={asset.priority}
        label={`Priority for ${asset.host}`}
        className="w-29 shrink-0"
        options={PRIORITIES}
        onChange={(priority) => onChange({ priority })}
      />
      <Segmented<Scope> value={asset.scope} label={`Scope for ${asset.host}`} options={SCOPES} onChange={(scope) => onChange({ scope })} className="w-44" />
    </li>
  )
}

export function ScanReview({ toBackground }: { toBackground: () => void }) {
  const { scan, updateDraftAsset, startGuidedAssessment } = useSurface()
  const [busy, setBusy] = React.useState(false)
  const [added, setAdded] = React.useState<string | null>(null)
  if (!scan) return null
  const count = (scope: Scope) => scan.assets.filter((a) => a.scope === scope).length
  const chosen = count("In scope")

  const start = async () => {
    setBusy(true)
    const error = await startGuidedAssessment()
    setBusy(false)
    if (error) toast.error(error)
  }

  return (
    <div className="grid h-[min(40rem,90vh)] md:grid-cols-[19rem_minmax(0,1fr)]">
      <LaunchPanel target={scan.domain} steps={GUIDED_STEPS} at={2}>
        <Split
          parts={[
            { label: "In scope", count: chosen, color: "var(--vivid-green)" },
            { label: "Review", count: count("Review"), color: "var(--vivid-amber)" },
            { label: "Out", count: count("Out of scope"), color: "var(--vivid-grey)" },
          ]}
        />
      </LaunchPanel>
      <div className="flex min-h-0 min-w-0 flex-col gap-5 p-6">
        <div className="pr-8">
          <DialogTitle className="text-2xl font-semibold tracking-tight">Pick your targets</DialogTitle>
          <DialogDescription className="mt-1">Only hosts in scope are scanned.</DialogDescription>
        </div>
        <AddHost domain={scan.domain} hosts={scan.assets.map((a) => a.host)} onAdded={setAdded} />
        <div className="min-h-0 flex-1 overflow-hidden rounded-xl border">
          {scan.assets.length === 0 ? (
            <p className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">No hosts were found. Add the ones you want scanned.</p>
          ) : (
            <ul className="h-full divide-y overflow-y-auto overscroll-contain">
              {scan.assets.map((a, i) => (
                <HostRow key={a.id} asset={a} fresh={a.host === added} onChange={(patch) => updateDraftAsset(i, patch)} />
              ))}
            </ul>
          )}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" className="h-12 px-5" onClick={toBackground}>
            Finish later
          </Button>
          <Button disabled={busy || chosen === 0} onClick={start} className="h-12 flex-1 text-base font-semibold">
            {busy ? "Starting..." : chosen === 0 ? "Pick at least one host" : <>Scan {chosen} {chosen === 1 ? "host" : "hosts"} <ArrowRightIcon /></>}
          </Button>
        </div>
      </div>
    </div>
  )
}
