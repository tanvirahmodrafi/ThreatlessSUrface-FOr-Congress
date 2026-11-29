import * as React from "react"
import {
  listAPIKeys,
  createAPIKey,
  revokeAPIKey,
  type ProductAPIKey,
} from "@/lib/api/product"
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
  KeyRoundIcon,
  PlusIcon,
  RefreshCcwIcon,
  Trash2Icon,
  CopyIcon,
  CheckIcon,
} from "lucide-react"
import { toast } from "sonner"

const PERMISSIONS = ["read", "scan", "full"] as const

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

export default function APIKeysPage() {
  const [keys, setKeys] = React.useState<ProductAPIKey[]>([])
  const [isLoading, setIsLoading] = React.useState(true)
  const [busy, setBusy] = React.useState(false)

  const [createOpen, setCreateOpen] = React.useState(false)
  const [revokeTarget, setRevokeTarget] = React.useState<ProductAPIKey | null>(null)
  const [newKeyValue, setNewKeyValue] = React.useState<string | null>(null)
  const [copied, setCopied] = React.useState(false)

  const [formName, setFormName] = React.useState("")
  const [formPermission, setFormPermission] = React.useState<string>("read")
  const [formExpiry, setFormExpiry] = React.useState("")

  const load = React.useCallback(async () => {
    setIsLoading(true)
    try {
      const result = await listAPIKeys()
      setKeys(result)
    } catch (err) {
      toast.error("Failed to load API keys", {
        description: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setIsLoading(false)
    }
  }, [])

  React.useEffect(() => {
    load()
  }, [load])

  const handleCreate = async () => {
    if (!formName) return
    setBusy(true)
    try {
      const expiryDays = formExpiry ? parseInt(formExpiry, 10) : undefined
      const result = await createAPIKey({
        name: formName,
        permission: formPermission,
        expires_in_days: expiryDays,
      })
      setNewKeyValue(result.rawKey)
      toast.success("API key created")
      setFormName("")
      setFormPermission("read")
      setFormExpiry("")
      load()
    } catch (err) {
      toast.error("Failed to create API key", {
        description: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setBusy(false)
    }
  }

  const handleRevoke = async () => {
    if (!revokeTarget) return
    setBusy(true)
    try {
      await revokeAPIKey(revokeTarget.uuid)
      toast.success("API key revoked")
      setRevokeTarget(null)
      load()
    } catch (err) {
      toast.error("Failed to revoke API key", {
        description: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setBusy(false)
    }
  }

  const copyKey = async () => {
    if (!newKeyValue) return
    await navigator.clipboard.writeText(newKeyValue)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <KeyRoundIcon className="size-5 text-brand" />
              <div>
                <CardTitle>API Keys</CardTitle>
                <CardDescription>
                  {keys.length} key{keys.length !== 1 ? "s" : ""} issued
                </CardDescription>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={load} disabled={isLoading}>
                <RefreshCcwIcon className="size-3.5" />
              </Button>
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <PlusIcon className="size-3.5 mr-1" />
                Create key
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
                  <TableHead>Name</TableHead>
                  <TableHead>Prefix</TableHead>
                  <TableHead>Permission</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Expires</TableHead>
                  <TableHead>Last used</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {keys.map((k) => (
                  <TableRow key={k.uuid}>
                    <TableCell className="font-medium">{k.name}</TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {k.key_prefix}...
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary">{k.permission}</Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant={k.is_revoked ? "destructive" : "outline"}>
                        {k.is_revoked ? "revoked" : "active"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground text-xs">
                      {formatDate(k.expires_at)}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-xs">
                      {formatDate(k.last_used_at)}
                    </TableCell>
                    <TableCell>
                      {!k.is_revoked && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8 text-destructive hover:text-destructive"
                          onClick={() => setRevokeTarget(k)}
                        >
                          <Trash2Icon className="size-4" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
                {keys.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center text-muted-foreground py-8">
                      No API keys found
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Create dialog */}
      <Dialog open={createOpen} onOpenChange={(open) => {
        setCreateOpen(open)
        if (!open) setNewKeyValue(null)
      }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create API key</DialogTitle>
            <DialogDescription>
              {newKeyValue
                ? "Copy the key now. It will not be shown again."
                : "Generate a new API key for programmatic access."}
            </DialogDescription>
          </DialogHeader>
          {newKeyValue ? (
            <div className="space-y-3 py-2">
              <div className="flex items-center gap-2 rounded-md bg-muted p-3">
                <code className="flex-1 break-all text-xs">{newKeyValue}</code>
                <Button variant="ghost" size="icon" className="shrink-0 size-8" onClick={copyKey}>
                  {copied ? <CheckIcon className="size-4 text-green-500" /> : <CopyIcon className="size-4" />}
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-4 py-2">
              <div className="space-y-2">
                <Label htmlFor="key-name">Name</Label>
                <Input id="key-name" placeholder="CI pipeline" value={formName} onChange={(e) => setFormName(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>Permission</Label>
                <Select value={formPermission} onValueChange={setFormPermission}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PERMISSIONS.map((p) => (
                      <SelectItem key={p} value={p}>{p}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="key-expiry">Expiry (days, optional)</Label>
                <Input
                  id="key-expiry"
                  type="number"
                  min={1}
                  placeholder="90"
                  value={formExpiry}
                  onChange={(e) => setFormExpiry(e.target.value)}
                />
              </div>
            </div>
          )}
          <DialogFooter>
            {newKeyValue ? (
              <Button onClick={() => { setCreateOpen(false); setNewKeyValue(null) }}>Done</Button>
            ) : (
              <>
                <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
                <Button onClick={handleCreate} disabled={busy || !formName}>Create</Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Revoke dialog */}
      <Dialog open={!!revokeTarget} onOpenChange={(open) => { if (!open) setRevokeTarget(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Revoke API key</DialogTitle>
            <DialogDescription>
              Revoke <strong>{revokeTarget?.name}</strong> ({revokeTarget?.key_prefix}...)? This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRevokeTarget(null)}>Cancel</Button>
            <Button variant="destructive" onClick={handleRevoke} disabled={busy}>Revoke</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
