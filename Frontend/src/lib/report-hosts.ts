import type { Asset, Finding, Severity } from "./types"

export const SEVERITIES: Severity[] = ["Critical", "High", "Medium", "Low"]

/** A host in a report, with what was found on it. */
export interface ReportHost {
  name: string
  /** Missing when a finding names a host the scan did not record. */
  asset?: Asset
  /** Most serious first. */
  findings: Finding[]
  /** In the order of `SEVERITIES`. */
  counts: number[]
}

export const findingHost = (f: Finding) => f.assetId || f.detail?.assetValue || "Unknown host"

/** Every host of a report, the one most at risk first. */
export function reportHosts(assets: Asset[], findings: Finding[]): ReportHost[] {
  const hosts = new Map<string, ReportHost>(assets.map((a) => [a.id, { name: a.host, asset: a, findings: [], counts: [0, 0, 0, 0] }]))
  for (const f of findings) {
    const name = findingHost(f)
    let host = hosts.get(name)
    if (!host) {
      host = { name, findings: [], counts: [0, 0, 0, 0] }
      hosts.set(name, host)
    }
    host.findings.push(f)
    host.counts[SEVERITIES.indexOf(f.severity)]++
  }
  return [...hosts.values()].sort((a, b) => {
    const i = a.counts.findIndex((count, s) => count !== b.counts[s])
    return i < 0 ? a.name.localeCompare(b.name) : b.counts[i] - a.counts[i]
  })
}
