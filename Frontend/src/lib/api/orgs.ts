import { http } from "./http";
import { API_PREFIX } from "@/lib/api/prefix";
import type {
  Org,
  OrgStats,
  CreateOrgInput,
  UpdateOrgInput,
  OrgAssignResult,
} from "@/lib/api-types/org";

function mapStats(raw: any, fallbackUUID: string, fallbackName: string): OrgStats {
  return {
    org_uuid: String(raw?.org_uuid ?? fallbackUUID),
    org_name: String(raw?.org_name ?? fallbackName),
    total_workspaces: Number(raw?.total_workspaces ?? 0) || 0,
    total_assets: Number(raw?.total_assets ?? 0) || 0,
    total_vulns: Number(raw?.total_vulns ?? 0) || 0,
    total_detections: Number(raw?.total_detections ?? 0) || 0,
    total_runs: Number(raw?.total_runs ?? 0) || 0,
    workspaces: Array.isArray(raw?.workspaces) ? raw.workspaces.map(String) : [],
  };
}

function mapOrg(raw: any): Org {
  const uuid = String(raw?.uuid ?? "");
  const name = String(raw?.name ?? "");
  return {
    uuid,
    name,
    description: typeof raw?.description === "string" ? raw.description : undefined,
    tags: Array.isArray(raw?.tags) ? raw.tags.map(String) : [],
    is_default: Boolean(raw?.is_default),
    created_at: String(raw?.created_at ?? ""),
    updated_at: String(raw?.updated_at ?? ""),
    stats: raw?.stats ? mapStats(raw.stats, uuid, name) : undefined,
  };
}

/**
 * List every org with its workspace/asset/vulnerability counts.
 *
 * The counts come embedded in this response, so there is no reason to also call
 * fetchOrgStats when rendering a list.
 */
export async function fetchOrgs(): Promise<Org[]> {
  const res = await http.get(`${API_PREFIX}/orgs`);
  const payload = (res.data || {}) as any;
  const list = Array.isArray(payload.data) ? payload.data : [];
  return list.map(mapOrg);
}

/** Fetch one org by name or UUID. */
export async function fetchOrg(ref: string): Promise<Org> {
  const res = await http.get(`${API_PREFIX}/orgs/${encodeURIComponent(ref)}`);
  return mapOrg((res.data || {}).data);
}

/** Fetch aggregate counts for one org. */
export async function fetchOrgStats(ref: string): Promise<OrgStats> {
  const res = await http.get(`${API_PREFIX}/orgs/${encodeURIComponent(ref)}/stats`);
  const payload = (res.data || {}) as any;
  return mapStats(payload.data, ref, ref);
}

export async function createOrg(input: CreateOrgInput): Promise<Org> {
  const res = await http.post(`${API_PREFIX}/orgs`, input);
  return mapOrg((res.data || {}).data);
}

export interface UpdateOrgResult {
  org: Org;
  assigned?: OrgAssignResult;
}

/**
 * Update an org's metadata and optionally assign workspaces to it.
 *
 * Assigning cascades the org stamp to every asset, vulnerability and run in
 * those workspaces — this is how pre-existing data gets grouped without
 * re-scanning.
 */
export async function updateOrg(ref: string, input: UpdateOrgInput): Promise<UpdateOrgResult> {
  const res = await http.put(`${API_PREFIX}/orgs/${encodeURIComponent(ref)}`, input);
  const payload = (res.data || {}) as any;
  return { org: mapOrg(payload.data), assigned: payload.assigned };
}

/** Assign workspaces to an org. Thin wrapper over updateOrg. */
export async function assignWorkspaces(ref: string, workspaces: string[]): Promise<OrgAssignResult> {
  const result = await updateOrg(ref, { workspaces });
  return result.assigned ?? {};
}

/**
 * Delete an org.
 *
 * By default its data is reassigned to the default org — nothing is lost, only
 * the grouping. Pass purge to delete the workspaces, assets, vulnerabilities and
 * runs along with it.
 */
export async function deleteOrg(ref: string, purge = false): Promise<void> {
  await http.delete(`${API_PREFIX}/orgs/${encodeURIComponent(ref)}`, {
    params: purge ? { purge: true } : undefined,
  });
}
