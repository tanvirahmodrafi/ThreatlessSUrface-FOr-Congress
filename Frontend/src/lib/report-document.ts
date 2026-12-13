// The report as one self-contained HTML file, drawn like the report page: same colours, fonts
// and graph. The preview window and the download both use it. It runs no scripts.

import { FLOW_WIDTH } from "./flow"
import { assetById, findingsFor } from "./helpers"
import { reportFlow } from "./report-flow"
import { findingHost, reportHosts, SEVERITIES, type ReportHost } from "./report-hosts"
import type { Asset, Finding, ReportType, Severity, SurfaceData } from "./types"

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)

const n = (value: number) => value.toLocaleString("en-US")

/** The assets and findings a report covers, most serious first. */
export function reportScope(data: SurfaceData, type: ReportType, target: string | null) {
  let assets = data.assets
  let findings = data.findings
  let heading = data.organization
  let kind = "External exposure report"
  if (type === "asset") {
    const asset = assetById(data, target) ?? data.assets[0]
    assets = asset ? [asset] : []
    findings = findingsFor(data, asset?.id)
    heading = asset?.host ?? "Unknown asset"
    kind = "Host report"
  } else if (type === "assessment") {
    const scan = data.scans.find((s) => s.id === target) ?? data.scans[0]
    // A scan's workspace holds its rows; without one, its domain does.
    assets = scan ? data.assets.filter((a) => (scan.workspace ? a.workspace === scan.workspace : a.root === scan.domain)) : []
    const ids = new Set(assets.map((a) => a.id))
    findings = data.findings.filter((f) => ids.has(f.assetId) || (!!scan?.workspace && f.detail?.workspace === scan.workspace))
    heading = scan?.domain ?? "Unknown scan"
    kind = scan ? `${scan.mode} scan, ${scan.started}` : "Scan report"
  }
  const rank = (f: Finding) => SEVERITIES.indexOf(f.severity)
  findings = [...findings].sort((a, b) => rank(a) - rank(b) || b.score - a.score)
  return { assets, findings, heading, kind }
}

// ---- Look ---------------------------------------------------------------------

/** The theme colours a report uses, under the names the app gives them. */
const COLORS = {
  background: "#f4f6f5",
  foreground: "#18231f",
  card: "#ffffff",
  primary: "#12b24b",
  "muted-foreground": "#5b6c64",
  border: "#dfe5e1",
  quiet: "#82918a",
  "surface-2": "#f8faf9",
  negative: "#b63742",
  warning: "#986313",
  info: "#265ea3",
  "vivid-green": "#12b24b",
  "vivid-red": "#b63742",
  "vivid-amber": "#986313",
  "vivid-blue": "#265ea3",
  "vivid-grey": "#82918a",
  "vivid-mid": "#e39a2d",
  "vivid-line": "#ffffff",
}

const declare = (colors: Record<string, string>) =>
  Object.entries(colors)
    .map(([name, value]) => `--${name}:${value}`)
    .join(";")

/** The theme on screen right now, so the file matches what the reader was looking at. */
function currentTheme() {
  const root = document.documentElement
  const style = getComputedStyle(root)
  const colors = Object.fromEntries(Object.entries(COLORS).map(([name, light]) => [name, style.getPropertyValue(`--${name}`).trim() || light]))
  return `color-scheme:${root.classList.contains("dark") ? "dark" : "light"};${declare(colors)}`
}

const SEVERITY_COLORS: Record<Severity, string> = {
  Critical: "var(--vivid-red)",
  High: "var(--vivid-amber)",
  Medium: "var(--vivid-blue)",
  Low: "var(--vivid-grey)",
}

const mix = (color: string, percent: number) => `color-mix(in srgb,var(--${color}) ${percent}%,transparent)`

