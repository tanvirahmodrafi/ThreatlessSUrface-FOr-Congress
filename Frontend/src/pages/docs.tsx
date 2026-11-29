import * as React from "react"
import { Link } from "react-router"
import { CalendarClockIcon, EyeIcon, LockIcon, PencilIcon, TimerOffIcon } from "lucide-react"
import { DocView } from "@/components/docs/doc-view"
import { ThemeToggle } from "@/components/layout/theme-toggle"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { hasMinRole } from "@/hooks/use-role-guard"
import {
  DocsClosedError,
  getPublicDocs,
  getPublicDocsLive,
  previewDocs,
  type DocsClosedReason,
  type DocsPayload,
} from "@/lib/api/docs"
import { formatWhen } from "@/lib/docs"
import { ROUTES } from "@/lib/routes"
import { useAuth } from "@/providers/auth-provider"

const LIVE_POLL_MS = 60_000

const CLOSED_COPY: Record<DocsClosedReason, { icon: typeof LockIcon; title: string; body: string }> = {
  disabled: { icon: LockIcon, title: "Not available", body: "This page is not public at the moment." },
  scheduled: { icon: CalendarClockIcon, title: "Opening soon", body: "This page has not opened yet." },
  ended: { icon: TimerOffIcon, title: "This showcase has ended", body: "The publishing window for this page has closed." },
}

function useCountdown(target: string | null | undefined, serverTime: string | undefined) {
  // Count against the server's clock: a visitor's skewed clock must not show
  // "opens in 0s" while the server still says scheduled.
  const skew = React.useMemo(() => (serverTime ? new Date(serverTime).getTime() - Date.now() : 0), [serverTime])
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    if (!target) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [target])
  if (!target) return null
  return Math.max(0, new Date(target).getTime() - (now + skew))
}

function formatDuration(ms: number) {
  const s = Math.floor(ms / 1000)
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  const parts = d > 0 ? [`${d}d`, `${h}h`, `${m}m`] : h > 0 ? [`${h}h`, `${m}m`, `${s % 60}s`] : [`${m}m`, `${s % 60}s`]
  return parts.join(" ")
}

function ClosedView({ payload, onOpen }: { payload: DocsPayload; onOpen: () => void }) {
  const reason = payload.reason ?? "disabled"
  const copy = CLOSED_COPY[reason]
  const remaining = useCountdown(reason === "scheduled" ? payload.window.start_at : null, payload.server_time)

  React.useEffect(() => {
    if (remaining === 0) onOpen()
  }, [remaining, onOpen])

  const Icon = copy.icon
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <div className="flex justify-end p-4">
        <ThemeToggle />
      </div>
      <div className="flex flex-1 items-center justify-center px-4 pb-24">
        <div className="w-full max-w-md text-center">
          <div className="mx-auto flex size-12 items-center justify-center rounded-2xl border bg-muted">
            <Icon className="size-5 text-muted-foreground" />
          </div>
          <h1 className="mt-6 text-2xl font-semibold tracking-tight">{copy.title}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{copy.body}</p>
          {reason === "scheduled" && payload.window.start_at && (
            <div className="mt-6 rounded-xl border bg-card p-4">
              <div className="text-xs text-muted-foreground">Opens {formatWhen(payload.window.start_at)}</div>
              {remaining !== null && remaining > 0 && (
                <div className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{formatDuration(remaining)}</div>
              )}
            </div>
          )}
          {reason === "ended" && payload.window.end_at && (
            <p className="mt-4 text-xs text-muted-foreground">Closed {formatWhen(payload.window.end_at)}</p>
          )}
          <p className="mt-10 text-xs text-muted-foreground">
            Administrator?{" "}
            <Link to={ROUTES.login} className="text-primary hover:underline">
              Sign in
            </Link>{" "}
            to preview or publish it.
          </p>
        </div>
      </div>
    </div>
  )
}

