import * as React from "react"
import { toast } from "sonner"
import { ArrowUpRightIcon, EyeIcon, HistoryIcon, LoaderIcon, XIcon } from "lucide-react"
import { Dialog as DialogPrimitive } from "radix-ui"
import { ContentEditor, validateDocsContent } from "@/components/docs/content-editor"
import { DocView } from "@/components/docs/doc-view"
import { TeamEditor } from "@/components/docs/team-editor"
import { StatusBadge, VisibilityPanel, type DocsStatus } from "@/components/docs/visibility-panel"
import { Field } from "@/components/modals/frame"
import { ConfirmDialog } from "@/components/shared/confirm-dialog"
import { PageHeader, Panel, StatusDot } from "@/components/surface/primitives"
import { Stacked } from "@/components/surface/record-table"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { LoadingLine } from "@/components/shared/page-load"
import { PageTabs } from "@/components/surface/page-tabs"
import { Tabs, TabsContent } from "@/components/ui/tabs"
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
import { BAR_ICON } from "@/lib/bar"
import { formatWhen } from "@/lib/docs"
import { ROUTES } from "@/lib/routes"
import { errorText } from "@/lib/utils"

const HistoryPanel = React.memo(function HistoryPanel({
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
      <Panel>
        <p className="p-10 text-center text-sm text-muted-foreground">
          Nothing published yet. Until you publish, /docs shows the built-in starter document.
        </p>
      </Panel>
    )
  }
  return (
    <Panel className="divide-y">
      {revisions.map((r, i) => (
        <div key={r.id} className="flex items-center gap-4 px-5 py-2.5 transition-colors hover:bg-muted/50">
          <div className="w-10 shrink-0 font-mono text-[13px] font-semibold tabular-nums">v{r.version}</div>
          <div className="min-w-0 flex-1">
            <Stacked main={r.note || "No note"} sub={[formatWhen(r.created_at), r.author_email].filter(Boolean).join(" · ")} />
          </div>
          {i === 0 && (
            <span className="text-xs">
              <StatusDot tone="positive">Live</StatusDot>
            </span>
          )}
          <Button variant="ghost" size="sm" disabled={restoring !== null} onClick={() => onRestore(r.version)}>
            {restoring === r.version ? <LoaderIcon className="animate-spin" /> : <HistoryIcon />}
            Restore to draft
          </Button>
        </div>
      ))}
    </Panel>
  )
})

/** The whole page as visitors would see it, over the editor. */
function DraftPreview({
  open,
  onClose,
  content,
  payload,
}: {
  open: boolean
  onClose: () => void
  content: DocsContent
  payload: DocsPayload | null
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          data-slot="dialog-content"
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            // The page itself, so the arrow and space keys scroll it.
            e.preventDefault()
            ;(e.currentTarget as HTMLElement).focus()
          }}
          className="fixed inset-0 z-50 overflow-y-auto overscroll-contain bg-background outline-none duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] data-open:animate-in data-open:fade-in-0 data-open:slide-in-from-bottom-6 data-closed:animate-out data-closed:fade-out-0 data-closed:slide-out-to-bottom-3 data-closed:duration-150 motion-reduce:animate-none!"
        >
          <DialogPrimitive.Title className="sr-only">Draft preview</DialogPrimitive.Title>
          <DocView
            content={content}
            live={payload?.live}
            changelog={payload?.changelog}
            banner={
              <div className="border-b bg-muted/50">
                <div className="mx-auto flex max-w-7xl items-center gap-2.5 px-4 py-2 text-xs md:px-6">
                  <EyeIcon className="size-3.5 text-primary" />
                  <span className="font-medium">Draft preview</span>
                  <span className="hidden text-muted-foreground sm:inline">What /docs will show once you publish.</span>
                </div>
              </div>
            }
            actions={
              <Button variant="ghost" size="icon" className={BAR_ICON} onClick={onClose} aria-label="Close preview" title="Close (Esc)">
                <XIcon className="size-4" />
              </Button>
            }
          />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

