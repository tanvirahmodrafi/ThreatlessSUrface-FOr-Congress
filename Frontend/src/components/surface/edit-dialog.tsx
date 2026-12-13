// The small edit window for one row or many: a dropdown per field. Where the rows differ, a field starts
// on "Leave as it is", and only what was changed is saved.

import * as React from "react"
import { toast } from "sonner"
import { Field } from "@/components/modals/frame"
import { OptionSelect } from "@/components/surface/option-select"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { listUsers } from "@/lib/api/product"
import { errorText } from "@/lib/utils"

/** Stands for "these differ, leave them". */
const KEEP = "keep"

/** Who something can be handed to. */
export const loadOwners = () => listUsers({ limit: 100 }).then((r) => r.users.filter((u) => u.status === "active").map((u) => u.email))

export interface EditField<T> {
  label: string
  value: (row: T) => string
  options: readonly string[]
  /** How a choice looks in the dropdown, when it is more than its name. */
  show?: (value: string) => React.ReactNode
}

interface EditProps<T, K extends string> {
  noun: [one: string, many: string]
  describe: (rows: T[]) => React.ReactNode
  fields: Record<K, EditField<T>>
  /** Gets only the fields that changed. */
  onSave: (rows: T[], changes: Partial<Record<K, string>>) => Promise<void> | void
  onClose: () => void
}

function EditForm<T, K extends string>({ rows, noun, describe, fields, onSave, onClose }: EditProps<T, K> & { rows: T[] }) {
  const keys = Object.keys(fields) as K[]
  const [was] = React.useState(() => {
    const start = {} as Record<K, string>
    for (const key of keys) {
      const first = fields[key].value(rows[0])
      start[key] = rows.every((r) => fields[key].value(r) === first) ? first : KEEP
    }
    return start
  })
  const [now, setNow] = React.useState(was)
  const [busy, setBusy] = React.useState(false)
  const many = rows.length > 1
  const changed = keys.filter((key) => now[key] !== was[key] && now[key] !== KEEP)

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      await onSave(rows, Object.fromEntries(changed.map((key) => [key, now[key]])) as Partial<Record<K, string>>)
      toast.success(many ? `${rows.length} ${noun[1]} updated` : `${noun[0][0].toUpperCase()}${noun[0].slice(1)} updated`)
      onClose()
    } catch (err) {
      toast.error("Could not save", { description: errorText(err) })
      setBusy(false)
    }
  }

  return (
    <form onSubmit={save} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>{many ? `Edit ${rows.length} ${noun[1]}` : `Edit ${noun[0]}`}</DialogTitle>
        <DialogDescription>{describe(rows)}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
        {keys.map((key) => {
          const { label, options, show = (value: string) => value } = fields[key]
          const mixed = was[key] === KEEP
          return (
            <Field key={key} label={label}>
              <OptionSelect<string>
                label={label}
                value={now[key]}
                onChange={(value) => setNow((v) => ({ ...v, [key]: value }))}
                options={[...(mixed ? [{ value: KEEP, label: "Leave as it is" }] : []), ...[...new Set([...options, ...(mixed ? [] : [was[key]])])].map((value) => ({ value, label: show(value) }))]}
              />
            </Field>
          )
        })}
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || changed.length === 0}>
          {busy ? "Saving..." : "Save"}
        </Button>
      </DialogFooter>
    </form>
  )
}

/** Open while `rows` is set. Keeps the last form on screen while the dialog fades out. */
export function EditDialog<T extends { id: string }, K extends string>({ rows, ...props }: EditProps<T, K> & { rows: T[] | null }) {
  const [shown, setShown] = React.useState(rows)
  if (rows && rows !== shown) setShown(rows)
  return (
    <Dialog open={rows !== null} onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent className="sm:max-w-lg">{shown && <EditForm key={shown.map((r) => r.id).join()} rows={shown} {...props} />}</DialogContent>
    </Dialog>
  )
}
