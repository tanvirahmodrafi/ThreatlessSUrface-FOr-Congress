import { http } from "./http";
import { API_PREFIX } from "@/lib/api/prefix";
import type { Workflow } from "@/lib/api-types/workflow";
import * as yaml from "js-yaml";

function normalizeTags(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .filter((t): t is string => typeof t === "string")
      .map((t) => t.trim())
      .filter(Boolean);
  }

  if (typeof raw === "string") {
    return raw
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
  }

  return [];
}

function getHttpErrorCode(e: unknown): number {
  const msg = e instanceof Error ? e.message : "";
  const code = parseInt((msg.split(":")[0] || "0") as string, 10);
  return Number.isFinite(code) ? code : 0;
}


function toWorkflowFromYaml(id: string, content: string): Workflow {
  let doc: any = {};
  try {
    doc = yaml.load(content) || {};
  } catch {
    doc = {};
  }
  const steps = Array.isArray(doc?.steps) ? doc.steps : [];
  const modules = Array.isArray(doc?.modules) ? doc.modules : [];
  const kind: "module" | "flow" = doc?.kind === "flow" ? "flow" : "module";
  const name = typeof doc?.name === "string" ? (doc.name as string) : id;
  const description = typeof doc?.description === "string" ? (doc.description as string) : "";
  const tags = normalizeTags(doc?.tags);
  const params = Array.isArray(doc?.params) ? doc.params : [];
  return {
    name,
    kind,
    description,
    tags,
    file_path: "",
    params,
    required_params: params.filter((p: any) => p?.required).map((p: any) => p?.name ?? ""),
    step_count: steps.length,
    module_count: modules.length,
    checksum: "",
    indexed_at: new Date().toISOString(),
  };
}

/**
 * Fetch all workflows
 */
export async function fetchWorkflows(): Promise<Workflow[]> {
  const res = await http.get(`${API_PREFIX}/workflows`);
  const data = (res.data?.data || []) as Array<any>;
  return data.map((w) => ({
    name: w.name ?? "",
    kind: w.kind === "flow" ? "flow" : "module",
    description: w.description ?? "",
    tags: Array.isArray(w.tags) ? w.tags : [],
    file_path: w.file_path ?? "",
    params: Array.isArray(w.params) ? w.params : [],
    required_params: Array.isArray(w.required_params) ? w.required_params : [],
    step_count: w.step_count ?? 0,
    module_count: w.module_count ?? 0,
    checksum: w.checksum ?? "",
    indexed_at: w.indexed_at ?? "",
  }));
}

export interface FetchWorkflowsParams {
  source?: "db" | "filesystem";
  tags?: string[];
  kind?: "module" | "flow";
  search?: string;
  offset?: number;
  limit?: number;
}

export interface WorkflowListResult {
  items: Workflow[];
  pagination: {
    total: number;
    offset: number;
    limit: number;
  };
}

export async function fetchWorkflowsList(params: FetchWorkflowsParams = {}): Promise<WorkflowListResult> {
  const query: Record<string, string | number | boolean> = {};
  if (params.source) query.source = params.source;
  if (params.tags && params.tags.length > 0) query.tags = params.tags.join(",");
  if (params.kind) query.kind = params.kind;
  if (params.search) query.search = params.search;
  if (typeof params.offset === "number") query.offset = params.offset;
  if (typeof params.limit === "number") query.limit = params.limit;
  try {
    const res = await http.get(`${API_PREFIX}/workflows`, { params: query });
    const data = (res.data?.data || []) as Array<any>;
    const pagination = res.data?.pagination || { total: data.length, offset: 0, limit: data.length };
    const items: Workflow[] = data.map((w) => ({
      name: w.name ?? "",
      kind: w.kind === "flow" ? "flow" : "module",
      description: w.description ?? "",
      tags: Array.isArray(w.tags) ? w.tags.map((t: any) => String(t)) : [],
      file_path: w.file_path ?? "",
      params: Array.isArray(w.params) ? w.params : [],
      required_params: Array.isArray(w.required_params) ? w.required_params : [],
      step_count: w.step_count ?? 0,
      module_count: w.module_count ?? 0,
      checksum: w.checksum ?? "",
      indexed_at: w.indexed_at ?? "",
    }));
    return {
      items,
      pagination: {
        total: Number(pagination.total) || items.length,
        offset: Number(pagination.offset) || 0,
        limit: Number(pagination.limit) || items.length,
      },
    };
  } catch (e) {
    throw e;
  }
}