const STYLES = `
*{box-sizing:border-box}
html{background:var(--background);scroll-behavior:smooth}
body{margin:0;padding:40px 32px 64px;background:var(--background);color:var(--foreground);font:14px/1.6 Manrope,"Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased;-webkit-print-color-adjust:exact;print-color-adjust:exact}
main{max-width:1180px;margin:0 auto}
h1,h2,h3,h4,p,ul,dl,dd{margin:0;padding:0}ul{list-style:none}a{color:inherit;text-decoration:none}
.mono,pre{font-family:"JetBrains Mono",ui-monospace,Menlo,Consolas,monospace}
.soft{color:var(--muted-foreground)}.cut{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.brand{display:flex;justify-content:space-between;gap:24px;margin-bottom:36px;font-size:13px;color:var(--muted-foreground)}
.brand b{color:var(--foreground);font-weight:700}.brand i{font-style:normal;color:var(--primary)}
h1{font-size:30px;line-height:1.2;font-weight:600;letter-spacing:-.025em;overflow-wrap:anywhere}
h1+p{margin-top:8px;color:var(--muted-foreground)}
h2{font-size:18px;line-height:1.4;font-weight:600;letter-spacing:-.02em}
h2+p{margin:4px 0 16px;color:var(--muted-foreground)}
section{margin-top:40px}
.card{overflow:hidden;border:1px solid var(--border);border-radius:12px;background:var(--card)}
.top{display:grid;grid-template-columns:minmax(0,1fr) 352px;margin-top:24px}
.top>div{padding:24px;min-width:0}.top>div+div{border-left:1px solid var(--border)}
.flow{display:flex;flex-direction:column;justify-content:center}
.map{display:block;width:100%;height:auto}
.map text{font-size:13px;dominant-baseline:central;fill:var(--foreground)}.map .name{font:12px "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;fill:var(--muted-foreground)}
.map .num{font-weight:600;text-anchor:end}.map .head{font-size:12px;fill:var(--muted-foreground)}
.map a:hover .name{fill:var(--foreground)}.map a:hover .hit{fill:${mix("foreground", 6)}}.map .hit{fill:transparent}
.map .dash{fill:none;stroke:var(--vivid-line);stroke-opacity:.75;stroke-width:1.25;stroke-dasharray:16 104}
@media(prefers-reduced-motion:no-preference){.map .dash{animation:dash 3.5s linear infinite}}@keyframes dash{from{stroke-dashoffset:120}to{stroke-dashoffset:0}}
.lead{font-size:48px;line-height:1;font-weight:600;letter-spacing:-.025em}
.lead+b{display:block;margin-top:12px;font-weight:600}
.worst{margin-top:32px;font-size:14px;font-weight:600}
.picks{margin-top:16px}.picks li+li{margin-top:6px}
.picks a{display:block;padding:8px 12px;border:1px solid var(--border);border-radius:8px;font-size:13px;font-weight:500}
.picks a:hover,summary:hover{background:var(--surface-2)}
.sev{display:inline-flex;align-items:center;gap:8px;font-size:12px;font-weight:400;white-space:nowrap;color:var(--muted-foreground)}
.sev.s{font-weight:600;color:var(--foreground)}
.sev span{display:flex;align-items:flex-end;gap:2px;height:12px}.sev i{width:3px;background:${mix("foreground", 15)}}
details+details{border-top:1px solid var(--border)}
summary{display:grid;grid-template-columns:16px 88px minmax(0,1fr) minmax(0,260px);align-items:center;gap:16px;padding:14px 20px;cursor:pointer;list-style:none}
summary::-webkit-details-marker{display:none}
summary::before{content:"";width:6px;height:6px;margin-left:2px;border:solid var(--quiet);border-width:0 1.5px 1.5px 0;transform:rotate(-45deg)}
details[open]>summary::before{transform:rotate(45deg)}
summary h3{font-size:14px;font-weight:500}summary .mono{font-size:12px;text-align:right;color:var(--muted-foreground)}
.body{padding:4px 20px 24px 52px}.body{scroll-margin-top:64px}.body>*+*{margin-top:20px}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:16px 24px;padding:16px 0;border:solid var(--border);border-width:1px 0}
.facts dt{font-size:12px;color:var(--muted-foreground)}.facts dd{margin-top:2px;font-size:13px;font-weight:500;overflow-wrap:anywhere}
.text{max-width:75ch;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--muted-foreground)}
h4{margin-bottom:8px;font-size:13px;font-weight:600}
pre{margin:0;padding:12px;border:1px solid var(--border);border-radius:8px;background:var(--background);font-size:12px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere}
.hosts{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:16px}
.hosts .card{display:flex;flex-direction:column;padding:20px;font-size:13px;break-inside:avoid}.hosts .card:target{border-color:var(--primary)}
.hosts b{font-size:13px;font-weight:600}.hosts .mono.soft{margin-top:4px;font-size:12px}
.find{margin-top:16px}.blocks{display:flex;align-items:center;gap:2px;height:22px;font-size:12px;color:var(--muted-foreground)}
.blocks i{width:4px;height:14px}.blocks span{margin-left:6px}.tech{margin-top:auto;padding-top:16px;font-size:12px;color:var(--quiet)}
.none{padding:40px 20px;text-align:center;color:var(--muted-foreground)}
footer{margin-top:40px;font-size:12px;color:var(--quiet)}
@media(max-width:860px){body{padding:24px 16px 48px}.top{grid-template-columns:1fr}.top>div+div{border-left:0;border-top:1px solid var(--border)}summary{grid-template-columns:16px 1fr}summary .sev,summary h3,summary .mono{grid-column:2;text-align:left}summary{gap:4px 12px}.body{padding-left:20px}}
@media print{:root{color-scheme:light;${declare(COLORS)}}body{padding:0}details::details-content{content-visibility:visible;block-size:auto}summary,h2{break-after:avoid}}`

