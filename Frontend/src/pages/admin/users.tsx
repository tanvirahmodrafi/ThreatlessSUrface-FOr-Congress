import * as React from "react"
import { KeyRoundIcon, MoreHorizontalIcon, PencilIcon, PlusIcon, ShieldCheckIcon, ShieldOffIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { Field } from "@/components/modals/frame"
import { ConfirmDialog } from "@/components/shared/confirm-dialog"
import { NewPasswordInput } from "@/components/shared/password-input"
import { ROLE_FILTER_OPTIONS, RoleBadge, RolePicker } from "@/components/shared/role"
import { OptionSelect } from "@/components/surface/option-select"
import { PageHeader, StatusDot } from "@/components/surface/primitives"
import { RecordTable, Stacked, type Column } from "@/components/surface/record-table"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { useLoad, usePage, usePageSize } from "@/hooks/use-load"
import { createUser, deleteUser, listUsers, resetUserPassword, updateUser, type ProductUser } from "@/lib/api/product"
import { errorText, timeAgo } from "@/lib/utils"
import { useAuth } from "@/providers/auth-provider"

// The server's own rule.
const MIN_PASSWORD = 10

const FETCH_SIZE = 500

/** Every user, so search and paging cover all of them. The server sends at most 500 at a time. */
async function loadUsers() {
  const all: ProductUser[] = []
  for (;;) {
    const { users, total } = await listUsers({ limit: FETCH_SIZE, offset: all.length })
    all.push(...users)
    if (users.length === 0 || all.length >= total) return all
  }
}

type Editing = { kind: "create" } | { kind: "edit"; user: ProductUser } | { kind: "password"; user: ProductUser }

/** One form for creating a user, editing one, and setting a new password. */
function UserForm({ editing, onClose, onSaved }: { editing: Editing; onClose: () => void; onSaved: () => void }) {
  const { user: me } = useAuth()
  const isSuperAdmin = me?.role === "super_admin"
  const user = editing.kind === "create" ? null : editing.user
  const [email, setEmail] = React.useState("")
  const [username, setUsername] = React.useState(user?.username ?? "")
  const [password, setPassword] = React.useState("")
  const [role, setRole] = React.useState(user?.role ?? "analyst")
  const [busy, setBusy] = React.useState(false)

  const needsPassword = editing.kind !== "edit"
  const valid = (editing.kind !== "create" || email.trim() !== "") && (!needsPassword || password.length >= MIN_PASSWORD)
  const text = {
    create: { title: "Add user", save: "Add user", done: "User added" },
    edit: { title: "Edit user", save: "Save", done: "User updated" },
    password: { title: "Reset password", save: "Reset password", done: "Password reset" },
  }[editing.kind]

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      if (editing.kind === "create") {
        const address = email.trim()
        await createUser({ email: address, password, username: username.trim() || address.split("@")[0], role })
      } else if (editing.kind === "edit") {
        await updateUser(editing.user.uuid, { username: username.trim() || undefined, role })
      } else {
        await resetUserPassword(editing.user.uuid, password)
      }
      toast.success(text.done)
      onSaved()
      onClose()
    } catch (err) {
      toast.error("Could not save", { description: errorText(err) })
      setBusy(false)
    }
  }

  return (
    <form onSubmit={save} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>{text.title}</DialogTitle>
        <DialogDescription>{user?.email ?? "They can sign in right away."}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
        {editing.kind === "create" && (
          <Field label="Email" htmlFor="user-email">
            <Input
              id="user-email"
              type="email"
              autoComplete="off"
              placeholder="name@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
        )}
        {editing.kind !== "password" && (
          <Field label="Username" htmlFor="user-name" className={editing.kind === "edit" ? "sm:col-span-2" : undefined}>
            <Input
              id="user-name"
              autoComplete="off"
              // Left empty, the part before the @ is used.
              placeholder={email.split("@")[0] || "name"}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </Field>
        )}
        {needsPassword && (
          <Field
            label={editing.kind === "create" ? "Password" : "New password"}
            hint={`At least ${MIN_PASSWORD} characters`}
            htmlFor="user-password"
            className="sm:col-span-2"
          >
            <NewPasswordInput id="user-password" value={password} onChange={setPassword} />
          </Field>
        )}
        {editing.kind !== "password" && (
          <Field label="Role" className="sm:col-span-2">
            <RolePicker value={role} onChange={setRole} canGrantSuperAdmin={isSuperAdmin} />
          </Field>
        )}
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || !valid}>
          {busy ? "Saving..." : text.save}
        </Button>
      </DialogFooter>
    </form>
  )
}

