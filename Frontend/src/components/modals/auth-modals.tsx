// Authentication profile create/edit and validation result display.

import * as React from "react"
import { useNavigate } from "react-router"
import { CircleCheckIcon, LockIcon, TriangleAlertIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { OptionSelect } from "@/components/surface/option-select"
import { IconTile, Notice } from "@/components/surface/primitives"
import { ROUTES } from "@/lib/routes"
import { AUTH_TYPE_BY_METHOD } from "@/lib/live/map"
import { useSurface, type ProfileInput } from "@/lib/store"
import { AUTH_METHODS, type AuthMethod, type CredentialInput } from "@/lib/types"
import { Field, Frame } from "./frame"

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
    ["scope", "Scopes", "read:assets"],
  ],
}

function MethodFields({
  method,
  values,
  onChange,
  keepHint,
}: {
  method: AuthMethod
  values: CredentialInput
  onChange: (key: string, value: string) => void
  keepHint: boolean
}) {
  return METHOD_FIELDS[method].map(([key, label, placeholder, secret, wide]) => (
    <Field key={key} label={label} className={wide ? "sm:col-span-2" : undefined}>
      <Input
        type={secret ? "password" : "text"}
        placeholder={secret && keepHint ? "Leave blank to keep the stored value" : placeholder}
        autoComplete="off"
        aria-label={label}
        value={values[key] ?? ""}
        onChange={(e) => onChange(key, e.target.value)}
      />
    </Field>
  ))
}

export function AuthEdit({ profileId }: { profileId?: string }) {
  const { live, data, closeModal, saveProfile } = useSurface()
  const [creds, setCreds] = React.useState<CredentialInput>({})
  const [busy, setBusy] = React.useState(false)
  // The engine stores some methods only; Web login has no engine equivalent yet.
  const methods = live ? AUTH_METHODS.filter((m) => AUTH_TYPE_BY_METHOD[m]) : AUTH_METHODS
  const navigate = useNavigate()
  const existing = data.profiles.find((p) => p.id === profileId)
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
      : { name: "", method: live ? "Bearer token" : "Web login", scope: "", role: "Standard user", endpoint: "/account", autoUse: false },
  )
  const set = <K extends keyof ProfileInput>(k: K, v: ProfileInput[K]) => setForm((f) => ({ ...f, [k]: v }))

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    const error = await saveProfile(form, creds)
    setBusy(false)
    if (error) return void toast.error(error)
    closeModal()
    navigate(ROUTES.authentication)
    toast.success(live ? "Profile saved; credentials are encrypted by the engine" : "Profile metadata saved (no credentials stored)")
  }

  return (
    <form onSubmit={save}>
      <Frame
        title={existing ? "Edit authentication profile" : "Create authentication profile"}
        subtitle={
          live
            ? "Reusable identity context for scope-bound deep scans on your Tango engine."
            : "Reusable identity context for scope-bound Continuum deep assessments."
        }
        footer={
          <>
            <Button type="button" variant="outline" onClick={closeModal}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving..." : "Save profile"}
            </Button>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Profile name" htmlFor="profile-name">
            <Input id="profile-name" value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="Production API Auth" />
          </Field>
          <Field label="Authentication method">
            <OptionSelect<AuthMethod>
              value={form.method}
              label="Authentication method"
              className="w-full"
              options={methods}
              onChange={(m) => {
                set("method", m)
                setCreds({})
              }}
            />
          </Field>
          <Field label="Authorised domain / hostname scope" htmlFor="profile-scope">
            <Input
              id="profile-scope"
              value={form.scope}
              onChange={(e) => set("scope", e.target.value)}
              placeholder="api.example.com"
              spellCheck={false}
            />
          </Field>
          <Field label="Identity / role label" htmlFor="profile-role">
            <Input id="profile-role" value={form.role} onChange={(e) => set("role", e.target.value)} placeholder="Standard user" />
          </Field>
          <Field label="Protected verification endpoint" htmlFor="profile-endpoint">
            <Input id="profile-endpoint" value={form.endpoint} onChange={(e) => set("endpoint", e.target.value)} placeholder="/api/v1/me" />
          </Field>
          <MethodFields
            method={form.method}
            values={creds}
            onChange={(k, v) => setCreds((c) => ({ ...c, [k]: v }))}
            keepHint={live && !!existing}
          />
        </div>
        <Notice tone="positive" icon={LockIcon} className="mt-5">
          {live
            ? "Credentials are sent to your Tango engine, which encrypts them at rest (AES-256-GCM). They are never shown again in this UI."
            : "Profile metadata saved locally. Connect to the engine for encrypted credential storage and verification."}
        </Notice>
        <div className="mt-5 flex items-center gap-3">
          <Switch id="profile-autouse" checked={form.autoUse} onCheckedChange={(v) => set("autoUse", v)} />
          <Label htmlFor="profile-autouse" className="text-xs font-normal">
            Allow automatic use in explicitly authorised deep scans
          </Label>
        </div>
      </Frame>
    </form>
  )
}

export function AuthTest({ profileId }: { profileId: string }) {
  const { live, data, closeModal } = useSurface()
  const p = data.profiles.find((x) => x.id === profileId)
  const status = p?.status ?? "Inconclusive"
  const verified = status === "Verified"

  return (
    <Frame
      title="Authentication validation"
      subtitle={`Checking access profile ${p?.name ?? ""}`}
      footer={<Button onClick={closeModal}>Close</Button>}
    >
      <div className="flex items-center gap-3">
        <IconTile
          icon={verified ? CircleCheckIcon : TriangleAlertIcon}
          className={verified ? "size-10" : "size-10 bg-warning/12 text-warning"}
        />
        <div>
          <div className="text-sm font-semibold">{status}</div>
          <div className="mt-1 text-xs text-muted-foreground">
            {live
              ? verified
                ? "The engine can decrypt and load the stored credentials."
                : "The engine could not read this profile's credentials. Re-enter them and save."
              : verified
                ? "Simulated protected-endpoint check completed (not live verification)."
                : "Could not verify this profile. Review the session or validation endpoint."}
          </div>
        </div>
      </div>
      <Notice className="mt-5">
        {live
          ? "The engine's test checks that the credentials decrypt. It does not log in to the target, so it cannot confirm the session is still valid."
          : "No engine connected. Connect to a running Tango engine to validate credentials against the target."}
      </Notice>
    </Frame>
  )
}
