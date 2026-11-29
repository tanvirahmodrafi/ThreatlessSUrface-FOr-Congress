import * as React from "react"
import {
  listUsers,
  createUser,
  updateUser,
  deleteUser,
  resetUserPassword,
  type ProductUser,
} from "@/lib/api/product"
import { useAuth } from "@/providers/auth-provider"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card"
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from "@/components/ui/table"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  UsersIcon,
  PlusIcon,
  RefreshCcwIcon,
  MoreHorizontalIcon,
  PencilIcon,
  Trash2Icon,
  KeyRoundIcon,
  ShieldCheckIcon,
  ShieldOffIcon,
} from "lucide-react"
import { toast } from "sonner"

const ROLES = ["viewer", "analyst", "admin", "super_admin"] as const

function roleBadge(role: string) {
  const variant =
    role === "super_admin"
      ? "destructive"
      : role === "admin"
        ? "default"
        : "secondary"
  return <Badge variant={variant}>{role.replace("_", " ")}</Badge>
}

function statusBadge(status: string) {
  return (
    <Badge variant={status === "active" ? "outline" : "destructive"}>
      {status}
    </Badge>
  )
}

function formatDate(d: string | null) {
  if (!d) return "Never"
  return new Date(d).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

export default function UsersPage() {
  const { user: currentUser } = useAuth()
  const [users, setUsers] = React.useState<ProductUser[]>([])
  const [isLoading, setIsLoading] = React.useState(true)
  const [busy, setBusy] = React.useState(false)

  const [createOpen, setCreateOpen] = React.useState(false)
  const [editTarget, setEditTarget] = React.useState<ProductUser | null>(null)
  const [deleteTarget, setDeleteTarget] = React.useState<ProductUser | null>(null)
  const [resetTarget, setResetTarget] = React.useState<ProductUser | null>(null)

  const [formEmail, setFormEmail] = React.useState("")
  const [formUsername, setFormUsername] = React.useState("")
  const [formPassword, setFormPassword] = React.useState("")
  const [formRole, setFormRole] = React.useState<string>("analyst")

  const load = React.useCallback(async () => {
    setIsLoading(true)
    try {
      const result = await listUsers({ limit: 200 })
      setUsers(result.users)
    } catch (err) {
      toast.error("Failed to load users", {
        description: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setIsLoading(false)
    }
  }, [])

  React.useEffect(() => {
    load()
  }, [load])

  const resetForm = () => {
    setFormEmail("")
    setFormUsername("")
    setFormPassword("")
    setFormRole("analyst")
  }

  const handleCreate = async () => {
    if (!formEmail || !formPassword) return
    setBusy(true)
    try {
      await createUser({
        email: formEmail,
        password: formPassword,
        username: formUsername || formEmail.split("@")[0],
        role: formRole,
      })
      toast.success("User created")
      setCreateOpen(false)
      resetForm()
      load()
    } catch (err) {
      toast.error("Failed to create user", {
        description: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setBusy(false)
    }
  }

  const handleEdit = async () => {
    if (!editTarget) return
    setBusy(true)
    try {
      await updateUser(editTarget.uuid, {
        username: formUsername || undefined,
        role: formRole,
      })
      toast.success("User updated")
      setEditTarget(null)
      resetForm()
      load()
    } catch (err) {
      toast.error("Failed to update user", {
        description: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async () => {
    if (!deleteTarget) return
    setBusy(true)
    try {
      await deleteUser(deleteTarget.uuid)
      toast.success("User deleted")
      setDeleteTarget(null)
      load()
    } catch (err) {
      toast.error("Failed to delete user", {
        description: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setBusy(false)
    }
  }

  const handleResetPassword = async () => {
    if (!resetTarget || !formPassword) return
    setBusy(true)
    try {
      await resetUserPassword(resetTarget.uuid, formPassword)
      toast.success("Password reset")
      setResetTarget(null)
      setFormPassword("")
      load()
    } catch (err) {
      toast.error("Failed to reset password", {
        description: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setBusy(false)
    }
  }

  const handleToggleStatus = async (u: ProductUser) => {
    setBusy(true)
    try {
      const newStatus = u.status === "active" ? "disabled" : "active"
      await updateUser(u.uuid, { status: newStatus })
      toast.success(`User ${newStatus === "active" ? "enabled" : "disabled"}`)
      load()
    } catch (err) {
      toast.error("Failed to update user status", {
        description: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setBusy(false)
    }
  }

  const openEdit = (u: ProductUser) => {
    setFormEmail(u.email)
    setFormUsername(u.username)
    setFormRole(u.role)
    setEditTarget(u)
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <UsersIcon className="size-5 text-brand" />
              <div>
                <CardTitle>User Management</CardTitle>
                <CardDescription>
                  {users.length} user{users.length !== 1 ? "s" : ""} registered
                </CardDescription>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={load} disabled={isLoading}>
                <RefreshCcwIcon className="size-3.5" />
              </Button>
              <Button size="sm" onClick={() => { resetForm(); setCreateOpen(true) }}>
                <PlusIcon className="size-3.5 mr-1" />
                Add user
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Email</TableHead>
                  <TableHead>Username</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Last login</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.map((u) => (
                  <TableRow key={u.uuid}>
                    <TableCell className="font-medium">{u.email}</TableCell>
                    <TableCell className="text-muted-foreground">{u.username || "-"}</TableCell>
                    <TableCell>{roleBadge(u.role)}</TableCell>
                    <TableCell>{statusBadge(u.status)}</TableCell>
                    <TableCell className="text-muted-foreground text-xs">
                      {formatDate(u.last_login_at)}
                    </TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="size-8">
                            <MoreHorizontalIcon className="size-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => openEdit(u)}>
                            <PencilIcon className="size-3.5 mr-2" />
                            Edit
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => { setFormPassword(""); setResetTarget(u) }}>
                            <KeyRoundIcon className="size-3.5 mr-2" />
                            Reset password
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => handleToggleStatus(u)} disabled={u.uuid === currentUser?.uuid}>
                            {u.status === "active" ? (
                              <><ShieldOffIcon className="size-3.5 mr-2" />Disable</>
                            ) : (
                              <><ShieldCheckIcon className="size-3.5 mr-2" />Enable</>
                            )}
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            className="text-destructive"
                            onClick={() => setDeleteTarget(u)}
                            disabled={u.uuid === currentUser?.uuid}
                          >
                            <Trash2Icon className="size-3.5 mr-2" />
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
                {users.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                      No users found
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Create dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create user</DialogTitle>
            <DialogDescription>Add a new user to this organization.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="new-email">Email</Label>
              <Input id="new-email" type="email" value={formEmail} onChange={(e) => setFormEmail(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-username">Username (optional)</Label>
              <Input id="new-username" value={formUsername} onChange={(e) => setFormUsername(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-password">Password</Label>
              <Input id="new-password" type="password" value={formPassword} onChange={(e) => setFormPassword(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Role</Label>
              <Select value={formRole} onValueChange={setFormRole}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {ROLES.map((r) => (
                    <SelectItem key={r} value={r}>{r.replace("_", " ")}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button onClick={handleCreate} disabled={busy || !formEmail || !formPassword}>Create</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit dialog */}
      <Dialog open={!!editTarget} onOpenChange={(open) => { if (!open) setEditTarget(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit user</DialogTitle>
            <DialogDescription>Update user details for {editTarget?.email}.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="edit-email">Email</Label>
              <Input id="edit-email" type="email" value={formEmail} disabled className="opacity-60" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-username">Username</Label>
              <Input id="edit-username" value={formUsername} onChange={(e) => setFormUsername(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Role</Label>
              <Select value={formRole} onValueChange={setFormRole}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {ROLES.map((r) => (
                    <SelectItem key={r} value={r}>{r.replace("_", " ")}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditTarget(null)}>Cancel</Button>
            <Button onClick={handleEdit} disabled={busy}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete dialog */}
      <Dialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete user</DialogTitle>
            <DialogDescription>
              Permanently remove <strong>{deleteTarget?.email}</strong>? This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            <Button variant="destructive" onClick={handleDelete} disabled={busy}>Delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reset password dialog */}
      <Dialog open={!!resetTarget} onOpenChange={(open) => { if (!open) setResetTarget(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset password</DialogTitle>
            <DialogDescription>
              Set a new password for <strong>{resetTarget?.email}</strong>.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="reset-password">New password</Label>
              <Input id="reset-password" type="password" value={formPassword} onChange={(e) => setFormPassword(e.target.value)} />
              <p className="text-xs text-muted-foreground">Minimum 10 characters.</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResetTarget(null)}>Cancel</Button>
            <Button onClick={handleResetPassword} disabled={busy || formPassword.length < 10}>Reset</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
