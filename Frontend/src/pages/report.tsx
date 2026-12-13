import * as React from "react"
import { useParams } from "react-router"
import { DownloadIcon } from "lucide-react"
import { HintButton } from "@/components/surface/hint-button"
import { WorkspaceFiles } from "@/components/assets/workspace-files"
import { WorkspaceScreenshots } from "@/components/assets/workspace-screenshots"
import { EngineReports } from "@/components/report/engine-reports"
import { FindingReader } from "@/components/report/finding-reader"
import { HostCards } from "@/components/report/host-cards"
import { ReportAnalytics } from "@/components/report/report-analytics"
import { BackLink } from "@/components/surface/page-actions"
import { EmptyState, PageHeader, Panel } from "@/components/surface/primitives"
import { exportReport } from "@/lib/exports"
import { reportScope } from "@/lib/report-document"
import { reportHosts } from "@/lib/report-hosts"
import { ROUTES } from "@/lib/routes"
import { useSurface } from "@/lib/store"
import type { Finding, Scan } from "@/lib/types"

function Section({
  title,
  description,
  children,
  ref,
}: {
  title: string
  description: string
  children: React.ReactNode
  ref?: React.Ref<HTMLElement>
}) {
  return (
    <section ref={ref} className="mt-10 scroll-mt-20">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">{title}</h2>
      <p className="mt-1 mb-4 text-sm text-muted-foreground">{description}</p>
      {children}
    </section>
  )
}

/** One scan, read from top to bottom: the analysis, then every finding, host and stored file. */
function Report({ scan }: { scan: Scan }) {
  const { live, data } = useSurface()
  const { assets, findings } = React.useMemo(() => reportScope(data, "assessment", scan.id), [data, scan.id])
  const hosts = React.useMemo(() => reportHosts(assets, findings), [assets, findings])
  const [selected, setSelected] = React.useState<string | null>(null)
  const reader = React.useRef<HTMLElement>(null)

  // What the engine stored on disk, so only for scans it ran.
  const workspace = live ? scan.workspace : undefined

  const open = (f: Finding) => {
    setSelected(f.id)
    reader.current?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
  }

  return (
    <>
      <PageHeader
        title={<span className="font-mono">{scan.domain}</span>}
        description={`${scan.mode} scan, ${scan.started}`}
        actions={
          <>
            <BackLink to={ROUTES.reports} label="Reports" />
            <HintButton hint="Save this report as one HTML file" onClick={() => void exportReport(data, "assessment", scan.id)}>
              <DownloadIcon /> Download
            </HintButton>
          </>
        }
      />
      <ReportAnalytics hosts={hosts} findings={findings} onOpen={open} />
      <Section ref={reader} title="Findings" description="Go through them one by one, worst first.">
        <FindingReader findings={findings} selected={selected} onSelect={setSelected} />
      </Section>
      <Section title="Hosts" description="What each host exposes, and the worst thing found on it.">
        <HostCards hosts={hosts} />
      </Section>
      {workspace && (
        <>
          <Section title="Screenshots" description="What the web pages looked like during the scan.">
            <WorkspaceScreenshots workspace={workspace} pageSize={8} />
          </Section>
          <Section title="Engine reports" description="Written by the scan engine itself.">
            <EngineReports workspace={workspace} />
          </Section>
          <Section title="Files" description="Everything the scan saved. Open a folder or preview a file.">
            <Panel className="p-5">
              <WorkspaceFiles workspace={workspace} tiles />
            </Panel>
          </Section>
        </>
      )}
    </>
  )
}

export function ReportPage() {
  const { id } = useParams()
  const { data } = useSurface()
  const scan = data.scans.find((s) => s.id === id)
  if (!scan) {
    return (
      <Panel>
        <EmptyState title="Report not found" description="It may belong to another organization." />
        <div className="flex justify-center pb-10">
          <BackLink to={ROUTES.reports} label="Reports" />
        </div>
      </Panel>
    )
  }
  return <Report key={scan.id} scan={scan} />
}
