import * as React from "react"
import { useTheme } from "@/components/theme-provider"
import { CircleCheckIcon, KeyRoundIcon, LoaderIcon, LockIcon, MoonIcon, PlusIcon, RefreshCwIcon, ShieldAlertIcon, SunIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { EmptyState, IconTile, KeyValue, Notice, PageHeader, Panel, PanelHeader, ProfileStatusPill } from "@/components/surface/primitives"
import { useSurface } from "@/lib/store"
import { useAuth } from "@/providers/auth-provider"
import { http } from "@/lib/api/http"
import { API_PREFIX } from "@/lib/api/prefix"

function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  confirmLabel: string
  onConfirm: () => void
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function AuthenticationPage() {
  const { data, openModal, testProfile, deleteProfile } = useSurface()
  const [pendingDelete, setPendingDelete] = React.useState<string | null>(null)
  const [testing, setTesting] = React.useState<string | null>(null)

  return (
    <>
      <PageHeader
        title="Authentication profiles"
        actions={
          <Button onClick={() => openModal({ type: "auth-edit" })}>
            <PlusIcon /> Create profile
          </Button>
        }
      />
      <Notice tone="positive" icon={LockIcon} className="mb-5">
        Credentials are encrypted by the engine and never returned to the browser. Saving profiles requires server.jwt.secret_signing_key to be set in tango-settings.yaml.
      </Notice>

      {data.profiles.length === 0 && (
        <Panel className="mb-5">
          <EmptyState
            icon={KeyRoundIcon}
            title="No authentication profiles yet"
            description="Create one to let deep scans test behind a login."
          />
        </Panel>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        {data.profiles.map((p) => (
          <Panel key={p.id} className="p-5">
            <div className="flex items-start gap-3">
              <IconTile icon={KeyRoundIcon} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-semibold">{p.name}</div>
                  <ProfileStatusPill value={p.status} />
                </div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">
                  {p.method} · {p.role}
                </div>
              </div>
            </div>
            <div className="my-4 border-t" />
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="min-w-[120px] text-muted-foreground">Applicable scope</span>
              {p.scope.split(", ").map((d) => (
                <span key={d} className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[11px]">{d}</span>
              ))}
            </div>
            <KeyValue label="Validation endpoint" value={p.endpoint || "Not configured"} mono />
            <KeyValue label="Last tested" value={p.lastTest || "Never"} />
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={testing === p.id}
                onClick={async () => {
                  setTesting(p.id)
                  await testProfile(p.id)
                  setTesting(null)
                  openModal({ type: "auth-test", profileId: p.id })
                }}
              >
                <CircleCheckIcon /> {testing === p.id ? "Testing..." : "Test authentication"}
              </Button>
              <Button size="sm" variant="outline" onClick={() => openModal({ type: "auth-edit", profileId: p.id })}>
                Edit
              </Button>
              <Button size="icon-sm" variant="destructive" aria-label={`Delete ${p.name}`} onClick={() => setPendingDelete(p.id)}>
                <Trash2Icon />
              </Button>
              {p.autoUse && (
                <span className="ml-auto rounded bg-positive/10 px-1.5 py-0.5 text-[10px] font-medium text-positive">Auto</span>
              )}
            </div>
          </Panel>
        ))}
      </div>

      <Panel className="mt-5 p-5">
        <div className="text-sm font-semibold">Supported authentication methods</div>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          Session cookies, bearer tokens, API keys, HTTP Basic, custom headers and OAuth 2.0. Web login, SSO and mTLS are not stored by the engine yet.
        </p>
      </Panel>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(o) => !o && setPendingDelete(null)}
        title="Delete authentication profile?"
        description="This deletes the profile and its encrypted credentials from the Tango engine."
        confirmLabel="Delete profile"
        onConfirm={async () => {
          if (!pendingDelete) return
          const error = await deleteProfile(pendingDelete)
          if (error) toast.error(error)
          else toast.success("Profile deleted")
        }}
      />
    </>
  )
}

/** Error text from the http layer, which formats errors as "<status>:<message>". */
function errorText(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw.replace(/^\d+:/, "")
}

/** Only the superadmin sees this. Deletes every scan and what it found, on the engine. */
function DeleteScanDataPanel() {
  const { refresh } = useSurface()
  const { user } = useAuth()
  const [open, setOpen] = React.useState(false)
  const [typed, setTyped] = React.useState("")
  const [busy, setBusy] = React.useState(false)

  if (user?.role !== "super_admin") return null

  const run = async () => {
    setBusy(true)
    try {
      const res = await http.post(`${API_PREFIX}/admin/clear-scan-data`, { confirm: "DELETE" })
      const removed = (res.data?.removed ?? {}) as Record<string, number>
      const total = Object.values(removed).reduce((a, b) => a + b, 0)
      toast.success("All scan data deleted", {
        description: `${removed.scans ?? 0} scans, ${removed.runs ?? 0} runs and ${removed.assets ?? 0} assets removed (${total} records in all).`,
      })
      setOpen(false)
      void refresh()
    } catch (err) {
      toast.error("Could not delete scan data", { description: errorText(err) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Panel className="border-destructive/40 p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-destructive">
          <ShieldAlertIcon className="size-4" /> Delete all scan data
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Admin only. Removes every scan, run, asset, vulnerability, artifact record and event log from the engine, across all
          organisations. Orgs, schedules, auth profiles and workflows stay. Scan output files on the server are not deleted.
        </p>
        <Button
          variant="destructive"
          className="mt-4 self-start"
          onClick={() => {
            setTyped("")
            setOpen(true)
          }}
        >
          <Trash2Icon /> Delete all scan data
        </Button>
      </Panel>
      <AlertDialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete all scan data?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes all scans, assets and findings for every organisation. It cannot be undone. Running scans
              must be cancelled first.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="confirm-delete-scans" className="text-xs">
              Type <span className="font-mono font-semibold">DELETE</span> to confirm
            </Label>
            <Input
              id="confirm-delete-scans"
              autoComplete="off"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              disabled={busy}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={typed !== "DELETE" || busy}
              onClick={(e) => {
                // Keep the dialog open until the request finishes
                e.preventDefault()
                void run()
              }}
            >
              {busy ? <LoaderIcon className="animate-spin" /> : <Trash2Icon />} Delete everything
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

export function SettingsPage() {
  const { data, clearLocal } = useSurface()
  const { theme, setTheme } = useTheme()
  const [confirmReset, setConfirmReset] = React.useState(false)
  const dark = theme === "dark"

  return (
    <>
      <PageHeader
        title="Settings"
      />
      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Panel>
          <PanelHeader title="Organisation" description="Current customer environment" />
          <div className="flex flex-col gap-5 p-5">
            <div className="flex flex-col gap-2">
              <Label htmlFor="org-name" className="text-xs">
                Organisation name
              </Label>
              <Input id="org-name" disabled value={data.organization} />
            </div>
            <div className="flex flex-col gap-2">
              <Label className="text-xs">Connected root domains</Label>
              <div className="flex flex-wrap gap-1.5">
                {data.domains.length === 0 && <span className="text-xs text-muted-foreground">None yet. Start an assessment to add one.</span>}
                {data.domains.map((d) => (
                  <Badge key={d} variant="secondary" className="rounded-md font-mono">
                    {d}
                  </Badge>
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="hosting" className="text-xs">
                Hosting model
              </Label>
              <Input id="hosting" disabled value="Self-hosted Tango engine" />
            </div>
          </div>
        </Panel>
        <div className="flex flex-col gap-4">
          <Panel className="p-5">
            <div className="text-sm font-semibold">Appearance</div>
            <p className="mt-2 text-xs text-muted-foreground">The Threatless identity stays constant across both interface themes.</p>
            <div className="mt-4 flex items-center justify-between">
              <span className="text-xs">{dark ? "Dark" : "Light"} appearance</span>
              <Button variant="outline" onClick={() => setTheme(dark ? "light" : "dark")}>
                {dark ? <SunIcon /> : <MoonIcon />} Switch theme
              </Button>
            </div>
          </Panel>
          <Panel className="p-5">
            <div className="text-sm font-semibold">Local triage cache</div>
            <p className="mt-2 text-xs text-muted-foreground">
              Triage decisions sync to the Tango engine and are cached in this browser for responsiveness.
              Clearing removes only the local cache; server-side triage data is not affected.
            </p>
            <Button variant="destructive" className="mt-4 self-start" onClick={() => setConfirmReset(true)}>
              <RefreshCwIcon /> Clear local notes
            </Button>
          </Panel>
          <DeleteScanDataPanel />
        </div>
      </div>
      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title="Clear local data?"
        description="Workflow states, owners, scope and priority changes, and hand-added hosts saved in this browser will be removed. Engine data is not touched."
        confirmLabel="Clear data"
        onConfirm={() => {
          clearLocal()
          toast.success("Local data cleared")
        }}
      />
    </>
  )
}
