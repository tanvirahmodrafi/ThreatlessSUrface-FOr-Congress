import { http } from "@/lib/api/http"
import { API_PREFIX } from "@/lib/api/prefix"

/** A scan profile as returned by GET /tango/api/profiles. Mirrors
 *  internal/profiles.ProfileInfo — the same source the CLI and POST /runs load,
 *  so the picker can never drift from what a scan actually runs. */
export interface ScanProfile {
  name: string
  description: string
  default: boolean
  threads: string
  flow_concurrency: string
  concurrency: string
  full_capabilities: boolean
  reduced_scope: boolean
  delta_mode: boolean
  evasive_mode: boolean
}

/** Lists the engine's scan profiles for the profile picker. */
export async function listScanProfiles(): Promise<ScanProfile[]> {
  const res = await http.get(`${API_PREFIX}/profiles`)
  return (res.data?.data ?? []) as ScanProfile[]
}
