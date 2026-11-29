import * as React from "react"
import {
  ArrowDownIcon,
  ArrowUpIcon,
  BoldIcon,
  CodeIcon,
  EyeIcon,
  EyeOffIcon,
  GitForkIcon,
  GripVerticalIcon,
  Heading2Icon,
  ImageIcon,
  ItalicIcon,
  LinkIcon,
  ListIcon,
  ListOrderedIcon,
  PlusIcon,
  QuoteIcon,
  TableIcon,
  Trash2Icon,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { DocsChangelogEntry, DocsContent, DocsFeature, DocsGroup, DocsLive, DocsSection, FeatureStatus } from "@/lib/api/docs"
import { GROUP_LABELS, slugify } from "@/lib/docs"
import { cn } from "@/lib/utils"
import { DocMarkdown } from "./doc-markdown"
import { FEATURE_STATUS, SECTION_KINDS } from "./section-blocks"

const SECTION_ID = /^[a-z0-9][a-z0-9-]{0,63}$/

// ── Markdown field ─────────────────────────────────────────────────────────

type Edit = { before: string; after?: string; placeholder?: string; block?: boolean }

const TOOLBAR: { icon: typeof BoldIcon; label: string; edit: Edit }[] = [
  { icon: BoldIcon, label: "Bold", edit: { before: "**", after: "**", placeholder: "bold text" } },
  { icon: ItalicIcon, label: "Italic", edit: { before: "_", after: "_", placeholder: "italic text" } },
  { icon: Heading2Icon, label: "Heading", edit: { before: "### ", placeholder: "Heading", block: true } },
  { icon: ListIcon, label: "Bulleted list", edit: { before: "- ", placeholder: "Item", block: true } },
  { icon: ListOrderedIcon, label: "Numbered list", edit: { before: "1. ", placeholder: "Item", block: true } },
  { icon: QuoteIcon, label: "Quote", edit: { before: "> ", placeholder: "Quote", block: true } },
  { icon: LinkIcon, label: "Link", edit: { before: "[", after: "](https://)", placeholder: "link text" } },
  { icon: ImageIcon, label: "Image", edit: { before: "![", after: "](https://)", placeholder: "description" } },
  { icon: CodeIcon, label: "Code", edit: { before: "`", after: "`", placeholder: "code" } },
  {
    icon: TableIcon,
    label: "Table",
    edit: { before: "| Column | Column |\n|---|---|\n| ", after: " | value |", placeholder: "value", block: true },
  },
  {
    icon: GitForkIcon,
    label: "Diagram (Mermaid)",
    edit: { before: "```mermaid\nflowchart LR\n  A[", after: "] --> B[Next]\n```", placeholder: "Start", block: true },
  },
]

function MarkdownField({
  id,
  value,
  onChange,
  preview,
}: {
  id: string
  value: string
  onChange: (v: string) => void
  /** Rendered beside or instead of the textarea. */
  preview: React.ReactNode
}) {
  const ref = React.useRef<HTMLTextAreaElement>(null)
  const [view, setView] = React.useState<"split" | "write" | "preview">("split")

  const apply = ({ before, after = "", placeholder = "", block }: Edit) => {
    const ta = ref.current
    if (!ta) return
    const { selectionStart: s, selectionEnd: e } = ta
    const selected = value.slice(s, e) || placeholder
    // Block syntax has to start a line.
    const lead = block && s > 0 && value[s - 1] !== "\n" ? "\n\n" : ""
    const next = value.slice(0, s) + lead + before + selected + after + value.slice(e)
    onChange(next)
    const cursor = s + lead.length + before.length
    requestAnimationFrame(() => {
      ta.focus()
      ta.setSelectionRange(cursor, cursor + selected.length)
    })
  }

  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex flex-wrap items-center gap-0.5 border-b bg-muted/40 px-1.5 py-1">
        {TOOLBAR.map(({ icon: Icon, label, edit }) => (
          <Tooltip key={label}>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7"
                aria-label={label}
                disabled={view === "preview"}
                onClick={() => apply(edit)}
              >
                <Icon />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{label}</TooltipContent>
          </Tooltip>
        ))}
        <Tabs value={view} onValueChange={(v) => setView(v as typeof view)} className="ml-auto">
          <TabsList className="h-7">
            <TabsTrigger value="write" className="h-6 px-2 text-xs">Write</TabsTrigger>
            <TabsTrigger value="split" className="hidden h-6 px-2 text-xs xl:inline-flex">Split</TabsTrigger>
            <TabsTrigger value="preview" className="h-6 px-2 text-xs">Preview</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      <div className={cn("grid", view === "split" && "xl:grid-cols-2")}>
        {view !== "preview" && (
          <Textarea
            id={id}
            ref={ref}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            spellCheck
            className="min-h-[22rem] resize-y rounded-none border-0 font-mono text-[13px] leading-relaxed shadow-none focus-visible:ring-0"
          />
        )}
        {view !== "write" && (
          <div className={cn("max-h-[40rem] min-h-[22rem] overflow-y-auto p-5", view === "split" && "hidden border-l xl:block")}>
            {preview}
          </div>
        )}
      </div>
    </div>
  )
}

