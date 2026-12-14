// Edit the status and owner of one finding, or of every copy of the same one.

import { EditDialog, loadOwners } from "@/components/surface/edit-dialog"
import { useLoad } from "@/hooks/use-load"
import { bulkTriageVulnerabilities, triageVulnerability } from "@/lib/api/product"
import { WORKFLOW_STATES, type Finding } from "@/lib/types"

/** The server's limit for one request. */
const BATCH = 500

export function FindingEditor({ findings, onClose, onSaved }: { findings: Finding[] | null; onClose: () => void; onSaved: () => void }) {
  // Without the right to list users, the current owner is still there to choose.
  const owners = useLoad(loadOwners).data ?? []
  return (
    <EditDialog
      rows={findings}
      noun={["finding", "findings"]}
      describe={(rows) => (rows.length > 1 ? rows[0].title : `${rows[0].title}, on ${rows[0].assetId}`)}
      fields={{
        triage_status: { label: "Status", value: (f: Finding) => f.status, options: WORKFLOW_STATES },
        triage_owner: { label: "Owner", value: (f: Finding) => f.owner, options: ["Unassigned", ...owners] },
      }}
      onSave={async (rows, changes) => {
        // The server triages one workspace at a time, by the engine's id within it.
        const byWorkspace = new Map<string, string[]>()
        for (const f of rows) {
          if (!f.detail?.workspace || !f.detail.engineId) continue
          const ids = byWorkspace.get(f.detail.workspace) ?? []
          ids.push(String(f.detail.engineId))
          byWorkspace.set(f.detail.workspace, ids)
        }
        if (byWorkspace.size === 0) throw new Error("These findings have no workspace to save them in")
        for (const [workspace, ids] of byWorkspace) {
          if (ids.length === 1) await triageVulnerability(ids[0], workspace, changes)
          else for (let i = 0; i < ids.length; i += BATCH) await bulkTriageVulnerabilities(ids.slice(i, i + BATCH), workspace, changes)
        }
        onSaved()
      }}
      onClose={onClose}
    />
  )
}