export default function AdminDocsPage() {
  const [state, setState] = React.useState<DocsAdminState | null>(null)
  const [content, setContent] = React.useState<DocsContent | null>(null)
  const [saved, setSaved] = React.useState<{ content: DocsContent; json: string } | null>(null)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const [preview, setPreview] = React.useState<DocsPayload | null>(null)
  const [revisions, setRevisions] = React.useState<DocsRevision[]>([])
  const [busy, setBusy] = React.useState<"save" | "publish" | null>(null)
  const [restoring, setRestoring] = React.useState<number | null>(null)
  const [restoreAsk, setRestoreAsk] = React.useState<number | null>(null)
  const [publishOpen, setPublishOpen] = React.useState(false)
  const [note, setNote] = React.useState("")
  const [showPreview, setShowPreview] = React.useState(false)
  const [openingPreview, startPreview] = React.useTransition()
  const [tab, setTab] = React.useState("content")

  const load = React.useCallback(async () => {
    const [s, revs] = await Promise.all([getDocsAdmin(), listDocsRevisions()])
    setState(s)
    setContent(s.content)
    setSaved({ content: s.content, json: JSON.stringify(s.content) })
    setRevisions(revs)
  }, [])

  const firstLoad = React.useCallback(() => {
    load().then(
      () => setLoadError(null),
      (e) => setLoadError(errorText(e)),
    )
  }, [load])

  React.useEffect(() => {
    firstLoad()
    // Live data and changelog for previews; the content comes from the editor.
    previewDocs("draft")
      .then(setPreview)
      .catch(() => {})
  }, [firstLoad])

  const update = React.useCallback(
    (change: (c: DocsContent) => DocsContent) => setContent((c) => (c ? change(c) : c)),
    [],
  )

  // Comparing means writing out the whole document, photos included, so it waits for a quiet moment.
  const settled = React.useDeferredValue(content)
  const dirty = React.useMemo(
    () => !!settled && !!saved && settled !== saved.content && JSON.stringify(settled) !== saved.json,
    [settled, saved],
  )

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
      setSaved({ content, json: JSON.stringify(content) })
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
        if (dirty && busy === null) void saveDraft()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [dirty, busy, saveDraft])

  const publish = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy !== null || !content || !check(content)) return
    setBusy("publish")
    try {
      const rev = await publishDocs(content, note)
      setPublishOpen(false)
      setNote("")
      await load()
      toast.success(`Published v${rev.version}`)
    } catch (err) {
      toast.error(errorText(err))
    } finally {
      setBusy(null)
    }
  }

  const restore = React.useCallback(
    async (version: number) => {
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
    },
    [load],
  )
  const askRestore = React.useCallback(
    (version: number) => {
      if (dirty) setRestoreAsk(version)
      else void restore(version)
    },
    [dirty, restore],
  )

  if (!state || !content) {
    return (
      <>
        <PageHeader title="Docs page" description="The pitch deck and technical documentation." />
        {loadError ? (
          <Panel>
            <div role="alert" className="flex items-center justify-between gap-3 px-5 py-4 text-xs">
              <span className="min-w-0 truncate">Could not load the docs settings: {loadError}</span>
              <Button variant="ghost" size="sm" onClick={firstLoad}>
                Try again
              </Button>
            </div>
          </Panel>
        ) : (
          <LoadingLine />
        )}
      </>
    )
  }

  const status: DocsStatus = { settings: state.settings, available: state.available, reason: state.reason }
  const canPublish = dirty || state.has_draft || !state.published
  const nextVersion = (revisions[0]?.version ?? 0) + 1

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            Docs page <StatusBadge status={status} />
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <a
              href={ROUTES.docs}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-sm text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              Open /docs <ArrowUpRightIcon aria-hidden className="size-3.5 text-quiet" />
            </a>
            <span>{state.published ? `v${state.published.version} is live` : "Nothing published yet, visitors see the starter document"}</span>
            {dirty ? (
              <StatusDot tone="warning">Unsaved changes</StatusDot>
            ) : (
              state.has_draft && <StatusDot tone="quiet">Draft saved, not published</StatusDot>
            )}
          </span>
        }
        actions={
          <>
            <Button variant="ghost" disabled={openingPreview} onClick={() => startPreview(() => setShowPreview(true))}>
              {openingPreview ? "Opening..." : "Preview"}
            </Button>
            <Button variant="outline" title="Ctrl+S" onClick={() => void saveDraft()} disabled={!dirty || busy !== null}>
              {busy === "save" ? "Saving..." : "Save draft"}
            </Button>
            <Button
              onClick={() => setPublishOpen(true)}
              disabled={busy !== null || !canPublish}
              title={canPublish ? undefined : "Everything is already live"}
            >
              Publish
            </Button>
          </>
        }
      />

      {/* Tabs stay in the page while hidden, so switching is instant and nothing typed is lost. */}
      <Tabs value={tab} onValueChange={setTab} className="gap-5">
        <PageTabs
          tabs={[
            ["content", "Content"],
            ["team", <>Team <span className="text-xs text-quiet tabular-nums">{content.team.members.length}</span></>],
            ["visibility", "Visibility"],
            ["history", <>History <span className="text-xs text-quiet tabular-nums">{revisions.length}</span></>],
          ]}
        />
        <TabsContent forceMount value="content">
          <ContentEditor content={content} update={update} active={tab === "content"} live={preview?.live} changelog={preview?.changelog} />
        </TabsContent>
        <TabsContent forceMount value="team">
          <TeamEditor team={content.team} update={update} active={tab === "team"} />
        </TabsContent>
        <TabsContent forceMount value="visibility">
          <VisibilityPanel status={status} onChange={(s) => setState((prev) => (prev ? { ...prev, ...s } : prev))} />
        </TabsContent>
        <TabsContent forceMount value="history">
          <HistoryPanel revisions={revisions} onRestore={askRestore} restoring={restoring} />
        </TabsContent>
      </Tabs>

      <Dialog open={publishOpen} onOpenChange={setPublishOpen}>
        <DialogContent>
          <form onSubmit={(e) => void publish(e)} className="grid gap-5">
            <DialogHeader>
              <DialogTitle>Publish v{nextVersion}</DialogTitle>
              <DialogDescription>
                {state.available ? "Visitors see it immediately." : "Visitors see it when the page is next public."}
                {dirty && " Your unsaved changes are included."}
              </DialogDescription>
            </DialogHeader>
            <Field label="What changed (shown in the changelog)" htmlFor="publish-note">
              <Input id="publish-note" value={note} placeholder="e.g. Added team photos and Q3 traction" onChange={(e) => setNote(e.target.value)} />
            </Field>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setPublishOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy !== null}>
                {busy === "publish" ? "Publishing..." : "Publish"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={restoreAsk !== null}
        onOpenChange={(o) => !o && setRestoreAsk(null)}
        title="Replace your unsaved changes?"
        description="Restoring an old version overwrites what you have not saved."
        confirmLabel="Restore"
        onConfirm={() => restoreAsk !== null && void restore(restoreAsk)}
      />

      <DraftPreview open={showPreview} onClose={() => setShowPreview(false)} content={content} payload={preview} />
    </>
  )
}
