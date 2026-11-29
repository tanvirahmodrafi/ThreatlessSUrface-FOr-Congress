import { http } from "./http";
import { API_PREFIX } from "@/lib/api/prefix";
import type {
  UtilityFunction,
  UtilityFunctionsResponse,
  EvalFunctionRequest,
  EvalFunctionResponse,
} from "@/lib/api-types/functions";

function normalizeTag(input: string): string {
  return input.trim().toLowerCase().replace(/\s+/g, "_");
}

export async function listUtilityFunctions(): Promise<UtilityFunctionsResponse> {
  const res = await http.get(`${API_PREFIX}/functions/list`);
  const data = res.data as unknown;
  const functionsNode = (data as any)?.functions as unknown;
  if (Array.isArray(functionsNode)) {
    const funcs = functionsNode as UtilityFunction[];
    const total = Number.isFinite((data as any)?.total) ? Number((data as any)?.total) : funcs.length;
    return { functions: funcs, total };
  }
  if (functionsNode && typeof functionsNode === "object") {
    const byCategory = functionsNode as Record<string, UtilityFunction[]>;
    const funcs = Object.entries(byCategory).flatMap(([category, fns]) =>
      (fns ?? []).map((fn) => {
        const existingTags = Array.isArray((fn as any)?.tags) ? ((fn as any).tags as string[]) : undefined;
        const tags = existingTags && existingTags.length > 0 ? existingTags : [normalizeTag(category)];
        return { ...fn, tags };
      })
    );
    return { functions: funcs, total: funcs.length };
  }
  return { functions: [], total: 0 };
}

export async function evalUtilityFunction(
  input: EvalFunctionRequest
): Promise<EvalFunctionResponse> {
  const res = await http.post(`${API_PREFIX}/functions/eval`, input);
  const data = res.data as EvalFunctionResponse;
  return {
    result: (data as any)?.result,
    rendered_script: (data as any)?.rendered_script || input.script,
  };
}
