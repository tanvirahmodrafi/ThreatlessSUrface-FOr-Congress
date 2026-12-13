import * as React from "react"
import { Link, useNavigate, useParams } from "react-router"
import { ArrowLeftIcon, ArrowRightIcon, ExternalLinkIcon } from "lucide-react"
import { AlertTable } from "@/components/surface/alert-table"
import { EmptyState, KeyValue, Notice, PageHeader, PageSkeleton, Panel, PanelHeader, SeverityPill } from "@/components/surface/primitives"
import { OptionSelect } from "@/components/surface/option-select"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { getAlert, getDigest, getEmailPreference, isFeatureDisabled, isNotFound, listAlerts, markAlert, setEmailPreference, type AlertDetail, type AlertItem, type AlertPage } from "@/lib/api/intelligence"
import { ROUTES } from "@/lib/routes"
import { useAlerts } from "@/hooks/use-alerts"
import { useAuth } from "@/providers/auth-provider"
import { intelligenceAccountKey } from "@/lib/intelligence-session"

const LIMIT = 20
const SEVERITIES = ["all", "Critical", "High", "Medium", "Low", "unknown"] as const
const STATUSES = ["all", "PUBLISHED", "REJECTED"] as const

function displayDate(value: number | string) {
  const date = typeof value === "number" ? new Date(value * 1000) : new Date(value)
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString()
}

function safeEvidenceUrl(value: string) {
  try {
    const url = new URL(value)
    return url.protocol === "https:" ? url.href : null
  } catch {
    return null
  }
}

function metricSummary(value: unknown, includeSeverity = true): string | null {
  if (!value || typeof value !== "object") return null
  if (Array.isArray(value)) return value.map((item) => metricSummary(item, includeSeverity)).filter(Boolean).join(" · ") || null
  const data = value as Record<string, unknown>
  const cvss = data.cvssData && typeof data.cvssData === "object" ? data.cvssData as Record<string, unknown> : data
  const score = cvss.baseScore
  const severity = includeSeverity ? cvss.baseSeverity ?? data.baseSeverity : null
  const parts = [typeof score === "number" ? String(score) : null, typeof severity === "string" ? severity : null].filter(Boolean)
  if (parts.length) return [...new Set(parts)].join(" · ")
  return Object.values(data).map((item) => metricSummary(item, includeSeverity)).filter(Boolean).join(" · ") || null
}

function sourceLabel(source: string) {
  if (source === "search") return "Web search · Unverified"
  return source.toLowerCase() === "cve" || source.toLowerCase() === "nvd" ? source.toUpperCase() : source
}

