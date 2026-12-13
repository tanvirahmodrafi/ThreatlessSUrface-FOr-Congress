// Edit the scope, priority and owner of one host, or of several at once.

import { EditDialog, loadOwners } from "@/components/surface/edit-dialog"
import { SeverityLabel } from "@/components/surface/primitives"
import { useLoad } from "@/hooks/use-load"
import { SEVERITIES } from "@/lib/report-hosts"
import { useSurface } from "@/lib/store"
import type { Asset, Priority } from "@/lib/types"

const SCOPES: Asset["scope"][] = ["In scope", "Review", "Out of scope"]

export function HostEditor({ hosts, onClose }: { hosts: Asset[] | null; onClose: () => void }) {
  const { updateAsset } = useSurface()
  const owners = useLoad(loadOwners).data ?? []
  return (
    <EditDialog
      rows={hosts}
      noun={["host", "hosts"]}
      describe={(rows) => (rows.length > 1 ? `${rows[0].host} and ${rows.length - 1} more` : rows[0].host)}
      fields={{
        scope: { label: "Scope", value: (a: Asset) => a.scope, options: SCOPES },
        priority: { label: "Priority", value: (a: Asset) => a.priority, options: SEVERITIES, show: (value) => <SeverityLabel value={value as Priority} /> },
        owner: { label: "Owner", value: (a: Asset) => a.owner, options: ["Unassigned", ...owners] },
      }}
      onSave={(rows, changes) => {
        for (const a of rows) updateAsset(a.id, changes as Partial<Asset>)
      }}
      onClose={onClose}
    />
  )
}
