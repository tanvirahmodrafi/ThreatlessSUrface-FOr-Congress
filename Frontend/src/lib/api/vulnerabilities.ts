import { http } from "./http";
import { API_PREFIX } from "@/lib/api/prefix";
import type { PaginatedResponse } from "@/lib/api-types/api";
import type {
  Vulnerability,
  VulnerabilityConfidence,
  VulnerabilitySummary,
} from "@/lib/api-types/vulnerability";
import { hostOf } from "@/lib/live/map";
import type { Engine, EvidenceState, Finding, Severity, WorkflowState } from "@/lib/types";

const confidenceValues: VulnerabilityConfidence[] = [
  "Certain",
  "Firm",
  "Tentative",
  "Manual Review Required",
];

function normalizeConfidenceKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}

function fromConfidenceKey(key: string): VulnerabilityConfidence | undefined {
  switch (key) {
    case "certain":
      return "Certain";
    case "firm":
      return "Firm";
    case "tentative":
      return "Tentative";
    case "manual review required":
      return "Manual Review Required";
    default:
      return undefined;
  }
}

function toConfidence(value: unknown): VulnerabilityConfidence | undefined {
  if (typeof value !== "string") return undefined;
  if (confidenceValues.includes(value as VulnerabilityConfidence)) {
    return value as VulnerabilityConfidence;
  }
  return fromConfidenceKey(normalizeConfidenceKey(value));
}

function toConfidenceQueryParam(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = normalizeConfidenceKey(value);
  if (!normalized) return undefined;
  return normalized;
}

export interface VulnerabilityFilters {
  workspace?: string;
  severity?: string | string[];
  confidence?: string | string[];
  assetValue?: string;
}

export async function fetchVulnerabilities(params: {
  page?: number;
  pageSize?: number;
  filters?: VulnerabilityFilters;
}): Promise<PaginatedResponse<Vulnerability>> {
  const page = params.page ?? 1;
  const pageSize = params.pageSize ?? 20;
  const offset = (page - 1) * pageSize;
  const filters = params.filters ?? {};

  const normalizeToArray = (value: string | string[] | undefined): string[] => {
    if (typeof value === "string") {
      const v = value.trim();
      return v ? [v] : [];
    }
    if (Array.isArray(value)) {
      return value.map((v) => String(v).trim()).filter(Boolean);
    }
    return [];
  };

  const query: Record<string, any> = { offset, limit: pageSize };
  if (filters.workspace) query.workspace = filters.workspace;
  {
    const severities = normalizeToArray(filters.severity);
    if (severities.length) query.severity = severities.join(",");
  }
  {
    const confidences = normalizeToArray(filters.confidence)
      .map((c) => toConfidenceQueryParam(c))
      .filter((x): x is string => typeof x === "string" && x.length > 0);
    if (confidences.length) query.confidence = confidences.join(",");
  }
  if (filters.assetValue) query.asset_value = filters.assetValue;

  const res = await http.get(`${API_PREFIX}/vulnerabilities`, { params: query });
  const list = (res.data?.data || []) as Array<any>;

  const mapped: Vulnerability[] = list.map((v) => ({
    id: String(v.id),
    workspace: v.workspace ?? "",
    vulnInfo: v.vuln_info ?? "",
    vulnTitle: v.vuln_title ?? "",
    vulnDesc: v.vuln_desc ?? "",
    vulnPoc: v.vuln_poc ?? "",
    severity: v.severity ?? "info",
    confidence: toConfidence(v.confidence),
    assetType: v.asset_type ?? "",
    assetValue: v.asset_value ?? "",
    tags: v.tags ?? [],
    detailHttpRequest: v.detail_http_request,
    detailHttpResponse: v.detail_http_response,
    rawVulnJson: v.raw_vuln_json,
    triageStatus: v.triage_status ?? undefined,
    triageOwner: v.triage_owner ?? undefined,
    triageDueDate: v.triage_due_date ?? undefined,
    createdAt: v.created_at ? new Date(v.created_at) : new Date(),
    updatedAt: v.updated_at ? new Date(v.updated_at) : new Date(),
  }));

  const total = res.data?.pagination?.total ?? mapped.length;
  const respLimit = res.data?.pagination?.limit ?? pageSize;
  const respOffset = res.data?.pagination?.offset ?? offset;
  const currentPage = Math.floor(respOffset / respLimit) + 1;

  return {
    data: mapped,
    pagination: {
      page: currentPage,
      pageSize: respLimit,
      totalItems: total,
      totalPages: Math.ceil(total / respLimit),
    },
  };
}

export async function fetchVulnerabilitySummary(
  workspace?: string
): Promise<VulnerabilitySummary> {
  const query: Record<string, any> = {};
  if (workspace) query.workspace = workspace;

  const res = await http.get(`${API_PREFIX}/vulnerabilities/summary`, { params: query });
  const data = res.data?.data || {};

  return {
    bySeverity: {
      critical: data.by_severity?.critical ?? 0,
      high: data.by_severity?.high ?? 0,
      medium: data.by_severity?.medium ?? 0,
      low: data.by_severity?.low ?? 0,
      info: data.by_severity?.info ?? 0,
    },
    total: data.total ?? 0,
    securityTotal: data.security_total ?? data.total ?? 0,
    workspace: data.workspace,
  };
}

