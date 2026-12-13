// Every host of a report as a card, the one most at risk first.

import * as React from "react"
import { Link } from "react-router"
import { HintButton } from "@/components/surface/hint-button"
import { EmptyState, Panel, StatusDot } from "@/components/surface/primitives"
import { SeverityBlocks } from "@/components/surface/severity-blocks"
import type { ReportHost } from "@/lib/report-hosts"
import { assetPath } from "@/lib/routes"

/** Cards shown before it asks. */
const FIRST = 3

export function HostCards({ hosts }: { hosts: ReportHost[] }) {
  const [all, setAll] = React.useState(false)
  const known = hosts.flatMap((h) => (h.asset ? [{ ...h, asset: h.asset }] : []))
  const shown = all ? known : known.slice(0, FIRST)
  if (known.length === 0) {
    return (
      <Panel>
        <EmptyState title="No hosts" description="This scan did not record any hosts." />
      </Panel>
    )
  }
  return (
    <>
      <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {shown.map(({ asset: a, findings, counts: [critical, high, medium, low] }) => (
          <li key={a.id} className="min-w-0">
            <Panel className="h-full p-5">
              <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                <Link
                  to={assetPath(a.id)}
                  title={a.host}
                  className="min-w-0 truncate rounded-sm font-mono text-[13px] font-semibold text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {a.host}
                </Link>
                <StatusDot tone={a.reach === "HTTP reachable" ? "positive" : "quiet"}>{a.reach === "HTTP reachable" ? "Answering" : "No answer"}</StatusDot>
              </div>
              <div className="mt-1 flex gap-3 font-mono text-xs text-muted-foreground">
                <span className="shrink-0">{a.ip || "No IP"}</span>
                <span className="truncate">{a.ports.join(", ")}</span>
              </div>
              <p className="mt-4 truncate text-[13px] text-foreground" title={findings[0]?.title}>
                {findings[0]?.title ?? <span className="text-muted-foreground">Nothing found</span>}
              </p>
              <div className="mt-1 text-xs">
                <SeverityBlocks counts={{ critical, high, medium, low }} total={findings.length} noun={["finding", "findings"]} />
              </div>
              <p className="mt-auto truncate pt-4 text-xs text-quiet" title={a.technologies.join(", ")}>
                {a.technologies.join(", ") || "No technologies detected"}
              </p>
            </Panel>
          </li>
        ))}
      </ul>
      {shown.length < known.length && (
        <div className="mt-4 flex justify-center">
          <HintButton hint="Show the rest of the hosts" variant="outline" onClick={() => setAll(true)}>
            Show all {known.length} hosts
          </HintButton>
        </div>
      )}
    </>
  )
}
