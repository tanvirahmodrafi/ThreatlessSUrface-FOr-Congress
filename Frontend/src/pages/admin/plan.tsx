import * as React from "react"
import { toast } from "sonner"
import { LoaderIcon, SaveIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  getPlanConfig,
  updatePlanConfig,
  type PlanConfig,
} from "@/lib/api/product"

interface Field {
  key: keyof PlanConfig
  label: string
  description: string
  readOnly?: boolean
}

const FIELDS: Field[] = [
  { key: "plan_name", label: "Plan name", description: "Display name for this plan tier" },
  { key: "max_domains", label: "Max domains", description: "Maximum root domains allowed" },
  { key: "max_subdomains", label: "Max subdomains", description: "Subdomain limit per root domain" },
  { key: "max_deep_scans_per_month", label: "Max deep scans / month", description: "Monthly deep scan quota" },
  { key: "deep_scans_used", label: "Deep scans used", description: "Deep scans consumed this period", readOnly: true },
  { key: "max_users", label: "Max users", description: "Maximum user accounts" },
  { key: "max_api_keys", label: "Max API keys", description: "Maximum API keys" },
]

export default function PlanPage() {
  const [config, setConfig] = React.useState<PlanConfig | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [saving, setSaving] = React.useState(false)
  const [draft, setDraft] = React.useState<Record<string, string>>({})

  React.useEffect(() => {
    getPlanConfig()
      .then((c) => {
        setConfig(c)
        const d: Record<string, string> = {}
        for (const f of FIELDS) {
          d[f.key] = String(c[f.key] ?? "")
        }
        setDraft(d)
      })
      .catch(() => toast.error("Failed to load plan config"))
      .finally(() => setLoading(false))
  }, [])

  async function handleSave() {
    if (!config) return
    setSaving(true)
    try {
      const update: Record<string, unknown> = {}
      for (const f of FIELDS) {
        if (f.readOnly) continue
        const val = draft[f.key]
        if (f.key === "plan_name") {
          if (val !== String(config[f.key])) update[f.key] = val
        } else {
          const num = parseInt(val, 10)
          if (!isNaN(num) && num !== config[f.key]) update[f.key] = num
        }
      }
      if (Object.keys(update).length === 0) {
        toast.info("No changes to save")
        setSaving(false)
        return
      }
      const updated = await updatePlanConfig(update)
      setConfig(updated)
      toast.success("Plan updated")
    } catch (e) {
      toast.error(String(e))
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <LoaderIcon className="size-5 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (!config) {
    return (
      <div className="py-20 text-center text-muted-foreground">
        Plan configuration not available.
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold">Plan configuration</h2>
          <p className="text-sm text-muted-foreground">
            Manage limits and quotas for this organization.
          </p>
        </div>
        <Button size="sm" onClick={handleSave} disabled={saving}>
          {saving ? (
            <LoaderIcon className="mr-1 size-4 animate-spin" />
          ) : (
            <SaveIcon className="mr-1 size-4" />
          )}
          Save
        </Button>
      </div>

      <Card>
        <CardContent className="divide-y p-0">
          {FIELDS.map((f) => (
            <div key={f.key} className="flex items-center justify-between gap-4 px-4 py-4">
              <div className="min-w-0">
                <div className="text-sm font-medium">{f.label}</div>
                <div className="text-xs text-muted-foreground">{f.description}</div>
              </div>
              <Input
                className="h-8 w-40 text-right"
                value={draft[f.key] ?? ""}
                disabled={f.readOnly}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, [f.key]: e.target.value }))
                }
              />
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}
