// Open findings by domain and severity: the fuller the colour, the more of them.

import { Link } from "react-router"
import { EmptyState, Panel, PanelHeader, PanelLink } from "@/components/surface/primitives"
import { SEVERITIES } from "@/lib/report-hosts"
import { ROUTES } from "@/lib/routes"
import type { Asset, Finding } from "@/lib/types"
import { cn } from "@/lib/utils"

const SHOWN = 6
const COLORS = ["var(--negative)", "var(--warning)", "var(--info)", "var(--quiet)"]
const GRID = "grid grid-cols-[minmax(0,1fr)_repeat(4,minmax(0,3.75rem))] items-center gap-1"

export function RiskMap({ assets, findings }: { assets: Asset[]; findings: Finding[] }) {
  const rootOf = new Map(assets.map((a) => [a.id, a.root]))
  const domains = new Map<string, number[]>()
  for (const f of findings) {
    const root = rootOf.get(f.assetId)
    if (!root) continue
    let counts = domains.get(root)
    if (!counts) domains.set(root, (counts = [0, 0, 0, 0]))
    counts[SEVERITIES.indexOf(f.severity)]++
  }
  const rows = [...domains]
    .sort(([, a], [, b]) => {
      const i = a.findIndex((count, s) => count !== b[s])
      return i < 0 ? 0 : b[i] - a[i]
    })
    .slice(0, SHOWN)
  const most = SEVERITIES.map((_, s) => Math.max(1, ...rows.map(([, counts]) => counts[s])))

  return (
    <Panel>
      <PanelHeader title="Riskiest domains" action={<PanelLink to={ROUTES.attackSurface} hint="Every host you have online">Attack surface</PanelLink>} />
      {rows.length === 0 ? (
        <EmptyState title="No open findings" description="Every domain is clean." />
      ) : (
        <div className="px-5 py-4">
          <div className={cn(GRID, "mb-1.5 text-xs text-quiet")}>
            <span />
            {SEVERITIES.map((s) => (
              <span key={s} className="text-center">
                {s}
              </span>
            ))}
          </div>
          <ul className="space-y-1">
            {rows.map(([domain, counts]) => (
              <li key={domain}>
                <Link
                  to={`${ROUTES.attackSurface}?domain=${encodeURIComponent(domain)}`}
                  aria-label={`${domain}: ${SEVERITIES.map((s, i) => `${counts[i]} ${s.toLowerCase()}`).join(", ")}`}
                  className={cn(GRID, "group rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring")}
                >
                  <span className="truncate pr-3 font-mono text-xs text-foreground group-hover:underline">{domain}</span>
                  {counts.map((count, s) => (
                    <span
                      key={s}
                      className={cn("flex h-8 items-center justify-center text-xs tabular-nums", count ? "font-semibold text-foreground" : "bg-foreground/[0.04] text-quiet")}
                      style={count ? { background: `color-mix(in oklab, ${COLORS[s]} ${12 + (count / most[s]) * 43}%, var(--card))` } : undefined}
                    >
                      {count}
                    </span>
                  ))}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  )
}
