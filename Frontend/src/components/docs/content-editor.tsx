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
import { ConfirmDialog } from "@/components/shared/confirm-dialog"
import { SortableItem, SortableList } from "@/components/shared/sortable"
import { Panel, StatusDot } from "@/components/surface/primitives"
import { Button } from "@/components/ui/button"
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

const Toolbar = React.memo(function Toolbar({ disabled, onApply }: { disabled: boolean; onApply: (edit: Edit) => void }) {
  return TOOLBAR.map(({ icon: Icon, label, edit }) => (
    <Tooltip key={label}>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={label} disabled={disabled} onClick={() => onApply(edit)}>
          <Icon />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  ))
})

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

  const apply = React.useCallback(({ before, after = "", placeholder = "", block }: Edit) => {
    const ta = ref.current
    if (!ta) return
    const { selectionStart: s, selectionEnd: e, value } = ta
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
  }, [onChange])

  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex flex-wrap items-center gap-0.5 border-b bg-muted/40 px-1.5 py-1">
        <Toolbar disabled={view === "preview"} onApply={apply} />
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

const newKey = () => Math.random().toString(36).slice(2, 10)

// Plain text until you point at it or type in it, so the list is not a wall of boxes.
const BARE_INPUT = "border-transparent bg-transparent px-2 shadow-none hover:bg-muted/60 focus-visible:bg-transparent dark:bg-transparent dark:hover:bg-muted/60"