// ---- Pieces ---------------------------------------------------------------------

/** Signal bars and a word: the more bars, the worse. */
function severityLabel(s: Severity) {
  const level = 4 - SEVERITIES.indexOf(s)
  const bars = [1, 2, 3, 4].map((bar) => `<i style="height:${bar * 25}%${bar <= level ? `;background:${SEVERITY_COLORS[s]}` : ""}"></i>`).join("")
  return `<span class="sev${level > 2 ? " s" : ""}"><span>${bars}</span>${s}</span>`
}

/** Room for the host names and for the severities, beside the waves. */
const NAMES = 276
const LEVELS = 120
const WAVES = 364
/** Longest name that fits; the full one shows on hover. */
const NAME_LENGTH = 31

/** The same graph as on the report page: hosts on the left, flowing into severities. */
function exposureMap(hosts: ReportHost[]) {
  const flow = reportFlow(hosts)
  if (!flow) return '<p class="none">Nothing was found.</p>'
  const head = 30
  const width = NAMES + WAVES + LEVELS
  const gradients = SEVERITIES.map(
    (s) =>
      `<linearGradient id="flow-${s}" gradientUnits="userSpaceOnUse" x1="0" x2="${FLOW_WIDTH}" y1="0" y2="0"><stop offset=".1" stop-color="var(--vivid-green)"/>${s === "Critical" ? '<stop offset=".55" stop-color="var(--vivid-mid)"/>' : ""}<stop offset=".9" stop-color="${SEVERITY_COLORS[s]}"/></linearGradient>`,
  ).join("")
  const waves = flow.bands
    .map(
      (b, i) =>
        `<g><title>${esc(b.from)}: ${n(b.count)} ${b.to.toLowerCase()}</title><path d="${b.area}" fill="url(#flow-${b.to})" opacity=".9"/><path class="dash" d="${b.middle}" style="animation-delay:${(i * -0.9).toFixed(1)}s"/></g>`,
    )
    .join("")
  const left = flow.left
    .map((e) => {
      const y = (e.y + e.height / 2).toFixed(1)
      const name = e.name.length > NAME_LENGTH ? `${e.name.slice(0, NAME_LENGTH - 1)}…` : e.name
      const body = `<title>${esc(e.name)}</title><rect class="hit" x="0" y="${e.y.toFixed(1)}" width="${NAMES - 4}" height="${e.height.toFixed(1)}" rx="4"/><text class="name" x="8" y="${y}">${esc(name)}</text><text class="num" x="${NAMES - 12}" y="${y}">${n(e.count)}</text>`
      return e.name === flow.restName ? `<g>${body}</g>` : `<a href="#host-${hosts.findIndex((h) => h.name === e.name)}">${body}</a>`
    })
    .join("")
  const right = flow.right
    .map((e) => {
      const y = e.y + e.height / 2
      const x = NAMES + WAVES
      return `<rect x="${x + 12}" y="${(y - 4).toFixed(1)}" width="8" height="8" rx="2" fill="${SEVERITY_COLORS[e.name as Severity]}"/><text x="${x + 28}" y="${y.toFixed(1)}">${e.name}</text><text class="num" x="${width - 4}" y="${y.toFixed(1)}">${n(e.count)}</text>`
    })
    .join("")
  return `<svg class="map" viewBox="0 0 ${width} ${head + flow.height}" role="img" aria-label="Findings by host and severity"><defs>${gradients}</defs>
<text class="head" x="8" y="9">${flow.caption}</text><text class="head" x="${width - 4}" y="9" text-anchor="end">Severity</text>
<g transform="translate(0 ${head})">${left}<g transform="translate(${NAMES} 0) scale(${WAVES / FLOW_WIDTH} 1)">${waves}</g>${right}</g></svg>`
}

