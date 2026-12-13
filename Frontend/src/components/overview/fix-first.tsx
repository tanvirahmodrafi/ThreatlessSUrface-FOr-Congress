import { Link } from "react-router"
import { ArrowRightIcon } from "lucide-react"
import { Hint } from "@/components/surface/hint-button"
import { EmptyState, Panel, PanelHeader, PanelLink, SeverityLabel } from "@/components/surface/primitives"
import type { Issue } from "@/lib/issues"
import { findingPath, ROUTES } from "@/lib/routes"

const SHOWN = 6

/** The finding itself, or every host that has it. */
const issuePath = (issue: Issue) =>
  issue.findings.length === 1 ? findingPath(issue.findings[0].id) : `${ROUTES.findings}?q=${encodeURIComponent(issue.title)}`

/** A ranked to-do list: each row is one fix, with how much of the stage it closes. */
export function FixFirst({ issues, total }: { issues: Issue[]; total: number }) {
  const shown = issues.slice(0, SHOWN)
  const widest = Math.max(1, ...shown.map((i) => i.findings.length))
  return (
    <Panel>
      <PanelHeader title="Fix first" action={<PanelLink to={ROUTES.findings} hint="Every weakness, worst first">All findings</PanelLink>} />
      {shown.length === 0 ? (
        <EmptyState title="Nothing to fix here" description="New problems show up after the next scan." />
      ) : (
        <ol className="divide-y">
          {shown.map((issue, i) => {
            const count = issue.findings.length
            return (
              <li key={`${issue.severity} ${issue.title}`}>
                <Link
                  to={issuePath(issue)}
                  className="group grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-4 px-5 py-3 outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:grid-cols-[1.25rem_minmax(0,1fr)_5rem_9rem_1rem]"
                >
                  <span className="text-sm font-semibold text-quiet tabular-nums">{i + 1}</span>
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-medium text-foreground" title={issue.title}>
                      {issue.title}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {count === 1 ? issue.findings[0].assetId || issue.category : `${count} hosts`}
                      {issue.confirmed > 0 && `, ${issue.confirmed === count ? "confirmed" : `${issue.confirmed} confirmed`}`}
                    </span>
                  </span>
                  <SeverityLabel value={issue.severity} />
                  <span className="hidden items-center gap-2.5 sm:flex" title={`Fixing this closes ${count} of ${total}`}>
                    <span aria-hidden className="h-1.5 flex-1 bg-foreground/[0.06]">
                      <span className="block h-full bg-foreground/45" style={{ width: `${(count / widest) * 100}%` }} />
                    </span>
                    <span className="w-9 text-right text-xs font-semibold text-foreground tabular-nums">{Math.max(1, Math.round((count / total) * 100))}%</span>
                  </span>
                  <ArrowRightIcon
                    aria-hidden
                    className="hidden size-4 text-quiet transition-transform group-hover:translate-x-0.5 group-hover:text-foreground motion-reduce:transition-none sm:block"
                  />
                </Link>
              </li>
            )
          })}
        </ol>
      )}
    </Panel>
  )
}

/** The one thing to do now, in a sentence. */
export function Briefing({ issue, severe }: { issue: Issue | undefined; severe: number }) {
  if (!issue) {
    return <h2 className="text-xl font-semibold tracking-tight text-foreground md:text-2xl">No critical or high findings are open.</h2>
  }
  const count = issue.findings.length
  return (
    <>
      <h2 className="max-w-3xl text-xl leading-snug font-semibold tracking-tight text-balance text-foreground md:text-2xl">
        Fix <span className="text-negative">{issue.title}</span> first. It closes {count} of your {severe} critical and high findings.
      </h2>
      <Hint text={count === 1 ? "See how to fix it" : "See where it was found"}>
        <Link
          to={issuePath(issue)}
          className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
        >
          {count === 1 ? "Open finding" : `See ${count} hosts`} <ArrowRightIcon className="size-4" />
        </Link>
      </Hint>
    </>
  )
}
