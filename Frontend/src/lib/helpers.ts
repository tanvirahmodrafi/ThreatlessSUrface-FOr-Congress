import type { Asset, AuthProfile, Finding, SurfaceData } from "./types";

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
    21: "FTP", 23: "Telnet", 53: "DNS", 3306: "MySQL", 3389: "RDP", 5432: "PostgreSQL", 6379: "Redis", 27017: "MongoDB",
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
