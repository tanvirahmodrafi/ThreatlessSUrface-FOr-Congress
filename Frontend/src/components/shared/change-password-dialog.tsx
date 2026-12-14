// Change your own password. Opened from the account menu, or forced after
// sign-in when the engine says the password must change (a new account, or one
// an admin reset).

import * as React from "react"
import { toast } from "sonner"
import { Field } from "@/components/modals/frame"
import { NewPasswordInput } from "@/components/shared/password-input"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { readableError } from "@/lib/api/errors"
import { useAuth } from "@/providers/auth-provider"

// The server's own rule.
const MIN_PASSWORD = 10

export function ChangePasswordDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { mustChangePassword, logout } = useAuth()
  // Forced: the dialog stays until the password is changed or the user signs out.
  const forced = mustChangePassword
  return (
    <Dialog open={open || forced} onOpenChange={(next) => !next && !forced && onClose()}>
      <DialogContent
        showCloseButton={!forced}
        onEscapeKeyDown={(e) => forced && e.preventDefault()}
        onPointerDownOutside={(e) => forced && e.preventDefault()}
        className="sm:max-w-md"
      >
        {/* Remounted on every open, so nothing typed is left from last time. */}
        {(open || forced) && <PasswordForm forced={forced} onClose={onClose} onSignOut={logout} />}
      </DialogContent>
    </Dialog>
  )
}

function PasswordForm({ forced, onClose, onSignOut }: { forced: boolean; onClose: () => void; onSignOut: () => void }) {
  const { changePassword } = useAuth()
  const [current, setCurrent] = React.useState("")
  const [next, setNext] = React.useState("")
  const [confirm, setConfirm] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const mismatch = confirm !== "" && confirm !== next
  const reused = next !== "" && next === current
  const valid = current !== "" && next.length >= MIN_PASSWORD && next === confirm && !reused

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!valid) return
    setBusy(true)
    setError(null)
    try {
      await changePassword(current, next)
      toast.success("Password changed")
      onClose()
    } catch (err) {
      // Shown in the form: a wrong current password is the usual cause.
      setError(readableError(err instanceof Error ? err.message : String(err)))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={save} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>{forced ? "Choose a new password" : "Change password"}</DialogTitle>
        <DialogDescription>
          {forced
            ? "Your password was set by an administrator. Choose your own before you continue."
            : "You stay signed in on this device."}
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-5">
        <Field label="Current password" htmlFor="pw-current">
          <Input
            id="pw-current"
            type="password"
            autoComplete="current-password"
            autoFocus
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </Field>
        <Field
          label="New password"
          hint={reused ? "Must differ from the current one" : `At least ${MIN_PASSWORD} characters`}
          htmlFor="pw-new"
        >
          <NewPasswordInput id="pw-new" value={next} onChange={setNext} />
        </Field>
        <Field label="Confirm new password" hint={mismatch ? "Does not match" : undefined} htmlFor="pw-confirm">
          <Input
            id="pw-confirm"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </Field>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
      <DialogFooter>
        {forced ? (
          <Button type="button" variant="ghost" onClick={onSignOut}>
            Sign out
          </Button>
        ) : (
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={busy || !valid}>
          {busy ? "Saving..." : "Change password"}
        </Button>
      </DialogFooter>
    </form>
  )
}