/**
 * One finding by its engine id. Pass the workspace too: with a database per
 * workspace, ids restart in each one, so an id alone can match another
 * workspace's finding.
 */
export async function fetchVulnerabilityById(id: string, workspace?: string): Promise<Vulnerability | null> {
  try {
    const res = await http.get(`${API_PREFIX}/vulnerabilities/${encodeURIComponent(id)}`, {
      params: workspace ? { workspace } : undefined,
    });
    const v = res.data?.data;
    if (!v) return null;

    return {
      id: String(v.id),
      workspace: v.workspace ?? "",
      vulnInfo: v.vuln_info ?? "",
      vulnTitle: v.vuln_title ?? "",
      vulnDesc: v.vuln_desc ?? "",
      vulnPoc: v.vuln_poc ?? "",
      severity: v.severity ?? "info",
      confidence: toConfidence(v.confidence),
      assetType: v.asset_type ?? "",
      assetValue: v.asset_value ?? "",
      tags: v.tags ?? [],
      detailHttpRequest: v.detail_http_request,
      detailHttpResponse: v.detail_http_response,
      rawVulnJson: v.raw_vuln_json,
      triageStatus: v.triage_status ?? undefined,
      triageOwner: v.triage_owner ?? undefined,
      triageDueDate: v.triage_due_date ?? undefined,
      createdAt: v.created_at ? new Date(v.created_at) : new Date(),
      updatedAt: v.updated_at ? new Date(v.updated_at) : new Date(),
    };
  } catch (err) {
    // Only a missing finding is "not found"; a rate limit or an outage must not look like one.
    if (err instanceof Error && err.message.startsWith("404:")) return null;
    throw err;
  }
}

export async function deleteVulnerability(id: string): Promise<boolean> {
  try {
    await http.delete(`${API_PREFIX}/vulnerabilities/${id}`);
    return true;
  } catch {
    return false;
  }
}

const SEVERITY_BASE: Record<string, number> = { Critical: 90, High: 72, Medium: 48, Low: 20 };
const VALIDATION_ADJ: Record<string, number> = {
  Validated: 8, Observed: 4, "Evidence-supported": 3, Detected: 0, Hypothesised: -8,
};
const SLA_DAYS: Record<string, number> = { Critical: 7, High: 14, Medium: 30, Low: 60 };

export function severityLabel(s: string): Severity {
  const v = s.toLowerCase();
  return v === "critical" ? "Critical" : v === "high" ? "High" : v === "medium" ? "Medium" : "Low";
}

export function validationOf(confidence: string | undefined): EvidenceState {
  if (!confidence) return "Detected";
  const v = confidence.toLowerCase();
  if (["certain", "confirmed", "verified", "high"].includes(v)) return "Validated";
  if (["firm", "medium"].includes(v)) return "Evidence-supported";
  if (["tentative", "low", "potential"].includes(v)) return "Hypothesised";
  return "Detected";
}

export function computeRiskScore(severity: string, validation: string): number {
  return Math.max(1, Math.min(99, (SEVERITY_BASE[severity] ?? 20) + (VALIDATION_ADJ[validation] ?? 0)));
}

function addDays(isoDay: string, days: number): string {
  const d = new Date(isoDay + "T00:00:00Z");
  if (Number.isNaN(d.getTime())) return "";
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function sourceOf(tags: string[] | undefined): Engine {
  return tags?.some((t) => t.toLowerCase().includes("continuum")) ? "Continuum" : "Tango";
}

export function vulnToFinding(v: Vulnerability): Finding {
  const severity = severityLabel(v.severity);
  const validation = validationOf(v.confidence);
  const host = hostOf(v.assetValue);
  const firstSeen = v.createdAt instanceof Date ? v.createdAt.toISOString().slice(0, 10) : "";

  return {
    // The same "V-<id>-<workspace>" id the store uses: engine ids are only
    // unique within a workspace, and triage needs the workspace to reach the server.
    id: v.workspace ? `V-${v.id}-${v.workspace}` : v.id,
    assetId: host || v.assetValue,
    title: v.vulnTitle || v.vulnInfo || "Untitled finding",
    severity,
    source: sourceOf(v.tags),
    validation,
    category: v.tags?.[0] || v.assetType || "Vulnerability",
    score: computeRiskScore(severity, validation),
    evidence: v.vulnDesc || v.vulnInfo || "No description recorded by the scanner.",
    status: (v.triageStatus as WorkflowState) || "Open",
    firstSeen,
    owner: v.triageOwner || "Unassigned",
    due: v.triageDueDate || addDays(firstSeen, SLA_DAYS[severity] ?? 60),
    detail: {
      engineId: Number(v.id) || 0,
      workspace: v.workspace,
      assetValue: v.assetValue,
      confidence: v.confidence ?? "",
      tags: v.tags ?? [],
      info: v.vulnInfo,
      poc: v.vulnPoc,
      request: v.detailHttpRequest ?? "",
      response: v.detailHttpResponse ?? "",
      rawJson: v.rawVulnJson,
    },
  };
}
