import * as React from "react"
import { DownloadIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { LoadingLine } from "@/components/shared/page-load"
import { ReportDocument } from "@/components/report/report-document"
import { reportHtml } from "@/lib/report-document"
import { useLoad } from "@/hooks/use-load"
import { useSurface } from "@/lib/store"
import { exportReport } from "@/lib/exports"
import { Frame } from "./frame"

export function ReportPreview() {
  const { data, report, closeModal } = useSurface()
  const { data: html } = useLoad(React.useCallback(() => reportHtml(data, report.type, report.target), [data, report]))

  return (
    <Frame
      title="Report preview"
      subtitle="This is the file you download."
      footer={
        <>
          <Button variant="outline" onClick={closeModal}>
            Close
          </Button>
          <Button onClick={() => exportReport(data, report.type, report.target)}>
            <DownloadIcon /> Download report
          </Button>
        </>
      }
    >
      {html ? <ReportDocument html={html} title="Report preview" /> : <div className="h-[32rem]"><LoadingLine /></div>}
    </Frame>
  )
}
