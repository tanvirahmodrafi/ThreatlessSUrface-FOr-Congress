// Starting a deep scan of one host: as an outsider, or signed in.

import * as React from "react"
import { ArrowRightIcon, CircleAlertIcon, CircleCheckIcon, GlobeIcon, KeyRoundIcon, TriangleAlertIcon } from "lucide-react"
import { toast } from "sonner"
import { OptionSelect } from "@/components/surface/option-select"
import { Button } from "@/components/ui/button"
import { DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { assetById, findingsFor, matchedProfile, scopeCovers } from "@/lib/helpers"
import { useSurface } from "@/lib/store"
import type { AuthProfile } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Converge } from "./launch-flow"
import { LaunchPanel, Message, PickCards, type LaunchStep, type Pick } from "./launch-parts"

type Access = "outside" | "login"

const ACCESS: Pick<Access>[] = [
  { value: "outside", title: "Outsider", icon: GlobeIcon, description: "Tests what anyone online can reach." },
  { value: "login", title: "Signed in", icon: KeyRoundIcon, description: "Also tests what is behind a login." },
]

const STATUS: Record<AuthProfile["status"], { text: string; tone: string }> = {
  Verified: { text: "Works", tone: "text-positive" },
  Inconclusive: { text: "Not tested", tone: "text-muted-foreground" },
  Expired: { text: "Expired", tone: "text-negative" },
  Failed: { text: "Failed", tone: "text-negative" },
}

function LoginRow({ profile }: { profile?: AuthProfile }) {
  return (
    <span className="flex w-full min-w-0 items-center gap-3 text-left">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-foreground/[0.07]">
        <KeyRoundIcon className="size-4 text-foreground" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] leading-5 font-medium text-foreground">{profile?.name ?? "No saved logins"}</span>
        <span className="block truncate text-xs leading-4 text-muted-foreground">{profile?.scope ?? "Add one in Auth profiles"}</span>
      </span>
      {profile && <span className={cn("shrink-0 text-xs font-medium", STATUS[profile.status].tone)}>{STATUS[profile.status].text}</span>}
    </span>
  )
}

/** Why this login cannot be used on this host, if it cannot. */
function problemWith(profile: AuthProfile | undefined, host: string) {
  if (!profile) return "Add a login in Auth profiles first"
  if (!scopeCovers(profile.scope, host)) return "This login is for another host"
  if (profile.status === "Inconclusive") return "Test this login first"
  if (profile.status !== "Verified") return "This login did not work"
  return null
}

export function DeepStart({ assetId }: { assetId: string }) {
  const { allData: data, startDeep, testProfile } = useSurface()
  const asset = assetById(data, assetId)
  const match = matchedProfile(data.profiles, asset)
  const [access, setAccess] = React.useState<Access>(match ? "login" : "outside")
  const [profileId, setProfileId] = React.useState(match?.id ?? data.profiles[0]?.id ?? "none")
  const [checked, setChecked] = React.useState(false)
  const [testing, setTesting] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  if (!asset) return null

  const inScope = asset.scope === "In scope"
  const signedIn = access === "login"
  const profile = data.profiles.find((p) => p.id === profileId)
  const problem = signedIn ? problemWith(profile, asset.host) : null

  const steps: LaunchStep[] = [
    { label: "Technology fingerprint" },
    ...(signedIn ? [{ label: "Your login goes along", yours: true }] : []),
    { label: "Known weakness checks" },
    { label: "In-depth attack testing" },
  ]

  const test = async () => {
    if (!profile) return
    setTesting(true)
    const result = await testProfile(profile.id)
    setTesting(false)
    if (result === "Inconclusive") toast.error("Could not test this login")
  }

  const start = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy || !inScope) return
    if (problem) return setChecked(true)
    setBusy(true)
    const error = await startDeep(asset.id, signedIn ? profileId : undefined)
    setBusy(false)
    if (error) toast.error(error)
  }

  return (
    <form onSubmit={start} noValidate>
      <div className="grid max-h-[92vh] overflow-y-auto md:min-h-[30rem] md:grid-cols-[19rem_minmax(0,1fr)]">
        <LaunchPanel target={asset.host} steps={steps}>
          <Converge
            known={[
              ["Open ports", asset.ports.length],
              ["Pages", asset.endpoints.length],
              ["Inputs", asset.params.length],
              ["Findings", findingsFor(data, asset.id).length],
            ]}
          />
        </LaunchPanel>
        <div className="flex min-w-0 flex-col gap-6 p-6">
          <div>
            <DialogTitle className="text-2xl font-semibold tracking-tight">Deep scan</DialogTitle>
            <DialogDescription className="mt-1">Attack this one host from every side.</DialogDescription>
          </div>
          <div className="space-y-5">
            <div>
              {/* Messages sit beside the labels, so they never change the size of the window. */}
              <div className="mb-2 flex h-4 items-center justify-between gap-4">
                <p className="shrink-0 text-xs font-medium">Test as</p>
                {inScope ? (
                  <Message icon={TriangleAlertIcon} tone="text-warning">
                    Real attacks, only with permission
                  </Message>
                ) : (
                  <Message icon={CircleAlertIcon} tone="text-negative" alert>
                    Not in scope. Change it with Edit first
                  </Message>
                )}
              </div>
              <PickCards value={access} onChange={setAccess} label="Test as" picks={ACCESS} />
            </div>
            {/* Always here, so choosing a card never moves anything. */}
            <div className={cn("transition-opacity duration-200", !signedIn && "opacity-40")}>
              <div className="mb-2 flex h-4 items-center justify-between gap-4">
                <p className="text-xs font-medium">Login</p>
                {signedIn &&
                  (problem ? (
                    <Message key={problem} icon={checked ? CircleAlertIcon : TriangleAlertIcon} tone={checked ? "text-negative" : "text-warning"} alert={checked}>
                      {problem}
                    </Message>
                  ) : (
                    <Message icon={CircleCheckIcon} tone="text-positive">
                      Ready to use on this host
                    </Message>
                  ))}
              </div>
              <div className="flex items-stretch gap-2">
                <OptionSelect
                  label="Login"
                  value={profileId}
                  disabled={!signedIn || !profile}
                  onChange={(id) => {
                    setProfileId(id)
                    setChecked(false)
                  }}
                  options={data.profiles.length ? data.profiles.map((p) => ({ value: p.id, label: <LoginRow profile={p} /> })) : [{ value: "none", label: <LoginRow /> }]}
                  className="h-auto! min-w-0 flex-1 py-2 pr-3 pl-2.5 disabled:opacity-100 *:data-[slot=select-value]:line-clamp-none *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:flex-1"
                  itemClassName="py-2 [&>span:last-child]:w-full"
                />
                <Button type="button" variant="outline" className="h-auto w-20" disabled={!signedIn || !profile || testing} onClick={test}>
                  {testing ? "Testing" : "Test"}
                </Button>
              </div>
            </div>
          </div>
          <Button type="submit" disabled={busy || !inScope} className="mt-auto h-12 w-full text-base font-semibold">
            {busy ? "Starting..." : <>Start deep scan <ArrowRightIcon /></>}
          </Button>
        </div>
      </div>
    </form>
  )
}
