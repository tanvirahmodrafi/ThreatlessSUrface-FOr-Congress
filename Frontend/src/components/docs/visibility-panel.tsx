import * as React from "react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Panel } from "@/components/surface/primitives"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { updateDocsSettings, type DocsClosedReason, type DocsSettings } from "@/lib/api/docs"
import { formatWhen } from "@/lib/docs"
import { cn, errorText } from "@/lib/utils"

type Mode = "always" | "window" | "duration"

export interface DocsStatus {
  settings: DocsSettings
  available: boolean
  reason: DocsClosedReason | ""
}

/** `<input type="datetime-local">` speaks the browser's local time, without a zone. */
function toLocalInput(iso: string | null) {
  if (!iso) return ""
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function fromLocalInput(v: string) {
  return v ? new Date(v).toISOString() : null
}

/** Mirrors product.DefaultDocsWindow: June 10 00:00 – June 14 23:59:59 UTC of the next window not yet over. */
export function defaultDocsWindow(now = new Date()) {
  let year = now.getUTCFullYear()
  if (now.getTime() > Date.UTC(year, 5, 14, 23, 59, 59)) year++
  return {
    start_at: new Date(Date.UTC(year, 5, 10, 0, 0, 0)).toISOString(),
    end_at: new Date(Date.UTC(year, 5, 14, 23, 59, 59)).toISOString(),
  }
}

export function StatusBadge({ status }: { status: DocsStatus }) {
  if (status.available) return <Badge variant="success">Public</Badge>
  if (status.reason === "scheduled") return <Badge variant="info">Scheduled</Badge>
  if (status.reason === "ended") return <Badge variant="secondary">Window ended</Badge>
  return <Badge variant="secondary">Off</Badge>
}

function statusSentence(status: DocsStatus) {
  const { settings: s } = status
  if (status.available) {
    return s.end_at ? `Anyone with the link can view /docs until ${formatWhen(s.end_at)}.` : "Anyone with the link can view /docs, with no end date."
  }
  if (status.reason === "scheduled") return `Opens to the public ${formatWhen(s.start_at)}.`
  if (status.reason === "ended") return `The window closed ${formatWhen(s.end_at)}. Visitors see a "showcase has ended" page.`
  return "Visitors see a \"Not available\" page. Admins can still preview it."
}

/** One setting: what it is on the left, its control on the right. */
function SettingRow({
  label,
  hint,
  htmlFor,
  control,
  children,
}: {
  label: string
  hint: React.ReactNode
  htmlFor?: string
  control: React.ReactNode
  /** Extra fields, under the row. */
  children?: React.ReactNode
}) {
  return (
    <div className="px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
        <div className="min-w-0">
          <Label htmlFor={htmlFor} className="text-[13px] font-medium">
            {label}
          </Label>
          <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
        </div>
        {control}
      </div>
      {children}
    </div>
  )
}

export function VisibilityPanel({ status, onChange }: { status: DocsStatus; onChange: (s: DocsStatus) => void }) {
  const s = status.settings
  const savedMode: Mode = s.start_at || s.end_at ? "window" : "always"
  const [enabled, setEnabled] = React.useState(s.enabled)
  const [showStats, setShowStats] = React.useState(s.show_live_stats)
  const [mode, setMode] = React.useState<Mode>(savedMode)
  // The fields on show. They stay while the area folds away, so it does not empty first.
  const [fields, setFields] = React.useState<Exclude<Mode, "always">>("window")
  const [start, setStart] = React.useState(toLocalInput(s.start_at))
  const [end, setEnd] = React.useState(toLocalInput(s.end_at))
  const [duration, setDuration] = React.useState("72")
  const [unit, setUnit] = React.useState<"hours" | "days">("hours")
  const [saving, setSaving] = React.useState(false)

  const pickMode = (next: Mode) => {
    setMode(next)
    if (next !== "always") setFields(next)
    // A duration needs a start, and "from now" is the usual one.
    if (next === "duration" && !start) setStart(toLocalInput(new Date().toISOString()))
  }

  const reset = (next: DocsSettings) => {
    setEnabled(next.enabled)
    setShowStats(next.show_live_stats)
    setMode(next.start_at || next.end_at ? "window" : "always")
    if (next.start_at || next.end_at) setFields("window")
    setStart(toLocalInput(next.start_at))
    setEnd(toLocalInput(next.end_at))
  }

  const dirty =
    enabled !== s.enabled ||
    showStats !== s.show_live_stats ||
    mode !== savedMode ||
    (mode === "window" && (start !== toLocalInput(s.start_at) || end !== toLocalInput(s.end_at)))

  const hours = Number(duration) * (unit === "days" ? 24 : 1)
  const durationEnd = start && hours > 0 ? new Date(new Date(start).getTime() + hours * 3_600_000).toISOString() : null

  // The field shows minutes only, so an untouched time keeps the seconds it was saved with.
  const toIso = (text: string, saved: string | null) => (text === toLocalInput(saved) ? saved : fromLocalInput(text))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving || !dirty) return
    let start_at: string | null = null
    let end_at: string | null = null
    if (mode === "window") {
      start_at = toIso(start, s.start_at)
      end_at = toIso(end, s.end_at)
    } else if (mode === "duration") {
      if (!durationEnd) return void toast.error("Set a start time and a positive duration")
      start_at = fromLocalInput(start)
      end_at = durationEnd
    }
    if (start_at && end_at && new Date(end_at) <= new Date(start_at)) {
      return void toast.error("The end must be after the start")
    }
    setSaving(true)
    try {
      const res = await updateDocsSettings({ enabled, start_at, end_at, show_live_stats: showStats })
      onChange(res)
      reset(res.settings)
      toast.success("Visibility saved")
    } catch (err) {
      toast.error("Could not save", { description: errorText(err) })
    } finally {
      setSaving(false)
    }
  }

  const fillDefaultWindow = () => {
    const w = defaultDocsWindow()
    setStart(toLocalInput(w.start_at))
    setEnd(toLocalInput(w.end_at))
  }

  return (
    <form onSubmit={(e) => void submit(e)}>
      <Panel className="divide-y">
        <SettingRow
          label="Public"
          htmlFor="docs-enabled"
          hint={statusSentence(status)}
          control={<Switch id="docs-enabled" checked={enabled} onCheckedChange={setEnabled} />}
        />

        <SettingRow
          label="Schedule"
          hint={mode === "always" ? "Open for as long as it is public." : `Times are in ${Intl.DateTimeFormat().resolvedOptions().timeZone}.`}
          control={
            <Tabs value={mode} onValueChange={(v) => pickMode(v as Mode)}>
              <TabsList aria-label="Schedule">
                <TabsTrigger value="always" className="px-3 text-xs">
                  Always
                </TabsTrigger>
                <TabsTrigger value="window" className="px-3 text-xs">
                  Dates
                </TabsTrigger>
                <TabsTrigger value="duration" className="px-3 text-xs">
                  Duration
                </TabsTrigger>
              </TabsList>
            </Tabs>
          }
        >
          <div
            inert={mode === "always"}
            className={cn(
              "grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none",
              mode === "always" ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr]",
            )}
          >
            {/* The side padding leaves room for focus rings, which the clipping would cut. */}
            <div className="-mx-1 min-h-0 overflow-hidden px-1">
              <div className="grid gap-4 pt-4 pb-1 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="docs-start">Start</Label>
                  <Input id="docs-start" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
                  {fields === "window" && <p className="text-xs text-quiet">Empty means now.</p>}
                </div>
                {fields === "window" ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="docs-end">End</Label>
                    <Input id="docs-end" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
                    <div className="flex justify-between gap-3 text-xs text-quiet">
                      Empty means no end.
                      <button
                        type="button"
                        onClick={fillDefaultWindow}
                        className="rounded-sm text-primary-fg outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        Use June 10-14
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Label htmlFor="docs-duration">Lasts</Label>
                    <div className="flex gap-2">
                      <Input id="docs-duration" type="number" min={1} value={duration} onChange={(e) => setDuration(e.target.value)} />
                      <Select value={unit} onValueChange={(v) => setUnit(v as "hours" | "days")}>
                        <SelectTrigger aria-label="Unit" className="w-28 shrink-0">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="hours">hours</SelectItem>
                          <SelectItem value="days">days</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <p className="text-xs text-quiet">{durationEnd ? `Ends ${formatWhen(durationEnd)}` : "Set a start and a length."}</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </SettingRow>

        <SettingRow
          label="Show platform counts"
          htmlFor="docs-stats"
          hint="Scans, assets, findings and users. These describe your customers' usage."
          control={<Switch id="docs-stats" checked={showStats} onCheckedChange={setShowStats} />}
        />

        <div className="flex min-h-14 flex-wrap items-center justify-end gap-2 px-5 py-3">
          <span role="status" className="mr-auto text-xs text-quiet">
            {dirty ? "Unsaved changes" : s.updated_by_email && `Last changed by ${s.updated_by_email}, ${formatWhen(s.updated_at)}`}
          </span>
          {dirty && (
            <Button type="button" variant="ghost" onClick={() => reset(s)} disabled={saving}>
              Discard
            </Button>
          )}
          <Button type="submit" disabled={saving || !dirty}>
            {saving ? "Saving..." : "Save visibility"}
          </Button>
        </div>
      </Panel>
    </form>
  )
}
