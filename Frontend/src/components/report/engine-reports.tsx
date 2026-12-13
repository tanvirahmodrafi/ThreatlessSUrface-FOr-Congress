import * as React from "react"
import { DownloadIcon, FileTextIcon } from "lucide-react"
import { toast } from "sonner"
import { HintButton } from "@/components/surface/hint-button"
import { LoadingLine } from "@/components/shared/page-load"
import { Markdown } from "@/components/shared/markdown"
import { EmptyState, Panel } from "@/components/surface/primitives"
import { fetchArtifacts } from "@/lib/api/artifacts"
import { downloadWorkspaceFile, fetchWorkspaceFileText } from "@/lib/api/workspace-files"
import type { Artifact } from "@/lib/api-types/artifact"
import { cn, formatBytes } from "@/lib/utils"

/** Artifact paths are absolute on the scan host; the stored copy is keyed by the path inside the workspace. */
function relPath(artifactPath: string, workspace: string): string {
  const p = artifactPath.replace(/\\/g, "/")
  const marker = `/${workspace}/`
  const i = p.lastIndexOf(marker)
  return i >= 0 ? p.slice(i + marker.length) : p.replace(/^\/+/, "")
}

const MAX_CHARS = 2_000_000

/** Reports the workflows declared (markdown, HTML, JSON), read from the database copy. */
export function EngineReports({ workspace }: { workspace: string }) {
  const [reports, setReports] = React.useState<Artifact[] | null>(null)
  const [active, setActive] = React.useState<string | null>(null)
  const [content, setContent] = React.useState<string | null>(null)
  const [missing, setMissing] = React.useState(false)

  React.useEffect(() => {
    let cancelled = false
    setReports(null)
    fetchArtifacts({ pageSize: 200, filters: { workspace, artifactType: "report" } })
      .then((r) => {
        if (cancelled) return
        // A report path is registered even when the module produced nothing; keep the ones with content
        const list = r.data.filter((a) => a.artifactType === "report" && a.sizeBytes > 0)
        setReports(list)
        setActive(list[0]?.id ?? null)
      })
      .catch(() => !cancelled && setReports([]))
    return () => {
      cancelled = true
    }
  }, [workspace])

  const current = reports?.find((r) => r.id === active) ?? null

  React.useEffect(() => {
    if (!current) return
    let cancelled = false
    setContent(null)
    setMissing(false)
    fetchWorkspaceFileText(workspace, relPath(current.artifactPath, workspace))
      .then((t) => !cancelled && setContent(t.length > MAX_CHARS ? t.slice(0, MAX_CHARS) : t))
      .catch(() => !cancelled && setMissing(true))
    return () => {
      cancelled = true
    }
  }, [current, workspace])

  if (reports === null) return <LoadingLine />
  if (reports.length === 0) {
    return (
      <Panel>
        <EmptyState title="No engine reports" description="The workflows of this scan did not write any report files." />
      </Panel>
    )
  }

  const type = (current?.contentType || current?.name.split(".").pop() || "").toLowerCase()

  return (
    <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
      <nav className="flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible" aria-label="Engine reports">
        {reports.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => setActive(r.id)}
            aria-current={r.id === active}
            className={cn(
              "flex shrink-0 items-start gap-2 rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-surface-2",
              r.id === active && "bg-surface-2 font-medium text-foreground",
            )}
          >
            <FileTextIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0">
              <span className="block truncate">{r.name}</span>
              <span className="block text-[11px] text-muted-foreground">{formatBytes(r.sizeBytes)}</span>
            </span>
          </button>
        ))}
      </nav>

      <Panel className="min-w-0">
        {current && (
          <div className="flex items-center justify-between gap-3 border-b px-5 py-3">
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold">{current.name}</div>
              {current.description && <div className="truncate text-xs text-muted-foreground">{current.description}</div>}
            </div>
            <HintButton hint="Save this file"
              variant="outline"
              size="sm"
              onClick={() =>
                downloadWorkspaceFile(workspace, relPath(current.artifactPath, workspace)).catch(() => toast.error("Download failed"))
              }
            >
              <DownloadIcon /> Download
            </HintButton>
          </div>
        )}
        <div className="p-5">
          {missing ? (
            <EmptyState title="Report not stored" description="This file has not been copied into the database yet." />
          ) : content === null ? (
            <div className="h-80">
              <LoadingLine />
            </div>
          ) : type === "md" || type === "markdown" ? (
            <Markdown className="max-w-[80ch]">{content}</Markdown>
          ) : type === "html" ? (
            // No allow-scripts: scan HTML is untrusted
            <iframe title={current?.name} sandbox="" srcDoc={content} className="h-[70vh] w-full rounded-md border bg-white" />
          ) : (
            <pre className="max-h-[70vh] overflow-auto rounded-md bg-surface-2 p-4 font-mono text-xs leading-relaxed whitespace-pre">
              {type === "json" ? prettyJson(content) : content}
            </pre>
          )}
        </div>
      </Panel>
    </div>
  )
}

function prettyJson(s: string): string {
  try {
    return JSON.stringify(JSON.parse(s), null, 2)
  } catch {
    return s
  }
}
