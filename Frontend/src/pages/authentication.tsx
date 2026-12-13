import * as React from "react"
import { KeyRoundIcon, LoaderIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/shared/confirm-dialog"
import { Disclosure } from "@/components/shared/disclosure"
import { EmptyState, PageHeader, Panel, Pill, ProfileStatusPill } from "@/components/surface/primitives"
import { Button } from "@/components/ui/button"
import { HOVER_TRAIL } from "@/lib/hover-trail"
import { useSurface } from "@/lib/store"
import type { AuthProfile } from "@/lib/types"
import { cn } from "@/lib/utils"

const COLUMNS = "lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1.3fr)_minmax(0,1.2fr)_6.5rem_9.5rem]"

// A profile nobody has tested is stored as "Inconclusive", which reads like a failed test.
const isUntested = (p: AuthProfile) => p.status === "Inconclusive" && (!p.lastTest || p.lastTest === "Not tested")

function ProfileRow({
  profile: p,
  testing,
  onTest,
  onEdit,
  onDelete,
}: {
  profile: AuthProfile
  testing: boolean
  onTest: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const domains = p.scope.split(", ").filter(Boolean)
  const untested = isUntested(p)
  return (
    <li className={cn(HOVER_TRAIL, "grid gap-x-6 gap-y-3 bg-card px-5 py-4 hover:bg-accent lg:items-center", COLUMNS)}>
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-semibold">{p.name}</span>
          {p.autoUse && (
            <Pill tone="positive" title="Used automatically in authorised deep scans">
              Auto
            </Pill>
          )}
        </div>
        <div className="mt-0.5 truncate text-xs text-muted-foreground">
          {p.method} · {p.role}
        </div>
      </div>
      <div className="min-w-0 font-mono text-xs">
        {domains.slice(0, 2).map((d) => (
          <div key={d} className="truncate" title={d}>
            {d}
          </div>
        ))}
        {domains.length > 2 && (
          <div className="text-quiet" title={domains.slice(2).join(", ")}>
            +{domains.length - 2} more
          </div>
        )}
        {domains.length === 0 && <span className="text-quiet">None</span>}
      </div>
      <div className="min-w-0 text-xs">
        <div className="truncate font-mono" title={p.endpoint}>
          {p.endpoint || <span className="font-sans text-quiet">No check page</span>}
        </div>
        {!untested && <div className="mt-0.5 truncate text-quiet">{p.lastTest}</div>}
      </div>
      <div>{untested ? <Pill>Not tested</Pill> : <ProfileStatusPill value={p.status} />}</div>
      <div className="flex items-center gap-1 lg:justify-end">
        <Button size="sm" variant="outline" disabled={testing} onClick={onTest} className="mr-1 min-w-14">
          {testing ? <LoaderIcon className="animate-spin" /> : "Test"}
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label={`Edit ${p.name}`} title="Edit" onClick={onEdit}>
          <PencilIcon />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          className="hover:bg-destructive/10 hover:text-destructive"
          aria-label={`Delete ${p.name}`}
          title="Delete"
          onClick={onDelete}
        >
          <Trash2Icon />
        </Button>
      </div>
    </li>
  )
}

export function AuthenticationPage() {
  const { data, openModal, testProfile, deleteProfile } = useSurface()
  const [pendingDelete, setPendingDelete] = React.useState<string | null>(null)
  const [testing, setTesting] = React.useState<string | null>(null)

  const test = async (id: string) => {
    setTesting(id)
    await testProfile(id)
    setTesting(null)
    openModal({ type: "auth-test", profileId: id })
  }

  return (
    <>
      <PageHeader
        title="Auth profiles"
        description="Logins that let scans test what is behind a sign-in."
        actions={
          <Button onClick={() => openModal({ type: "auth-edit" })}>
            <PlusIcon /> Create profile
          </Button>
        }
      />

      <Panel>
        {data.profiles.length === 0 ? (
          <EmptyState icon={KeyRoundIcon} title="No profiles yet" description="Create one to scan behind a login." />
        ) : (
          <>
            <div className={cn("hidden gap-x-6 border-b px-5 py-2.5 text-xs text-quiet lg:grid", COLUMNS)}>
              <span>Profile</span>
              <span>Works on</span>
              <span>Login check</span>
              <span>Status</span>
              <span />
            </div>
            <ul className="divide-y">
              {data.profiles.map((p) => (
                <ProfileRow
                  key={p.id}
                  profile={p}
                  testing={testing === p.id}
                  onTest={() => void test(p.id)}
                  onEdit={() => openModal({ type: "auth-edit", profileId: p.id })}
                  onDelete={() => setPendingDelete(p.id)}
                />
              ))}
            </ul>
          </>
        )}
      </Panel>

      <div className="mt-4 text-xs text-muted-foreground">
        <Disclosure title="Supported methods and security" className="rounded-sm hover:text-foreground">
        <dl className="mt-3 grid max-w-3xl gap-x-6 gap-y-2 pl-5 sm:grid-cols-[8rem_1fr]">
          <dt className="text-quiet">Supported</dt>
          <dd>Session cookies, bearer tokens, API keys, HTTP Basic, custom headers, OAuth 2.0</dd>
          <dt className="text-quiet">Not yet</dt>
          <dd>Web login, SSO, mTLS</dd>
          <dt className="text-quiet">Storage</dt>
          <dd>Encrypted by the engine, never sent back to the browser</dd>
          <dt className="text-quiet">Requires</dt>
          <dd>
            <code className="font-mono">server.jwt.secret_signing_key</code> in <code className="font-mono">tango-settings.yaml</code>
          </dd>
        </dl>
        </Disclosure>
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(o) => !o && setPendingDelete(null)}
        title="Delete this profile?"
        description="Its saved login is deleted too."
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
