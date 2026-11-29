// Threatless Surface domain types, mapped from the Tango engine (see lib/live/).

export type Scope = "In scope" | "Out of scope" | "Review";
export type Priority = "Critical" | "High" | "Medium" | "Low";
export type Severity = "Critical" | "High" | "Medium" | "Low";
export type Engine = "Tango" | "Continuum";
export type Reachability = "HTTP reachable" | "No HTTP response";
export type EvidenceState =
  | "Validated"
  | "Observed"
  | "Detected"
  | "Evidence-supported"
  | "Hypothesised";
export type WorkflowState = "Open" | "In progress" | "Resolved" | "Accepted risk";
export const WORKFLOW_STATES: WorkflowState[] = ["Open", "In progress", "Resolved", "Accepted risk"];
export type ScanMode = "Autopilot" | "Guided" | "Deep scan";
export type ScanStatus = "Queued" | "Running" | "Completed" | "Awaiting scope review" | "Failed" | "Cancelled";
export type ProfileStatus = "Verified" | "Expired" | "Inconclusive" | "Failed";

export const AUTH_METHODS = [
  "Web login",
  "Session cookies",
  "Bearer token",
  "API key",
  "HTTP Basic",
  "Custom headers",
  "OAuth 2.0",
] as const;
export type AuthMethod = (typeof AUTH_METHODS)[number];

export interface DnsRecord {
  type: "A" | "CNAME";
  value: string;
  ttl: number;
}

export interface Endpoint {
  path: string;
  method: "GET" | "POST";
  status: number;
  type: string;
  source: "Crawl" | "HTTP probe";
}

export interface Parameter {
  name: string;
  location: "JSON body" | "Query" | "Path";
  endpoint: string;
  source: "JavaScript analysis" | "Crawling";
}

export interface ContentPath {
  path: string;
  status: number;
  type: "Directory" | "File";
  source: "Content discovery" | "Crawler";
}

export interface Asset {
  id: string;
  host: string;
  root: string;
  scope: Scope;
  priority: Priority;
  classify: string;
  reach: Reachability;
  ip: string;
  provider: string;
  technologies: string[];
  discovered: string;
  lastSeen: string;
  ports: number[];
  dns: DnsRecord[];
  endpoints: Endpoint[];
  params: Parameter[];
  content: ContentPath[];
  owner: string;
  deepDone: boolean;
  /** Engine workspace the asset was found in (live data only). */
  workspace?: string;
}

export interface Finding {
  id: string;
  assetId: string;
  title: string;
  severity: Severity;
  source: Engine;
  validation: EvidenceState;
  category: string;
  score: number;
  evidence: string;
  status: WorkflowState;
  firstSeen: string;
  owner: string;
  due: string;
  /** Raw engine detail, present on live findings. */
  detail?: FindingDetail;
}

export interface FindingDetail {
  engineId: number;
  workspace: string;
  assetValue: string;
  confidence: string;
  tags: string[];
  info: string;
  poc: string;
  request: string;
  response: string;
  rawJson?: string;
}

export interface Scan {
  id: string;
  domain: string;
  mode: ScanMode;
  engine: Engine;
  status: ScanStatus;
  started: string;
  assets: number;
  findings: number;
  /** Live scans: engine workspace and the run currently driving the scan. */
  workspace?: string;
  runUuid?: string;
}

export interface AuthProfile {
  id: string;
  name: string;
  method: AuthMethod;
  scope: string;
  role: string;
  endpoint: string;
  status: ProfileStatus;
  lastTest: string;
  autoUse: boolean;
}

/** Credential values typed into the profile form. Sent to the engine (which encrypts them) in live mode only. */
export type CredentialInput = Record<string, string>;

export interface SurfaceData {
  organization: string;
  domains: string[];
  assets: Asset[];
  findings: Finding[];
  scans: Scan[];
  profiles: AuthProfile[];
}

/** A Tango scan in flight. Guided scans pause between discovery and assessment. */
export interface ScanDraft {
  id: string;
  domain: string;
  mode: "Autopilot" | "Guided";
  phase: "discovery" | "review" | "assessment" | "complete";
  assets: Asset[];
  index: number;
  running: boolean;
  /** Live scans: the engine scan record and the run being tracked. */
  live?: LiveRun;
}

export interface DeepJob {
  assetId: string;
  index: number;
  running: boolean;
  live?: LiveRun;
}

export interface LiveRun {
  scanUuid: string;
  runUuid: string;
  workspace: string;
  /** 0-100, from the run's completed/total steps. */
  percent: number;
  /** The run's completed and total workflow steps, once the engine reports them. */
  done?: number;
  total?: number;
  status: "queued" | "running" | "paused" | "completed" | "failed" | "cancelled";
  error?: string;
}

export type ReportType = "organisation" | "asset" | "assessment";
