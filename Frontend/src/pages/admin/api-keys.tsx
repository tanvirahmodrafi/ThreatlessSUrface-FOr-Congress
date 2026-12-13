import * as React from "react"
import { CheckIcon, CopyIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { Field } from "@/components/modals/frame"
import { ConfirmDialog } from "@/components/shared/confirm-dialog"
import { OptionSelect } from "@/components/surface/option-select"
import { PageHeader, Pill, StatusDot } from "@/components/surface/primitives"
import { RecordTable, Stacked, type Column } from "@/components/surface/record-table"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useLoad, usePage, usePageSize } from "@/hooks/use-load"
import { createAPIKey, listAPIKeys, revokeAPIKey, type ProductAPIKey } from "@/lib/api/product"
import { errorText, timeAgo } from "@/lib/utils"

const PERMISSIONS = ["read", "scan", "full"] as const
type Permission = (typeof PERMISSIONS)[number]

type KeyState = "active" | "expired" | "revoked"

function keyState(k: ProductAPIKey): KeyState {
  if (k.is_revoked) return "revoked"
  return k.expires_at && new Date(k.expires_at) < new Date() ? "expired" : "active"
}

const STATES = {
  active: { label: "Active", tone: "positive" },
  expired: { label: "Expired", tone: "warning" },
  revoked: { label: "Revoked", tone: "quiet" },
} as const

function expiry(k: ProductAPIKey) {
  if (!k.expires_at) return "Never expires"
  const date = new Date(k.expires_at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
  return `${new Date(k.expires_at) < new Date() ? "Expired" : "Expires"} ${date}`
}

function CreateKeyDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <CreateKeyForm onClose={onClose} onCreated={onCreated} />
      </DialogContent>
    </Dialog>
  )
}

/** Mounted fresh each time the dialog opens, so an old form or key never shows again. */
function CreateKeyForm({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [name, setName] = React.useState("")
  const [permission, setPermission] = React.useState<Permission>("read")
  const [days, setDays] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [secret, setSecret] = React.useState<string | null>(null)
  const [copied, setCopied] = React.useState(false)

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      const result = await createAPIKey({
        name: name.trim(),
        permission,
        expires_in_days: days ? parseInt(days, 10) : undefined,
      })
      setSecret(result.rawKey)
      onCreated()
    } catch (err) {
      toast.error("Could not create the key", { description: errorText(err) })
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    if (!secret) return
    try {
      await navigator.clipboard.writeText(secret)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error("Failed to copy. Select the key and copy it by hand.")
    }
  }

  if (secret) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Copy your key</DialogTitle>
          <DialogDescription>It will not be shown again.</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2 rounded-lg bg-muted py-2 pr-2 pl-3">
          <code className="min-w-0 flex-1 font-mono text-xs break-all">{secret}</code>
          <Button variant="ghost" size="icon-sm" aria-label="Copy key" title="Copy" onClick={copy}>
            {copied ? <CheckIcon className="text-positive" /> : <CopyIcon />}
          </Button>
        </div>
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </>
    )
  }

  return (
    <form onSubmit={create} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Create API key</DialogTitle>
        <DialogDescription>Lets scripts and tools use the API.</DialogDescription>
      </DialogHeader>
      <div className="space-y-4">
        <Field label="Name" htmlFor="key-name">
          <Input id="key-name" placeholder="CI pipeline" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Permission">
          <OptionSelect<Permission> label="Permission" value={permission} options={PERMISSIONS} onChange={setPermission} />
        </Field>
        <Field label="Expires after (days, optional)" htmlFor="key-expiry">
          <Input
            id="key-expiry"
            type="number"
            min={1}
            step={1}
            placeholder="Never expires"
            value={days}
            onChange={(e) => setDays(e.target.value)}
          />
        </Field>
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || !name.trim()}>
          {busy ? "Creating..." : "Create key"}
        </Button>
      </DialogFooter>
    </form>
  )
}

export default function APIKeysPage() {
  const { data, error, loading, refreshing, reload, refresh } = useLoad(listAPIKeys)
  const [search, setSearch] = React.useState("")
  const [state, setState] = React.useState<KeyState | "all">("all")
  const [pageSize, setPageSize] = usePageSize()
  const [page, setPage] = usePage(`${state}|${search}`)
  const [creating, setCreating] = React.useState(false)
  const [revoking, setRevoking] = React.useState<ProductAPIKey | null>(null)

  const query = search.trim().toLowerCase()
  const rows = data?.filter(
    (k) => (state === "all" || keyState(k) === state) && `${k.name} ${k.key_prefix}`.toLowerCase().includes(query),
  )

  const revoke = async (k: ProductAPIKey) => {
    try {
      await revokeAPIKey(k.uuid)
      toast.success(`${k.name} revoked`)
      reload()
    } catch (err) {
      toast.error("Could not revoke the key", { description: errorText(err) })
    }
  }

  const columns: Column<ProductAPIKey>[] = [
    { header: "Key", className: "w-[34%]", cell: (k) => <Stacked main={k.name} sub={`${k.key_prefix}...`} mono /> },
    {
      header: "Permission",
      className: "w-[16%]",
      cell: (k) => (
        <Pill tone={k.permission === "full" ? "warning" : "neutral"} className="capitalize">
          {k.permission}
        </Pill>
      ),
    },
    {
      header: "Status",
      className: "w-[24%]",
      cell: (k) => {
        const s = STATES[keyState(k)]
        return <Stacked main={<StatusDot tone={s.tone}>{s.label}</StatusDot>} sub={k.is_revoked ? undefined : expiry(k)} />
      },
    },
    {
      header: "Last used",
      className: "w-[16%] text-muted-foreground",
      cell: (k) =>
        k.last_used_at ? <span title={new Date(k.last_used_at).toLocaleString()}>{timeAgo(k.last_used_at)}</span> : "Never",
    },
    {
      header: "",
      className: "w-[10%] text-right",
      cell: (k) =>
        !k.is_revoked && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="hover:bg-destructive/10 hover:text-destructive"
            aria-label={`Revoke ${k.name}`}
            title="Revoke"
            onClick={() => setRevoking(k)}
          >
            <Trash2Icon />
          </Button>
        ),
    },
  ]

  return (
    <>
      <PageHeader
        title="API keys"
        description="Access for scripts and tools."
        actions={
          <Button onClick={() => setCreating(true)}>
            <PlusIcon /> Create key
          </Button>
        }
      />
      <RecordTable
        rows={rows}
        columns={columns}
        rowKey={(k) => k.uuid}
        noun={["key", "keys"]}
        loading={loading}
        refreshing={refreshing}
        error={error}
        onRefresh={refresh}
        search={{ value: search, onChange: setSearch, placeholder: "Search keys" }}
        filters={
          <OptionSelect
            label="Filter by status"
            className="w-32"
            value={state}
            onChange={setState}
            options={[
              { value: "all", label: "All statuses" },
              { value: "active", label: "Active" },
              { value: "expired", label: "Expired" },
              { value: "revoked", label: "Revoked" },
            ]}
          />
        }
        page={page}
        onPage={setPage}
        pageSize={pageSize}
        onPageSize={setPageSize}
      />
      <CreateKeyDialog open={creating} onClose={() => setCreating(false)} onCreated={reload} />
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(o) => !o && setRevoking(null)}
        title={`Revoke ${revoking?.name ?? "key"}?`}
        description="Anything using it stops working. This cannot be undone."
        confirmLabel="Revoke"
        onConfirm={() => revoking && void revoke(revoking)}
      />
    </>
  )
}