export default function UsersPage() {
  const { user: me } = useAuth()
  const { data, error, loading, refreshing, reload, refresh } = useLoad(loadUsers)
  const [search, setSearch] = React.useState("")
  const [role, setRole] = React.useState("all")
  const [pageSize, setPageSize] = usePageSize()
  const [page, setPage] = usePage(`${role}|${search}`)
  const [editing, setEditing] = React.useState<Editing | null>(null)
  const [deleting, setDeleting] = React.useState<ProductUser | null>(null)

  const query = search.trim().toLowerCase()
  const rows = data?.filter(
    (u) => (role === "all" || u.role === role) && `${u.username} ${u.email}`.toLowerCase().includes(query),
  )

  const act = async (action: () => Promise<unknown>, done: string, failed: string) => {
    try {
      await action()
      toast.success(done)
      reload()
    } catch (err) {
      toast.error(failed, { description: errorText(err) })
    }
  }

  const toggleStatus = (u: ProductUser) => {
    const status = u.status === "active" ? "disabled" : "active"
    void act(
      () => updateUser(u.uuid, { status }),
      `User ${status === "active" ? "enabled" : "disabled"}`,
      "Could not update the user",
    )
  }

  const columns: Column<ProductUser>[] = [
    {
      header: "User",
      className: "w-[40%]",
      cell: (u) => (
        <Stacked
          main={
            <>
              {u.username || u.email.split("@")[0]}
              {u.uuid === me?.uuid && <span className="ml-1.5 font-normal text-quiet">(you)</span>}
            </>
          }
          sub={u.email}
        />
      ),
    },
    { header: "Role", className: "w-[20%]", cell: (u) => <RoleBadge role={u.role} /> },
    {
      header: "Status",
      className: "w-[30%]",
      cell: (u) => (
        <Stacked
          main={
            <StatusDot tone={u.status === "active" ? "positive" : "quiet"}>
              <span className="capitalize">{u.status}</span>
            </StatusDot>
          }
          sub={u.last_login_at ? `Last login ${timeAgo(u.last_login_at)}` : "Never logged in"}
          title={u.last_login_at ? new Date(u.last_login_at).toLocaleString() : undefined}
        />
      ),
    },
    {
      header: "",
      className: "w-[10%] text-right",
      cell: (u) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${u.email}`}>
              <MoreHorizontalIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem onClick={() => setEditing({ kind: "edit", user: u })}>
              <PencilIcon /> Edit
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setEditing({ kind: "password", user: u })}>
              <KeyRoundIcon /> Reset password
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => toggleStatus(u)} disabled={u.uuid === me?.uuid}>
              {u.status === "active" ? <ShieldOffIcon /> : <ShieldCheckIcon />}
              {u.status === "active" ? "Disable" : "Enable"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => setDeleting(u)} disabled={u.uuid === me?.uuid || me?.role !== "super_admin"}>
              <Trash2Icon /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <>
      <PageHeader
        title="Users"
        description="Who can sign in, and what they can do."
        actions={
          <Button onClick={() => setEditing({ kind: "create" })}>
            <PlusIcon /> Add user
          </Button>
        }
      />
      <RecordTable
        rows={rows}
        columns={columns}
        rowKey={(u) => u.uuid}
        noun={["user", "users"]}
        loading={loading}
        refreshing={refreshing}
        error={error}
        onRefresh={refresh}
        search={{ value: search, onChange: setSearch, placeholder: "Search name or email" }}
        filters={
          <OptionSelect
            label="Filter by role"
            className="w-40"
            value={role}
            onChange={setRole}
            options={ROLE_FILTER_OPTIONS}
          />
        }
        page={page}
        onPage={setPage}
        pageSize={pageSize}
        onPageSize={setPageSize}
      />
      <UserDialog editing={editing} onClose={() => setEditing(null)} onSaved={reload} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete this user?"
        description={`${deleting?.email ?? "They"} will lose access. This cannot be undone.`}
        confirmLabel="Delete"
        onConfirm={() =>
          deleting && void act(() => deleteUser(deleting.uuid), "User deleted", "Could not delete the user")
        }
      />
    </>
  )
}

/** Keeps the last form on screen while the dialog fades out. */
function UserDialog({ editing, onClose, onSaved }: { editing: Editing | null; onClose: () => void; onSaved: () => void }) {
  const [shown, setShown] = React.useState(editing)
  if (editing && editing !== shown) setShown(editing)
  return (
    <Dialog open={editing !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className={shown?.kind === "password" ? undefined : "sm:max-w-lg"}>
        {shown && <UserForm editing={shown} onClose={onClose} onSaved={onSaved} />}
      </DialogContent>
    </Dialog>
  )
}
