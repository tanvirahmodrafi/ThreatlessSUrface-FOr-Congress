// The columns every list of findings shares. Set widths where they are used: { ...FINDING.severity, className: "w-[10%]" }.

import { EyeIcon } from "lucide-react"
import { Link } from "react-router"
import { HintButton } from "@/components/surface/hint-button"
import { EvidencePill, SeverityLabel, WorkflowPill } from "@/components/surface/primitives"
import { Stacked, type Column } from "@/components/surface/record-table"
import { shortDay } from "@/lib/days"
import { findingPath } from "@/lib/routes"
import type { Finding } from "@/lib/types"

export const FINDING = {
  finding: {
    header: "Finding",
    cell: (f) => (
      <div className="flex items-center gap-3">
        <HintButton asChild variant="outline" size="icon-sm" hint="View finding">
          <Link to={findingPath(f.id)} aria-label={`View ${f.title} on ${f.assetId}`}>
            <EyeIcon />
          </Link>
        </HintButton>
        <div className="min-w-0 flex-1">
          <Stacked main={f.title} sub={f.category} title={f.title} />
        </div>
      </div>
    ),
  },
  severity: { header: "Severity", cell: (f) => <SeverityLabel value={f.severity} /> },
  evidence: { header: "Evidence", cell: (f) => <EvidencePill value={f.validation} /> },
  status: { header: "Status", cell: (f) => <WorkflowPill value={f.status} /> },
  found: { header: "Found", cell: (f) => shortDay(f.firstSeen) },
} satisfies Record<string, Column<Finding>>
