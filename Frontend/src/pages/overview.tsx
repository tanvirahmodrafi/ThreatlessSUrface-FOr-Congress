import * as React from "react"
import { Link } from "react-router"
import { FileTextIcon, RadarIcon } from "lucide-react"
import { HintButton } from "@/components/surface/hint-button"
import { ExposureStream } from "@/components/overview/exposure-stream"
import { Briefing, FixFirst } from "@/components/overview/fix-first"
import { FoundTrend } from "@/components/overview/found-trend"
import { RiskMap } from "@/components/overview/risk-map"
import { ScannerCard } from "@/components/overview/scanner-card"
import { NewScanButton } from "@/components/surface/page-actions"
import { AlertTable } from "@/components/surface/alert-table"
import { useAlerts } from "@/hooks/use-alerts"
import { EmptyState, Notice, PageHeader, Panel, PanelHeader, PanelLink } from "@/components/surface/primitives"
import { dayNumber, todayNumber } from "@/lib/days"
import { isOpen } from "@/lib/helpers"
import { isSevere, issuesOf } from "@/lib/issues"
import { ROUTES } from "@/lib/routes"
import { useSurface } from "@/lib/store"
import type { Finding } from "@/lib/types"

/** Which findings each stage of the stream keeps. Every stage is part of the one before it. */
const STAGES: { label: string; keeps: (f: Finding) => boolean }[] = [
  { label: "Found", keeps: () => true },
  { label: "Still open", keeps: isOpen },
  { label: "Critical or high", keeps: (f) => isOpen(f) && isSevere(f) },
  { label: "Confirmed", keeps: (f) => isOpen(f) && isSevere(f) && f.validation === "Validated" },
]
const OPEN = 1
const SEVERE = 2

function RecentAdvisories() {
  const { enabled, error, items, refresh, unread } = useAlerts()
  if (!enabled) return null
  return (
    <Panel className="mt-6">
      <PanelHeader
        title="CVE alerts"
        description={`Public advisories · ${unread} unread`}
        action={<PanelLink to={ROUTES.alerts} hint="Browse all CVE advisories">All alerts</PanelLink>}
      />
      {error && (
        <Notice tone="warning">
          Could not refresh advisories.{" "}
          <HintButton hint="Refresh advisories" variant="outline" size="sm" onClick={refresh}>Retry</HintButton>
        </Notice>
      )}
      {(!error || items.length > 0) && <AlertTable items={items} />}
    </Panel>
  )
}

export function OverviewPage() {
  const { data, openModal, setReport } = useSurface()
  const [stage, setStage] = React.useState(SEVERE)

  const stages = React.useMemo(() => STAGES.map((s) => data.findings.filter(s.keeps)), [data.findings])
  const severeIssues = React.useMemo(() => issuesOf(stages[SEVERE]), [stages])
  // What is fixed already needs no fixing, so "Found" lists the open ones.
  const toFix = stages[Math.max(stage, OPEN)]
  const weekAgo = todayNumber() - 7
  const facts: [label: string, value: number, to: string][] = [
    ["Hosts", data.assets.length, ROUTES.attackSurface],
    ["New hosts this week", data.assets.filter((a) => (dayNumber(a.discovered) ?? 0) > weekAgo).length, `${ROUTES.attackSurface}?view=New this week`],
    ["Hosts to review", data.assets.filter((a) => a.scope === "Review").length, `${ROUTES.attackSurface}?view=Awaiting review`],
    ["Findings fixed", data.findings.filter((f) => f.status === "Resolved").length, `${ROUTES.findings}?status=Resolved`],
  ]

  return (
    <>
      <PageHeader
        title="Overview"
        description="Where you stand, and what to do next."
        actions={
          <>
            <HintButton hint="Download everything as one report"
              variant="outline"
              onClick={() => {
                setReport("organisation")
                openModal({ type: "report-preview" })
              }}
            >
              <FileTextIcon /> Export report
            </HintButton>
            <NewScanButton />
          </>
        }
      />
      {data.assets.length === 0 && data.scans.length === 0 ? (
        <Panel>
          <EmptyState title="Nothing scanned yet" description="Scan a domain to see what an attacker can reach." icon={RadarIcon} />
        </Panel>
      ) : (
        <>
          <Panel className="mb-6">
            <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4 p-6">
              <Briefing issue={severeIssues[0]} severe={stages[SEVERE].length} />
            </div>
            <ExposureStream stages={STAGES.map((s, i) => ({ label: s.label, count: stages[i].length }))} picked={stage} onPick={setStage} />
            <div className="grid grid-cols-2 gap-px border-t bg-border lg:grid-cols-4">
              {facts.map(([label, value, to]) => (
                <Link
                  key={label}
                  to={to}
                  className="flex items-center justify-between gap-2 bg-card px-6 py-3 text-[13px] outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <span className="truncate text-muted-foreground">{label}</span>
                  <span className="font-semibold text-foreground tabular-nums">{value.toLocaleString("en-US")}</span>
                </Link>
              ))}
            </div>
          </Panel>
          <div className="mb-6 grid gap-6 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
            <FixFirst issues={issuesOf(toFix)} total={toFix.length} />
            <ScannerCard />
          </div>
          <div className="grid gap-6 xl:grid-cols-2">
            <FoundTrend findings={data.findings} />
            <RiskMap assets={data.assets} findings={stages[OPEN]} />
          </div>
        </>
      )}
      <RecentAdvisories />
    </>
  )
}
