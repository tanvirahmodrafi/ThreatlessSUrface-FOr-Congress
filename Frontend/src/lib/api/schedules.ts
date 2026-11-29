import { http } from "./http";
import { API_PREFIX } from "@/lib/api/prefix";
import type { Schedule } from "@/lib/api-types/schedule";
export interface FetchSchedulesResult {
  data: Schedule[];
  pagination: {
    total: number;
    offset: number;
    limit: number;
  };
}

function mapSchedule(s: any): Schedule {
  return {
    id: String(s.id ?? ""),
    name: s.name ?? "",
    workflowName: s.workflow_name ?? "",
    workflowPath: s.workflow_path ?? undefined,
    triggerName: s.trigger_name ?? undefined,
    triggerType: s.trigger_type ?? undefined,
    schedule: s.schedule ?? undefined,
    eventTopic: s.event_topic ?? undefined,
    watchPath: s.watch_path ?? undefined,
    inputConfig: s.input_config && typeof s.input_config === "object" ? s.input_config : undefined,
    isEnabled: !!(s.is_enabled ?? s.enabled),
    lastRun: s.last_run ? new Date(s.last_run) : undefined,
    nextRun: s.next_run ? new Date(s.next_run) : undefined,
    runCount: typeof s.run_count === "number" ? s.run_count : undefined,
    createdAt: s.created_at ? new Date(s.created_at) : undefined,
    updatedAt: s.updated_at ? new Date(s.updated_at) : undefined,
  };
}

export async function fetchSchedules(params?: { offset?: number; limit?: number }): Promise<FetchSchedulesResult> {
  const res = await http.get(`${API_PREFIX}/schedules`, {
    params: { offset: params?.offset ?? 0, limit: params?.limit ?? 50 },
  });
  const data = Array.isArray(res.data?.data) ? res.data.data : [];
  const paginationRaw = res.data?.pagination ?? {};
  const total = Number(paginationRaw.total) || data.length;
  const offset = Number(paginationRaw.offset) || (params?.offset ?? 0);
  const limit = Number(paginationRaw.limit) || (params?.limit ?? 50);
  return {
    data: data.map(mapSchedule),
    pagination: { total, offset, limit },
  };
}

export async function createSchedule(input: {
  name: string;
  workflowName: string;
  workflowKind?: "flow" | "module";
  target: string;
  schedule: string;
  enabled?: boolean;
  params?: Record<string, any>;
  runner_type?: string;
}): Promise<Schedule> {
  const body = {
    name: input.name,
    workflow_name: input.workflowName,
    workflow_kind: input.workflowKind ?? "flow",
    target: input.target,
    schedule: input.schedule,
    enabled: input.enabled ?? true,
    params: input.params,
    runner_type: input.runner_type,
  };
  const res = await http.post(`${API_PREFIX}/schedules`, body);
  const s = res.data?.data ?? {};
  return {
    id: String(s.id ?? ""),
    name: s.name ?? input.name,
    workflowName: s.workflow_name ?? input.workflowName,
    triggerType: "cron",
    schedule: s.schedule ?? input.schedule,
    inputConfig: {
      ...(input.params ?? {}),
      target: input.target,
    },
    isEnabled: !!(s.is_enabled ?? s.enabled ?? input.enabled ?? true),
    runCount: 0,
  };
}

export async function getSchedule(id: string): Promise<Schedule | null> {
  try {
    const res = await http.get(`${API_PREFIX}/schedules/${encodeURIComponent(id)}`);
    const s = res.data?.data;
    if (!s) return null;
    return mapSchedule(s);
  } catch {
    return null;
  }
}

export async function updateSchedule(id: string, patch: Partial<{ name: string; schedule: string; enabled: boolean }>): Promise<boolean> {
  try {
    await http.put(`${API_PREFIX}/schedules/${encodeURIComponent(id)}`, patch);
    return true;
  } catch {
    return false;
  }
}

export async function deleteSchedule(id: string): Promise<boolean> {
  try {
    await http.delete(`${API_PREFIX}/schedules/${encodeURIComponent(id)}`);
    return true;
  } catch {
    return false;
  }
}

export async function enableSchedule(id: string): Promise<boolean> {
  try {
    await http.post(`${API_PREFIX}/schedules/${encodeURIComponent(id)}/enable`);
    return true;
  } catch {
    return false;
  }
}

export async function disableSchedule(id: string): Promise<boolean> {
  try {
    await http.post(`${API_PREFIX}/schedules/${encodeURIComponent(id)}/disable`);
    return true;
  } catch {
    return false;
  }
}

export async function triggerSchedule(id: string): Promise<boolean> {
  try {
    await http.post(`${API_PREFIX}/schedules/${encodeURIComponent(id)}/trigger`);
    return true;
  } catch {
    return false;
  }
}
