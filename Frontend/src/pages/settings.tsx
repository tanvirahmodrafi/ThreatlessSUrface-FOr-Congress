import * as React from "react"
import { Link, useLocation, useNavigate } from "react-router"
import { Light as SyntaxHighlighter } from "react-syntax-highlighter"
import yamlLang from "react-syntax-highlighter/dist/esm/languages/hljs/yaml"
import atomOneDark from "react-syntax-highlighter/dist/esm/styles/hljs/atom-one-dark"
import github from "react-syntax-highlighter/dist/esm/styles/hljs/github"
import {
  ArrowRightIcon,
  ClipboardIcon,
  LoaderIcon,
  Trash2Icon,
} from "lucide-react"
import { toast } from "sonner"
import { ThemeToggle } from "@/components/layout/theme-toggle"
import { ConfirmDialog } from "@/components/shared/confirm-dialog"
import { Disclosure } from "@/components/shared/disclosure"
import { PageHeader, Panel, PanelLink } from "@/components/surface/primitives"
import { useTheme } from "@/components/theme-provider"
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
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { PageTabs } from "@/components/surface/page-tabs"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import { useServerStatus } from "@/hooks/use-server-status"
import { http } from "@/lib/api/http"
import { API_PREFIX } from "@/lib/api/prefix"
import { getSettingsYaml } from "@/lib/api/settings"
import { HOVER_TRAIL } from "@/lib/hover-trail"
import { getProductMode, setProductMode, type ProductMode } from "@/lib/product-mode"
import { ROUTES } from "@/lib/routes"
import { useSurface } from "@/lib/store"
import { presets } from "@/lib/theme-presets"
import { cn, errorText } from "@/lib/utils"
import { useAuth } from "@/providers/auth-provider"

SyntaxHighlighter.registerLanguage("yaml", yamlLang)

// ---------------------------------------------------------------- building blocks

/** One setting: what it is on the left, its control on the right. */
function Row({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string
  hint?: React.ReactNode
  htmlFor?: string
  children: React.ReactNode
}) {
  return (
    <div className="grid gap-x-8 gap-y-3 px-5 py-4 md:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] md:items-center">
      <div className="min-w-0">
        <Label htmlFor={htmlFor} className="text-[13px] font-medium">
          {label}
        </Label>
        {hint && <div className="mt-1 text-xs text-muted-foreground">{hint}</div>}
      </div>
      <div className="flex min-w-0 items-center gap-3 md:justify-end">{children}</div>
    </div>
  )
}

async function copy(text: string, message: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(message)
  } catch {
    toast.error("Failed to copy")
  }
}

// ---------------------------------------------------------------- General

const DOMAINS_SHOWN = 6

function GeneralSection() {
  const { data } = useSurface()
  const [all, setAll] = React.useState(false)
  const domains = all ? data.domains : data.domains.slice(0, DOMAINS_SHOWN)
  const assetCount = React.useMemo(() => {
    const counts = new Map<string, number>()
    for (const a of data.assets) counts.set(a.root, (counts.get(a.root) ?? 0) + 1)
    return counts
  }, [data.assets])
  return (
    <>
      <Row label="Organisation">
        <span className="truncate text-sm">{data.organization}</span>
        <PanelLink to={ROUTES.orgs} hint="Add or change organizations">Manage</PanelLink>
      </Row>
      <Row label="Hosting">
        <span className="truncate text-sm">Self-hosted Tango engine</span>
      </Row>
      <div className="pt-4 pb-2.5">
        <div className="flex items-center justify-between gap-3 px-5">
          <span className="text-[13px] font-medium">Root domains</span>
          <PanelLink to={ROUTES.attackSurface} hint="Every host you have online">Attack surface</PanelLink>
        </div>
        {data.domains.length === 0 && <p className="px-5 pt-1 pb-2 text-xs text-muted-foreground">None yet. Start a scan to add one.</p>}
        <ul className="mt-1 px-2.5">
          {domains.map((d) => {
            const count = assetCount.get(d) ?? 0
            return (
              <li key={d}>
                <Link
                  to={`${ROUTES.attackSurface}?domain=${encodeURIComponent(d)}`}
                  className={cn(
                    HOVER_TRAIL,
                    "group/domain flex h-9 items-center gap-3 rounded-md bg-card px-2.5 text-[13px] outline-none hover:bg-accent focus-visible:bg-accent",
                  )}
                >
                  <span className="min-w-0 flex-1 truncate font-medium">{d}</span>
                  <span className="shrink-0 text-xs text-quiet tabular-nums">
                    {count.toLocaleString("en-US")} {count === 1 ? "asset" : "assets"}
                  </span>
                  <ArrowRightIcon className="size-3.5 shrink-0 text-quiet transition-transform duration-300 group-hover/domain:translate-x-0.5" />
                </Link>
              </li>
            )
          })}
        </ul>
        {data.domains.length > DOMAINS_SHOWN && (
          <button
            type="button"
            className={cn(HOVER_TRAIL, "mx-2.5 h-8 rounded-md px-2.5 text-xs text-quiet outline-none hover:text-foreground focus-visible:bg-accent")}
            onClick={() => setAll((v) => !v)}
          >
            {all ? "Show less" : `Show all ${data.domains.length}`}
          </button>
        )}
      </div>
    </>
  )
}

