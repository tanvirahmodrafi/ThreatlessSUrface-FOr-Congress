// Findings one at a time: the list on the left, everything known about the chosen one on the right.

import * as React from "react"
import { Link } from "react-router"
import { ArrowRightIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { HintButton } from "@/components/surface/hint-button"
import { CodeBlock } from "@/components/shared/code-block"
import { EmptyState, Panel, SeverityLabel } from "@/components/surface/primitives"
import { findingHost } from "@/lib/report-hosts"
import { findingPath } from "@/lib/routes"
import type { Finding } from "@/lib/types"
import { cn } from "@/lib/utils"

function Evidence({ label, value, wrap }: { label: string; value?: string; wrap?: boolean }) {
  if (!value) return null
  return (
    <section>
      <h4 className="mb-2 text-[13px] font-semibold text-foreground">{label}</h4>
      <CodeBlock value={value} wrap={wrap} />
    </section>
  )
}

export function FindingReader({
  findings,
  selected,
  onSelect,
}: {
  /** Most serious first. */
  findings: Finding[]
  selected: string | null
  onSelect: (id: string) => void
}) {
  const list = React.useRef<HTMLDivElement>(null)
  const reader = React.useRef<HTMLDivElement>(null)
  const index = Math.max(
    0,
    findings.findIndex((f) => f.id === selected),
  )
  const f = findings[index]

  // Keep the chosen row in view inside the list, without moving the page.
  React.useEffect(() => {
    reader.current?.scrollTo({ top: 0 })
    const box = list.current
    const row = box?.children[index] as HTMLElement | undefined
    if (!box || !row) return
    const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top
    const below = top + row.offsetHeight - box.clientHeight
    if (top < 0) box.scrollTop += top
    else if (below > 0) box.scrollTop += below
  }, [index])

  if (!f) {
    return (
      <Panel>
        <EmptyState title="Nothing was found" description="This scan did not record any findings." />
      </Panel>
    )
  }

  const facts: [string, string][] = [
    ["Kind", f.category],
    ["Confidence", f.validation],
    ["Status", f.status],
    ["Owner", f.owner],
    ["First seen", f.firstSeen],
  ]

  return (
    <Panel className="grid lg:h-[42rem] lg:grid-cols-[22rem_minmax(0,1fr)]">
      <div ref={list} className="max-h-72 overflow-y-auto border-b lg:max-h-none lg:min-h-0 lg:border-r lg:border-b-0">
        {findings.map((item, i) => (
          <button
            key={item.id}
            type="button"
            aria-current={i === index}
            onClick={() => onSelect(item.id)}
            className={cn(
              "block w-full border-b px-5 py-3.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              i === index ? "bg-[color-mix(in_oklab,var(--primary)_12%,var(--card))]" : "hover:bg-surface-2",
            )}
          >
            <span className="block truncate text-[13px] font-medium text-foreground">{item.title}</span>
            <span className="mt-1.5 flex items-center justify-between gap-3">
              <SeverityLabel value={item.severity} />
              <span className="truncate font-mono text-[11px] text-muted-foreground">{findingHost(item)}</span>
            </span>
          </button>
        ))}
      </div>

      <div className="flex min-w-0 flex-col lg:min-h-0">
        <div className="flex items-center justify-between gap-3 border-b px-6 py-3">
          <span className="text-[13px] text-muted-foreground tabular-nums">
            {index + 1} of {findings.length}
          </span>
          <div className="flex gap-2">
            <HintButton hint={index === 0 ? "This is the first one" : "The finding before this"} variant="outline" size="sm" disabled={index === 0} onClick={() => onSelect(findings[index - 1].id)}>
              <ChevronLeftIcon /> Previous
            </HintButton>
            <HintButton hint={index === findings.length - 1 ? "This is the last one" : "The finding after this"} variant="outline" size="sm" disabled={index === findings.length - 1} onClick={() => onSelect(findings[index + 1].id)}>
              Next <ChevronRightIcon />
            </HintButton>
          </div>
        </div>
        <div ref={reader} className="space-y-6 p-6 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <SeverityLabel value={f.severity} />
              <h3 className="mt-2 text-xl font-semibold tracking-tight text-balance text-foreground">{f.title}</h3>
              <p className="mt-1.5 font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">{f.detail?.assetValue || findingHost(f)}</p>
            </div>
            <HintButton hint="See all its details" asChild size="sm" variant="outline">
              <Link to={findingPath(f.id)}>
                Open finding <ArrowRightIcon />
              </Link>
            </HintButton>
          </div>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 border-y py-4 sm:grid-cols-3">
            {facts.map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="mt-1 truncate text-[13px] font-medium text-foreground">{value || "-"}</dd>
              </div>
            ))}
          </dl>
          <section>
            <h4 className="mb-2 text-[13px] font-semibold text-foreground">What was found</h4>
            <p className="max-w-[75ch] text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{f.evidence}</p>
          </section>
          <Evidence label="Proof" value={f.detail?.poc} wrap />
          <Evidence label="Request sent" value={f.detail?.request} />
          <Evidence label="Response received" value={f.detail?.response} />
        </div>
      </div>
    </Panel>
  )
}
