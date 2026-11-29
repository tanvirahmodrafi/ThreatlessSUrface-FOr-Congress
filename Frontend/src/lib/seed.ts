// Phase labels and progress utilities for Tango Surface scan tracking.

import type { ScanDraft } from "./types";

export const AUTOPILOT_PHASES = [
  "Scope verification", "Subdomain enumeration", "DNS & HTTP probing", "Technology and service mapping",
  "Crawling and content discovery", "Initial exposure assessment", "Asset intelligence normalisation",
];
export const DISCOVERY_PHASES = [
  "Scope verification", "Subdomain enumeration", "DNS resolution", "HTTP reachability", "Discovery intelligence ready",
];
export const GUIDED_ASSESSMENT_PHASES = [
  "Approved scope handoff", "Network and technology mapping", "Crawling and endpoints",
  "Parameter analysis", "Initial findings", "Asset intelligence ready",
];
export const DEEP_LABELS = [
  "Prepare asset context", "Verify scope and authentication", "Analyse application behaviour",
  "Evaluate identified weakness patterns", "Correlate findings and evidence", "Finalise assessment",
];
export const DEEP_PHASES = [
  "Tango context retrieval", "Session and policy checks", "Authorised deep analysis",
  "Evidence correlation", "Results normalisation",
];

export function phaseSteps(i: number, phases: number, total: number): [number, number] {
  return [Math.floor((i * total) / phases), Math.floor(((i + 1) * total) / phases)];
}

export function phaseIndex(done: number, total: number, phases: number): number {
  if (total <= 0) return 0;
  let i = 0;
  while (i < phases - 1 && phaseSteps(i, phases, total)[1] <= done) i++;
  return i;
}

export function phasesFor(mode: "Autopilot" | "Guided", phase: ScanDraft["phase"]): string[] {
  if (mode === "Autopilot") return AUTOPILOT_PHASES;
  return phase === "discovery" ? DISCOVERY_PHASES : GUIDED_ASSESSMENT_PHASES;
}