// ---------------------------------------------------------------- Appearance

interface SwatchColors {
  light?: { primary?: string; secondary?: string }
  dark?: { primary?: string; secondary?: string }
}

// Copied from index.css: a preset replaces the live tokens, and this must still show the default.
const DEFAULT_COLORS: SwatchColors = {
  light: { primary: "#12b24b", secondary: "#f0f4f2" },
  dark: { primary: "#12b24b", secondary: "#1d252c" },
}

function Swatches({ colors }: { colors: SwatchColors }) {
  return (
    <span className="flex items-center gap-0.5">
      {[colors.light?.primary, colors.light?.secondary, colors.dark?.primary, colors.dark?.secondary].map((c, i) => (
        <span key={i} className="size-2.5 rounded-full border" style={{ backgroundColor: c }} />
      ))}
    </span>
  )
}

function AppearanceSection() {
  const { theme } = useTheme()
  const [preset, setPreset] = React.useState(() => localStorage.getItem("tango_theme_preset") || "default")
  const [collapsed, setCollapsed] = React.useState(() => localStorage.getItem("tango_sidebar_collapsed_by_default") === "true")

  const savePreset = (value: string) => {
    setPreset(value)
    localStorage.setItem("tango_theme_preset", value)
    for (const key of ["light_primary", "light_secondary", "dark_primary", "dark_secondary"]) {
      localStorage.removeItem(`tango_theme_${key}`)
    }
    window.dispatchEvent(new Event("tango-theme-colors-updated"))
  }

  const saveCollapsed = (checked: boolean) => {
    setCollapsed(checked)
    localStorage.setItem("tango_sidebar_collapsed_by_default", String(checked))
    window.dispatchEvent(new CustomEvent("tango-sidebar-collapsed-by-default-changed", { detail: checked }))
  }

  return (
    <>
      <Row label="Theme">
        <ThemeToggle variant="outline" size="default" label={theme === "dark" ? "Dark" : "Light"} />
      </Row>
      <Row label="Theme preset" htmlFor="theme-preset">
        <Select value={preset} onValueChange={savePreset}>
          <SelectTrigger id="theme-preset" className="w-full md:w-56">
            <SelectValue placeholder="Select a preset" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="default">
              <Swatches colors={DEFAULT_COLORS} /> Default
            </SelectItem>
            {Object.keys(presets).map((name) => (
              <SelectItem key={name} value={name}>
                <Swatches colors={presets[name]} /> <span className="capitalize">{name}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Row>
      <Row label="Start with the sidebar closed" htmlFor="sidebar-collapsed">
        <Switch id="sidebar-collapsed" checked={collapsed} onCheckedChange={saveCollapsed} />
      </Row>
    </>
  )
}

// ---------------------------------------------------------------- Connection

const PREFIX_KEY_COMMAND = "tango config view server.workspace_prefix_key --force"

/** Reduces whatever was pasted to the server's origin, dropping the API path. */
function normalizeEndpoint(value: string) {
  const trimmed = value.trim().replace(/\/+$/, "")
  if (trimmed === API_PREFIX) return window.location.origin
  const base = trimmed.endsWith(API_PREFIX) ? trimmed.slice(0, -API_PREFIX.length).replace(/\/+$/, "") : trimmed
  return base.startsWith("/") ? window.location.origin : base
}

function ConnectionSection() {
  const { user } = useAuth()
  const { up, version } = useServerStatus()
  const [saved, setSaved] = React.useState(() => ({
    endpoint: localStorage.getItem("tango_api_endpoint") || "",
    prefixKey: localStorage.getItem("tango_workspace_prefix_key") || "",
  }))
  const [form, setForm] = React.useState(saved)
  const [mode, setMode] = React.useState<ProductMode>(getProductMode)
  const dirty = form.endpoint !== saved.endpoint || form.prefixKey !== saved.prefixKey

  const save = (e: React.FormEvent) => {
    e.preventDefault()
    const next = { endpoint: normalizeEndpoint(form.endpoint), prefixKey: form.prefixKey.trim() }
    localStorage.setItem("tango_api_endpoint", next.endpoint)
    localStorage.setItem("tango_workspace_prefix_key", next.prefixKey)
    setSaved(next)
    setForm(next)
    toast.success("Connection saved")
  }

  return (
    <>
      <Row label="Engine">
        <span className="flex items-center gap-2 text-sm">
          <span className={cn("size-1.5 rounded-full", up === null ? "bg-quiet" : up ? "bg-positive" : "bg-negative")} />
          {up === null ? "Checking..." : up ? "Online" : "Offline"}
        </span>
        {version && <span className="truncate font-mono text-xs text-quiet">{version}</span>}
      </Row>
      <form onSubmit={save} className="divide-y">
        <Row label="API endpoint" hint="Address of your Tango server" htmlFor="api-endpoint">
          <Input
            id="api-endpoint"
            className="font-mono text-xs"
            placeholder="http://localhost:8002"
            spellCheck={false}
            value={form.endpoint}
            onChange={(e) => setForm((f) => ({ ...f, endpoint: e.target.value }))}
          />
        </Row>
        <Row
          label="Workspace prefix key"
          hint={
            <>
              Opens raw scan files in a new tab.{" "}
              <button
                type="button"
                title={PREFIX_KEY_COMMAND}
                onClick={() => void copy(PREFIX_KEY_COMMAND, "Command copied. Run it on the server.")}
                className="inline-flex items-center gap-1 rounded-sm text-foreground underline decoration-border underline-offset-2 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                Copy the command to get it
                <ClipboardIcon className="size-3" />
              </button>
            </>
          }
          htmlFor="prefix-key"
        >
          <Input
            id="prefix-key"
            type="password"
            autoComplete="off"
            placeholder="workspace_prefix_key"
            value={form.prefixKey}
            onChange={(e) => setForm((f) => ({ ...f, prefixKey: e.target.value }))}
          />
        </Row>
        <div className="flex justify-end px-5 py-3">
          <Button type="submit" disabled={!dirty}>
            Save
          </Button>
        </div>
      </form>
      {user?.role === "super_admin" && (
        <Row
          label="Product mode"
          hint={mode === "ctem" ? "Shows the product pages only" : "Shows every engine page and developer tool"}
          htmlFor="product-mode"
        >
          <Select
            value={mode}
            onValueChange={(v: ProductMode) => {
              setMode(v)
              setProductMode(v)
              toast.success(`Switching to ${v.toUpperCase()} mode`)
              setTimeout(() => window.location.reload(), 500)
            }}
          >
            <SelectTrigger id="product-mode" className="w-full md:w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ctem">CTEM</SelectItem>
              <SelectItem value="tango">Tango (full)</SelectItem>
            </SelectContent>
          </Select>
        </Row>
      )}
    </>
  )
}

// ---------------------------------------------------------------- Server config

const CLI_USAGE = `# Examples
tango config set server.port 9000
tango config set server.username admin
tango config set scan_tactic.default 20
tango config set global_vars.github_token ghp_xxx
tango config set notification.enabled true

# Available keys
home                             Base directory path
server.host                      Server bind host
server.port                      Server port number
server.username                  Auth username
server.password                  Auth password
server.ui_path                   UI static files path
database.db_engine               sqlite or postgresql
database.host                    Database host
database.port                    Database port
scan_tactic.aggressive           Aggressive mode threads
scan_tactic.default              Default mode threads
scan_tactic.gently               Gentle mode threads
redis.host                       Redis host
redis.port                       Redis port
global_vars.<name>               Set a global variable
notification.enabled             Enable notifications (true/false)
notification.telegram.bot_token  Telegram bot token
environments.binaries_path       Binaries directory
storage.enabled                  Enable cloud storage (true/false)`

function ServerSection() {
  const { resolvedTheme } = useTheme()
  const [yaml, setYaml] = React.useState<string | null>(null)
  const [failed, setFailed] = React.useState(false)

  const load = React.useCallback(
    () =>
      getSettingsYaml().then(
        (text) => {
          setYaml(text)
          setFailed(false)
        },
        () => setFailed(true),
      ),
    [],
  )
  React.useEffect(() => {
    void load()
  }, [load])

  return (
    <>
      <Disclosure
        title="How to change it"
        aside={<code className="hidden font-mono text-xs font-normal text-quiet sm:block">tango config set</code>}
        className="w-full px-5 py-4 text-[13px] font-medium"
      >
        <pre className="overflow-x-auto pr-5 pb-5 pl-[42px] font-mono text-xs leading-relaxed text-muted-foreground">{CLI_USAGE}</pre>
      </Disclosure>
      <div>
        <div className="flex items-center justify-between px-5 pt-4">
          <span className="text-[13px] font-medium">
            Current configuration <span className="ml-1 font-normal text-quiet">read-only</span>
          </span>
          <Button variant="outline" size="sm" disabled={!yaml} onClick={() => yaml && void copy(yaml, "Copied")}>
            <ClipboardIcon /> Copy
          </Button>
        </div>
        {yaml ? (
          <div className="max-h-[32rem] overflow-auto px-5 py-4">
            <SyntaxHighlighter
              language="yaml"
              style={resolvedTheme === "dark" ? atomOneDark : github}
              customStyle={{ margin: 0, padding: 0, background: "transparent", fontSize: "0.75rem", overflow: "visible" }}
              showLineNumbers
            >
              {yaml}
            </SyntaxHighlighter>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3 py-14 text-xs text-muted-foreground">
            {failed ? (
              <>
                Could not load the configuration.
                <Button variant="outline" size="sm" onClick={() => void load()}>
                  Try again
                </Button>
              </>
            ) : yaml === "" ? (
              "The configuration is empty."
            ) : (
              <LoaderIcon className="size-5 animate-spin" />
            )}
          </div>
        )}
      </div>
    </>
  )
}

// ---------------------------------------------------------------- Data

/** Deletes every scan and what it found, on the engine. Super admins only. */
function DeleteScanData() {
  const { refresh } = useSurface()
  const [open, setOpen] = React.useState(false)
  const [typed, setTyped] = React.useState("")
  const [busy, setBusy] = React.useState(false)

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
      <Row
        label="Delete all scan data"
        hint="For every organisation"
      >
        <Button
          variant="destructive"
          onClick={() => {
            setTyped("")
            setOpen(true)
          }}
        >
          <Trash2Icon /> Delete all
        </Button>
      </Row>
      <AlertDialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete all scan data?</AlertDialogTitle>
            <AlertDialogDescription>
              Removes every scan, asset and finding in every organisation. This cannot be undone.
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

function DataSection() {
  const { clearLocal } = useSurface()
  const { user } = useAuth()
  const [confirming, setConfirming] = React.useState(false)
  return (
    <>
      <Row label="Local notes" hint="Saved in this browser only">
        <Button variant="outline" onClick={() => setConfirming(true)}>
          Clear
        </Button>
      </Row>
      {user?.role === "super_admin" && <DeleteScanData />}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Clear local notes?"
        description="Triage changes and hosts you added in this browser will be lost."
        confirmLabel="Clear notes"
        onConfirm={() => {
          clearLocal()
          toast.success("Local notes cleared")
        }}
      />
    </>
  )
}

// ---------------------------------------------------------------- page

const SECTIONS: { id: string; label: string; Section: React.ComponentType }[] = [
  { id: "general", label: "General", Section: GeneralSection },
  { id: "appearance", label: "Appearance", Section: AppearanceSection },
  { id: "connection", label: "Connection", Section: ConnectionSection },
  { id: "server", label: "Server config", Section: ServerSection },
  { id: "data", label: "Data", Section: DataSection },
]

/** The open tab lives in the URL hash, so each one can be linked to directly. */
export function SettingsPage() {
  const { hash } = useLocation()
  const navigate = useNavigate()
  const current = SECTIONS.find((s) => `#${s.id}` === hash) ?? SECTIONS[0]
  return (
    <>
      <PageHeader title="Settings" />
      <Tabs value={current.id} onValueChange={(id) => navigate(`#${id}`, { replace: true })} className="gap-5">
        <PageTabs tabs={SECTIONS.map((s) => [s.id, s.label] as const)} />
        {SECTIONS.map(({ id, Section }) => (
          <TabsContent key={id} value={id} className="min-w-0">
            <Panel className="divide-y">
              <Section />
            </Panel>
          </TabsContent>
        ))}
      </Tabs>
    </>
  )
}
