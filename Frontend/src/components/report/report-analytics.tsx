// The top of a report: where its findings come from, and the host it points at.

import * as React from "react"
import { Link } from "react-router"
import { ArrowRightIcon } from "lucide-react"
import { HintButton } from "@/components/surface/hint-button"
import { ExposureMap } from "@/components/report/exposure-map"
import { EmptyState, Panel, SeverityLabel } from "@/components/surface/primitives"
import { FindingsLead } from "@/components/surface/scan-summary"
import { reportFlow } from "@/lib/report-flow"
import { SEVERITIES, type ReportHost } from "@/lib/report-hosts"
import { assetPath } from "@/lib/routes"
import type { Finding } from "@/lib/types"

/** Findings listed for the host in focus. */
const HOST_FINDINGS = 3

function HostReadout({
  host,
  slots,
  onOpen,
}: {
  host: ReportHost
  /** Room kept for this many findings, so switching hosts never changes the height. */
  slots: number
  onOpen: (f: Finding) => void
}) {
  const more = host.findings.length - HOST_FINDINGS
  return (
    <div className="flex min-w-0 flex-col">
      <h3 className="truncate font-mono text-sm font-semibold text-foreground" title={host.name}>
        {host.name}
      </h3>
      {host.findings.length === 0 && <p className="mt-2 text-[13px] text-muted-foreground">Nothing was found on this host.</p>}
      <ul className="mt-4 space-y-1.5">
        {host.findings.slice(0, HOST_FINDINGS).map((f) => (
          <li key={f.id}>
            <button
              type="button"
              onClick={() => onOpen(f)}
              className="w-full rounded-md border px-3 py-2 text-left outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="block truncate text-[13px] font-medium text-foreground">{f.title}</span>
              <span className="mt-1 block">
                <SeverityLabel value={f.severity} />
              </span>
            </button>
          </li>
        ))}
        {Array.from({ length: Math.max(0, slots - host.findings.length) }, (_, i) => (
          <li key={i} aria-hidden className="invisible">
            <span className="block w-full rounded-md border px-3 py-2">
              <span className="block text-[13px] font-medium">&nbsp;</span>
              <span className="mt-1 block">
                <SeverityLabel value="Low" />
              </span>
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex min-h-8 items-center justify-between gap-3">
        {host.asset && (
          <HintButton hint="See everything about this host" asChild variant="outline" size="sm">
            <Link to={assetPath(host.asset.id)}>
              Open host <ArrowRightIcon />
            </Link>
          </HintButton>
        )}
        {more > 0 && <span className="text-xs text-quiet">{more} more</span>}
      </div>
    </div>
  )
}

export function ReportAnalytics({
  hosts,
  findings,
  onOpen,
}: {
  /** The one most at risk first. */
  hosts: ReportHost[]
  findings: Finding[]
  onOpen: (f: Finding) => void
}) {
  const [focus, setFocus] = React.useState<string | null>(null)
  const flow = React.useMemo(() => reportFlow(hosts), [hosts])
  const counts = React.useMemo(() => SEVERITIES.map((s) => findings.filter((f) => f.severity === s).length), [findings])

  if (hosts.length === 0) {
    return (
      <Panel>
        <EmptyState title="Nothing was recorded" description="This scan did not find any hosts." />
      </Panel>
    )
  }

  const active = hosts.find((h) => h.name === focus) ?? hosts[0]

  return (
    <Panel className="grid gap-px bg-border lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex min-w-0 flex-col justify-center bg-card p-6">
        {flow ? (
          <>
            <div className="mb-3 flex justify-between px-2.5 text-xs text-muted-foreground">
              <span>{flow.caption}</span>
              <span>Severity</span>
            </div>
            <ExposureMap flow={flow} hosts={hosts} active={active} onActive={setFocus} />
          </>
        ) : (
          <EmptyState title="Nothing was found" description="No weaknesses on any of these hosts." />
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-8 bg-card p-6">
        <FindingsLead severe={counts[0] + counts[1]} total={findings.length} />
        <HostReadout host={active} slots={Math.min(HOST_FINDINGS, Math.max(...hosts.map((h) => h.findings.length)))} onOpen={onOpen} />
      </div>
    </Panel>
  )
}