// ── Feature rows ───────────────────────────────────────────────────────────

function FeaturesEditor({ features, onChange }: { features: DocsFeature[]; onChange: (f: DocsFeature[]) => void }) {
  const set = (i: number, patch: Partial<DocsFeature>) => onChange(features.map((f, j) => (j === i ? { ...f, ...patch } : f)))
  return (
    <div className="space-y-2">
      <Label>Features</Label>
      {features.map((f, i) => (
        <div key={i} className="grid gap-2 rounded-lg border p-2 sm:grid-cols-[1fr_8.5rem_auto] lg:grid-cols-[14rem_1fr_8.5rem_auto]">
          <Input value={f.name} placeholder="Feature" onChange={(e) => set(i, { name: e.target.value })} aria-label="Feature name" />
          <Input
            value={f.description}
            placeholder="Description"
            className="sm:col-span-2 lg:col-span-1"
            onChange={(e) => set(i, { description: e.target.value })}
            aria-label="Feature description"
          />
          <Select value={f.status} onValueChange={(v) => set(i, { status: v as FeatureStatus })}>
            <SelectTrigger aria-label="Status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(FEATURE_STATUS) as FeatureStatus[]).map((s) => (
                <SelectItem key={s} value={s}>
                  {FEATURE_STATUS[s].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={i === 0}
              aria-label="Move up"
              onClick={() => {
                const next = [...features]
                ;[next[i - 1], next[i]] = [next[i], next[i - 1]]
                onChange(next)
              }}
            >
              <ArrowUpIcon />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="text-destructive"
              aria-label="Remove feature"
              onClick={() => onChange(features.filter((_, j) => j !== i))}
            >
              <Trash2Icon />
            </Button>
          </div>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => onChange([...features, { name: "", description: "", status: "planned" }])}
      >
        <PlusIcon /> Add feature
      </Button>
    </div>
  )
}

// ── Section list (drag to reorder) ─────────────────────────────────────────

function moveSection(sections: DocsSection[], fromId: string, toId: string | null, group: DocsGroup) {
  const from = sections.find((s) => s.id === fromId)
  if (!from || fromId === toId) return sections
  const rest = sections.filter((s) => s.id !== fromId)
  const moved = { ...from, group }
  if (toId === null) {
    // Dropped on a group's end: after that group's last section.
    let at = -1
    rest.forEach((s, i) => s.group === group && (at = i))
    rest.splice(at + 1, 0, moved)
  } else {
    rest.splice(rest.findIndex((s) => s.id === toId), 0, moved)
  }
  return rest
}

function SectionList({
  sections,
  selected,
  onSelect,
  onChange,
  onAdd,
}: {
  sections: DocsSection[]
  selected: string | null
  onSelect: (id: string) => void
  onChange: (s: DocsSection[]) => void
  onAdd: (kind: string, group: DocsGroup) => void
}) {
  const [dragging, setDragging] = React.useState<string | null>(null)
  const [over, setOver] = React.useState<string | null>(null)

  const nudge = (id: string, dir: -1 | 1) => {
    const group = sections.find((s) => s.id === id)!.group
    const inGroup = sections.filter((s) => s.group === group)
    const i = inGroup.findIndex((s) => s.id === id)
    const target = inGroup[i + dir]
    if (!target) return
    onChange(dir === -1 ? moveSection(sections, id, target.id, group) : moveSection(sections, target.id, id, group))
  }

  return (
    <div className="space-y-5">
      {(["pitch", "technical"] as const).map((group) => {
        const items = sections.filter((s) => s.group === group)
        return (
          <div key={group}>
            <div className="mb-1.5 flex items-center justify-between px-1">
              <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{GROUP_LABELS[group]}</span>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="size-6" aria-label={`Add section to ${GROUP_LABELS[group]}`}>
                    <PlusIcon />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  {Object.entries(SECTION_KINDS).map(([kind, k]) => (
                    <DropdownMenuItem key={kind} onSelect={() => onAdd(kind, group)} className="flex-col items-start gap-0">
                      <span>{k.label}</span>
                      <span className="text-xs text-muted-foreground">{k.description}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <ul
              className={cn("min-h-10 space-y-0.5 rounded-lg p-0.5", dragging && over === `end:${group}` && "bg-primary/5")}
              onDragOver={(e) => {
                if (!dragging) return
                e.preventDefault()
                if (e.target === e.currentTarget) setOver(`end:${group}`)
              }}
              onDrop={(e) => {
                e.preventDefault()
                if (dragging && over === `end:${group}`) onChange(moveSection(sections, dragging, null, group))
                setDragging(null)
                setOver(null)
              }}
            >
              {items.map((s, i) => (
                <li
                  key={s.id}
                  draggable
                  onDragStart={(e) => {
                    setDragging(s.id)
                    e.dataTransfer.effectAllowed = "move"
                  }}
                  onDragEnd={() => {
                    setDragging(null)
                    setOver(null)
                  }}
                  onDragOver={(e) => {
                    if (!dragging) return
                    e.preventDefault()
                    e.stopPropagation()
                    setOver(s.id)
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    if (dragging) onChange(moveSection(sections, dragging, s.id, group))
                    setDragging(null)
                    setOver(null)
                  }}
                  className={cn(
                    "group flex items-center gap-1 rounded-md border border-transparent pr-1 text-sm",
                    selected === s.id ? "border-border bg-muted" : "hover:bg-muted/60",
                    dragging === s.id && "opacity-40",
                    over === s.id && dragging !== s.id && "border-t-primary",
                  )}
                >
                  <GripVerticalIcon className="size-4 shrink-0 cursor-grab text-muted-foreground" aria-hidden />
                  <button
                    type="button"
                    className={cn("min-w-0 flex-1 truncate py-1.5 text-left", s.hidden && "text-muted-foreground line-through")}
                    onClick={() => onSelect(s.id)}
                  >
                    {s.title || "Untitled"}
                  </button>
                  {s.kind !== "markdown" && (
                    <Badge variant="outline" className="hidden h-4 px-1 text-[10px] sm:inline-flex">
                      {SECTION_KINDS[s.kind]?.label ?? s.kind}
                    </Badge>
                  )}
                  <div className="flex opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                    <Button type="button" variant="ghost" size="icon" className="size-6" disabled={i === 0} onClick={() => nudge(s.id, -1)} aria-label="Move up">
                      <ArrowUpIcon />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-6"
                      disabled={i === items.length - 1}
                      onClick={() => nudge(s.id, 1)}
                      aria-label="Move down"
                    >
                      <ArrowDownIcon />
                    </Button>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-6"
                    onClick={() => onChange(sections.map((x) => (x.id === s.id ? { ...x, hidden: !x.hidden } : x)))}
                    aria-label={s.hidden ? "Show section" : "Hide section"}
                  >
                    {s.hidden ? <EyeOffIcon /> : <EyeIcon />}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
      <p className="px-1 text-xs text-muted-foreground">Drag to reorder, including between groups. Hidden sections stay in the draft but are not shown.</p>
    </div>
  )
}

// ── Editor ─────────────────────────────────────────────────────────────────

export function ContentEditor({
  content,
  onChange,
  live,
  changelog,
}: {
  content: DocsContent
  onChange: (c: DocsContent) => void
  live?: DocsLive | null
  changelog?: DocsChangelogEntry[]
}) {
  const [selectedId, setSelectedId] = React.useState<string | null>(content.sections[0]?.id ?? null)
  // Holds the id awaiting confirmation, so selecting another section cancels it.
  const [confirmingId, setConfirmingId] = React.useState<string | null>(null)
  const selected = content.sections.find((s) => s.id === selectedId) ?? null
  const setSections = (sections: DocsSection[]) => onChange({ ...content, sections })
  const setProduct = (patch: Partial<DocsContent["product"]>) => onChange({ ...content, product: { ...content.product, ...patch } })

  const updateSelected = (patch: Partial<DocsSection>) => {
    if (!selected) return
    setSections(content.sections.map((s) => (s.id === selected.id ? { ...s, ...patch } : s)))
    if (patch.id !== undefined) setSelectedId(patch.id)
  }

  const addSection = (kind: string, group: DocsGroup) => {
    const base = slugify(SECTION_KINDS[kind]?.label ?? "section")
    let id = base
    for (let n = 2; content.sections.some((s) => s.id === id); n++) id = `${base}-${n}`
    const section: DocsSection = { id, group, kind, title: SECTION_KINDS[kind]?.label ?? "New section", body: "" }
    if (kind === "features") section.features = []
    setSections(moveSection([...content.sections, section], id, null, group))
    setSelectedId(id)
  }

  const idTaken = selected ? content.sections.filter((s) => s.id === selected.id).length > 1 : false
  const idInvalid = selected ? !SECTION_ID.test(selected.id) : false
  const KindBlock = selected ? SECTION_KINDS[selected.kind]?.Block : undefined

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="grid gap-4 p-5 md:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="p-name">Product name</Label>
            <Input id="p-name" value={content.product.name} onChange={(e) => setProduct({ name: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="p-tagline">Tagline</Label>
            <Input id="p-tagline" value={content.product.tagline} onChange={(e) => setProduct({ tagline: e.target.value })} />
          </div>
          <div className="space-y-1.5 md:col-span-2">
            <Label htmlFor="p-summary">Two-minute summary</Label>
            <Textarea id="p-summary" rows={3} value={content.product.summary} onChange={(e) => setProduct({ summary: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="p-cta-label">Call to action label (optional)</Label>
            <Input id="p-cta-label" value={content.product.cta_label ?? ""} placeholder="Book a demo" onChange={(e) => setProduct({ cta_label: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="p-cta-url">Call to action URL</Label>
            <Input id="p-cta-url" value={content.product.cta_url ?? ""} placeholder="https://" onChange={(e) => setProduct({ cta_url: e.target.value })} />
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
        <Card className="h-fit lg:sticky lg:top-20">
          <CardContent className="p-3">
            <SectionList sections={content.sections} selected={selectedId} onSelect={setSelectedId} onChange={setSections} onAdd={addSection} />
          </CardContent>
        </Card>

        {selected ? (
          <Card>
            <CardContent className="space-y-5 p-5">
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1.5 md:col-span-2">
                  <Label htmlFor="s-title">Title</Label>
                  <Input id="s-title" value={selected.title} onChange={(e) => updateSelected({ title: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="s-id">Anchor</Label>
                  <Input
                    id="s-id"
                    value={selected.id}
                    aria-invalid={idInvalid || idTaken}
                    className="font-mono"
                    onChange={(e) => updateSelected({ id: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })}
                  />
                  <p className={cn("text-xs", idInvalid || idTaken ? "text-destructive" : "text-muted-foreground")}>
                    {idTaken ? "Another section uses this anchor." : idInvalid ? "Lowercase letters, digits and dashes." : `/docs#${selected.id}`}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Group</Label>
                    <Select value={selected.group} onValueChange={(v) => setSections(moveSection(content.sections, selected.id, null, v as DocsGroup))}>
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="pitch">Pitch deck</SelectItem>
                        <SelectItem value="technical">Technical</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Type</Label>
                    <Select value={selected.kind} onValueChange={(kind) => updateSelected({ kind, ...(kind === "features" && !selected.features ? { features: [] } : {}) })}>
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(SECTION_KINDS).map(([kind, k]) => (
                          <SelectItem key={kind} value={kind}>
                            {k.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>
              {SECTION_KINDS[selected.kind] && selected.kind !== "markdown" && (
                <p className="rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
                  {SECTION_KINDS[selected.kind].description}. Your text appears above it.
                </p>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="s-body">Content</Label>
                <MarkdownField
                  id="s-body"
                  value={selected.body}
                  onChange={(body) => updateSelected({ body })}
                  preview={
                    <div className="space-y-6">
                      <h2 className="text-2xl font-semibold tracking-tight">{selected.title}</h2>
                      <DocMarkdown>{selected.body}</DocMarkdown>
                      {KindBlock && <KindBlock section={selected} content={content} live={live} changelog={changelog} />}
                    </div>
                  }
                />
              </div>

              {selected.kind === "features" && (
                <FeaturesEditor features={selected.features ?? []} onChange={(features) => updateSelected({ features })} />
              )}

              <div className="flex justify-end border-t pt-4">
                {confirmingId === selected.id ? (
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-muted-foreground">Delete “{selected.title}”?</span>
                    <Button variant="ghost" size="sm" onClick={() => setConfirmingId(null)}>
                      Cancel
                    </Button>
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => {
                        const i = content.sections.findIndex((s) => s.id === selected.id)
                        const next = content.sections.filter((s) => s.id !== selected.id)
                        setSections(next)
                        setSelectedId(next[Math.min(i, next.length - 1)]?.id ?? null)
                      }}
                    >
                      Delete
                    </Button>
                  </div>
                ) : (
                  <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setConfirmingId(selected.id)}>
                    <Trash2Icon /> Delete section
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="p-10 text-center text-sm text-muted-foreground">Select a section, or add one with +.</CardContent>
          </Card>
        )}
      </div>
    </div>
  )
}

/** Mirrors product.DocsContent.Validate so most mistakes are caught before a round trip. */
export function validateDocsContent(c: DocsContent): string | null {
  if (!c.product.name.trim()) return "The product name is required."
  const ids = new Set<string>()
  for (const s of c.sections) {
    if (!SECTION_ID.test(s.id)) return `Section “${s.title}” has an invalid anchor.`
    if (ids.has(s.id)) return `Two sections use the anchor “${s.id}”.`
    ids.add(s.id)
    if (!s.title.trim()) return `Section “${s.id}” needs a title.`
  }
  for (const m of c.team.members) {
    if (!m.name.trim()) return "Every team member needs a name."
    if (m.email && !m.email.includes("@")) return `${m.name}'s email is not valid.`
  }
  return null
}
