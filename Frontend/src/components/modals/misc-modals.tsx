import * as React from "react"
import { DownloadIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { reportDate, reportScope } from "@/lib/helpers"
import { useSurface } from "@/lib/store"
import { exportReport } from "@/lib/exports"
import { Field, Frame } from "./frame"

export function AddAsset() {
  const { live, closeModal, addInventoryAsset } = useSurface()
  const [host, setHost] = React.useState("")

  const add = (e: React.FormEvent) => {
    e.preventDefault()
    const error = addInventoryAsset(host)
    if (error) return void toast.error(error)
    closeModal()
    toast.success("Asset added to inventory")
  }

  return (
    <form onSubmit={add}>
      <Frame
        title="Add an asset"
        subtitle="Include an authorised subdomain that Tango did not discover."
        footer={
          <>
            <Button type="button" variant="outline" onClick={closeModal}>
              Cancel
            </Button>
            <Button type="submit">Add to inventory</Button>
          </>
        }
      >
        <Field
          label="Hostname"
          htmlFor="new-asset-host"
          hint={
            live
              ? "Recorded in this browser and marked for scope review. Include it in a guided scan to have Tango assess it."
              : "Enter a hostname under a root domain you are authorised to test."
          }
        >
          <Input
            id="new-asset-host"
            autoFocus
            value={host}
            onChange={(e) => setHost(e.target.value)}
            placeholder={live ? "service.example.com" : "service.northstar.example"}
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
      </Frame>
    </form>
  )
}

export function ReportPreview() {
  const { live, data, report, closeModal } = useSurface()
  const r = reportScope(data, report.type, report.target)
  const stats: [string, number][] = [
    ["Assets", r.assetCount],
    ["Findings", r.findings.length],
    ["Critical", r.findings.filter((f) => f.severity === "Critical").length],
  ]

  // The preview is a printed document, so it stays on paper colours in either theme.
  return (
    <Frame
      title="Report preview"
      subtitle={live ? "Generated from your Tango engine data." : "Report preview. Connect to the engine for live data."}
      footer={
        <>
          <Button variant="outline" onClick={closeModal}>
            Close
          </Button>
          <Button onClick={() => exportReport(data, report.type, report.target)}>
            <DownloadIcon /> Download HTML
          </Button>
        </>
      }
    >
      <div className="rounded-lg border border-[#d8e4dc] bg-white p-6 text-[#1d2921] sm:p-8">
        <div className="text-[11px] font-extrabold tracking-[0.18em]">
          THREATLESS <span className="text-[#12b24b]">/ SURFACE</span>
        </div>
        <div className="my-5 h-1 w-14 bg-[#12b24b]" />
        <div className="text-2xl font-semibold sm:text-3xl">{r.title}</div>
        <div className="mt-3 text-[11px] text-[#65736a]">{data.organization} · {reportDate()}
          {live ? "" : ""}
        </div>
        <div className="mt-6 text-sm font-semibold [overflow-wrap:anywhere]">{r.heading}</div>
        <p className="mt-2 text-xs leading-relaxed text-[#51635a]">{r.description}</p>
        <div className="mt-6 flex flex-wrap gap-5">
          {stats.map(([label, value]) => (
            <div key={label} className="min-w-20 flex-1 border-t border-[#d8e4dc] pt-3">
              <div className="text-[11px] text-[#65736a]">{label}</div>
              <div className="text-2xl font-bold">{value}</div>
            </div>
          ))}
        </div>
        <div className="mt-6 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="bg-[#f2f6f3]">
                <th className="px-3 py-2 font-semibold">Finding</th>
                <th className="px-3 py-2 font-semibold">Severity</th>
                <th className="px-3 py-2 font-semibold">Source</th>
              </tr>
            </thead>
            <tbody>
              {r.findings.slice(0, 12).map((f) => (
                <tr key={f.id} className="border-b border-[#dde6df]">
                  <td className="px-3 py-2">{f.title}</td>
                  <td className="px-3 py-2">{f.severity}</td>
                  <td className="px-3 py-2">{f.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-6 text-[10px] text-[#738176]">
          {live
            ? "Findings reflect scanner detection confidence and are not proof of exploitability."
            : "Findings reflect scanner detection confidence and are not proof of exploitability."}
        </p>
      </div>
    </Frame>
  )
}
