// Starting a scan: which domain, who picks the hosts, and how hard it goes.

import * as React from "react"
import {
  ArrowRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  FlameIcon,
  GaugeIcon,
  LayersIcon,
  RefreshCwIcon,
  RocketIcon,
  SlidersHorizontalIcon,
  TimerIcon,
  TriangleAlertIcon,
  TurtleIcon,
  VenetianMaskIcon,
  ZapIcon,
  type LucideIcon,
} from "lucide-react"
import { toast } from "sonner"
import { OptionSelect } from "@/components/surface/option-select"
import { Button } from "@/components/ui/button"
import { DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { listScanProfiles, type ScanProfile } from "@/lib/api/profiles"
import { curve } from "@/lib/curve"
import { parseRootDomain } from "@/lib/helpers"
import { useSurface } from "@/lib/store"
import { cn } from "@/lib/utils"
import { GUIDED_STEPS, LaunchPanel, Message, PickCards, type LaunchStep, type Pick } from "./launch-parts"

type Mode = "Autopilot" | "Guided"

const MODES: Pick<Mode>[] = [
  { value: "Autopilot", title: "Autopilot", icon: ZapIcon, description: "Finds every host and checks them all, start to finish." },
  { value: "Guided", title: "Guided", icon: SlidersHorizontalIcon, description: "Finds every host, then you choose which ones to check." },
]

/** The server's profiles in plain words, in the order they are offered. */
const PROFILES: Record<string, { icon: LucideIcon; description: string; warning?: string }> = {
  full: { icon: LayersIcon, description: "Every check, at a balanced speed" },
  quick: { icon: TimerIcon, description: "Only the most important checks" },
  continuous: { icon: RefreshCwIcon, description: "Only what changed since the last scan" },
  stealth: { icon: TurtleIcon, description: "Every check, slowly, so you are not rate limited" },
  "stealth-max": { icon: VenetianMaskIcon, description: "The slowest, sees what an outsider sees" },
  blast: { icon: FlameIcon, description: "Every check, at high speed" },
  "blast-max": {
    icon: RocketIcon,
    description: "Everything, as fast as possible",
    warning: "Heavy traffic, only for targets that expect it",
  },
}

const ORDER = Object.keys(PROFILES)
const place = (p: ScanProfile) => (ORDER.includes(p.name) ? ORDER.indexOf(p.name) : ORDER.length)
const nameOf = (name: string) => (name.charAt(0).toUpperCase() + name.slice(1)).replace("-", " ")

const SPEEDS = ["Very slow", "Slow", "Normal", "Fast", "Very fast"]
/** Threads at which each next speed starts. */
const FASTER = [4, 8, 25, 45]

const levelOf = (threads: string) => FASTER.filter((t) => Number(threads) >= t).length

function Speed({ threads }: { threads: string }) {
  if (!Number(threads)) return null
  const level = levelOf(threads)
  return (
    <span className="flex w-20 shrink-0 flex-col items-end gap-1.5">
      <span className="text-[11px] leading-none text-muted-foreground">{SPEEDS[level]}</span>
      <span aria-hidden className="flex gap-0.5">
        {SPEEDS.map((s, i) => (
          <span key={s} className={cn("h-1 w-2.5 rounded-full", i > level ? "bg-foreground/12" : level === SPEEDS.length - 1 ? "bg-warning" : "bg-primary")} />
        ))}
      </span>
    </span>
  )
}

function ProfileRow({ profile }: { profile: ScanProfile }) {
  const known = PROFILES[profile.name]
  const Icon = known?.icon ?? GaugeIcon
  return (
    <span className="flex w-full min-w-0 items-center gap-3 text-left">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-foreground/[0.07]">
        <Icon className={cn("size-4", known?.warning ? "text-warning" : "text-foreground")} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] leading-5 font-medium text-foreground">{nameOf(profile.name)}</span>
        <span className="block truncate text-xs leading-4 text-muted-foreground">{known?.description ?? profile.description}</span>
      </span>
      <Speed threads={profile.threads} />
    </span>
  )
}

/** What each way of scanning goes through. */
const STEPS: Record<Mode, LaunchStep[]> = {
  Autopilot: [
    { label: "Subdomain enumeration" },
    { label: "DNS and HTTP probing" },
    { label: "Technology and service mapping" },
    { label: "Crawling and content discovery" },
    { label: "Exposure assessment" },
  ],
  Guided: GUIDED_STEPS,
}

const W = 320
const H = 96
/** Seconds one dash takes to move on, from the slowest profile to the fastest. */
const PACE = [7, 5, 3.2, 1.6, 0.8]