function PreviewBanner({ payload }: { payload: DocsPayload }) {
  const reason = payload.reason
  const why =
    reason === "disabled"
      ? "Visibility is switched off."
      : reason === "scheduled"
        ? `It opens ${formatWhen(payload.window.start_at)}.`
        : reason === "ended"
          ? `The window closed ${formatWhen(payload.window.end_at)}.`
          : ""
  return (
    <div className="border-b border-warning/30 bg-warning/10 print:hidden">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm md:px-6">
        <EyeIcon className="size-4 text-warning" />
        <span className="font-medium">Admin preview.</span>
        <span className="text-muted-foreground">Visitors cannot see this page. {why}</span>
        <Link to={ROUTES.adminDocs} className="ml-auto text-primary hover:underline">
          Visibility settings
        </Link>
      </div>
    </div>
  )
}

export default function DocsPage() {
  const { user, isLoading: authLoading } = useAuth()
  const isAdmin = hasMinRole(user?.role, "admin")
  const [payload, setPayload] = React.useState<DocsPayload | null>(null)
  const [closed, setClosed] = React.useState<DocsPayload | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [previewFailed, setPreviewFailed] = React.useState(false)

  const load = React.useCallback(async () => {
    try {
      const p = await getPublicDocs()
      setPayload(p)
      setClosed(null)
      setError(null)
    } catch (e) {
      if (e instanceof DocsClosedError) {
        setClosed(e.payload)
        setPayload(null)
      } else {
        setError(e instanceof Error ? e.message : String(e))
      }
    }
  }, [])

  React.useEffect(() => {
    void load()
  }, [load])

  // Admins see the published page even while it is closed to the public.
  React.useEffect(() => {
    if (!closed || authLoading || !isAdmin) return
    previewDocs("published")
      .then(setPayload)
      .catch(() => setPreviewFailed(true))
  }, [closed, authLoading, isAdmin])

  // Keep the live block current while the tab is visible.
  const isPublic = !!payload && !payload.preview
  React.useEffect(() => {
    if (!isPublic) return
    const t = setInterval(async () => {
      if (document.visibilityState !== "visible") return
      try {
        const live = await getPublicDocsLive()
        setPayload((p) => (p ? { ...p, live } : p))
      } catch (e) {
        if (e instanceof DocsClosedError) void load()
      }
    }, LIVE_POLL_MS)
    return () => clearInterval(t)
  }, [isPublic, load])

  const content = payload?.document?.content
  React.useEffect(() => {
    document.title = content ? `${content.product.name} · Docs` : "Docs"
    let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]')
    if (content?.product.tagline) {
      if (!meta) {
        meta = document.createElement("meta")
        meta.name = "description"
        document.head.appendChild(meta)
      }
      meta.content = content.product.tagline
    }
  }, [content])

  if (payload?.document && content) {
    return (
      <DocView
        content={content}
        live={payload.live}
        changelog={payload.changelog}
        version={payload.document.version}
        publishedAt={payload.document.published_at}
        banner={payload.preview && !payload.available ? <PreviewBanner payload={payload} /> : undefined}
        actions={
          isAdmin ? (
            <Button variant="outline" size="sm" asChild>
              <Link to={ROUTES.adminDocs}>
                <PencilIcon />
                <span className="hidden md:inline">Edit</span>
              </Link>
            </Button>
          ) : undefined
        }
      />
    )
  }

  if (closed && !authLoading && (!isAdmin || previewFailed)) return <ClosedView payload={closed} onOpen={() => void load()} />

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4 text-center">
        <div>
          <h1 className="text-lg font-semibold">The docs could not be loaded</h1>
          <p className="mt-2 text-sm text-muted-foreground">{error}</p>
          <Button className="mt-6" variant="outline" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-24">
      <Skeleton className="h-12 w-2/3" />
      <Skeleton className="h-6 w-full" />
      <Skeleton className="h-6 w-5/6" />
      <Skeleton className="mt-12 h-64 w-full" />
    </div>
  )
}
