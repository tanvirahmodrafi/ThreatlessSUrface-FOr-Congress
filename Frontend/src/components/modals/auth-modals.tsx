// Saving a login that scans can use, and the result of checking one.

import * as React from "react"
import { useNavigate } from "react-router"
import { CircleAlertIcon, CircleCheckIcon, TriangleAlertIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { OptionSelect } from "@/components/surface/option-select"
import { IconTile } from "@/components/surface/primitives"
import { AUTH_TYPE_BY_METHOD } from "@/lib/live/map"
import { ROUTES } from "@/lib/routes"
import { useSurface, type ProfileInput } from "@/lib/store"
import { AUTH_METHODS, type AuthMethod, type CredentialInput } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Frame } from "./frame"
import { Message } from "./launch-parts"

type Spec = [key: string, label: string, placeholder: string, secret?: boolean, wide?: boolean]

/** Credential inputs per method. Keys match what the store sends to the engine. */
const METHOD_FIELDS: Record<AuthMethod, Spec[]> = {
  "Web login": [
    ["login_url", "Login URL", "https://auth.example.com/login"],
    ["username", "Username / email", "user@example.com"],
    ["password", "Password", "Password", true],
  ],
  "Session cookies": [["cookie", "Session cookie string", "session_id=...; other=...", true, true]],
  "Bearer token": [["token", "Bearer token / JWT", "eyJ...", true, true]],
  "API key": [
    ["header", "Key placement / header", "X-API-Key"],
    ["value", "API key", "API key", true],
  ],
  "HTTP Basic": [
    ["username", "Username", "user"],
    ["password", "Password", "Password", true],
  ],
  "Custom headers": [
    ["header", "Header name", "X-Internal-Session"],
    ["value", "Header value", "Header value", true],
  ],
  "OAuth 2.0": [
    ["token_url", "Token URL", "https://auth.example.com/oauth/token"],
    ["client_id", "Client ID", "client-id"],
    ["client_secret", "Client secret", "Client secret", true],
    ["scope", "Scopes (optional)", "read:assets"],
  ],
}

/** The engine stores these only; Web login has no engine equivalent yet. */
const METHODS = AUTH_METHODS.filter((m) => AUTH_TYPE_BY_METHOD[m])

const FIELD = "h-10 px-3"

const HOST = /^(?:\*\.)?(?:[a-z0-9-]+\.)+[a-z]{2,}$/i

/** A label with its problem beside it, so a message never moves the form. */
function Row({ label, htmlFor, problem, className, children }: { label: string; htmlFor?: string; problem?: string | false; className?: string; children: React.ReactNode }) {
  return (
    <div className={className}>
      <div className="mb-1 flex h-4 items-center justify-between gap-3">
        <Label htmlFor={htmlFor} className="shrink-0 text-[13px]">
          {label}
        </Label>
        {problem && (
          <Message icon={CircleAlertIcon} tone="text-negative" alert>
            {problem}
          </Message>
        )}
      </div>
      {children}
    </div>
  )
}

