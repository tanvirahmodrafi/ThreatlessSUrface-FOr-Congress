import * as React from "react"
import { toast } from "sonner"
import { PageHeader, Panel } from "@/components/surface/primitives"
import { UsageMeter } from "@/components/surface/usage-meter"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { LoadingLine } from "@/components/shared/page-load"
import { useLoad } from "@/hooks/use-load"
import {
  checkDeepScanLimit,
  getPlanConfig,
  listAPIKeys,
  listUsers,
  updatePlanConfig,
  type PlanConfig,
} from "@/lib/api/product"
import { cn, errorText } from "@/lib/utils"

type LimitKey = "max_deep_scans_per_month" | "max_users" | "max_api_keys" | "max_domains" | "max_subdomains"
type Draft = Partial<Record<LimitKey | "plan_name", string>>

const LIMITS: { key: LimitKey; label: string; hint?: string }[] = [
  { key: "max_deep_scans_per_month", label: "Deep scans" },
  { key: "max_users", label: "Users", hint: "Active accounts" },
  { key: "max_api_keys", label: "API keys", hint: "Keys not revoked" },
  // The server stores these two but never checks them.
  { key: "max_domains", label: "Root domains", hint: "Not enforced yet" },
  { key: "max_subdomains", label: "Subdomains per domain", hint: "Not enforced yet" },
]

const PERIOD_MS = 30 * 24 * 60 * 60 * 1000

async function loadPlan() {
  // First, because this check is what starts a new 30-day period on the server when one is due.
  const deepScans = await checkDeepScanLimit()
  const [plan, users, keys] = await Promise.all([getPlanConfig(), listUsers({ status: "active", limit: 1 }), listAPIKeys()])
  // Counted the way the server counts them when it enforces the limit.
  const used: Partial<Record<LimitKey, number>> = {
    max_deep_scans_per_month: deepScans.used,
    max_users: users.total,
    max_api_keys: keys.filter((k) => !k.is_revoked).length,
  }
  return { plan, used }
}

function resetText(plan: PlanConfig) {
  if (!plan.current_period_start) return "Every 30 days"
  const date = new Date(new Date(plan.current_period_start).getTime() + PERIOD_MS)
  return `Resets ${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`
}

const ROW = "grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-x-6 gap-y-3 px-5 py-3.5 md:grid-cols-[13rem_minmax(0,1fr)_7rem]"

export default function PlanPage() {
  const { data, error, loading, reload } = useLoad(loadPlan)
  const [saved, setSaved] = React.useState<PlanConfig | null>(null)
  const [draft, setDraft] = React.useState<Draft>({})
  const [saving, setSaving] = React.useState(false)

  const plan = saved ?? data?.plan
  const set = (key: keyof Draft, value: string) => setDraft((d) => ({ ...d, [key]: value }))

  const name = draft.plan_name ?? plan?.plan_name ?? ""
  const limits = LIMITS.map((l) => {
    const text = draft[l.key] ?? String(plan?.[l.key] ?? "")
    const value = /^\d{1,9}$/.test(text.trim()) ? Number(text) : null
    return { ...l, text, value }
  })

  const changes: Partial<PlanConfig> = {}
  if (plan) {
    if (name.trim() !== plan.plan_name) changes.plan_name = name.trim()
    for (const l of limits) if (l.value !== null && l.value !== plan[l.key]) changes[l.key] = l.value
  }
  const valid = name.trim() !== "" && limits.every((l) => l.value !== null)
  const dirty = Object.keys(changes).length > 0 || !valid

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!valid || !dirty) return
    setSaving(true)
    try {
      setSaved(await updatePlanConfig(changes))
      setDraft({})
      toast.success("Plan updated")
    } catch (err) {
      toast.error("Could not save the plan", { description: errorText(err) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <PageHeader title="Plan" description="What this organization can use, and how much is left." />
      <Panel>
        {plan ? (
          <form onSubmit={save}>
            <fieldset disabled={saving} className="min-w-0 divide-y">
              <div className={ROW}>
                <Label htmlFor="plan-name" className="text-[13px] font-medium">
                  Plan name
                </Label>
                <Input
                  id="plan-name"
                  className="col-span-2 md:col-span-1 md:col-start-3 md:-ml-24 md:w-52"
                  value={name}
                  aria-invalid={name.trim() === ""}
                  onChange={(e) => set("plan_name", e.target.value)}
                />
              </div>
              {limits.map((l) => {
                const used = data?.used[l.key]
                return (
                  <div key={l.key} className={ROW}>
                    <div className="min-w-0">
                      <Label htmlFor={l.key} className="text-[13px] font-medium">
                        {l.label}
                      </Label>
                      <div className="mt-0.5 text-xs text-quiet">{l.key === "max_deep_scans_per_month" ? resetText(plan) : l.hint}</div>
                    </div>
                    {used !== undefined && (
                      <div className="order-last col-span-2 flex items-center gap-4 md:order-none md:col-span-1">
                        <div className="min-w-0 flex-1">
                          <UsageMeter used={used} limit={l.value ?? plan[l.key]} label={`${l.label} used`} />
                        </div>
                        <span className="w-28 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
                          <Usage used={used} limit={l.value ?? plan[l.key]} />
                        </span>
                      </div>
                    )}
                    <Input
                      id={l.key}
                      inputMode="numeric"
                      autoComplete="off"
                      className="text-right tabular-nums md:col-start-3"
                      value={l.text}
                      aria-invalid={l.value === null}
                      title={l.value === null ? "Enter a whole number, 0 or more" : undefined}
                      onChange={(e) => set(l.key, e.target.value)}
                    />
                  </div>
                )
              })}
            </fieldset>
            <div className="flex min-h-14 items-center justify-end gap-2 border-t px-5 py-3">
              <span role="status" className={cn("mr-auto text-xs", valid ? "text-quiet" : "text-negative")}>
                {!valid ? "Fill in a name and whole numbers" : dirty ? "Unsaved changes" : ""}
              </span>
              {dirty && (
                <Button type="button" variant="ghost" disabled={saving} onClick={() => setDraft({})}>
                  Discard
                </Button>
              )}
              <Button type="submit" disabled={saving || !dirty || !valid}>
                {saving ? "Saving..." : "Save changes"}
              </Button>
            </div>
          </form>
        ) : error ? (
          <div role="alert" className="flex items-center justify-between gap-3 px-5 py-4 text-xs">
            <span className="min-w-0 truncate">Could not load the plan: {error}</span>
            <Button variant="ghost" size="sm" disabled={loading} onClick={reload}>
              Try again
            </Button>
          </div>
        ) : (
          <LoadingLine />
        )}
      </Panel>
    </>
  )
}

/** "13 left", or how far over the limit things already are. */
function Usage({ used, limit }: { used: number; limit: number }) {
  if (used > limit) return <span className="font-medium text-negative">{used - limit} over</span>
  return (
    <>
      <span className="font-medium text-foreground">{used.toLocaleString("en-US")}</span> used, {(limit - used).toLocaleString("en-US")} left
    </>
  )
}
