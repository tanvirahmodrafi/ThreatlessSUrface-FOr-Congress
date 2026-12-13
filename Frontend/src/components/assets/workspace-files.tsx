import * as React from "react";
import { ChevronRightIcon, DownloadIcon, EyeIcon, FileIcon, FolderIcon, FolderOpenIcon, HomeIcon } from "lucide-react";
import { toast } from "sonner";
import { HintButton } from "@/components/surface/hint-button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/error-state";
import { LoadingLine } from "@/components/shared/page-load";
import { useKept } from "@/hooks/use-kept";
import { WorkspaceImage } from "@/components/assets/workspace-image";
import {
  downloadWorkspaceFile,
  fetchWorkspaceFileText,
  listWorkspaceFiles,
  type WorkspaceFileEntry,
} from "@/lib/api/workspace-files";
import { formatBytes, formatDateTime } from "@/lib/utils";

const IMAGE_EXT = /\.(png|jpe?g|webp|gif)$/i;
const TEXT_EXT = /\.(txt|json|jsonl|md|csv|tsv|log|ya?ml|xml|html?|js|conf|ini|out|lst)$/i;
const MAX_PREVIEW_BYTES = 2 * 1024 * 1024;
const MAX_PREVIEW_LINES = 5000;

function canPreview(e: WorkspaceFileEntry) {
  return IMAGE_EXT.test(e.name) || (e.size <= MAX_PREVIEW_BYTES && (TEXT_EXT.test(e.name) || !e.name.includes(".")));
}

