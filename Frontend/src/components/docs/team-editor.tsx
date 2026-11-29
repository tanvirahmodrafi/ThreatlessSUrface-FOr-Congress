import * as React from "react"
import { toast } from "sonner"
import { ArrowDownIcon, ArrowUpIcon, ImageUpIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { DocsContent, DocsTeamMember } from "@/lib/api/docs"
import { resizeTeamPhoto, TEAM_PHOTO_PX } from "@/lib/docs"
import { TeamAvatar } from "./section-blocks"

function newId() {
  return Math.random().toString(36).slice(2, 10)
}

function MemberCard({
  member,
  index,
  count,
  onChange,
  onMove,
  onRemove,
}: {
  member: DocsTeamMember
  index: number
  count: number
  onChange: (m: DocsTeamMember) => void
  onMove: (dir: -1 | 1) => void
  onRemove: () => void
}) {
  const fileRef = React.useRef<HTMLInputElement>(null)
  const [busy, setBusy] = React.useState(false)
  const set = (patch: Partial<DocsTeamMember>) => onChange({ ...member, ...patch })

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
    <Card>
      <CardContent className="flex gap-4 p-4">
        <div className="w-24 shrink-0 space-y-2">
          <button
            type="button"
            className="block w-full rounded-2xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            onClick={() => fileRef.current?.click()}
            aria-label={`Upload photo for ${member.name || "member"}`}
            disabled={busy}
          >
            <TeamAvatar member={{ name: member.name || "?", photo: member.photo }} className={busy ? "opacity-50" : ""} />
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={(e) => void upload(e.target.files?.[0])}
          />
          <div className="flex justify-center gap-1">
            <Button type="button" size="icon" variant="ghost" className="size-7" onClick={() => fileRef.current?.click()} aria-label="Upload photo">
              <ImageUpIcon />
            </Button>
            {member.photo && (
              <Button type="button" size="icon" variant="ghost" className="size-7" onClick={() => set({ photo: "" })} aria-label="Remove photo">
                <XIcon />
              </Button>
            )}
          </div>
        </div>
        <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`m-name-${member.id}`}>Full name</Label>
            <Input id={`m-name-${member.id}`} value={member.name} onChange={(e) => set({ name: e.target.value })} />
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
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor={`m-email-${member.id}`}>Email</Label>
            <Input id={`m-email-${member.id}`} type="email" value={member.email} onChange={(e) => set({ email: e.target.value })} />
          </div>
        </div>
        <div className="flex shrink-0 flex-col gap-1">
          <Button type="button" size="icon" variant="ghost" className="size-7" disabled={index === 0} onClick={() => onMove(-1)} aria-label="Move up">
            <ArrowUpIcon />
          </Button>
          <Button type="button" size="icon" variant="ghost" className="size-7" disabled={index === count - 1} onClick={() => onMove(1)} aria-label="Move down">
            <ArrowDownIcon />
          </Button>
          <Button type="button" size="icon" variant="ghost" className="size-7 text-destructive" onClick={onRemove} aria-label="Remove member">
            <Trash2Icon />
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

export function TeamEditor({ content, onChange }: { content: DocsContent; onChange: (c: DocsContent) => void }) {
  const { team } = content
  const setMembers = (members: DocsTeamMember[]) => onChange({ ...content, team: { ...team, members } })

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-1.5 p-4">
          <Label htmlFor="team-name">Team name (optional)</Label>
          <Input id="team-name" value={team.name} onChange={(e) => onChange({ ...content, team: { ...team, name: e.target.value } })} />
          <p className="text-xs text-muted-foreground">
            Photos are centre-cropped to a {TEAM_PHOTO_PX}×{TEAM_PHOTO_PX} square on upload, so every card matches. Members without a
            photo get an initials avatar.
          </p>
        </CardContent>
      </Card>
      {team.members.map((m, i) => (
        <MemberCard
          key={m.id}
          member={m}
          index={i}
          count={team.members.length}
          onChange={(next) => setMembers(team.members.map((x) => (x.id === m.id ? next : x)))}
          onMove={(dir) => {
            const next = [...team.members]
            ;[next[i], next[i + dir]] = [next[i + dir], next[i]]
            setMembers(next)
          }}
          onRemove={() => setMembers(team.members.filter((x) => x.id !== m.id))}
        />
      ))}
      <Button variant="outline" onClick={() => setMembers([...team.members, { id: newId(), name: "", role: "", email: "" }])}>
        <PlusIcon /> Add member
      </Button>
    </div>
  )
}
