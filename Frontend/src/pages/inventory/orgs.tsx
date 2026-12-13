import * as React from "react";
import { useOrg } from "@/providers/org-provider";
import { createOrg, deleteOrg, updateOrg } from "@/lib/api/orgs";
import { fetchWorkspacesList } from "@/lib/api/assets";
import type { Org } from "@/lib/api-types/org";
import { AssignWorkspacesDialog } from "@/components/orgs/assign-workspaces-dialog";
import { Field } from "@/components/modals/frame";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { PageHeader, Pill } from "@/components/surface/primitives";
import { RecordTable, Stacked, type Column } from "@/components/surface/record-table";
import { useKept } from "@/hooks/use-kept";
import { usePage, usePageSize } from "@/hooks/use-load";
import { cn, errorText } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  PlusIcon,
  MoreHorizontalIcon,
  FolderPlusIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";
import { toast } from "sonner";

export default function OrgsPage() {
  const { orgs, activeOrg, isLoading, error, selectOrg, refresh } = useOrg();

  const [workspaceNames, setWorkspaceNames] = React.useState<string[]>([]);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [renameTarget, setRenameTarget] = React.useState<Org | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<Org | null>(null);
  const [assignTarget, setAssignTarget] = React.useState<Org | null>(null);

  const doomed = useKept(deleteTarget);

  const [newName, setNewName] = React.useState("");
  const [newDescription, setNewDescription] = React.useState("");
  const [renameValue, setRenameValue] = React.useState("");
  const [purge, setPurge] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  // Workspace names power the assignment dialog. Fetched unscoped so an org can
  // be given workspaces that currently belong to another one.
  const loadWorkspaces = React.useCallback(async () => {
    try {
      const result = await fetchWorkspacesList({ limit: 500, org: "" });
      setWorkspaceNames(result.items.map((w) => w.name).filter(Boolean));
    } catch {
      setWorkspaceNames([]);
    }
  }, []);

  React.useEffect(() => {
    void loadWorkspaces();
  }, [loadWorkspaces]);

  const handleCreate = async () => {
    const name = newName.trim();
    if (!name) return;
    setBusy(true);
    try {
      await createOrg({ name, description: newDescription.trim() || undefined });
      toast.success(`Created org ${name}`);
      setCreateOpen(false);
      setNewName("");
      setNewDescription("");
      await refresh();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRename = async () => {
    if (!renameTarget) return;
    const name = renameValue.trim();
    if (!name || name === renameTarget.name) {
      setRenameTarget(null);
      return;
    }
    setBusy(true);
    try {
      await updateOrg(renameTarget.uuid, { name });
      toast.success(`Renamed to ${name}`);
      setRenameTarget(null);
      await refresh();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await deleteOrg(deleteTarget.uuid, purge);
      toast.success(
        purge
          ? `Deleted ${deleteTarget.name} and its data`
          : `Deleted ${deleteTarget.name} — its data moved to the default org`
      );
      if (activeOrg?.uuid === deleteTarget.uuid) selectOrg(null);
      setDeleteTarget(null);
      await refresh();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAssigned = async () => {
    setAssignTarget(null);
    await refresh();
    await loadWorkspaces();
  };

  const [refreshing, setRefreshing] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const [pageSize, setPageSize] = usePageSize();
  const [page, setPage] = usePage(search);

  const reload = async () => {
    setRefreshing(true);
    await refresh();
    await loadWorkspaces();
    setRefreshing(false);
  };

  const query = search.trim().toLowerCase();
  const rows =
    isLoading && orgs.length === 0
      ? undefined
      : orgs.filter((o) => `${o.name} ${o.description ?? ""} ${o.tags.join(" ")}`.toLowerCase().includes(query));

  const count = (value: number | undefined) => (value ?? 0).toLocaleString("en-US");
  // One choice at a time: the radio marks what the whole dashboard is showing.
  const isViewing = (org: Org) => (activeOrg?.uuid ?? "") === org.uuid;
  const view = (org: Org) => {
    if (isViewing(org)) return;
    selectOrg(org.uuid ? { uuid: org.uuid, name: org.name } : null);
    toast.success(org.uuid ? `Now viewing ${org.name}` : "Now viewing all orgs");
  };
  const sum = (key: "total_workspaces" | "total_assets" | "total_vulns" | "total_runs") =>
    orgs.reduce((n, o) => n + (o.stats?.[key] ?? 0), 0);
  const everything = {
    uuid: "",
    name: "All orgs",
    description: "Everything together",
    tags: [],
    is_default: false,
    stats: {
      total_workspaces: sum("total_workspaces"),
      total_assets: sum("total_assets"),
      total_vulns: sum("total_vulns"),
      total_runs: sum("total_runs"),
    },
  } as unknown as Org;

  const number = "text-right tabular-nums";
  const columns: Column<Org>[] = [
    {
      header: "Name",
      className: "w-[36%]",
      cell: (org) => {
        const viewing = isViewing(org);
        return (
          <div className="flex h-[34px] items-center gap-3">
            <button
              type="button"
              role="radio"
              aria-checked={viewing}
              aria-label={`View ${org.name}`}
              onClick={() => view(org)}
              className={cn(
                "flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                viewing ? "border-primary" : "border-input hover:border-primary"
              )}
            >
              {viewing && <span className="size-2 rounded-full bg-primary" />}
            </button>
            <Stacked
              main={
                <span className="flex items-center gap-2">
                  <span className="truncate">{org.name}</span>
                  {org.is_default && (
                    <span title="Anything not assigned to an org lands here">
                      <Pill className="h-4">default</Pill>
                    </span>
                  )}
                </span>
              }
              sub={org.description}
            />
          </div>
        );
      },
    },
    {
      header: "Tags",
      className: "w-[19%]",
      cell: (org) =>
        org.tags.length ? (
          <span className="flex gap-1 overflow-hidden" title={org.tags.join(", ")}>
            {org.tags.map((t) => (
              <Pill key={t} className="border-transparent">
                {t}
              </Pill>
            ))}
          </span>
        ) : (
          <span className="text-quiet">-</span>
        ),
    },
    { header: "Workspaces", className: cn("w-[12%]", number), cell: (o) => count(o.stats?.total_workspaces) },
    { header: "Assets", className: cn("w-[8%]", number), cell: (o) => count(o.stats?.total_assets) },
    { header: "Vulns", className: cn("w-[8%]", number), cell: (o) => count(o.stats?.total_vulns) },
    { header: "Runs", className: cn("w-[10%]", number), cell: (o) => count(o.stats?.total_runs) },
    {
      header: "",
      className: "w-[7%] text-right",
      cell: (org) => org.uuid && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${org.name}`}>
              <MoreHorizontalIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onSelect={() => setAssignTarget(org)}>
              <FolderPlusIcon className="size-4" />
              Assign workspaces
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={org.is_default}
              onSelect={() => {
                setRenameTarget(org);
                setRenameValue(org.name);
              }}
            >
              <PencilIcon className="size-4" />
              Rename
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={org.is_default}
              className="text-destructive focus:text-destructive"
              onSelect={() => {
                setDeleteTarget(org);
                setPurge(false);
              }}
            >
              <Trash2Icon className="size-4" />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Orgs"
        description="Choose which org the dashboard shows. Assets, findings and scans follow your choice."
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <PlusIcon /> New org
          </Button>
        }
      />
      <RecordTable
        rows={rows}
        columns={columns}
        rowKey={(o) => o.uuid || "all"}
        pinned={query ? undefined : everything}
        onRowClick={view}
        rowClassName={(o) => (isViewing(o) ? "bg-primary/6 hover:bg-primary/8" : undefined)}
        noun={["org", "orgs"]}
        loading={isLoading}
        refreshing={refreshing}
        error={error ? "this server may predate the org API" : null}
        onRefresh={() => void reload()}
        search={{ value: search, onChange: setSearch, placeholder: "Search orgs" }}
        page={page}
        onPage={setPage}
        pageSize={pageSize}
        onPageSize={setPageSize}
      />

      {/* Create */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New org</DialogTitle>
            <DialogDescription>
              Groups workspaces together. You assign them next.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <Field label="Name" htmlFor="org-name">
              <Input
                id="org-name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="acme"
                autoFocus
              />
            </Field>
            <Field label="Description" htmlFor="org-description">
              <Input
                id="org-description"
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder="ACME Corp"
              />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCreateOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={() => void handleCreate()} disabled={busy || !newName.trim()}>
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Rename */}
      <Dialog open={!!renameTarget} onOpenChange={(o) => !o && setRenameTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename org</DialogTitle>
            <DialogDescription>
              Its workspaces stay assigned.
            </DialogDescription>
          </DialogHeader>
          <Field label="Name" htmlFor="org-rename">
            <Input
              id="org-rename"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              autoFocus
            />
          </Field>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRenameTarget(null)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={() => void handleRename()} disabled={busy || !renameValue.trim()}>
              Rename
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete */}
      <Dialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {doomed?.name}</DialogTitle>
            <DialogDescription>
              Its workspaces and scan data move to the default org.
            </DialogDescription>
          </DialogHeader>

          {/* Tick box and heading share one line; the detail lines up under the heading. */}
          <label
            className={cn(
              "grid cursor-pointer grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 rounded-lg border px-4 py-3 transition-colors",
              purge ? "border-destructive/50 bg-destructive/5" : "hover:bg-muted/50"
            )}
          >
            <Checkbox
              checked={purge}
              onCheckedChange={(v) => setPurge(v === true)}
              className="border-destructive/60 data-checked:border-destructive data-checked:bg-destructive data-checked:text-destructive-foreground dark:data-checked:bg-destructive"
            />
            <span className="text-sm font-medium text-destructive">Also delete its data</span>
            <span className="col-start-2 text-xs leading-relaxed text-muted-foreground">
              Permanently removes {doomed?.stats?.total_workspaces ?? 0} workspaces,{" "}
              {doomed?.stats?.total_assets ?? 0} assets,{" "}
              {doomed?.stats?.total_vulns ?? 0} vulnerabilities and{" "}
              {doomed?.stats?.total_runs ?? 0} runs. Cannot be undone.
            </span>
          </label>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => void handleDelete()} disabled={busy}>
              {purge ? "Delete org and data" : "Delete org"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {assignTarget && (
        <AssignWorkspacesDialog
          org={assignTarget}
          allWorkspaces={workspaceNames}
          onClose={() => setAssignTarget(null)}
          onAssigned={() => void handleAssigned()}
        />
      )}
    </>
  );
}
