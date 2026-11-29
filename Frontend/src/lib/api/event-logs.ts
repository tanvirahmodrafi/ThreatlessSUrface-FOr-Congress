import { http } from "./http";
import { API_PREFIX } from "@/lib/api/prefix";
import type { PaginatedResponse } from "@/lib/api-types/api";
import type { EventLogItem } from "@/lib/api-types/event-log";

export interface EventLogFilters {
  topic?: string;
  name?: string;
  source?: string;
  workspace?: string;
  runId?: string;
  workflowName?: string;
  processed?: boolean;
}

export async function fetchEventLogs(params: {
  page?: number;
  pageSize?: number;
  filters?: EventLogFilters;
}): Promise<PaginatedResponse<EventLogItem>> {
  const page = params.page ?? 1;
  const pageSize = params.pageSize ?? 20;
  const offset = (page - 1) * pageSize;
  const filters = params.filters ?? {};

  const query: Record<string, any> = { offset, limit: pageSize };
  if (filters.topic) query.topic = filters.topic;
  if (filters.name) query.name = filters.name;
  if (filters.source) query.source = filters.source;
  if (filters.workspace) query.workspace = filters.workspace;
  if (filters.runId) query.run_id = filters.runId;
  if (filters.workflowName) query.workflow_name = filters.workflowName;
  if (typeof filters.processed === "boolean") query.processed = String(filters.processed);

  const res = await http.get(`${API_PREFIX}/event-logs`, { params: query });
  const list = (res.data?.data || []) as Array<any>;
  const mapped: EventLogItem[] = list.map((e) => ({
    id: String(e.id ?? e.event_id ?? `${e.topic}-${e.created_at}`),
    topic: e.topic ?? "",
    eventId: e.event_id ?? "",
    name: e.name ?? "",
    source: e.source ?? "",
    dataType: e.data_type,
    data: e.data,
    workspace: e.workspace,
    runId: e.run_id,
    workflowName: e.workflow_name,
    processed: !!e.processed,
    createdAt: e.created_at ? new Date(e.created_at) : new Date(),
    processedAt: e.processed_at ? new Date(e.processed_at) : undefined,
    error: e.error,
  }));
  const total = res.data?.pagination?.total ?? mapped.length;
  const respLimit = res.data?.pagination?.limit ?? pageSize;
  const respOffset = res.data?.pagination?.offset ?? offset;
  const currentPage = Math.floor(respOffset / respLimit) + 1;
  const pageSz = respLimit;
  return {
    data: mapped,
    pagination: {
      page: currentPage,
      pageSize: pageSz,
      totalItems: total,
      totalPages: Math.ceil(total / pageSz),
    },
  };
}

export async function clearEventLogTables(): Promise<void> {
  await http.post(`${API_PREFIX}/database/tables/runs/clear`, { force: true });
  await http.post(`${API_PREFIX}/database/tables/step_results/clear`, { force: true });
  await http.post(`${API_PREFIX}/database/tables/event_logs/clear`, { force: true });
}
