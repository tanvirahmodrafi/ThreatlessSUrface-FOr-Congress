import { http } from "./http";
import { API_PREFIX } from "@/lib/api/prefix";
import type { DashboardStats } from "@/lib/api-types/asset";
import type { SystemStats } from "@/lib/api-types/stats";

/**
 * Fetch dashboard statistics
 */
export async function fetchDashboardStats(): Promise<DashboardStats> {
  const statsRes = await http.get(`${API_PREFIX}/stats`);
  const s = statsRes.data || {};
  const workflows = s?.workflows?.total ?? 0;
  const workspaces = s?.workspaces?.total ?? 0;
  const vulnerabilities = s?.vulnerabilities?.security_total ?? s?.vulnerabilities?.total ?? 0;
  const detections = s?.vulnerabilities?.info ?? 0;
  // Counted from the assets table. Never fall back to the workspaces'
  // total_subdomains counter: workflows add raw output-file line counts to it
  // on every run, so it reports thousands for a target with two subdomains.
  const subdomains = s?.assets?.subdomains ?? 0;
  const httpAssets = s?.assets?.http ?? 0;
  return {
    workflows,
    workspaces,
    subdomains,
    httpAssets,
    vulnerabilities,
    detections,
  };
}

export async function fetchSystemStats(): Promise<SystemStats> {
  const res = await http.get(`${API_PREFIX}/stats`);
  const data = res.data || {};
  return {
    workflows: {
      total: Number(data?.workflows?.total ?? 0),
      flows: Number(data?.workflows?.flows ?? 0),
      modules: Number(data?.workflows?.modules ?? 0),
    },
    runs: {
      total: Number(data?.runs?.total ?? 0),
      completed: Number(data?.runs?.completed ?? 0),
      running: Number(data?.runs?.running ?? 0),
      failed: Number(data?.runs?.failed ?? 0),
      pending: Number(data?.runs?.pending ?? 0),
    },
    workspaces: {
      total: Number(data?.workspaces?.total ?? 0),
    },
    assets: {
      total: Number(data?.assets?.total ?? 0),
      subdomains: Number(data?.assets?.subdomains ?? 0),
      http: Number(data?.assets?.http ?? 0),
    },
    vulnerabilities: {
      total: Number(data?.vulnerabilities?.total ?? 0),
      security_total: Number(data?.vulnerabilities?.security_total ?? 0),
      critical: Number(data?.vulnerabilities?.critical ?? 0),
      high: Number(data?.vulnerabilities?.high ?? 0),
      medium: Number(data?.vulnerabilities?.medium ?? 0),
      low: Number(data?.vulnerabilities?.low ?? 0),
      info: Number(data?.vulnerabilities?.info ?? 0),
    },
    schedules: {
      total: Number(data?.schedules?.total ?? 0),
      enabled: Number(data?.schedules?.enabled ?? 0),
    },
  };
}