export function AuthEdit({ profileId }: { profileId?: string }) {
  const { data, closeModal, saveProfile } = useSurface()
  const navigate = useNavigate()
  const existing = data.profiles.find((p) => p.id === profileId)
  const [creds, setCreds] = React.useState<CredentialInput>({})
  const [busy, setBusy] = React.useState(false)
  const [checked, setChecked] = React.useState(false)
  const [form, setForm] = React.useState<ProfileInput>(() =>
    existing
      ? {
          id: existing.id,
          name: existing.name,
          method: existing.method,
          scope: existing.scope,
          role: existing.role,
          endpoint: existing.endpoint,
          autoUse: existing.autoUse,
        }
      : { name: "", method: "Bearer token", scope: "", role: "Standard user", endpoint: "/account", autoUse: false },
  )
  const set = <K extends keyof ProfileInput>(k: K, v: ProfileInput[K]) => setForm((f) => ({ ...f, [k]: v }))

  const host = form.scope.trim().toLowerCase()
  const hostOk = HOST.test(host)
  const fields = METHOD_FIELDS[form.method]
  const missing = (key: string) => key !== "scope" && !creds[key]?.trim()
  // Left blank, a saved login stays as it is, unless its method changes.
  const keeps = !!existing && existing.method === form.method && fields.every(([key]) => !creds[key]?.trim())

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    if (!form.name.trim() || !hostOk || (!keeps && fields.some(([key]) => missing(key)))) return setChecked(true)
    setBusy(true)
    const error = await saveProfile(form, creds)
    setBusy(false)
    if (error) return void toast.error(error)
    closeModal()
    navigate(ROUTES.authentication)
    toast.success("Profile saved")
  }

  return (
    <form onSubmit={save} noValidate>
      <Frame
        title={existing ? "Edit auth profile" : "Create auth profile"}
        subtitle="A login your scans can use."
        footer={
          <>
            <Button type="button" variant="ghost" onClick={closeModal}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving..." : "Save profile"}
            </Button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Row label="Name" htmlFor="profile-name" problem={checked && !form.name.trim() && "Required"}>
            <Input
              id="profile-name"
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
              aria-invalid={checked && !form.name.trim()}
              placeholder="Production API"
              autoComplete="off"
              className={FIELD}
            />
          </Row>
          <Row label="Host" htmlFor="profile-scope" problem={checked && !hostOk && (host ? "Not a valid host" : "Required")}>
            <Input
              id="profile-scope"
              value={form.scope}
              onChange={(e) => set("scope", e.target.value)}
              aria-invalid={checked && !hostOk}
              placeholder="api.example.com"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              className={FIELD}
            />
          </Row>
          <Row label="User role" htmlFor="profile-role">
            <Input id="profile-role" value={form.role} onChange={(e) => set("role", e.target.value)} placeholder="Standard user" className={FIELD} />
          </Row>
          <Row label="Check page" htmlFor="profile-endpoint">
            <Input id="profile-endpoint" value={form.endpoint} onChange={(e) => set("endpoint", e.target.value)} placeholder="/account" className={FIELD} />
          </Row>
          <Row label="Login method" className="sm:col-span-2">
            <OptionSelect<AuthMethod>
              value={form.method}
              label="Login method"
              className="h-10! w-full px-3 text-sm"
              options={METHODS}
              onChange={(m) => {
                set("method", m)
                setCreds({})
                setChecked(false)
              }}
            />
          </Row>
        </div>
        {/* Every method fills the same two rows, so switching never changes the size of the window. */}
        <div key={form.method} className={cn("mt-3 grid min-h-34 content-start gap-3", fields.length > 2 && "sm:grid-cols-2")}>
          {fields.map(([key, label, placeholder, secret, long]) => {
            const id = `profile-${key}-field`
            const bad = checked && !keeps && missing(key)
            const shared = {
              id,
              value: creds[key] ?? "",
              placeholder: keeps && secret ? "Saved. Type to replace it" : placeholder,
              autoComplete: "off",
              spellCheck: false,
              "aria-invalid": bad,
            }
            return (
              <Row key={key} label={label} htmlFor={id} problem={bad && "Required"}>
                {long ? (
                  <Textarea
                    {...shared}
                    onChange={(e) => setCreds((v) => ({ ...v, [key]: e.target.value }))}
                    className={cn("h-28 resize-none px-3 py-3 text-sm break-all md:text-sm", creds[key] && "[-webkit-text-security:disc]")}
                  />
                ) : (
                  <Input
                    {...shared}
                    type={secret ? "password" : "text"}
                    onChange={(e) => setCreds((v) => ({ ...v, [key]: e.target.value }))}
                    className={FIELD}
                  />
                )}
              </Row>
            )
          })}
        </div>
        <div className="mt-4 flex items-center gap-3">
          <Switch id="profile-autouse" checked={form.autoUse} onCheckedChange={(v) => set("autoUse", v)} />
          <Label htmlFor="profile-autouse" className="text-sm font-normal">
            Use automatically in deep scans
          </Label>
        </div>
      </Frame>
    </form>
  )
}

export function AuthTest({ profileId }: { profileId: string }) {
  const { data, closeModal } = useSurface()
  const profile = data.profiles.find((p) => p.id === profileId)
  const good = profile?.status === "Verified"

  return (
    <Frame title="Login check" subtitle={profile?.name ?? ""} footer={<Button onClick={closeModal}>Close</Button>}>
      <div className="flex items-center gap-3">
        <IconTile
          icon={good ? CircleCheckIcon : TriangleAlertIcon}
          className={good ? "size-10 bg-positive/12 text-positive" : "size-10 bg-warning/12 text-warning"}
        />
        <div>
          <p className="text-base font-semibold">{good ? "Saved login can be read" : "Saved login cannot be read"}</p>
          {/* The check reads the saved login; it does not sign in anywhere. */}
          <p className="mt-0.5 text-sm text-muted-foreground">{good ? "Not tried on the host yet." : "Edit the profile and enter it again."}</p>
        </div>
      </div>
    </Frame>
  )
}