/** Browses the scan output folder for a workspace, the same tree the CLI writes. `tiles` drops the table for tiles. */
export function WorkspaceFiles({ workspace, initialPath = "", tiles }: { workspace: string; initialPath?: string; tiles?: boolean }) {
  const [path, setPath] = React.useState(initialPath);
  React.useEffect(() => setPath(initialPath), [initialPath]);
  const [entries, setEntries] = React.useState<WorkspaceFileEntry[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<WorkspaceFileEntry | null>(null);
  const shown = useKept(preview);
  const [text, setText] = React.useState<string | null>(null);
  const [textNote, setTextNote] = React.useState("");

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    listWorkspaceFiles(workspace, path)
      .then((list) => !cancelled && setEntries(list))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message.replace(/^\d+:/, "") : "Failed to load"))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [workspace, path]);

  // Load text previews
  React.useEffect(() => {
    if (!preview) return;
    setText(null);
    setTextNote("");
    if (IMAGE_EXT.test(preview.name)) return;
    let cancelled = false;
    fetchWorkspaceFileText(workspace, preview.path)
      .then((t) => {
        if (cancelled) return;
        const lines = t.split("\n");
        if (lines.length > MAX_PREVIEW_LINES) {
          setText(lines.slice(0, MAX_PREVIEW_LINES).join("\n"));
          setTextNote(`Showing the first ${MAX_PREVIEW_LINES.toLocaleString()} of ${lines.length.toLocaleString()} lines.`);
        } else {
          setText(t);
        }
      })
      .catch(() => !cancelled && setText("Could not load this file."));
    return () => {
      cancelled = true;
    };
  }, [preview, workspace]);

  const crumbs = path ? path.split("/") : [];

  const download = (e: WorkspaceFileEntry) =>
    downloadWorkspaceFile(workspace, e.path).catch(() => toast.error("Download failed"));

  const openEntry = (e: WorkspaceFileEntry) => (e.isDir ? setPath(e.path) : canPreview(e) ? setPreview(e) : void download(e));
  const sizeOf = (e: WorkspaceFileEntry) => (e.isDir ? `${e.files} file${e.files === 1 ? "" : "s"}` : formatBytes(e.size));

  return (
    <div className="space-y-3">
      <nav className="flex flex-wrap items-center gap-1 text-sm">
        <HintButton hint="Back to the first folder" variant="ghost" size="sm" className="h-7 px-2" onClick={() => setPath("")}>
          <HomeIcon className="mr-1 size-3.5" /> {workspace}
        </HintButton>
        {crumbs.map((c, i) => (
          <React.Fragment key={i}>
            <ChevronRightIcon className="size-3.5 text-muted-foreground" />
            <HintButton hint="Open this folder"
              variant="ghost"
              size="sm"
              className="h-7 px-2 font-mono"
              onClick={() => setPath(crumbs.slice(0, i + 1).join("/"))}
            >
              {c}
            </HintButton>
          </React.Fragment>
        ))}
      </nav>

      {error ? (
        <ErrorState title="Could not load files" message={error} />
      ) : loading ? (
        <LoadingLine />
      ) : entries.length === 0 ? (
        <EmptyState
          icon={FolderOpenIcon}
          title={path ? "Empty folder" : "No output stored"}
          description={path ? "Nothing was written here." : "Files appear here when a run of this workspace finishes."}
        />
      ) : tiles ? (
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {entries.map((e) => (
            <li key={e.path}>
              <button
                type="button"
                onClick={() => openEntry(e)}
                title={e.name}
                className="flex w-full items-center gap-3 rounded-md border px-3 py-2.5 text-left outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring"
              >
                {e.isDir ? <FolderIcon className="size-4 shrink-0 text-primary" /> : <FileIcon className="size-4 shrink-0 text-muted-foreground" />}
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">{e.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{sizeOf(e)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead className="w-28 text-right">Size</TableHead>
                <TableHead className="hidden w-48 md:table-cell">Modified</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((e) => (
                <TableRow
                  key={e.path}
                  className="cursor-pointer"
                  onClick={() => openEntry(e)}
                >
                  <TableCell>
                    <span className="flex items-center gap-2 font-mono text-xs">
                      {e.isDir ? (
                        <FolderIcon className="size-4 shrink-0 text-primary" />
                      ) : (
                        <FileIcon className="size-4 shrink-0 text-muted-foreground" />
                      )}
                      <span className="truncate">{e.name}</span>
                    </span>
                  </TableCell>
                  <TableCell className="text-right text-xs text-muted-foreground">
                    {sizeOf(e)}
                  </TableCell>
                  <TableCell className="hidden text-xs text-muted-foreground md:table-cell">
                    {e.modified ? formatDateTime(e.modified) : ""}
                  </TableCell>
                  <TableCell className="text-right">
                    {!e.isDir && (
                      <div className="flex justify-end gap-1" onClick={(ev) => ev.stopPropagation()}>
                        {canPreview(e) && (
                          <HintButton hint="Preview" variant="ghost" size="icon" className="size-7" onClick={() => setPreview(e)}>
                            <EyeIcon className="size-4" />
                          </HintButton>
                        )}
                        <HintButton hint="Download" variant="ghost" size="icon" className="size-7" onClick={() => download(e)}>
                          <DownloadIcon className="size-4" />
                        </HintButton>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent className="sm:max-w-5xl">
          {shown && (
            <>
              <DialogHeader>
                <DialogTitle className="truncate font-mono text-sm">{shown.name}</DialogTitle>
                <DialogDescription className="truncate font-mono text-xs">
                  {shown.path} · {formatBytes(shown.size)}
                </DialogDescription>
              </DialogHeader>
              {IMAGE_EXT.test(shown.name) ? (
                <WorkspaceImage
                  workspace={workspace}
                  path={shown.path}
                  alt={shown.name}
                  eager
                  fit="contain"
                  className="max-h-[70vh] min-h-64 w-full rounded-md border"
                />
              ) : text === null ? (
                <div className="h-64">
                  <LoadingLine />
                </div>
              ) : (
                <>
                  <pre className="max-h-[65vh] overflow-auto rounded-md border bg-muted/30 p-3 font-mono text-xs leading-relaxed whitespace-pre">
                    {text}
                  </pre>
                  {textNote && <p className="text-xs text-muted-foreground">{textNote}</p>}
                </>
              )}
              <div className="flex justify-end">
                <HintButton hint="Save this file" size="sm" onClick={() => download(shown)}>
                  <DownloadIcon className="mr-2 size-4" /> Download
                </HintButton>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
