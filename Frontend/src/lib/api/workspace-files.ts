import { http } from "./http";
import { API_PREFIX } from "@/lib/api/prefix";
/** A file or folder from a workspace's stored output (the CLI's result folder). */
export interface WorkspaceFileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  /** Files below a folder. */
  files: number;
  kind: string;
  modified: Date | null;
}

export interface WorkspaceScreenshot {
  path: string;
  url: string;
  host: string;
  title: string;
  statusCode: number;
  size: number;
  modified: Date | null;
}

export interface WorkspaceFilesSummary {
  files: number;
  bytes: number;
  screenshots: number;
  byCategory: Record<string, number>;
  byKind: Record<string, number>;
  lastUpdated: Date | null;
}

const base = (workspace: string) => `${API_PREFIX}/workspaces/${encodeURIComponent(workspace)}`;
const toDate = (v: unknown) => (v ? new Date(String(v)) : null);

export async function listWorkspaceFiles(workspace: string, path = ""): Promise<WorkspaceFileEntry[]> {
  const res = await http.get(`${base(workspace)}/files`, { params: path ? { path } : {} });
  const list = (res.data?.data ?? []) as Array<Record<string, unknown>>;
  return list.map((e) => ({
    name: String(e.name ?? ""),
    path: String(e.path ?? ""),
    isDir: e.is_dir === true,
    size: Number(e.size ?? 0) || 0,
    files: Number(e.files ?? 0) || 0,
    kind: String(e.kind ?? ""),
    modified: toDate(e.modified),
  }));
}

export async function getWorkspaceFilesSummary(workspace: string): Promise<WorkspaceFilesSummary> {
  const res = await http.get(`${base(workspace)}/files/summary`);
  const d = res.data?.data ?? {};
  return {
    files: Number(d.files ?? 0) || 0,
    bytes: Number(d.bytes ?? 0) || 0,
    screenshots: Number(d.screenshots ?? 0) || 0,
    byCategory: (d.by_category ?? {}) as Record<string, number>,
    byKind: (d.by_kind ?? {}) as Record<string, number>,
    lastUpdated: toDate(d.last_updated),
  };
}

/** Copies new or changed files from the server's workspace folder into the database. */
export async function syncWorkspaceFiles(workspace: string): Promise<{ stored: number; unchanged: number }> {
  const res = await http.post(`${base(workspace)}/files/sync`);
  return { stored: Number(res.data?.data?.stored ?? 0), unchanged: Number(res.data?.data?.unchanged ?? 0) };
}

export async function listWorkspaceScreenshots(
  workspace: string,
  params: { offset?: number; limit?: number; search?: string; host?: string } = {}
): Promise<{ data: WorkspaceScreenshot[]; total: number }> {
  const res = await http.get(`${base(workspace)}/screenshots`, {
    params: {
      offset: params.offset ?? 0,
      limit: params.limit ?? 60,
      ...(params.search ? { search: params.search } : {}),
      ...(params.host ? { host: params.host } : {}),
    },
  });
  const list = (res.data?.data ?? []) as Array<Record<string, unknown>>;
  return {
    data: list.map((s) => ({
      path: String(s.path ?? ""),
      url: String(s.url ?? ""),
      host: String(s.host ?? ""),
      title: String(s.title ?? ""),
      statusCode: Number(s.status_code ?? 0) || 0,
      size: Number(s.size ?? 0) || 0,
      modified: toDate(s.modified),
    })),
    total: Number(res.data?.pagination?.total ?? list.length) || 0,
  };
}

/** One stored file as a Blob, fetched through the authenticated API. */
export async function fetchWorkspaceFileBlob(workspace: string, path: string): Promise<Blob> {
  const res = await http.get(`${base(workspace)}/files/content`, {
    params: { path },
    responseType: "blob",
  });
  return res.data as Blob;
}

export async function fetchWorkspaceFileText(workspace: string, path: string): Promise<string> {
  const blob = await fetchWorkspaceFileBlob(workspace, path);
  return blob.text();
}

export async function downloadWorkspaceFile(workspace: string, path: string): Promise<void> {
  const blob = await fetchWorkspaceFileBlob(workspace, path);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = path.split("/").pop() || "file";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