/**
 * Fetch a single workflow by ID
 */
export async function fetchWorkflow(id: string): Promise<Workflow | null> {
  try {
    const res = await http.get(`${API_PREFIX}/workflows/${encodeURIComponent(id)}`, {
      params: { json: true },
    });
    const w = res.data;
    if (typeof w === "string") {
      return toWorkflowFromYaml(id, w);
    }
    return {
      name: w.name ?? "",
      kind: w.kind === "flow" ? "flow" : "module",
      description: w.description ?? "",
      tags: Array.isArray(w.tags) ? w.tags : [],
      file_path: w.file_path ?? "",
      params: Array.isArray(w.params) ? w.params : [],
      required_params: Array.isArray(w.required_params) ? w.required_params : [],
      step_count: Array.isArray(w.steps) ? w.steps.length : w.step_count ?? 0,
      module_count: w.module_count ?? 0,
      checksum: w.checksum ?? "",
      indexed_at: w.indexed_at ?? "",
    };
  } catch (e: any) {
    const code = getHttpErrorCode(e);
    if (code === 404) throw new Error("WORKFLOW_NOT_FOUND");
    if (code === 401) throw new Error("UNAUTHORIZED");
    throw new Error("REQUEST_FAILED");
  }
}

/**
 * Fetch workflow YAML content
 */
export async function fetchWorkflowYaml(id: string): Promise<string | null> {
  try {
    const res = await http.get(`${API_PREFIX}/workflows/${encodeURIComponent(id)}`, {
      responseType: "text",
    });
    return typeof res.data === "string" ? res.data : (res.data?.yaml ?? null);
  } catch (e: any) {
    const code = getHttpErrorCode(e);
    if (code === 404) throw new Error("WORKFLOW_NOT_FOUND");
    if (code === 401) throw new Error("UNAUTHORIZED");
    throw new Error("REQUEST_FAILED");
  }
}

export async function fetchWorkflowTags(): Promise<string[]> {
  try {
    const res = await http.get(`${API_PREFIX}/workflows/tags`);
    const tags = res.data?.tags || [];
    return Array.isArray(tags) ? tags.map((t: any) => String(t)) : [];
  } catch (e) {
    throw e;
  }
}

export async function refreshWorkflowIndex(force = false): Promise<{
  message: string;
  added: number;
  updated: number;
  removed: number;
  errors: unknown[];
}> {
  const res = await http.post(`${API_PREFIX}/workflows/refresh`, undefined, {
    params: force ? { force: true } : {},
  });
  return {
    message: res.data?.message || "",
    added: Number(res.data?.added || 0),
    updated: Number(res.data?.updated || 0),
    removed: Number(res.data?.removed || 0),
    errors: Array.isArray(res.data?.errors) ? res.data.errors : [],
  };
}

/**
 * Save workflow YAML content
 */
export async function saveWorkflowYaml(
  id: string,
  yamlText: string
): Promise<boolean> {
  if (!id || !yamlText.trim()) return false;

  try {
    if (typeof window === "undefined") return false;
    let name = id;
    let kind = "module";
    try {
      const doc: any = yaml.load(yamlText) || {};
      if (typeof doc?.name === "string" && doc.name.trim()) name = doc.name.trim();
      if (doc?.kind === "flow") kind = "flow";
    } catch {
    }

    const form = new FormData();
    const fileName = `${name || id}.yaml`;
    const blob = new Blob([yamlText], { type: "text/yaml" });
    form.append("file", blob, fileName);

    await http.post(`${API_PREFIX}/workflow-upload`, form, {
      headers: { "Content-Type": "multipart/form-data" },
      params: { kind },
    });
    return true;
  } catch {
    return false;
  }
}
