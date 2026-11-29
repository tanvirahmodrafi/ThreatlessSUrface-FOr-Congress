import * as React from "react"
import { toast } from "sonner"
import { CalendarRangeIcon, LoaderIcon, PowerIcon, PowerOffIcon, RotateCcwIcon, SaveIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { updateDocsSettings, type DocsClosedReason, type DocsSettings } from "@/lib/api/docs"
import { formatWhen } from "@/lib/docs"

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

export function VisibilityPanel({ status, onChange }: { status: DocsStatus; onChange: (s: DocsStatus) => void }) {
  const s = status.settings
  const [enabled, setEnabled] = React.useState(s.enabled)
  const [showStats, setShowStats] = React.useState(s.show_live_stats)
  const [mode, setMode] = React.useState<Mode>(s.start_at || s.end_at ? "window" : "always")
  const [start, setStart] = React.useState(toLocalInput(s.start_at))
  const [end, setEnd] = React.useState(toLocalInput(s.end_at))
  const [duration, setDuration] = React.useState("72")
  const [unit, setUnit] = React.useState<"hours" | "days">("hours")
  const [saving, setSaving] = React.useState(false)

  const reset = React.useCallback((next: DocsSettings) => {
    setEnabled(next.enabled)
    setShowStats(next.show_live_stats)
    setMode(next.start_at || next.end_at ? "window" : "always")
    setStart(toLocalInput(next.start_at))
    setEnd(toLocalInput(next.end_at))
  }, [])

  const durationEnd = React.useMemo(() => {
    const n = Number(duration)
    if (!start || !Number.isFinite(n) || n <= 0) return null
    return new Date(new Date(start).getTime() + n * (unit === "days" ? 86_400_000 : 3_600_000)).toISOString()
  }, [start, duration, unit])

  const save = async (next: Pick<DocsSettings, "enabled" | "start_at" | "end_at" | "show_live_stats">, done = "Visibility saved") => {
    setSaving(true)
    try {
      const res = await updateDocsSettings(next)
      onChange(res)
      reset(res.settings)
      toast.success(done)
    } catch (e) {
      toast.error(String(e instanceof Error ? e.message : e).replace(/^\d+:/, ""))
    } finally {
      setSaving(false)
    }
  }

  const submit = () => {
    let start_at: string | null = null
    let end_at: string | null = null
    if (mode === "window") {
      start_at = fromLocalInput(start)
      end_at = fromLocalInput(end)
    } else if (mode === "duration") {
      if (!durationEnd) return toast.error("Set a start time and a positive duration")
      start_at = fromLocalInput(start)
      end_at = durationEnd
    }
    if (start_at && end_at && new Date(end_at) <= new Date(start_at)) {
      return toast.error("The end of the window must be after its start")
    }
    void save({ enabled, start_at, end_at, show_live_stats: showStats })
  }

  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_22rem]">
      <Card>
        <CardContent className="space-y-8 p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <Label htmlFor="docs-enabled" className="text-sm font-medium">
                Public visibility
              </Label>
              <p className="mt-1 text-xs text-muted-foreground">
                Off means /docs shows "Not available" to everyone except admins, whatever the schedule says.
              </p>
            </div>
            <Switch id="docs-enabled" checked={enabled} onCheckedChange={setEnabled} />
          </div>

          <div className="space-y-3">
            <Label className="text-sm font-medium">Schedule</Label>
            <RadioGroup value={mode} onValueChange={(v) => setMode(v as Mode)} className="grid gap-2 sm:grid-cols-3">
              {(
                [
                  ["always", "Always", "While visibility is on"],
                  ["window", "Date window", "Between a start and an end"],
                  ["duration", "Duration", "For a set time from a start"],
                ] as const
              ).map(([value, label, hint]) => (
                <Label
                  key={value}
                  htmlFor={`mode-${value}`}
                  className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5"
                >
                  <RadioGroupItem id={`mode-${value}`} value={value} className="mt-0.5" />
                  <span>
                    <span className="block text-sm font-medium">{label}</span>
                    <span className="block text-xs font-normal text-muted-foreground">{hint}</span>
                  </span>
                </Label>
              ))}
            </RadioGroup>

            {mode !== "always" && (
              <div className="grid gap-4 pt-2 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="docs-start">Start</Label>
                  <Input id="docs-start" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
                  {mode === "window" && <p className="text-xs text-muted-foreground">Empty means open from now.</p>}
                </div>
                {mode === "window" ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="docs-end">End</Label>
                    <Input id="docs-end" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
                    <p className="text-xs text-muted-foreground">Empty means no end.</p>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Label htmlFor="docs-duration">Duration</Label>
                    <div className="flex gap-2">
                      <Input
                        id="docs-duration"
                        type="number"
                        min={1}
                        value={duration}
                        onChange={(e) => setDuration(e.target.value)}
                        className="w-28"
                      />
                      <Select value={unit} onValueChange={(v) => setUnit(v as "hours" | "days")}>
                        <SelectTrigger className="w-28">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="hours">hours</SelectItem>
                          <SelectItem value="days">days</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {durationEnd ? `Ends ${formatWhen(durationEnd)}` : "Set a start to see the end time."}
                    </p>
                  </div>
                )}
              </div>
            )}
            <p className="text-xs text-muted-foreground">Times are in your timezone ({tz}).</p>
          </div>

          <div className="flex items-start justify-between gap-4">
            <div>
              <Label htmlFor="docs-stats" className="text-sm font-medium">
                Show platform counts publicly
              </Label>
              <p className="mt-1 text-xs text-muted-foreground">
                Scans run, assets, findings, users and events, read live from the database. Off by default because they
                describe your customers' usage. Engine version and API endpoints are always shown.
              </p>
            </div>
            <Switch id="docs-stats" checked={showStats} onCheckedChange={setShowStats} />
          </div>

          <div className="flex justify-end gap-2 border-t pt-6">
            <Button variant="ghost" onClick={() => reset(s)} disabled={saving}>
              Discard
            </Button>
            <Button onClick={submit} disabled={saving}>
              {saving ? <LoaderIcon className="animate-spin" /> : <SaveIcon />}
              Save visibility
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="space-y-4">
        <Card>
          <CardContent className="space-y-3 p-5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">Right now</span>
              <StatusBadge status={status} />
            </div>
            <p className="text-sm text-muted-foreground">{statusSentence(status)}</p>
            {s.updated_by_email && (
              <p className="text-xs text-muted-foreground">
                Last changed by {s.updated_by_email}, {formatWhen(s.updated_at)}
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="space-y-2 p-5">
            <span className="text-sm font-medium">Quick actions</span>
            <Button
              variant="outline"
              className="w-full justify-start"
              disabled={saving}
              onClick={() => void save({ enabled: true, start_at: null, end_at: null, show_live_stats: s.show_live_stats }, "Docs are public now")}
            >
              <PowerIcon /> Make public now, no end
            </Button>
            <Button
              variant="outline"
              className="w-full justify-start"
              disabled={saving}
              onClick={() => void save({ ...s, enabled: false }, "Docs are hidden")}
            >
              <PowerOffIcon /> Hide now
            </Button>
            <Button
              variant="outline"
              className="w-full justify-start"
              disabled={saving}
              onClick={() => void save({ ...s, enabled: true, ...defaultDocsWindow() }, "Default window restored")}
            >
              <RotateCcwIcon /> Reset to June 10–14 window
            </Button>
            <p className="flex items-start gap-1.5 pt-1 text-xs text-muted-foreground">
              <CalendarRangeIcon className="mt-0.5 size-3 shrink-0" />
              Default: {formatWhen(defaultDocsWindow().start_at)} to {formatWhen(defaultDocsWindow().end_at)}
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