const facts = (rows: [string, unknown][]) =>
  `<dl class="facts">${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${esc(value || "-")}</dd></div>`).join("")}</dl>`

const evidence = (label: string, value?: string) => (value ? `<div><h4>${label}</h4><pre>${esc(value)}</pre></div>` : "")

// The id sits inside the details, so a link to a closed finding opens it.
const findingRow = (f: Finding, i: number) => `<details${i === 0 ? " open" : ""}>
<summary>${severityLabel(f.severity)}<h3>${esc(f.title)}</h3><span class="mono cut">${esc(findingHost(f))}</span></summary>
<div class="body" id="finding-${i}">${facts([
  ["Kind", f.category],
  ["Confidence", f.validation],
  ["Status", f.status],
  ["Owner", f.owner],
  ["First seen", f.firstSeen],
])}<div><h4>What was found</h4><p class="text">${esc(f.evidence)}</p></div>${evidence("Proof", f.detail?.poc)}${evidence("Request sent", f.detail?.request)}${evidence("Response received", f.detail?.response)}</div></details>`

/** Blocks shown at most. Past this, one block stands for several. */
const MAX_BLOCKS = 24

function hostCard(host: ReportHost, i: number) {
  const unit = Math.max(1, Math.ceil(host.findings.length / MAX_BLOCKS))
  const blocks = SEVERITIES.map((s, level) => `<i style="background:${SEVERITY_COLORS[s]}"></i>`.repeat(Math.ceil(host.counts[level] / unit))).join("")
  const a = host.asset
  return `<li class="card" id="host-${i}"><b class="mono cut">${esc(host.name)}</b>
${a ? `<p class="mono soft cut">${esc([a.ip, a.ports.join(", ")].filter(Boolean).join("   "))}</p>` : ""}
<p class="find cut">${host.findings[0] ? esc(host.findings[0].title) : '<span class="soft">Nothing found</span>'}</p>
${host.findings.length > 0 ? `<div class="blocks">${blocks}<span>(${n(host.findings.length)})</span></div>` : ""}
${a ? `<p class="tech">${esc(a.technologies.join(", ") || "No technologies detected")}</p>` : ""}</li>`
}

/** What is known about the one host of a host report. */
const hostRecord = (a: Asset) => `<section><h2>Host details</h2><p>What the scan recorded about this host.</p><div class="card"><div class="body" style="padding:8px 20px 20px">
${facts([
  ["IP address", a.ip],
  ["Web", a.reach === "HTTP reachable" ? "Answering" : "No answer"],
  ["Open ports", a.ports.join(", ")],
  ["Technologies", a.technologies.join(", ")],
  ["Priority", a.priority],
  ["Last seen", a.lastSeen],
])}${evidence("DNS records", a.dns.map((d) => `${d.type}  ${d.value}`).join("\n"))}${evidence("Pages", a.endpoints.map((e) => `${e.status}  ${e.method}  ${e.path}`).join("\n"))}</div></div></section>`

// ---- The file ---------------------------------------------------------------------

export async function reportHtml(data: SurfaceData, type: ReportType, target: string | null): Promise<string> {
  // Without the fonts the report still reads fine in the system's own.
  const fonts = await import("./report-fonts").then(
    (m) => m.REPORT_FONTS,
    () => "",
  )
  const { assets, findings, heading, kind } = reportScope(data, type, target)
  const hosts = reportHosts(assets, findings)
  const counts = SEVERITIES.map((s) => findings.filter((f) => f.severity === s).length)
  const worst = hosts[0]
  const date = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })
  const isHost = type === "asset"

  const top = worst
    ? `<div class="card top"><div class="flow">${exposureMap(hosts)}</div><div>
<div class="lead">${n(counts[0] + counts[1])}</div><b>Critical and high findings</b><span class="soft">${n(findings.length)} ${findings.length === 1 ? "finding" : "findings"} in total</span>
${
  worst.findings.length > 0
    ? `<p class="worst">${isHost ? "Fix first" : `Most at risk<br><span class="mono">${esc(worst.name)}</span>`}</p><ul class="picks">${worst.findings
        .slice(0, 3)
        .map((f) => `<li><a href="#finding-${findings.indexOf(f)}"><div class="cut">${esc(f.title)}</div>${severityLabel(f.severity)}</a></li>`)
        .join("")}</ul>`
    : ""
}</div></div>`
    : `<div class="card none" style="margin-top:24px">This scan did not find any hosts.</div>`

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(heading)} - ${esc(kind)}</title>
<style>${fonts}:root{${currentTheme()}}${STYLES}</style></head><body><main>
<div class="brand"><b>Threatless <i>Surface</i></b><span>${date}</span></div>
<h1${type === "organisation" ? "" : ' class="mono"'}>${esc(heading)}</h1><p>${esc(kind)}</p>
${top}
<section><h2>Findings</h2><p>Worst first. Click one to read it.</p><div class="card">${findings.length > 0 ? findings.map(findingRow).join("") : '<p class="none">Nothing was found.</p>'}</div></section>
${isHost && assets[0] ? hostRecord(assets[0]) : hosts.length > 0 ? `<section><h2>Hosts</h2><p>What each host exposes, and the worst thing found on it.</p><ul class="hosts">${hosts.map(hostCard).join("")}</ul></section>` : ""}
<footer>Findings reflect how confident the scanner was. They are not proof that something can be exploited.</footer>
</main></body></html>`
}
