// Adding a host that no scan found.

import * as React from "react"
import { CircleAlertIcon, CircleCheckIcon, PlusIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { parseRootDomain } from "@/lib/helpers"
import { useSurface } from "@/lib/store"
import { Converge } from "./launch-flow"
import { LaunchPanel, Message, type LaunchStep } from "./launch-parts"

const STEPS: LaunchStep[] = [{ label: "Saved in this browser" }, { label: "You put it in scope", yours: true }, { label: "Ready for a deep scan" }]

export function AddHost() {
  const { data, closeModal, addInventoryAsset } = useSurface()
  const [input, setInput] = React.useState("")
  // Nobody wants to be told off before they finish typing.
  const [checked, setChecked] = React.useState(false)
  const field = React.useRef<HTMLInputElement>(null)

  const host = parseRootDomain(input).domain
  const known = !!host && data.assets.some((a) => a.host === host)
  const root = host && data.domains.find((d) => host.endsWith(`.${d}`))
  const invalid = known || (checked && !host)
  const note = known
    ? { icon: CircleAlertIcon, tone: "text-negative", text: "Already in your attack surface" }
    : invalid
      ? { icon: CircleAlertIcon, tone: "text-negative", text: input.trim() ? "That is not a host. Try api.example.com" : "Enter a host to add" }
      : host
        ? { icon: CircleCheckIcon, tone: "text-positive", text: root ? `Goes under ${root}` : "Starts a new root domain" }
        : null

  const add = (e: React.FormEvent) => {
    e.preventDefault()
    if (!host || known) {
      setChecked(true)
      field.current?.focus()
      return
    }
    const error = addInventoryAsset(host)
    if (error) return void toast.error(error)
    closeModal()
    toast.success("Host added", { description: `${host} is waiting for review.` })
  }

  return (
    <form onSubmit={add} noValidate>
      <div className="grid max-h-[92vh] overflow-y-auto md:min-h-96 md:grid-cols-[19rem_minmax(0,1fr)]">
        <LaunchPanel label="New host" target={host} placeholder="api.example.com" steps={STEPS}>
          <Converge
            calm
            known={[
              ["Your hosts", data.assets.length],
              ["New", host && !known ? 1 : 0],
            ]}
          />
        </LaunchPanel>
        <div className="flex min-w-0 flex-col gap-6 p-6">
          <div className="pr-8">
            <DialogTitle className="text-2xl font-semibold tracking-tight">Add a host</DialogTitle>
            <DialogDescription className="mt-1">One your scans did not find.</DialogDescription>
          </div>
          <div>
            <div className="mb-2 flex h-4 items-center justify-between gap-4">
              <Label htmlFor="new-host" className="shrink-0 text-xs">
                Host
              </Label>
              {note && (
                <Message id="new-host-note" icon={note.icon} tone={note.tone} alert={invalid}>
                  {note.text}
                </Message>
              )}
            </div>
            <Input
              ref={field}
              id="new-host"
              autoFocus
              value={input}
              onChange={(e) => {
                setInput(e.target.value)
                setChecked(false)
              }}
              onBlur={() => input.trim() && setChecked(true)}
              aria-invalid={invalid}
              aria-describedby={note ? "new-host-note" : undefined}
              placeholder="api.example.com"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              className="h-14 px-4 font-mono text-lg md:text-lg"
            />
          </div>
          <Button type="submit" className="mt-auto h-12 w-full text-base font-semibold">
            <PlusIcon /> Add host
          </Button>
        </div>
      </div>
    </form>
  )
}