function useAlertDetail(id: string | undefined) {
  const [detail, setDetail] = React.useState<AlertDetail | null>(null)
  const [error, setError] = React.useState<unknown>(null)
  const [loading, setLoading] = React.useState(true)
  React.useEffect(() => {
    const controller = new AbortController()
    if (!id) return () => controller.abort()
    if (!/^CVE-[0-9]{4}-[0-9]{4,}$/.test(id)) return () => controller.abort()
    void getAlert(id, controller.signal).then(setDetail).catch((reason) => {
      if (!controller.signal.aborted) setError(reason)
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [id])
  const invalidId = !!id && !/^CVE-[0-9]{4}-[0-9]{4,}$/.test(id)
  return { detail, error: invalidId ? new Error("404: advisory not found") : error, loading: invalidId ? false : loading }
}

function AlertDetailPage({ id }: { id: string }) {
  const navigate = useNavigate()
  const { detail, error, loading } = useAlertDetail(id)
  const { refresh, enabled } = useAlerts()
  const [readError, setReadError] = React.useState(false)
  React.useEffect(() => {
    if (!detail?.unread || !detail.event_id) return
    let active = true
    void markAlert(detail)
      .then(() => refresh())
      .then(() => { if (active) setReadError(false) })
      .catch(() => { if (active) setReadError(true) })
    return () => { active = false }
  }, [detail, refresh])

  if (loading) return <PageSkeleton rows={3} />
  if (error || !detail) {
    const unavailable = enabled === false || isFeatureDisabled(error)
    return (
      <>
        <PageHeader eyebrow="Threat intelligence" title={unavailable ? "Advisories unavailable" : "Advisory not found"} />
        <Notice tone="warning" className="mb-4">
          {unavailable ? "CVE advisories are not enabled for this deployment." : "No advisory was found for this CVE ID."}
        </Notice>
        <Button variant="outline" onClick={() => navigate(ROUTES.alerts)}>All alerts</Button>
      </>
    )
  }

  return (
    <>
      <PageHeader
        eyebrow="Threat intelligence"
        title={detail.id}
        description={detail.summary}
        actions={<Button variant="outline" asChild><Link to={ROUTES.alerts}><ArrowLeftIcon />All alerts</Link></Button>}
      />
      <Notice className="mb-4">Public advisory • Applicability to your environment is unknown</Notice>
      {(metricSummary(detail.cve_metrics) || detail.nvd_severity || metricSummary(detail.nvd_metrics)) && (
        <Panel className="mb-4">
          <PanelHeader title="Source reported severity" description="Scores are reported by advisory sources and may differ." />
          <div className="px-5 pb-4">
            {metricSummary(detail.cve_metrics) && <KeyValue label="CVE program" value={metricSummary(detail.cve_metrics)} />}
            {(detail.nvd_severity || metricSummary(detail.nvd_metrics)) && <KeyValue label="NVD" value={[detail.nvd_severity, metricSummary(detail.nvd_metrics, false)].filter(Boolean).join(" · ")} />}
          </div>
        </Panel>
      )}
      {readError && (
        <Notice tone="warning" className="mb-4">
          <span className="flex flex-wrap items-center justify-between gap-3">
            <span>Could not update your read state.</span>
            <Button size="sm" variant="outline" onClick={() => {
              setReadError(false)
              void markAlert(detail).then(() => refresh()).catch(() => setReadError(true))
            }}>Retry</Button>
          </span>
        </Notice>
      )}
      <div className="mb-4 grid gap-4 xl:grid-cols-2">
        <Panel>
          <PanelHeader title="Affected versions" />
          {detail.affected.length ? <ul className="grid gap-2 px-5 py-4 text-xs text-muted-foreground">{detail.affected.map((value, i) => <li key={`${value}:${i}`} className="[overflow-wrap:anywhere]">{value}</li>)}</ul> : <EmptyState title="No affected versions listed" description="Source enrichment has not provided affected version details." />}
        </Panel>
        <Panel>
          <PanelHeader title="Remediation" />
          {detail.remediation.length ? <ul className="grid gap-2 px-5 py-4 text-xs text-muted-foreground">{detail.remediation.map((value, i) => <li key={`${value}:${i}`} className="[overflow-wrap:anywhere]">{value}</li>)}</ul> : <EmptyState title="No remediation listed" description="Check the linked sources for the latest vendor guidance." />}
        </Panel>
      </div>
      {detail.pending?.length ? <Notice tone="neutral" className="mb-4">Waiting for {detail.pending.map((source) => source === "nvd" ? "NVD" : source).join(" and ")} enrichment.</Notice> : null}
      <Panel className="mb-4">
        <PanelHeader title="Evidence" description={`${detail.evidence.length} source${detail.evidence.length === 1 ? "" : "s"}`} />
        {detail.evidence.length ? (
          <div className="divide-y px-5">
            {detail.evidence.map((evidence, i) => {
              const href = safeEvidenceUrl(evidence.url)
              const title = evidence.title || (href ? new URL(href).hostname : sourceLabel(evidence.source))
              return (
                <article key={`${evidence.url}:${i}`} className="py-4">
                  <div className="min-w-0">
                    {href ? (
                      <a href={href} target="_blank" rel="noreferrer" className="text-sm font-medium text-foreground hover:underline [overflow-wrap:anywhere]">
                        {title}<ExternalLinkIcon className="ml-1 inline size-3" />
                      </a>
                    ) : <span className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">{title}</span>}
                    <p className="mt-1 text-xs text-muted-foreground">{sourceLabel(evidence.source)} · {displayDate(evidence.date)}</p>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{evidence.excerpt}</p>
                </article>
              )
            })}
          </div>
        ) : <EmptyState title="No evidence available" description="Sources will appear here as advisory enrichment completes." />}
      </Panel>
      <Panel>
        <PanelHeader title="Revision history" />
        {detail.revisions.length ? <div className="px-5 py-2">{detail.revisions.map((revision, i) => <KeyValue key={`${revision.source}:${revision.date}:${i}`} label={sourceLabel(revision.source)} value={displayDate(revision.date)} />)}</div> : <EmptyState title="No revisions recorded" description="Changes to this advisory will be listed here." />}
      </Panel>
    </>
  )
}

function EmailPreference() {
  const [enabled, setEnabled] = React.useState<boolean | null>(null)
  const [error, setError] = React.useState(false)
  const [available, setAvailable] = React.useState(true)
  const [saving, setSaving] = React.useState(false)
  React.useEffect(() => {
    let active = true
    void getEmailPreference().then(({ email_on, mail_enabled }) => { if (active) { setEnabled(email_on); setAvailable(mail_enabled !== false) } }).catch(() => { if (active) setError(true) })
    return () => { active = false }
  }, [])
  if (!available) return <span className="text-xs text-muted-foreground">Email delivery is disabled</span>
  const change = async (next: boolean) => {
    const previous = enabled
    setEnabled(next)
    setError(false)
    setSaving(true)
    try {
      await setEmailPreference(next)
    } catch {
      setEnabled(previous)
      setError(true)
    } finally {
      setSaving(false)
    }
  }
  return <div className="flex flex-wrap items-center gap-2">
    {error && <span className="text-xs text-warning" role="status">Preference could not be saved.</span>}
    <Label htmlFor="intel-email" className="text-xs text-muted-foreground">Email digest</Label>
    <Switch id="intel-email" checked={enabled ?? false} disabled={enabled === null || saving} onCheckedChange={(checked) => void change(checked)} />
  </div>
}

function AlertsListPage() {
  const [severity, setSeverity] = React.useState<(typeof SEVERITIES)[number]>("all")
  const [status, setStatus] = React.useState<(typeof STATUSES)[number]>("all")
  const [unreadOnly, setUnreadOnly] = React.useState(false)
  const [page, setPage] = React.useState<AlertPage | null>(null)
  const [cursorStack, setCursorStack] = React.useState<string[]>([""])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<unknown>(null)
  const cursor = cursorStack[cursorStack.length - 1]
  const load = React.useCallback((signal?: AbortSignal) => {
    const params = new URLSearchParams({ limit: String(LIMIT) })
    if (severity !== "all") params.set("severity", severity)
    if (status !== "all") params.set("status", status)
    if (unreadOnly) params.set("unread", "true")
    if (cursor) params.set("cursor", cursor)
    void listAlerts(params, signal).then((next) => { if (!signal?.aborted) { setPage(next); setError(null) } }).catch((reason) => { if (!signal?.aborted) setError(reason) }).finally(() => { if (!signal?.aborted) setLoading(false) })
  }, [severity, status, unreadOnly, cursor])

  React.useEffect(() => {
    const controller = new AbortController()
    const refresh = () => {
      if (document.visibilityState === "visible") load(controller.signal)
    }
    refresh()
    const timer = window.setInterval(refresh, 60_000)
    document.addEventListener("visibilitychange", refresh)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", refresh)
    }
  }, [load])
  const reset = (fn: () => void) => { setLoading(true); fn(); setCursorStack([""]) }

  return (
    <>
      <PageHeader
        eyebrow="Threat intelligence"
        title="CVE alerts"
        description={page?.day && page.counts ? `${page.counts.all} advisories published on ${page.day} · Dhaka time (UTC+6)` : "Public advisories and meaningful updates to published CVEs."}
        actions={<EmailPreference />}
      />
      {error && (
        <Notice tone="warning" className="mb-4">
          <span className="flex flex-wrap items-center justify-between gap-3">
            <span>{isNotFound(error) ? "CVE advisories are not enabled for this deployment." : "Could not refresh CVE advisories."}</span>
            <Button size="sm" variant="outline" onClick={() => load()}>Retry</Button>
          </span>
        </Notice>
      )}
      {page?.counts && (
        <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          {(["Critical", "High", "Medium", "Low"] as const).map((level) => (
            <Button
              key={level}
              variant="outline"
              aria-pressed={severity === level}
              className="h-auto justify-between rounded-xl bg-card px-4 py-3 aria-pressed:border-primary"
              onClick={() => reset(() => setSeverity(severity === level ? "all" : level))}
            >
              <SeverityPill value={level} />
              <span className="text-2xl font-semibold tabular-nums">{page.counts?.[level] ?? 0}</span>
            </Button>
          ))}
        </div>
      )}
      <Panel>
        <PanelHeader
          title={page?.day ? "Today’s advisories" : "Advisory feed"}
          description={page ? `${page.unread.toLocaleString()} unread` : "Latest published advisories"}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <OptionSelect
                label="Severity"
                value={severity}
                options={SEVERITIES.map((value) => ({ value, label: value === "all" ? "All severities" : value }))}
                onChange={(value) => reset(() => setSeverity(value))}
                className="w-36"
              />
              <OptionSelect
                label="Status"
                value={status}
                options={STATUSES.map((value) => ({ value, label: value === "all" ? "All statuses" : value }))}
                onChange={(value) => reset(() => setStatus(value))}
                className="w-36"
              />
              <div className="flex items-center gap-2 px-1">
                <Checkbox
                  id="unread-only"
                  checked={unreadOnly}
                  onCheckedChange={(checked) => reset(() => setUnreadOnly(checked === true))}
                />
                <Label htmlFor="unread-only" className="text-xs">Unread</Label>
              </div>
            </div>
          }
        />
        {loading && !page ? (
          <div className="p-5"><PageSkeleton rows={4} /></div>
        ) : page ? (
          <AlertTable
            items={page.items}
            emptyTitle={unreadOnly ? "No unread advisories" : "No matching advisories"}
            emptyDescription="Try changing the filters or check back when new CVEs are published."
          />
        ) : null}
        {page && (
          <div className="flex items-center justify-between border-t px-5 py-3">
            <span className="text-xs text-quiet">{loading ? "Refreshing…" : `${page.items.length} advisories on this page`}</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={cursorStack.length <= 1 || loading} onClick={() => setCursorStack((stack) => stack.slice(0, -1))}>
                <ArrowLeftIcon />Previous
              </Button>
              <Button size="sm" variant="outline" disabled={!page.next || loading} onClick={() => page.next && setCursorStack((stack) => [...stack, page.next!])}>
                Next<ArrowRightIcon />
              </Button>
            </div>
          </div>
        )}
      </Panel>
    </>
  )
}

function DigestPage({ id }: { id: string }) {
  const [items, setItems] = React.useState<AlertItem[] | null>(null)
  const [next, setNext] = React.useState<string | null>(null)
  const [cursors, setCursors] = React.useState<string[]>([""])
  const [error, setError] = React.useState(false)
  const [retry, setRetry] = React.useState(0)
  const cursor = cursors[cursors.length - 1]
  React.useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({ limit: String(LIMIT) })
    if (cursor) params.set("cursor", cursor)
    void getDigest(id, params, controller.signal).then((result) => { setError(false); setItems(result.items); setNext(result.next) }).catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [id, cursor, retry])
  return (
    <>
      <PageHeader
        eyebrow="Threat intelligence"
        title="Alert digest"
        description="Advisories from your email digest."
        actions={<Button variant="outline" asChild><Link to={ROUTES.alerts}><ArrowLeftIcon />All alerts</Link></Button>}
      />
      {error ? (
        <Notice tone="warning">
          <span className="flex flex-wrap items-center justify-between gap-3">
            <span>This digest is unavailable or does not belong to this account.</span>
            <Button size="sm" variant="outline" onClick={() => setRetry((value) => value + 1)}>Retry</Button>
          </span>
        </Notice>
      ) : items === null ? (
        <PageSkeleton rows={4} />
      ) : (
        <Panel>
          <PanelHeader title="Digest advisories" />
          <AlertTable items={items} emptyTitle="No advisories in this digest" emptyDescription="This digest contains no visible advisory updates." />
          {(cursors.length > 1 || next) && (
            <div className="flex justify-between border-t px-5 py-3">
              <Button size="sm" variant="outline" disabled={cursors.length === 1} onClick={() => {
                setItems(null)
                setCursors((stack) => stack.slice(0, -1))
              }}>
                <ArrowLeftIcon />Previous
              </Button>
              <Button size="sm" variant="outline" disabled={!next} onClick={() => {
                if (!next) return
                setItems(null)
                setCursors((stack) => [...stack, next])
              }}>
                Next<ArrowRightIcon />
              </Button>
            </div>
          )}
        </Panel>
      )}
    </>
  )
}

export function IntelligencePage() {
  const { digestId, id } = useParams()
  const { user, isAuthenticated, isLoading } = useAuth()
  const accountKey = intelligenceAccountKey(user, isAuthenticated, isLoading, import.meta.env.VITE_USE_MOCK === "true")
  if (isLoading) return <PageSkeleton rows={3} />
  if (!accountKey) return <Notice tone="warning">An active product account is required to view CVE advisories.</Notice>
  if (digestId) return <DigestPage key={`${accountKey}:${digestId}`} id={digestId} />
  if (id) return <AlertDetailPage key={`${accountKey}:${id}`} id={id} />
  return <AlertsListPage />
}
