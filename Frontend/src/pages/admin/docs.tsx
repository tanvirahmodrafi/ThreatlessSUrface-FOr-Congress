import * as React from "react"
import { toast } from "sonner"
import { ExternalLinkIcon, EyeIcon, HistoryIcon, LoaderIcon, RocketIcon, SaveIcon, XIcon } from "lucide-react"
import { ContentEditor, validateDocsContent } from "@/components/docs/content-editor"
import { DocView } from "@/components/docs/doc-view"
import { TeamEditor } from "@/components/docs/team-editor"
import { StatusBadge, VisibilityPanel, type DocsStatus } from "@/components/docs/visibility-panel"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  getDocsAdmin,
  listDocsRevisions,
  previewDocs,
  publishDocs,
  restoreDocsRevision,
  saveDocsDraft,
  type DocsAdminState,
  type DocsContent,
  type DocsPayload,
  type DocsRevision,
} from "@/lib/api/docs"
import { formatWhen } from "@/lib/docs"
import { ROUTES } from "@/lib/routes"

function errorText(e: unknown) {
  return String(e instanceof Error ? e.message : e).replace(/^\d+:/, "")
}

function HistoryPanel({
  revisions,
  onRestore,
  restoring,
}: {
  revisions: DocsRevision[]
  onRestore: (version: number) => void
  restoring: number | null
}) {
  if (revisions.length === 0) {
    return (
      <Card>
        <CardContent className="p-10 text-center text-sm text-muted-foreground">
          Nothing published yet. Until you publish, /docs shows the built-in starter document.
        </CardContent>
      </Card>
    )
  }
  return (
    <Card>
      <CardContent className="divide-y p-0">
        {revisions.map((r, i) => (
          <div key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3.5">
            <div className="w-12 font-mono text-sm font-semibold">v{r.version}</div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm">{r.note || <span className="text-muted-foreground">No note</span>}</div>
              <div className="text-xs text-muted-foreground">
                {formatWhen(r.created_at)}
                {r.author_email && ` · ${r.author_email}`}
              </div>
            </div>
            {i === 0 && <Badge variant="success">Live version</Badge>}
            <Button variant="outline" size="sm" disabled={restoring !== null} onClick={() => onRestore(r.version)}>
              {restoring === r.version ? <LoaderIcon className="animate-spin" /> : <HistoryIcon />}
              Restore to draft
            </Button>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}

export default function AdminDocsPage() {
  const [state, setState] = React.useState<DocsAdminState | null>(null)
  const [content, setContent] = React.useState<DocsContent | null>(null)
  const [saved, setSaved] = React.useState("")
  const [preview, setPreview] = React.useState<DocsPayload | null>(null)
  const [revisions, setRevisions] = React.useState<DocsRevision[]>([])
  const [busy, setBusy] = React.useState<"save" | "publish" | null>(null)
  const [restoring, setRestoring] = React.useState<number | null>(null)
  const [publishOpen, setPublishOpen] = React.useState(false)
  const [note, setNote] = React.useState("")
  const [showPreview, setShowPreview] = React.useState(false)
  const [tab, setTab] = React.useState("content")

  const load = React.useCallback(async () => {
    const [s, revs] = await Promise.all([getDocsAdmin(), listDocsRevisions()])
    setState(s)
    setContent(s.content)
    setSaved(JSON.stringify(s.content))
    setRevisions(revs)
  }, [])

  React.useEffect(() => {
    load().catch((e) => toast.error(`Could not load the docs settings: ${errorText(e)}`))
    // Live data and changelog for previews; the content comes from the editor.
    previewDocs("draft")
      .then(setPreview)
      .catch(() => {})
  }, [load])

  const dirty = !!content && JSON.stringify(content) !== saved

  React.useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])

  const check = (c: DocsContent) => {
    const problem = validateDocsContent(c)
    if (problem) toast.error(problem)
    return !problem
  }

  const saveDraft = React.useCallback(async () => {
    if (!content || !check(content)) return
    setBusy("save")
    try {
      await saveDocsDraft(content)
      setSaved(JSON.stringify(content))
      setState((s) => (s ? { ...s, has_draft: true, is_default: false } : s))
      toast.success("Draft saved. It is not public until you publish.")
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(null)
    }
  }, [content])

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "s" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        if (dirty) void saveDraft()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [dirty, saveDraft])

  React.useEffect(() => {
    if (!showPreview) return
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setShowPreview(false)
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [showPreview])

  const publish = async () => {
    if (!content || !check(content)) return
    setBusy("publish")
    try {
      const rev = await publishDocs(content, note)
      setPublishOpen(false)
      setNote("")
      await load()
      toast.success(`Published v${rev.version}`)
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(null)
    }
  }

  const restore = async (version: number) => {
    if (dirty && !window.confirm("Restoring replaces your unsaved changes. Continue?")) return
    setRestoring(version)
    try {
      await restoreDocsRevision(version)
      await load()
      setTab("content")
      toast.success(`v${version} restored into the draft. Publish to make it live.`)
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setRestoring(null)
    }
  }

  if (!state || !content) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-96 w-full" />
      </div>
    )
  }

  const status: DocsStatus = { settings: state.settings, available: state.available, reason: state.reason }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold">Docs page</h2>
            <StatusBadge status={status} />
          </div>
          <p className="text-sm text-muted-foreground">
            The pitch deck and technical documentation at{" "}
            <a href={ROUTES.docs} target="_blank" rel="noreferrer" className="font-mono text-primary hover:underline">
              /docs
            </a>
            .{" "}
            {state.published ? `Live version: v${state.published.version}.` : "Nothing published yet: visitors see the starter document."}
            {dirty ? " You have unsaved changes." : state.has_draft ? " A saved draft is waiting to be published." : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" asChild>
            <a href={ROUTES.docs} target="_blank" rel="noreferrer">
              <ExternalLinkIcon /> Open /docs
            </a>
          </Button>
          <Button variant="outline" size="sm" onClick={() => setShowPreview(true)}>
            <EyeIcon /> Preview draft
          </Button>
          <Button variant="outline" size="sm" onClick={() => void saveDraft()} disabled={!dirty || busy !== null}>
            {busy === "save" ? <LoaderIcon className="animate-spin" /> : <SaveIcon />}
            Save draft
          </Button>
          <Button size="sm" onClick={() => setPublishOpen(true)} disabled={busy !== null}>
            <RocketIcon /> Publish
          </Button>
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="content">Content</TabsTrigger>
          <TabsTrigger value="team">Team ({content.team.members.length})</TabsTrigger>
          <TabsTrigger value="visibility">Visibility</TabsTrigger>
          <TabsTrigger value="history">History ({revisions.length})</TabsTrigger>
        </TabsList>
        <TabsContent value="content" className="mt-4">
          <ContentEditor content={content} onChange={setContent} live={preview?.live} changelog={preview?.changelog} />
        </TabsContent>
        <TabsContent value="team" className="mt-4">
          <TeamEditor content={content} onChange={setContent} />
        </TabsContent>
        <TabsContent value="visibility" className="mt-4">
          <VisibilityPanel status={status} onChange={(s) => setState((prev) => (prev ? { ...prev, ...s } : prev))} />
        </TabsContent>
        <TabsContent value="history" className="mt-4">
          <HistoryPanel revisions={revisions} onRestore={(v) => void restore(v)} restoring={restoring} />
        </TabsContent>
      </Tabs>

      <Dialog open={publishOpen} onOpenChange={setPublishOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Publish v{(revisions[0]?.version ?? 0) + 1}</DialogTitle>
            <DialogDescription>
              {state.available
                ? "Visitors will see this version immediately."
                : "Visitors will see this version when the page is next public."}{" "}
              The current editor content is published, including unsaved changes.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="publish-note">What changed (shown in the changelog)</Label>
            <Input
              id="publish-note"
              value={note}
              placeholder="e.g. Added team photos and Q3 traction"
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void publish()}
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPublishOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void publish()} disabled={busy !== null}>
              {busy === "publish" ? <LoaderIcon className="animate-spin" /> : <RocketIcon />}
              Publish
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {showPreview && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-background" role="dialog" aria-modal aria-label="Draft preview">
          <DocView
            content={content}
            live={preview?.live}
            changelog={preview?.changelog}
            banner={
              <div className="border-b border-info/30 bg-info/10">
                <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-2.5 text-sm md:px-6">
                  <EyeIcon className="size-4 text-info" />
                  <span className="font-medium">Draft preview</span>
                  <span className="hidden text-muted-foreground sm:inline">What /docs will show once you publish.</span>
                </div>
              </div>
            }
            actions={
              <Button size="sm" onClick={() => setShowPreview(false)}>
                <XIcon /> Close
              </Button>
            }
          />
        </div>
      )}
    </div>
  )
}
