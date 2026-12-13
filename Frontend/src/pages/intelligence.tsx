import * as React from "react"
import { Link, useNavigate, useParams, useSearchParams } from "react-router"
import { ArrowLeftIcon, ArrowRightIcon, ExternalLinkIcon, RefreshCwIcon } from "lucide-react"
import { AlertTable } from "@/components/surface/alert-table"
import { LoadingLine } from "@/components/shared/page-load"
import { HintButton } from "@/components/surface/hint-button"
import { EmptyState, KeyValue, Notice, PageHeader, Panel, PanelHeader, Pill, SeverityLabel, StatsStrip } from "@/components/surface/primitives"
import { OptionSelect } from "@/components/surface/option-select"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { getAlert, getDigest, getEmailPreference, isFeatureDisabled, markAlert, setEmailPreference, type AlertDetail, type AlertItem } from "@/lib/api/intelligence"
import { ROUTES } from "@/lib/routes"
import { useAlertFeed, useAlerts } from "@/hooks/use-alerts"
import { useAuth } from "@/providers/auth-provider"
import { intelligenceAccountKey, PAGE_SIZE } from "@/lib/intelligence-session"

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

function metricSummary(value: unknown, includeSeverity = true) {
  const scores = new Set<string>()
  function collect(input: unknown) {
    if (!input || typeof input !== "object") return
    const data = input as Record<string, unknown>
    const cvss = data.cvssData && typeof data.cvssData === "object" ? data.cvssData as Record<string, unknown> : data
    const severity = includeSeverity ? cvss.baseSeverity ?? data.baseSeverity : null
    if (typeof cvss.baseScore === "number") {
      scores.add([cvss.baseScore, typeof severity === "string" ? severity : null].filter((part) => part !== null).join(" · "))
    } else {
      Object.values(data).forEach(collect)
      if (typeof severity === "string" && !scores.size) scores.add(severity)
    }
  }
  collect(value)
  return [...scores].join(" / ") || null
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
  const [search] = useSearchParams()
  const back = search.get("period") === "yesterday" ? ROUTES.alerts + "?period=yesterday" : ROUTES.alerts
  const { detail, error, loading } = useAlertDetail(id)
  const metrics = React.useMemo(() => ({
    cve: metricSummary(detail?.cve_metrics),
    nvd: [detail?.nvd_severity, metricSummary(detail?.nvd_metrics, !detail?.nvd_severity)].filter(Boolean).join(" · "),
  }), [detail])
  const { refresh, enabled } = useAlerts()
  const [readError, setReadError] = React.useState(false)
  React.useEffect(() => {
    if (!detail?.unread || !detail.event_id) return
    let active = true
    void markAlert(detail)
      .then(() => { if (active) return refresh() })
      .then(() => { if (active) setReadError(false) })
      .catch(() => { if (active) setReadError(true) })
    return () => { active = false }
  }, [detail, refresh])

  if (loading) return <LoadingLine />
  if (error || !detail) {
    const unavailable = enabled === false || isFeatureDisabled(error)
    return (
      <>
        <PageHeader eyebrow="Threat intelligence" title={unavailable ? "Advisories unavailable" : "Advisory not found"} />
        <Notice tone="warning" className="mb-6">
          {unavailable ? "CVE advisories are not enabled for this deployment." : "No advisory was found for this CVE ID."}
        </Notice>
        <Button variant="outline" onClick={() => navigate(back)}>All alerts</Button>
      </>
    )
  }

  return (
    <>
      <PageHeader
        title={detail.id}
        description={detail.state === "REJECTED" ? "Withdrawn advisory" : "Public advisory · Applicability to your environment is unknown"}
        actions={<Button variant="outline" asChild><Link to={back}><ArrowLeftIcon data-icon="inline-start" />All alerts</Link></Button>}
      />
      <StatsStrip items={[
        ["Severity", detail.severity === "unknown" ? "Unknown" : <SeverityLabel key="severity" value={detail.severity} />],
        ["CVE Program", <span key="cve" className="text-sm">{metrics.cve ?? "Unscored"}</span>],
        ["NVD", <span key="nvd" className="text-sm">{metrics.nvd || "Unscored"}</span>],
        ["Published", <span key="published" className="text-sm">{new Date(detail.published * 1000).toLocaleDateString()}</span>],
      ]} />
      <Panel className="mb-6">
        <PanelHeader title="Summary" />
        <p className="p-5 text-sm leading-relaxed [overflow-wrap:anywhere]">{detail.summary}</p>
      </Panel>
      {readError && (
        <Notice tone="warning" className="mb-6">
          <span className="flex flex-wrap items-center justify-between gap-3">
            <span>Could not update your read state.</span>
            <Button size="sm" variant="outline" onClick={() => {
              setReadError(false)
              void markAlert(detail).then(() => refresh()).catch(() => setReadError(true))
            }}>Retry</Button>
          </span>
        </Notice>
      )}
      <div className="mb-6 grid gap-6 md:grid-cols-2">
        <Panel>
          <PanelHeader title="Affected versions" />
          {detail.affected.length ? <ul className="grid list-disc gap-2 py-4 pr-5 pl-9 text-[13px] leading-relaxed">{detail.affected.map((value, i) => <li key={`${value}:${i}`} className="[overflow-wrap:anywhere]">{value}</li>)}</ul> : <EmptyState title="No affected versions listed" description="Source enrichment has not provided affected version details." />}
        </Panel>
        <Panel>
          <PanelHeader title="Remediation" />
          {detail.remediation.length ? <ul className="grid list-disc gap-2 py-4 pr-5 pl-9 text-[13px] leading-relaxed">{detail.remediation.map((value, i) => <li key={`${value}:${i}`} className="[overflow-wrap:anywhere]">{value}</li>)}</ul> : <EmptyState title="No remediation listed" description="Check the linked sources for the latest vendor guidance." />}
        </Panel>
      </div>
      {detail.pending?.length ? <Notice tone="neutral" className="mb-6">Waiting for {detail.pending.map((source) => source === "nvd" ? "NVD" : source).join(" and ")} enrichment.</Notice> : null}
      <Panel className="mb-6">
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
    const controller = new AbortController()
    void getEmailPreference(controller.signal).then(({ email_on, mail_enabled }) => {
      if (controller.signal.aborted) return
      setEnabled(email_on)
      setAvailable(mail_enabled !== false)
    }).catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [])
  if (!available) return <Pill>Email delivery off</Pill>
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

const levels = ["Critical", "High", "Medium", "Low"] as const
type Severity = (typeof SEVERITIES)[number]
const statusLabels = { all: "All statuses", PUBLISHED: "Published", REJECTED: "Withdrawn" } as const

function SeverityBreakdown({ counts, selected, onChange }: {
  counts: Record<string, number>
  selected: Severity
  onChange: (value: Severity) => void
}) {
  return (
    <Panel className="mb-6">
      <div role="group" aria-label="Filter by severity" className="grid grid-cols-2 gap-px bg-border md:grid-cols-4">
        {levels.map((level) => {
          const count = counts[level] ?? 0
          return (
            <button
              type="button"
              key={level}
              aria-pressed={selected === level}
              onClick={() => onChange(selected === level ? "all" : level)}
              className="flex min-w-0 flex-col gap-2 bg-card px-5 py-4 text-left outline-none transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-pressed:bg-primary/10 aria-pressed:ring-1 aria-pressed:ring-primary aria-pressed:ring-inset"
            >
              <SeverityLabel value={level} />
              <span className="flex w-full items-baseline justify-between gap-1">
                <strong className="text-2xl font-semibold tracking-tight tabular-nums">{count.toLocaleString()}</strong>
                <span className="text-xs text-quiet tabular-nums">{counts.all ? Math.round(count * 100 / counts.all) : 0}%</span>
              </span>
            </button>
          )
        })}
      </div>
    </Panel>
  )
}

function CursorBar({ page, next, onChange }: { page: number; next: string | null; onChange: (cursor: string | null) => void }) {
  return (
    <div className="flex items-center justify-between gap-2 border-t px-4 py-3">
      <span className="text-xs text-muted-foreground tabular-nums">Page {page}</span>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" disabled={page === 1} onClick={() => onChange(null)}>
          <ArrowLeftIcon data-icon="inline-start" />Previous
        </Button>
        <Button size="sm" variant="outline" disabled={!next} onClick={() => onChange(next)}>
          Next<ArrowRightIcon data-icon="inline-end" />
        </Button>
      </div>
    </div>
  )
}

function AlertsListPage({ accountKey }: { accountKey: string }) {
  const [search, setSearch] = useSearchParams()
  const yesterday = search.get("period") === "yesterday"
  const [severity, setSeverity] = React.useState<Severity>("all")
  const [status, setStatus] = React.useState<(typeof STATUSES)[number]>("all")
  const [unreadOnly, setUnreadOnly] = React.useState(false)
  const [cursors, setCursors] = React.useState<string[]>([])
  const cursor = cursors.at(-1)
  const params = new URLSearchParams({ limit: String(PAGE_SIZE) })
  if (severity !== "all") params.set("severity", severity)
  if (status !== "all") params.set("status", status)
  if (unreadOnly) params.set("unread", "true")
  if (cursor) params.set("cursor", cursor)

  // The default list also supplies the bell and overview. Only filtered pages need a separate request.
  const first = useAlerts()
  const custom = params.size > 1
  if (yesterday) params.set("period", "yesterday")
  const filtered = useAlertFeed(custom ? accountKey : null, params.toString())
  const { page, error, enabled, refresh } = custom ? filtered : first
  const summary = first.page ?? page
  const reset = (update: () => void) => {
    update()
    setCursors([])
  }
  const changeSeverity = (value: Severity) => reset(() => setSeverity(value))
  const clear = () => reset(() => { setSeverity("all"); setStatus("all"); setUnreadOnly(false) })

  return (
    <>
      <PageHeader
        title="CVE alerts"
        description={summary?.day && summary.counts
          ? `${summary.counts.all.toLocaleString()} advisories published on ${summary.day} · Dhaka time (UTC+6)`
          : "Public advisories and updates from the CVE Program and NVD."}
        actions={
          <>
            {summary?.day ? (
              <OptionSelect
                label="Publication day"
                value={yesterday ? "yesterday" : "today"}
                options={[{ value: "today", label: "Today" }, { value: "yesterday", label: "Yesterday" }]}
                onChange={(value) => {
                  setSearch(value === "yesterday" ? { period: value } : {})
                }}
              />
            ) : first.enabled && <EmailPreference />}
            <HintButton variant="outline" size="icon" aria-label="Refresh advisories" hint="Refresh advisories" onClick={refresh}>
              <RefreshCwIcon />
            </HintButton>
          </>
        }
      />
      {error && (
        <Notice tone="warning" className="mb-6">
          <span className="flex flex-wrap items-center justify-between gap-3">
            {enabled === false ? "CVE advisories are not enabled for this deployment." : "Could not refresh CVE advisories."}
            <Button size="sm" variant="outline" onClick={refresh}>Retry</Button>
          </span>
        </Notice>
      )}
      {summary?.counts && <SeverityBreakdown counts={summary.counts} selected={severity} onChange={changeSeverity} />}
      <Panel>
        <PanelHeader
          title={summary?.day ? (yesterday ? "Yesterday’s advisories" : "Today’s advisories") : "Advisory feed"}
          description={summary ? `${summary.unread.toLocaleString()} unread` : undefined}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <OptionSelect label="Severity" value={severity} className="w-34"
                options={SEVERITIES.map((value) => ({ value, label: value === "all" ? "All severities" : value === "unknown" ? "Unknown" : value }))}
                onChange={changeSeverity} />
              <OptionSelect label="Status" value={status} className="w-32"
                options={STATUSES.map((value) => ({ value, label: statusLabels[value] }))}
                onChange={(value) => reset(() => setStatus(value))} />
              <Label className="flex h-8 items-center gap-2 px-1 text-xs">
                <Checkbox checked={unreadOnly} onCheckedChange={(checked) => reset(() => setUnreadOnly(checked === true))} />
                Unread
              </Label>
              {(severity !== "all" || status !== "all" || unreadOnly) &&
                <Button size="sm" variant="ghost" onClick={clear}>Reset</Button>}
            </div>
          }
        />
        {!page && !error && <LoadingLine />}
        {page && (
          <>
            <AlertTable items={page.items} yesterday={!!summary?.day && yesterday}
              emptyTitle={unreadOnly ? "No unread advisories" : custom ? "No matching advisories" : "No advisories yet"}
              emptyDescription={custom ? "Try changing your filters." : summary?.day && !yesterday ? "Check yesterday’s advisories or come back after the next update." : "No public advisories are available for this period."} />
            {(cursors.length > 0 || page.next) && (
              <CursorBar page={cursors.length + 1} next={page.next} onChange={(next) => {
                setCursors(next ? [...cursors, next] : cursors.slice(0, -1))
                window.scrollTo(0, 0)
              }} />
            )}
          </>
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
    const params = new URLSearchParams({ limit: String(PAGE_SIZE) })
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
        <LoadingLine />
      ) : (
        <Panel>
          <PanelHeader title="Digest advisories" />
          <AlertTable items={items} emptyTitle="No advisories in this digest" emptyDescription="This digest contains no visible advisory updates." />
          {(cursors.length > 1 || next) && (
            <CursorBar page={cursors.length} next={next} onChange={(cursor) => {
              setItems(null)
              setCursors(cursor ? [...cursors, cursor] : cursors.slice(0, -1))
              window.scrollTo(0, 0)
            }} />
          )}
        </Panel>
      )}
    </>
  )
}

export default function IntelligencePage() {
  const { digestId, id } = useParams()
  const [search] = useSearchParams()
  const { user, isAuthenticated, isLoading } = useAuth()
  const accountKey = intelligenceAccountKey(user, isAuthenticated, isLoading, import.meta.env.VITE_USE_MOCK === "true")
  if (isLoading) return <LoadingLine />
  if (!accountKey) return <Notice tone="warning">An active product account is required to view CVE advisories.</Notice>
  if (digestId) return <DigestPage key={`${accountKey}:${digestId}`} id={digestId} />
  if (id) return <AlertDetailPage key={`${accountKey}:${id}`} id={id} />
  return <AlertsListPage key={`${accountKey}:${search.get("period")}`} accountKey={accountKey} />
}
