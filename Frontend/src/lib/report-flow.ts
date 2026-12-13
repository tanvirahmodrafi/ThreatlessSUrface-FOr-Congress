// Which host is behind which severity, for the graph on top of a report.

import { flowOf } from "./flow"
import { SEVERITIES, type ReportHost } from "./report-hosts"

/** Hosts named in the graph. The rest share one line. */
const NAMED = 10

/** Undefined when nothing was found. */
export function reportFlow(hosts: ReportHost[]) {
  const found = hosts.filter((h) => h.findings.length > 0)
  if (found.length === 0) return undefined
  const named = found.slice(0, found.length > NAMED + 1 ? NAMED : found.length)
  const rest = found.slice(named.length)
  const restName = `${rest.length} more hosts`
  const counts = new Map(named.map((h) => [h.name, h.counts]))
  if (rest.length > 0) counts.set(restName, SEVERITIES.map((_, i) => rest.reduce((sum, h) => sum + h.counts[i], 0)))
  const height = Math.max(280, counts.size * 34)
  return {
    ...flowOf([...counts.keys()], SEVERITIES, (from, to) => counts.get(from)?.[SEVERITIES.indexOf(to as (typeof SEVERITIES)[number])] ?? 0, height),
    height,
    /** The line for every host not named, if there is one. */
    restName: rest.length > 0 ? restName : undefined,
    caption: `${found.length} of ${hosts.length} ${hosts.length === 1 ? "host has" : "hosts have"} findings`,
  }
}