function FeaturesEditor({ features, onChange }: { features: DocsFeature[]; onChange: (f: DocsFeature[]) => void }) {
  // Features have no id of their own; these follow them around while the list is edited.
  const [keys, setKeys] = React.useState(() => features.map(newKey))
  const [addedKey, setAddedKey] = React.useState<string | null>(null)
  if (keys.length !== features.length) setKeys(features.map((_, i) => keys[i] ?? newKey()))

  const set = (i: number, patch: Partial<DocsFeature>) => onChange(features.map((f, j) => (j === i ? { ...f, ...patch } : f)))
  const sort = (next: string[]) => {
    setKeys(next)
    onChange(next.map((key) => features[keys.indexOf(key)]))
  }
  const add = () => {
    const key = newKey()
    setAddedKey(key)
    setKeys([...keys, key])
    onChange([...features, { name: "", description: "", status: "planned" }])
  }
  const remove = (i: number) => {
    setKeys(keys.filter((_, j) => j !== i))
    onChange(features.filter((_, j) => j !== i))
  }

  return (
    <div>
      <div className="flex items-center justify-between">
        <Label>Features</Label>
        <Button type="button" variant="ghost" size="sm" onClick={add}>
          <PlusIcon /> Add feature
        </Button>
      </div>
      {features.length > 0 && (
        <SortableList
          label="Features"
          ids={keys}
          onSort={sort}
          className="mt-1.5 divide-y border-y"
          renderItem={(key) => {
            const i = keys.indexOf(key)
            const f = features[i]
            if (!f) return null
            return (
              <SortableItem key={key} id={key}>
                <div
                  className={cn(
                    "group/feature flex items-center gap-1 bg-card py-1.5 transition-shadow duration-150 group-data-[dragging]/sortable:shadow-xl",
                    addedKey === key && "motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300",
                  )}
                >
                  <span data-drag-handle className="flex h-8 w-6 shrink-0 cursor-grab touch-none items-center justify-center text-quiet active:cursor-grabbing">
                    <GripVerticalIcon className="size-3.5" aria-hidden />
                  </span>
                  <div className="grid min-w-0 flex-1 gap-x-1 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                    <Input
                      value={f.name}
                      placeholder="Feature"
                      aria-label="Feature name"
                      autoFocus={addedKey === key}
                      className={cn(BARE_INPUT, "font-medium")}
                      onChange={(e) => set(i, { name: e.target.value })}
                    />
                    <Input
                      value={f.description}
                      placeholder="Description"
                      aria-label="Feature description"
                      className={cn(BARE_INPUT, "text-muted-foreground focus-visible:text-foreground")}
                      onChange={(e) => set(i, { description: e.target.value })}
                    />
                  </div>
                  <Select value={f.status} onValueChange={(v) => set(i, { status: v as FeatureStatus })}>
                    <SelectTrigger aria-label="Status" className="w-32 shrink-0 border-transparent bg-transparent px-2 shadow-none hover:bg-muted/60 dark:bg-transparent dark:hover:bg-muted/60">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(FEATURE_STATUS) as FeatureStatus[]).map((s) => (
                        <SelectItem key={s} value={s}>
                          <StatusDot tone={FEATURE_STATUS[s].tone}>{FEATURE_STATUS[s].label}</StatusDot>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="text-quiet hover:bg-destructive/10 hover:text-destructive"
                    aria-label={`Remove ${f.name || "feature"}`}
                    title="Remove"
                    onClick={() => remove(i)}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              </SortableItem>
            )
          }}
        />
      )}
    </div>
  )
}

// ── Section list (drag to reorder) ─────────────────────────────────────────

type UpdateContent = (change: (c: DocsContent) => DocsContent) => void

/** Adds or moves a section to the end of a group. */
function moveToGroupEnd(sections: DocsSection[], section: DocsSection, group: DocsGroup) {
  const rest = sections.filter((s) => s.id !== section.id)
  let at = -1
  rest.forEach((s, i) => s.group === group && (at = i))
  rest.splice(at + 1, 0, { ...section, group })
  return rest
}

// The second group's heading is a row of the list itself, so a section dragged past it changes
// group. Section ids cannot contain a colon.
const TECHNICAL_HEADING = "group:technical"

function listOrder(sections: DocsSection[]) {
  const ids = (group: DocsGroup) => sections.filter((s) => s.group === group).map((s) => s.id)
  return [...ids("pitch"), TECHNICAL_HEADING, ...ids("technical")]
}

function applyOrder(sections: DocsSection[], order: string[]) {
  const split = order.indexOf(TECHNICAL_HEADING)
  const next: DocsSection[] = []
  order.forEach((id, i) => {
    const section = sections.find((s) => s.id === id)
    if (!section) return
    const group: DocsGroup = i < split ? "pitch" : "technical"
    next.push(section.group === group ? section : { ...section, group })
  })
  return next
}

const rowId = (id: string) => `docs-row-${id}`

const SectionRow = React.memo(function SectionRow({
  section: s,
  selected,
  first,
  last,
  onSelect,
  onNudge,
  onToggle,
}: {
  section: DocsSection
  selected: boolean
  first: boolean
  last: boolean
  onSelect: (id: string) => void
  onNudge: (id: string, dir: -1 | 1) => void
  onToggle: (id: string) => void
}) {
  return (
    <SortableItem id={s.id}>
      <div
        id={rowId(s.id)}
        className={cn(
          "group/row relative flex h-9 items-center overflow-hidden rounded-md pr-2 text-[13px] transition-[background-color,box-shadow] duration-150 select-none",
          "before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-primary before:transition-opacity",
          selected ? "bg-accent before:opacity-100" : "bg-card before:opacity-0 hover:bg-accent",
          "group-data-[dragging]/sortable:bg-popover group-data-[dragging]/sortable:shadow-xl group-data-[dragging]/sortable:ring-1 group-data-[dragging]/sortable:ring-primary group-data-[dragging]/sortable:ring-inset",
        )}
      >
        <span data-drag-handle className="flex h-full w-8 shrink-0 cursor-grab touch-none items-center justify-center text-quiet active:cursor-grabbing">
          <GripVerticalIcon className="size-3.5" aria-hidden />
        </span>
        <button
          type="button"
          data-drag-handle
          aria-current={selected || undefined}
          className={cn(
            "h-full min-w-0 flex-1 truncate text-left outline-none focus-visible:underline",
            s.hidden ? "text-quiet line-through" : selected ? "font-medium text-foreground" : "text-muted-foreground",
          )}
          onClick={() => onSelect(s.id)}
        >
          {s.title || "Untitled"}
        </button>
        <span className="ml-2 shrink-0 text-[11px] text-quiet">
          {s.hidden ? <EyeOffIcon className="size-3.5" aria-label="Hidden" /> : s.kind !== "markdown" && (SECTION_KINDS[s.kind]?.label ?? s.kind)}
        </span>
        <div className="absolute inset-y-0 right-1 flex items-center bg-accent pl-2 opacity-0 transition-opacity duration-150 group-hover/row:opacity-100 group-has-focus-visible/row:opacity-100 group-data-[dragging]/sortable:opacity-0 pointer-coarse:opacity-100">
          <Button type="button" variant="ghost" size="icon-xs" disabled={first} onClick={() => onNudge(s.id, -1)} aria-label="Move up" title="Move up">
            <ArrowUpIcon />
          </Button>
          <Button type="button" variant="ghost" size="icon-xs" disabled={last} onClick={() => onNudge(s.id, 1)} aria-label="Move down" title="Move down">
            <ArrowDownIcon />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={() => onToggle(s.id)}
            aria-label={s.hidden ? "Show section" : "Hide section"}
            title={s.hidden ? "Show" : "Hide"}
          >
            {s.hidden ? <EyeOffIcon /> : <EyeIcon />}
          </Button>
        </div>
      </div>
    </SortableItem>
  )
})

function GroupHeading({ group, onAdd }: { group: DocsGroup; onAdd: (kind: string, group: DocsGroup) => void }) {
  return (
    <div className="flex h-9 shrink-0 items-center justify-between bg-card pl-2.5">
      <span className="eyebrow text-quiet">{GROUP_LABELS[group]}</span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Add section to ${GROUP_LABELS[group]}`} title="Add section">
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
  )
}

interface SectionListProps {
  sections: DocsSection[]
  selected: string | null
  onSelect: (id: string) => void
  update: UpdateContent
  onAdd: (kind: string, group: DocsGroup) => void
}

/** True when nothing the list shows has changed, so typing in a section's text leaves it alone. */
function sameList(a: SectionListProps, b: SectionListProps) {
  return (
    a.selected === b.selected &&
    a.onSelect === b.onSelect &&
    a.update === b.update &&
    a.onAdd === b.onAdd &&
    a.sections.length === b.sections.length &&
    a.sections.every((s, i) => {
      const t = b.sections[i]
      return s === t || (s.id === t.id && s.title === t.title && s.kind === t.kind && s.group === t.group && !s.hidden === !t.hidden)
    })
  )
}

const SectionList = React.memo(function SectionList({ sections, selected, onSelect, update, onAdd }: SectionListProps) {
  const order = listOrder(sections)

  const sort = React.useCallback(
    (next: string[]) => update((c) => ({ ...c, sections: applyOrder(c.sections, next) })),
    [update],
  )
  const nudge = React.useCallback(
    (id: string, dir: -1 | 1) =>
      update((c) => {
        const next = listOrder(c.sections)
        const i = next.indexOf(id)
        if (next[i + dir] === undefined) return c
        ;[next[i], next[i + dir]] = [next[i + dir], next[i]]
        return { ...c, sections: applyOrder(c.sections, next) }
      }),
    [update],
  )
  const toggle = React.useCallback(
    (id: string) => update((c) => ({ ...c, sections: c.sections.map((s) => (s.id === id ? { ...s, hidden: !s.hidden } : s)) })),
    [update],
  )

  return (
    <div className="flex flex-col p-2 lg:max-h-[calc(100vh-6rem)]">
      <GroupHeading group="pitch" onAdd={onAdd} />
      <SortableList
        label="Sections"
        ids={order}
        onSort={sort}
        className="min-h-0 space-y-0.5 overflow-x-hidden overflow-y-auto overscroll-contain"
        renderItem={(id) => {
          if (id === TECHNICAL_HEADING) {
            return (
              <SortableItem key={id} id={id} className="pt-2">
                <GroupHeading group="technical" onAdd={onAdd} />
              </SortableItem>
            )
          }
          const section = sections.find((s) => s.id === id)
          if (!section) return null
          return (
            <SectionRow
              key={id}
              section={section}
              selected={selected === id}
              first={order[0] === id}
              last={order[order.length - 1] === id}
              onSelect={onSelect}
              onNudge={nudge}
              onToggle={toggle}
            />
          )
        }}
      />
      <p className="px-2.5 pt-3 pb-1 text-xs text-quiet">Drag to reorder. Hidden sections stay in the draft only.</p>
    </div>
  )
}, sameList)

// ── Editor ─────────────────────────────────────────────────────────────────

/** Edits the anchor. Only a usable one reaches the document, so two sections never share an id. */
function AnchorInput({ value, taken, onChange }: { value: string; taken: (id: string) => boolean; onChange: (id: string) => void }) {
  const [draft, setDraft] = React.useState({ text: value, of: value })
  // Another section was selected, or the anchor changed elsewhere.
  if (draft.of !== value) setDraft({ text: value, of: value })
  const problem = !SECTION_ID.test(draft.text)
    ? "Lowercase letters, digits and dashes."
    : draft.text !== value && taken(draft.text)
      ? "Another section uses this anchor."
      : null
  return (
    <div className="space-y-1.5">
      <Label htmlFor="s-id">Anchor</Label>
      <Input
        id="s-id"
        value={draft.text}
        aria-invalid={problem !== null}
        className="font-mono"
        onChange={(e) => {
          const text = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-")
          const usable = SECTION_ID.test(text) && (text === value || !taken(text))
          setDraft({ text, of: usable ? text : value })
          if (usable && text !== value) onChange(text)
        }}
        onBlur={() => setDraft({ text: value, of: value })}
      />
      <p className={cn("text-xs", problem ? "text-destructive" : "text-muted-foreground")}>{problem ?? `/docs#${value}`}</p>
    </div>
  )
}

const SectionPreview = React.memo(function SectionPreview({
  section,
  content,
  live,
  changelog,
}: {
  section: DocsSection
  content: DocsContent
  live?: DocsLive | null
  changelog?: DocsChangelogEntry[]
}) {
  const KindBlock = SECTION_KINDS[section.kind]?.Block
  return (
    <div className="space-y-6">
      <h2 className="text-2xl font-semibold tracking-tight">{section.title}</h2>
      <DocMarkdown>{section.body}</DocMarkdown>
      {KindBlock && <KindBlock section={section} content={content} live={live} changelog={changelog} />}
    </div>
  )
})

export function ContentEditor({
  content,
  update,
  active,
  live,
  changelog,
}: {
  content: DocsContent
  /** Must be stable. */
  update: UpdateContent
  /** Whether this tab is showing. */
  active: boolean
  live?: DocsLive | null
  changelog?: DocsChangelogEntry[]
}) {
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const [deleting, setDeleting] = React.useState(false)
  // Falls back to the first section, also after a restore or a delete.
  const selected = content.sections.find((s) => s.id === selectedId) ?? content.sections[0] ?? null
  const currentId = selected?.id ?? null

  // The preview catches up after the fields do, so typing and switching never wait for it.
  const shown = React.useDeferredValue(React.useMemo(() => ({ section: selected, content }), [selected, content]))

  const setProduct = (patch: Partial<DocsContent["product"]>) => update((c) => ({ ...c, product: { ...c.product, ...patch } }))

  const updateSelected = React.useCallback(
    (patch: Partial<DocsSection>) => {
      update((c) => ({ ...c, sections: c.sections.map((s) => (s.id === currentId ? { ...s, ...patch } : s)) }))
      if (patch.id !== undefined) setSelectedId(patch.id)
    },
    [update, currentId],
  )
  const setBody = React.useCallback((body: string) => updateSelected({ body }), [updateSelected])

  const sectionsRef = React.useRef(content.sections)
  React.useEffect(() => {
    sectionsRef.current = content.sections
  }, [content.sections])

  const addSection = React.useCallback(
    (kind: string, group: DocsGroup) => {
      const base = slugify(SECTION_KINDS[kind]?.label ?? "section")
      let id = base
      for (let n = 2; sectionsRef.current.some((s) => s.id === id); n++) id = `${base}-${n}`
      const section: DocsSection = { id, group, kind, title: SECTION_KINDS[kind]?.label ?? "New section", body: "" }
      if (kind === "features") section.features = []
      update((c) => ({ ...c, sections: moveToGroupEnd(c.sections, section, group) }))
      setSelectedId(id)
      requestAnimationFrame(() => document.getElementById(rowId(id))?.scrollIntoView({ block: "nearest", behavior: "smooth" }))
    },
    [update],
  )

  const deleteSelected = () => {
    const i = content.sections.findIndex((s) => s.id === currentId)
    const next = content.sections.filter((s) => s.id !== currentId)
    update((c) => ({ ...c, sections: c.sections.filter((s) => s.id !== currentId) }))
    setSelectedId(next[Math.min(i, next.length - 1)]?.id ?? null)
  }

  return (
    <div className="space-y-5">
      <Panel>
        <div className="grid gap-4 p-5 md:grid-cols-2">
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
        </div>
      </Panel>

      <div className="grid gap-5 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <Panel className="h-fit lg:sticky lg:top-20">
          {/* Out of the page while hidden: the drag list measures its rows, and hidden rows have no size. */}
          {active && <SectionList sections={content.sections} selected={currentId} onSelect={setSelectedId} update={update} onAdd={addSection} />}
        </Panel>

        {selected ? (
          <Panel className="h-fit">
            <div className="space-y-5 p-5">
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1.5 md:col-span-2">
                  <Label htmlFor="s-title">Title</Label>
                  <Input id="s-title" value={selected.title} onChange={(e) => updateSelected({ title: e.target.value })} />
                </div>
                <AnchorInput
                  value={selected.id}
                  taken={(id) => content.sections.some((s) => s.id === id)}
                  onChange={(id) => updateSelected({ id })}
                />
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Group</Label>
                    <Select
                      value={selected.group}
                      onValueChange={(v) => update((c) => ({ ...c, sections: moveToGroupEnd(c.sections, selected, v as DocsGroup) }))}
                    >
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
                    <Select
                      value={selected.kind}
                      onValueChange={(kind) => updateSelected({ kind, ...(kind === "features" && !selected.features ? { features: [] } : {}) })}
                    >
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
                  onChange={setBody}
                  preview={shown.section && <SectionPreview section={shown.section} content={shown.content} live={live} changelog={changelog} />}
                />
              </div>

              {selected.kind === "features" && (
                <FeaturesEditor key={selected.id} features={selected.features ?? []} onChange={(features) => updateSelected({ features })} />
              )}
            </div>
            <div className="flex justify-end border-t px-5 py-3">
              <Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => setDeleting(true)}>
                <Trash2Icon /> Delete section
              </Button>
            </div>
          </Panel>
        ) : (
          <Panel>
            <p className="p-10 text-center text-sm text-muted-foreground">Add a section with +.</p>
          </Panel>
        )}
      </div>

      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this section?"
        description={`"${selected?.title || "Untitled"}" leaves the draft. The live page changes only when you publish.`}
        confirmLabel="Delete"
        onConfirm={deleteSelected}
      />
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
