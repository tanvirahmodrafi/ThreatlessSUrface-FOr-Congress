import type { Asset, AuthProfile, Finding, ReportType, SurfaceData } from "./types";

export const isOpen = (f: Finding) => f.status !== "Resolved" && f.status !== "Accepted risk";

export const findingsFor = (data: SurfaceData, assetId: string | undefined) =>
  data.findings.filter((f) => f.assetId === assetId);

export const assetById = (data: SurfaceData, id: string | null | undefined) =>
  data.assets.find((a) => a.id === id);

/** `*.staging.example` covers `api.staging.example`; anything else must match exactly. */
export function scopeCovers(scope: string, host: string): boolean {
  const s = scope.toLowerCase();
  const h = host.toLowerCase();
  return s === h || (s.startsWith("*.") && h.endsWith(s.slice(1)));
}

/** The best saved profile for an asset: an exact host match wins over a wildcard. */
export function matchedProfile(profiles: AuthProfile[], asset: Asset | undefined): AuthProfile | null {
  if (!asset) return null;
  const matches = profiles.filter((p) => scopeCovers(p.scope, asset.host));
  return matches.find((p) => p.scope === asset.host) ?? matches[0] ?? null;
}

const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;
/** Normalises a typed root domain. Returns the domain, or an error to show the user. */
export function parseRootDomain(input: string): { domain?: string; error?: string } {
  const raw = input
    .toLowerCase()
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");
  if (!DOMAIN_RE.test(raw)) return { error: "Enter a valid root domain, such as example.com" };
  return { domain: raw };
}

export function serviceName(port: number): string {
  const known: Record<number, string> = {
    443: "HTTPS", 80: "HTTP", 22: "SSH", 8080: "HTTP-alt", 8443: "HTTPS-alt",
    1194: "OpenVPN", 993: "IMAPS", 25: "SMTP", 3000: "Web application",
  };
  return known[port] ?? "Observed service";
}

/** The versioned per-asset context Tango hands to Continuum. */
export function snapshot(data: SurfaceData, a: Asset) {
  return {
    schema_version: "1.0",
    asset: { hostname: a.host, root_domain: a.root, scope: a.scope, priority: a.priority, last_observed: a.lastSeen },
    network: { addresses: [a.ip], dns: a.dns, observed_open_ports: a.ports },
    web: {
      http_reachability: a.reach,
      technologies: a.technologies,
      endpoints: a.endpoints,
      parameters: a.params,
      crawling_and_content: a.content,
    },
    findings: findingsFor(data, a.id).map((f) => ({
      finding_id: f.id, title: f.title, severity: f.severity, source: f.source, validation: f.validation,
    })),
    handoff: { consumer: "Continuum", context: "Versioned Tango observations", credentials_included: false },
    notice: "Observations recorded by the Tango engine.",
  };
}

