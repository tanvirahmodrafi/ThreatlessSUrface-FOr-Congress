export interface SystemStats {
  workflows: {
    total: number;
    flows: number;
    modules: number;
  };
  runs: {
    total: number;
    completed: number;
    running: number;
    failed: number;
    pending: number;
  };
  workspaces: {
    total: number;
  };
  assets: {
    total: number;
    subdomains: number;
    http: number;
  };
  vulnerabilities: {
    total: number;
    security_total: number;
    critical: number;
    high: number;
    medium: number;
    low: number;
    info: number;
  };
  schedules: {
    total: number;
    enabled: number;
  };
}