/** Everything narrowing down to what matters, moving as fast as the scan will. */
function Stream({ level }: { level: number }) {
  const along = (part: number) => {
    const y = (height: number) => (H - height) / 2 + height * part
    return [[0, y(H)], [W * 0.2, y(H)], [W * 0.55, y(H * 0.42)], [W * 0.68, y(H * 0.42)], [W, y(H * 0.12)]] as [number, number][]
  }
  return (
    <svg aria-hidden viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-24 w-full motion-safe:animate-[stream-in_1s_cubic-bezier(0.23,1,0.32,1)_both]">
      <defs>
        <linearGradient id="scan-stream" x1="0" x2="1">
          <stop offset="0" stopColor="var(--vivid-green)" stopOpacity="0.5" />
          <stop offset="0.3" stopColor="var(--vivid-green)" />
          <stop offset="0.65" stopColor="var(--vivid-mid)" />
          <stop offset="1" stopColor="var(--vivid-red)" />
        </linearGradient>
      </defs>
      <path d={`${curve(along(0))}L${curve(along(1).reverse()).slice(1)}Z`} fill="url(#scan-stream)" />
      {[0.14, 0.32, 0.5, 0.68, 0.86].map((part, i) => (
        <path
          key={part}
          d={curve(along(part))}
          fill="none"
          stroke="var(--vivid-line)"
          strokeWidth={1.25}
          strokeDasharray="16 104"
          className="motion-safe:animate-[stream-flow_3s_linear_infinite]"
          style={{ animationDuration: `${PACE[level]}s`, animationDelay: `${i * -0.7}s` }}
        />
      ))}
    </svg>
  )
}

export function ScanNew({ initialMode }: { initialMode: Mode }) {
  const { data, startScan } = useSurface()
  const [input, setInput] = React.useState("")
  // Nobody wants to be told off before they finish typing.
  const [checked, setChecked] = React.useState(false)
  const [mode, setMode] = React.useState<Mode>(initialMode)
  const [profiles, setProfiles] = React.useState<ScanProfile[]>([])
  const [profile, setProfile] = React.useState("full")
  const [busy, setBusy] = React.useState(false)
  const field = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    let alive = true
    listScanProfiles()
      .then((list) => {
        if (!alive) return
        setProfiles([...list].sort((a, b) => place(a) - place(b)))
        const preferred = list.find((p) => p.default) ?? list[0]
        if (preferred) setProfile(preferred.name)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  const { domain } = parseRootDomain(input)
  const running = !!domain && data.scans.some((s) => s.domain === domain && (s.status === "Running" || s.status === "Queued"))
  const invalid = checked && !domain
  const note = invalid
    ? { icon: CircleAlertIcon, tone: "text-negative", text: input.trim() ? "That is not a domain. Try example.com" : "Enter a domain to scan" }
    : running
      ? { icon: TriangleAlertIcon, tone: "text-warning", text: "A scan of this domain is already running" }
      : domain
        ? { icon: CircleCheckIcon, tone: "text-positive", text: "Ready to scan, subdomains included" }
        : null
  const warning = PROFILES[profile]?.warning

  const start = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    if (!domain) {
      setChecked(true)
      field.current?.focus()
      return
    }
    setBusy(true)
    const error = await startScan(domain, mode, profile)
    setBusy(false)
    if (error) toast.error(error)
  }

  return (
    <form onSubmit={start} noValidate>
      <div className="grid max-h-[92vh] overflow-y-auto md:grid-cols-[19rem_minmax(0,1fr)]">
        <LaunchPanel target={domain} placeholder="example.com" steps={STEPS[mode]}>
          <Stream level={levelOf(profiles.find((p) => p.name === profile)?.threads ?? "10")} />
        </LaunchPanel>
        <div className="flex min-w-0 flex-col gap-6 p-6">
        <div>
          <DialogTitle className="text-2xl font-semibold tracking-tight">New scan</DialogTitle>
          <DialogDescription className="mt-1">See what an attacker sees.</DialogDescription>
        </div>
        <div className="space-y-5">
          <div>
            {/* Messages sit beside the labels, so they never change the size of the window. */}
            <div className="mb-2 flex h-4 items-center justify-between gap-4">
              <Label htmlFor="scan-domain" className="text-xs">
                Domain
              </Label>
              {note && (
                <Message id="scan-domain-note" icon={note.icon} tone={note.tone} alert={invalid}>
                  {note.text}
                </Message>
              )}
            </div>
            <Input
              ref={field}
              id="scan-domain"
              autoFocus
              value={input}
              onChange={(e) => {
                setInput(e.target.value)
                setChecked(false)
              }}
              onBlur={() => input.trim() && setChecked(true)}
              aria-invalid={invalid}
              aria-describedby={note ? "scan-domain-note" : undefined}
              placeholder="example.com"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              className="h-14 px-4 font-mono text-lg md:text-lg"
            />
          </div>

          <PickCards value={mode} onChange={setMode} label="How to scan" picks={MODES} />

          {profiles.length > 0 && (
            <div>
              <div className="mb-2 flex h-4 items-center justify-between gap-4">
                <p className="text-xs font-medium">Intensity</p>
                {warning && (
                  <Message icon={TriangleAlertIcon} tone="text-warning">
                    {warning}
                  </Message>
                )}
              </div>
              <OptionSelect
                label="Intensity"
                value={profile}
                onChange={setProfile}
                options={profiles.map((p) => ({ value: p.name, label: <ProfileRow profile={p} /> }))}
                className="h-auto! w-full py-2 pr-3 pl-2.5 *:data-[slot=select-value]:line-clamp-none *:data-[slot=select-value]:flex-1"
                itemClassName="py-2 [&>span:last-child]:w-full"
              />
            </div>
          )}
        </div>
          <Button type="submit" disabled={busy} className="mt-auto h-12 w-full text-base font-semibold">
            {busy ? "Starting..." : <>Start {mode} scan <ArrowRightIcon /></>}
          </Button>
        </div>
      </div>
    </form>
  )
}
