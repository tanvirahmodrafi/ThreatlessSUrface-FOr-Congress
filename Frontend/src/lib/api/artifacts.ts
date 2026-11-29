import { http, getHttpBaseURL } from "./http";
import { API_PREFIX } from "@/lib/api/prefix";
import type { PaginatedResponse } from "@/lib/api-types/api";
import type { Artifact } from "@/lib/api-types/artifact";

export interface ArtifactFilters {
  workspace?: string;
  artifactType?: string;
}

function mapArtifact(a: any): Artifact {
  return {
    id: String(a?.id ?? ""),
    runId: String(a?.run_id ?? a?.runId ?? ""),
    workspace: String(a?.workspace ?? ""),
    name: String(a?.name ?? ""),
    artifactPath: String(a?.artifact_path ?? a?.artifactPath ?? ""),
    artifactType: String(a?.artifact_type ?? a?.artifactType ?? ""),
    contentType: String(a?.content_type ?? a?.contentType ?? ""),
    sizeBytes: Number(a?.size_bytes ?? a?.sizeBytes ?? 0) || 0,
    lineCount: Number(a?.line_count ?? a?.lineCount ?? 0) || 0,
    description: String(a?.description ?? ""),
    createdAt: a?.created_at ? new Date(a.created_at) : new Date(),
  };
}

export async function fetchArtifacts(params: {
  page?: number;
  pageSize?: number;
  verifyExist?: boolean;
  filters?: ArtifactFilters;
} = {}): Promise<PaginatedResponse<Artifact>> {
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.max(1, params.pageSize ?? 20);
  const filters = params.filters ?? {};
  const verifyExist = !!params.verifyExist;

  const offset = (page - 1) * pageSize;
  const query: Record<string, any> = { offset, limit: pageSize };
  if (filters.workspace) query.workspace = filters.workspace;
  if (filters.artifactType) query.artifact_type = filters.artifactType;
  if (verifyExist) query.verify_exist = true;

  const res = await http.get(`${API_PREFIX}/artifacts`, { params: query });
  const list = (res.data?.data || []) as Array<any>;
  const mapped = list.map(mapArtifact);
  const total = Number(res.data?.pagination?.total ?? mapped.length);

  return {
    data: mapped,
    pagination: {
      page,
      pageSize,
      totalItems: Number.isFinite(total) ? total : mapped.length,
      totalPages: Math.max(1, Math.ceil((Number.isFinite(total) ? total : mapped.length) / pageSize)),
    },
  };
}

export const WORKSPACE_PREFIX_KEY_STORAGE = "tango_workspace_prefix_key";

// The workspace_prefix_key gates the backend's unauthenticated static workspace
// serving route (GET /ws/{workspace_prefix_key}/*). It is a secret configured on
// the server, so the dashboard reads it from local config (or a build-time env var).
export function getWorkspacePrefixKey(): string {
  if (typeof window !== "undefined") {
    const saved = localStorage.getItem(WORKSPACE_PREFIX_KEY_STORAGE);
    if (saved && saved.trim()) return saved.trim();
  }
  const env = import.meta.env.VITE_WORKSPACE_PREFIX_KEY;
  return env ? env.trim() : "";
}

// Build the raw, unauthenticated static URL for an artifact served by the backend
// at /ws/{workspace_prefix_key}/{workspace}/{relative_path}. Returns null when the
// prefix key has not been configured. The browser can open this URL directly in a
// new tab — the server renders HTML natively and lists folders (directory browsing).
export function buildWorkspaceArtifactUrl(params: {
  workspace: string;
  artifactPath: string;
}): string | null {
  const workspace = (params.workspace ?? "").trim();
  const artifactPath = (params.artifactPath ?? "").trim();
  if (!workspace || !artifactPath) return null;

  const prefixKey = getWorkspacePrefixKey();
  if (!prefixKey) return null;

  const base = getHttpBaseURL().replace(/\/+$/, "");
  const rel = toRelativeArtifactPath(artifactPath, workspace);
  const segments = [workspace, ...rel.split("/")]
    .filter(Boolean)
    .map((s) => encodeURIComponent(s))
    .join("/");

  return `${base}/ws/${encodeURIComponent(prefixKey)}/${segments}`;
}

function toRelativeArtifactPath(fullPath: string, workspace: string): string {
  const ws = (workspace ?? "").trim();
  if (!ws) return String(fullPath ?? "").trim().replace(/^\/+/, "");

  const normalized = String(fullPath ?? "").trim().replace(/\\/g, "/");
  const marker = `/${ws}/`;
  const idx = normalized.indexOf(marker);
  if (idx >= 0) {
    return normalized.slice(idx + marker.length).replace(/^\/+/, "");
  }

  const alt = `${ws}/`;
  const idx2 = normalized.indexOf(alt);
  if (idx2 >= 0) {
    return normalized.slice(idx2 + alt.length).replace(/^\/+/, "");
  }

  return normalized.replace(/^\/+/, "");
}

export async function fetchArtifactContent(params: {
  workspace: string;
  artifactPath: string;
}): Promise<string> {
  const workspace = (params.workspace ?? "").trim();
  const artifactPath = (params.artifactPath ?? "").trim();

  if (!workspace) {
    throw new Error("0:workspace is required");
  }
  if (!artifactPath) {
    throw new Error("0:artifact_path is required");
  }

  const rel = toRelativeArtifactPath(artifactPath, workspace);
  const url = `${API_PREFIX}/artifacts/${encodeURIComponent(workspace)}`;
  const res = await http.get(url, {
    params: { artifact_path: rel },
    responseType: "text",
    transformResponse: (x) => x,
    headers: { Accept: "text/plain, text/markdown, */*" },
  });

  return typeof res.data === "string" ? res.data : String(res.data ?? "");
}
