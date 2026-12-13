import * as React from "react"
import { toast } from "sonner"
import { ArrowDownIcon, ArrowUpIcon, GripVerticalIcon, ImageUpIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react"
import { SortableItem, SortableList } from "@/components/shared/sortable"
import { Panel } from "@/components/surface/primitives"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { DocsContent, DocsTeamMember } from "@/lib/api/docs"
import { resizeTeamPhoto, TEAM_PHOTO_PX } from "@/lib/docs"
import { cn } from "@/lib/utils"
import { TeamAvatar } from "./section-blocks"

function newId() {
  return Math.random().toString(36).slice(2, 10)
}

const MemberRow = React.memo(function MemberRow({
  member,
  first,
  last,
  added,
  onPatch,
  onMove,
  onRemove,
}: {
  member: DocsTeamMember
  first: boolean
  last: boolean
  /** Just added: fades in, with the cursor in its name field. */
  added: boolean
  onPatch: (id: string, patch: Partial<DocsTeamMember>) => void
  onMove: (id: string, dir: -1 | 1) => void
  onRemove: (id: string) => void
}) {
  const fileRef = React.useRef<HTMLInputElement>(null)
  const [busy, setBusy] = React.useState(false)
  const set = (patch: Partial<DocsTeamMember>) => onPatch(member.id, patch)

  const upload = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    try {
      set({ photo: await resizeTeamPhoto(file) })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not read that image")
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ""
    }
  }

  return (
    <SortableItem id={member.id}>
      <div
        className={cn(
          "flex items-center gap-4 rounded-xl border bg-card py-3 pr-3 transition-shadow duration-150",
          "group-data-[dragging]/sortable:shadow-xl group-data-[dragging]/sortable:ring-1 group-data-[dragging]/sortable:ring-primary",
          added && "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-2 motion-safe:duration-300",
        )}
      >
        <span
          data-drag-handle
          className="-mr-3 flex w-9 shrink-0 cursor-grab touch-none items-center justify-center self-stretch text-quiet transition-colors hover:text-foreground active:cursor-grabbing"
        >
          <GripVerticalIcon className="size-4" aria-hidden />
        </span>
        <div className="group/photo relative w-16 shrink-0">
          <button
            type="button"
            className="relative block w-full overflow-hidden rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            onClick={() => fileRef.current?.click()}
            aria-label={`Upload photo for ${member.name || "member"}`}
            title="Upload photo"
            disabled={busy}
          >
            <TeamAvatar
              member={{ name: member.name || "?", photo: member.photo }}
              className={cn("rounded-xl [&>div]:text-xl", busy && "opacity-50")}
            />
            <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-white opacity-0 transition-opacity duration-150 group-hover/photo:opacity-100 group-has-focus-visible/photo:opacity-100">
              <ImageUpIcon className="size-4" aria-hidden />
            </span>
          </button>
          {member.photo && (
            <button
              type="button"
              onClick={() => set({ photo: "" })}
              aria-label="Remove photo"
              title="Remove photo"
              className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full border bg-popover text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <XIcon className="size-3" />
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={(e) => void upload(e.target.files?.[0])}
          />
        </div>
        <div className="grid min-w-0 flex-1 gap-3 md:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor={`m-name-${member.id}`}>Full name</Label>
            <Input id={`m-name-${member.id}`} autoFocus={added} value={member.name} onChange={(e) => set({ name: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`m-role-${member.id}`}>Role</Label>
            <Input
              id={`m-role-${member.id}`}
              value={member.role}
              placeholder="e.g. Backend & workflow engine"
              onChange={(e) => set({ role: e.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`m-email-${member.id}`}>Email</Label>
            <Input id={`m-email-${member.id}`} type="email" value={member.email} onChange={(e) => set({ email: e.target.value })} />
          </div>
        </div>
        <div className="flex shrink-0 flex-col md:flex-row">
          <Button type="button" size="icon-sm" variant="ghost" disabled={first} onClick={() => onMove(member.id, -1)} aria-label="Move up" title="Move up">
            <ArrowUpIcon />
          </Button>
          <Button type="button" size="icon-sm" variant="ghost" disabled={last} onClick={() => onMove(member.id, 1)} aria-label="Move down" title="Move down">
            <ArrowDownIcon />
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            className="hover:bg-destructive/10 hover:text-destructive"
            onClick={() => onRemove(member.id)}
            aria-label="Remove member"
            title="Remove"
          >
            <Trash2Icon />
          </Button>
        </div>
      </div>
    </SortableItem>
  )
})

export const TeamEditor = React.memo(function TeamEditor({
  team,
  update,
  active,
}: {
  team: DocsContent["team"]
  /** Must be stable. */
  update: (change: (c: DocsContent) => DocsContent) => void
  /** Whether this tab is showing. */
  active: boolean
}) {
  const [addedId, setAddedId] = React.useState<string | null>(null)
  // Coming back to the tab must not replay the last member's entrance.
  if (!active && addedId) setAddedId(null)
  const { members } = team

  const setMembers = React.useCallback(
    (change: (members: DocsTeamMember[]) => DocsTeamMember[]) =>
      update((c) => ({ ...c, team: { ...c.team, members: change(c.team.members) } })),
    [update],
  )
  const patch = React.useCallback(
    (id: string, next: Partial<DocsTeamMember>) => setMembers((all) => all.map((m) => (m.id === id ? { ...m, ...next } : m))),
    [setMembers],
  )
  const move = React.useCallback(
    (id: string, dir: -1 | 1) =>
      setMembers((all) => {
        const i = all.findIndex((m) => m.id === id)
        if (!all[i + dir]) return all
        const next = [...all]
        ;[next[i], next[i + dir]] = [next[i + dir], next[i]]
        return next
      }),
    [setMembers],
  )
  const remove = React.useCallback((id: string) => setMembers((all) => all.filter((m) => m.id !== id)), [setMembers])
  const sort = React.useCallback(
    (ids: string[]) => setMembers((all) => ids.flatMap((id) => all.find((m) => m.id === id) ?? [])),
    [setMembers],
  )
  const add = () => {
    const id = newId()
    setAddedId(id)
    setMembers((all) => [...all, { id, name: "", role: "", email: "" }])
  }

  return (
    <div className="space-y-5">
      <Panel>
        <div className="space-y-1.5 p-5">
          <Label htmlFor="team-name">Team name (optional)</Label>
          <Input
            id="team-name"
            className="max-w-md"
            value={team.name}
            onChange={(e) => {
              const name = e.target.value
              update((c) => ({ ...c, team: { ...c.team, name } }))
            }}
          />
          <p className="text-xs text-muted-foreground">
            Photos are cropped to a {TEAM_PHOTO_PX}×{TEAM_PHOTO_PX} square. Members without one get their initials.
          </p>
        </div>
      </Panel>
      {active && members.length > 0 && (
        <SortableList
          label="Team members"
          ids={members.map((m) => m.id)}
          onSort={sort}
          className="space-y-2"
          renderItem={(id) => {
            const member = members.find((m) => m.id === id)
            if (!member) return null
            return (
              <MemberRow
                key={id}
                member={member}
                first={members[0].id === id}
                last={members[members.length - 1].id === id}
                added={addedId === id}
                onPatch={patch}
                onMove={move}
                onRemove={remove}
              />
            )
          }}
        />
      )}
      <Button variant="outline" onClick={add}>
        <PlusIcon /> Add member
      </Button>
    </div>
  )
})