export function download(content: string, name: string, type = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function findingsCsv(data: SurfaceData): string {
  const rows = [
    ["ID", "Finding", "Asset", "Severity", "Source", "Validation", "Status"],
    ...data.findings.map((f) => [
      f.id, f.title, assetById(data, f.assetId)?.host ?? "", f.severity, f.source, f.validation, f.status,
    ]),
  ];
  return rows.map((r) => r.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(",")).join("\n");
}

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Which findings and title a report covers, shared by the preview and the export. */
export function reportScope(data: SurfaceData, type: ReportType, target: string | null) {
  const resolved = target ?? (type === "asset" ? data.assets[0]?.id : type === "assessment" ? data.scans[0]?.id : null);
  const asset = type === "asset" ? assetById(data, resolved) : undefined;
  const scan = type === "assessment" ? data.scans.find((s) => s.id === resolved) : undefined;
  const findings = type === "asset" ? findingsFor(data, asset?.id) : data.findings;
  const title =
    type === "asset" ? "Asset intelligence report" : type === "assessment" ? "Assessment report" : "External exposure report";
  const heading =
    type === "asset" ? asset?.host ?? "Unknown asset"
    : type === "assessment" ? `${scan?.id} · ${scan?.domain}`
    : "Organisation-wide security posture";
  const description =
    type === "asset"
      ? "Detailed network services, technologies, HTTP endpoints, parameters, content discovery and vulnerability observations."
      : type === "assessment"
        ? "Selected assessment record, execution metadata and evidence summary."
        : "Consolidated external attack surface visibility, observed exposures and prioritised remediation activities.";
  return { asset, scan, findings, title, heading, description, assetCount: type === "asset" ? 1 : data.assets.length };
}

/** The report's date line. */
export function reportDate(): string {
  const d = new Date();
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

export function reportHtml(data: SurfaceData, type: ReportType, target: string | null): string {
  const r = reportScope(data, type, target);
  const sev = { Critical: 0, High: 0, Medium: 0, Low: 0 } as Record<string, number>;
  const status = { Open: 0, "In progress": 0, Resolved: 0, "Accepted risk": 0 } as Record<string, number>;
  for (const f of r.findings) {
    sev[f.severity] = (sev[f.severity] ?? 0) + 1;
    status[f.status] = (status[f.status] ?? 0) + 1;
  }
  const openCount = r.findings.filter(isOpen).length;
  const validatedCount = r.findings.filter((f) => f.validation === "Validated").length;
  const avgScore = r.findings.length > 0 ? Math.round(r.findings.reduce((s, f) => s + f.score, 0) / r.findings.length) : 0;
  const maxScore = r.findings.length > 0 ? Math.max(...r.findings.map((f) => f.score)) : 0;

  const sevColors: Record<string, string> = { Critical: "#dc2626", High: "#ea580c", Medium: "#ca8a04", Low: "#16a34a" };
  const sevBar = (label: string, count: number) => {
    const pct = r.findings.length > 0 ? Math.round((count / r.findings.length) * 100) : 0;
    return `<div style="display:flex;align-items:center;gap:10px;margin:4px 0"><span style="width:60px;font-size:12px">${label}</span><div style="flex:1;height:18px;background:#f2f6f3;border-radius:4px;overflow:hidden"><div style="width:${pct}%;height:100%;background:${sevColors[label] ?? "#607467"};border-radius:4px"></div></div><span style="width:40px;text-align:right;font-size:13px;font-weight:600">${count}</span></div>`;
  };

  const topFindings = [...r.findings].sort((a, b) => b.score - a.score).slice(0, 10);
  const topRows = topFindings
    .map((f, i) => `<tr><td style="text-align:center;font-weight:600">${i + 1}</td><td>${esc(f.title)}</td><td><span class="sev sev-${f.severity.toLowerCase()}">${f.severity}</span></td><td>${f.score}</td><td>${esc(assetById(data, f.assetId)?.host ?? "")}</td><td>${esc(f.status)}</td></tr>`)
    .join("");

  const allRows = r.findings
    .map((f) => `<tr><td>${esc(f.id)}</td><td>${esc(f.title)}</td><td><span class="sev sev-${f.severity.toLowerCase()}">${f.severity}</span></td><td>${esc(assetById(data, f.assetId)?.host ?? "")}</td><td>${esc(f.source)}</td><td>${esc(f.validation)}</td><td>${esc(f.status)}</td></tr>`)
    .join("");

  const assetDetail = r.asset
    ? `<h2>Asset reconnaissance</h2><pre>${esc(JSON.stringify(snapshot(data, r.asset), null, 2))}</pre>`
    : "";

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(r.title)} - Threatless Surface</title>
<style>
body{font:14px/1.7 Inter,system-ui,Arial,sans-serif;color:#1d2921;max-width:960px;margin:45px auto;padding:25px}
h1{font-size:28px;border-top:4px solid #12B24B;padding-top:20px;margin-top:32px}
h2{font-size:18px;margin-top:36px;padding-bottom:8px;border-bottom:2px solid #e5e9e6}
table{border-collapse:collapse;width:100%;margin-top:12px}
th,td{padding:10px 12px;border-bottom:1px solid #dde6df;text-align:left;font-size:13px}
th{background:#f2f6f3;font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.03em}
pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f2f6f3;padding:20px;font-size:11px;border-radius:6px}
.muted{color:#607467;font-size:13px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:16px;margin:20px 0}
.stat{background:#f7faf8;border:1px solid #e5e9e6;border-radius:8px;padding:16px;text-align:center}
.stat-value{font-size:28px;font-weight:700;color:#1d2921}
.stat-label{font-size:11px;color:#607467;text-transform:uppercase;letter-spacing:.04em;margin-top:4px}
.sev{display:inline-block;padding:2px 8px;border-radius:4px;font-size:11px;font-weight:600;color:#fff}
.sev-critical{background:#dc2626}.sev-high{background:#ea580c}.sev-medium{background:#ca8a04}.sev-low{background:#16a34a}
.risk-meter{display:flex;align-items:center;gap:12px;margin:8px 0}
.risk-bar{height:8px;border-radius:4px;flex:1;background:linear-gradient(to right,#16a34a,#ca8a04,#ea580c,#dc2626)}
.risk-dot{width:12px;height:12px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 2px #1d2921;position:absolute}
@media print{body{margin:12px}.stat{break-inside:avoid}h2{break-after:avoid}}
</style></head><body>
<strong>THREATLESS <span style="color:#12B24B">/ SURFACE</span></strong>
<h1>${esc(r.title)}</h1>
<div class="muted">${esc(data.organization)} &middot; ${reportDate()}</div>
<p>${esc(r.description)}</p>

<h2>Executive summary</h2>
<div class="stats">
  <div class="stat"><div class="stat-value">${r.findings.length}</div><div class="stat-label">Total findings</div></div>
  <div class="stat"><div class="stat-value" style="color:${maxScore >= 80 ? "#dc2626" : maxScore >= 60 ? "#ea580c" : "#16a34a"}">${maxScore}</div><div class="stat-label">Peak risk score</div></div>
  <div class="stat"><div class="stat-value">${openCount}</div><div class="stat-label">Open findings</div></div>
  <div class="stat"><div class="stat-value">${r.assetCount}</div><div class="stat-label">Assets in scope</div></div>
  <div class="stat"><div class="stat-value">${validatedCount}</div><div class="stat-label">Validated</div></div>
  <div class="stat"><div class="stat-value">${avgScore}</div><div class="stat-label">Average score</div></div>
</div>

<h2>Severity breakdown</h2>
${sevBar("Critical", sev.Critical)}${sevBar("High", sev.High)}${sevBar("Medium", sev.Medium)}${sevBar("Low", sev.Low)}

<h2>Remediation progress</h2>
<div class="stats">
  <div class="stat"><div class="stat-value">${status.Open ?? 0}</div><div class="stat-label">Open</div></div>
  <div class="stat"><div class="stat-value">${status["In progress"] ?? 0}</div><div class="stat-label">In progress</div></div>
  <div class="stat"><div class="stat-value">${status.Resolved ?? 0}</div><div class="stat-label">Resolved</div></div>
  <div class="stat"><div class="stat-value">${status["Accepted risk"] ?? 0}</div><div class="stat-label">Accepted risk</div></div>
</div>

${topFindings.length > 0 ? `<h2>Top ${topFindings.length} critical findings</h2>
<table><tr><th>#</th><th>Finding</th><th>Severity</th><th>Score</th><th>Asset</th><th>Status</th></tr>${topRows}</table>` : ""}

<h2>All findings (${r.findings.length})</h2>
<table><tr><th>ID</th><th>Finding</th><th>Severity</th><th>Asset</th><th>Source</th><th>Validation</th><th>Status</th></tr>${allRows}</table>
${assetDetail}
<p class="muted" style="margin-top:40px;padding-top:16px;border-top:1px solid #e5e9e6">Generated by Threatless Surface from Tango engine data. Findings reflect scanner confidence and are not proof of exploitability without additional validation.</p>
</body></html>`;
}
