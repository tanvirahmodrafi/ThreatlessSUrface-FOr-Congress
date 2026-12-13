import { SEVERITIES } from "./report-hosts"
import type { Finding, Severity } from "./types"

export const isSevere = (f: Finding) => f.severity === "Critical" || f.severity === "High"

/** The same weakness, wherever it was found: one thing to fix. */
export interface Issue {
  title: string
  severity: Severity
  category: string
  findings: Finding[]
  confirmed: number
}

/** The most serious first, then the ones whose fix closes the most. */
export function issuesOf(findings: Finding[]): Issue[] {
  const issues = new Map<string, Issue>()
  for (const f of findings) {
    const key = `${f.severity} ${f.title}`
    let issue = issues.get(key)
    if (!issue) {
      issue = { title: f.title, severity: f.severity, category: f.category, findings: [], confirmed: 0 }
      issues.set(key, issue)
    }
    issue.findings.push(f)
    if (f.validation === "Validated") issue.confirmed++
  }
  return [...issues.values()].sort(
    (a, b) =>
      SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || b.findings.length - a.findings.length || b.confirmed - a.confirmed,
  )
}
