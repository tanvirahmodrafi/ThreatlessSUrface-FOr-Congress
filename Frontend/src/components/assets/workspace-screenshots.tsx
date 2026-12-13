import * as React from "react";
import { DownloadIcon, ExternalLinkIcon, ImageIcon, SearchIcon } from "lucide-react";
import { toast } from "sonner";
import { HintButton } from "@/components/surface/hint-button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/error-state";
import { LoadingLine } from "@/components/shared/page-load";
import { useKept } from "@/hooks/use-kept";
import { WorkspaceImage } from "@/components/assets/workspace-image";
import {
  downloadWorkspaceFile,
  listWorkspaceScreenshots,
  type WorkspaceScreenshot,
} from "@/lib/api/workspace-files";

function statusVariant(code: number): "default" | "secondary" | "destructive" | "outline" {
  if (code >= 500) return "destructive";
  if (code >= 400) return "secondary";
  if (code >= 200) return "default";
  return "outline";
}

/**
 * Gallery of the page screenshots the scan captured (screenshots/ in the CLI
 * output). With `host`, shows only that host's captures and no search box.
 */
export function WorkspaceScreenshots({ workspace, host, pageSize = 60 }: { workspace: string; host?: string; pageSize?: number }) {
  const [items, setItems] = React.useState<WorkspaceScreenshot[]>([]);
  const [total, setTotal] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [open, setOpen] = React.useState<WorkspaceScreenshot | null>(null);

  const shown = useKept(open);

  // Debounce the search box
  React.useEffect(() => {
    if (host) return;
    const t = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query, host]);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    listWorkspaceScreenshots(workspace, { offset: 0, limit: pageSize, search, host })
      .then((r) => {
        if (cancelled) return;
        setItems(r.data);
        setTotal(r.total);
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message.replace(/^\d+:/, "") : "Failed to load"))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [workspace, search, host, pageSize]);

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const r = await listWorkspaceScreenshots(workspace, { offset: items.length, limit: pageSize, search, host });
      setItems((prev) => [...prev, ...r.data]);
      setTotal(r.total);
    } catch {
      toast.error("Failed to load more screenshots");
    } finally {
      setLoadingMore(false);
    }
  };

  const label = (s: WorkspaceScreenshot) => s.url || s.host || s.path.split("/").pop() || s.path;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {!host && (
          <div className="relative w-full max-w-sm">
            <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-8"
              placeholder="Filter by URL, host or title"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        )}
        {!loading && !error && (
          <p className="text-sm text-muted-foreground">
            {total} screenshot{total === 1 ? "" : "s"}
          </p>
        )}
      </div>

      {error ? (
        <ErrorState message={error} />
      ) : loading ? (
        <LoadingLine />
      ) : items.length === 0 ? (
        <EmptyState
          icon={ImageIcon}
          title={search ? "No matching screenshots" : "No screenshots"}
          description={search ? "Try a different filter." : "The screenshot module did not capture any pages for this scan."}
        />
      ) : (
        <>
          <div className="grid gap-4 motion-safe:animate-in motion-safe:duration-300 motion-safe:fade-in sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {items.map((s) => (
              <button
                key={s.path}
                type="button"
                onClick={() => setOpen(s)}
                className="group overflow-hidden rounded-lg border bg-card text-left transition-colors hover:border-primary"
              >
                <WorkspaceImage workspace={workspace} path={s.path} alt={label(s)} className="aspect-video w-full" />
                <div className="space-y-1 p-3">
                  <div className="flex items-center gap-2">
                    {s.statusCode > 0 && (
                      <Badge variant={statusVariant(s.statusCode)} className="font-mono text-xs">
                        {s.statusCode}
                      </Badge>
                    )}
                    <span className="truncate font-mono text-xs">{s.host || label(s)}</span>
                  </div>
                  <p className="truncate text-xs text-muted-foreground">{s.title || s.url || s.path}</p>
                </div>
              </button>
            ))}
          </div>
          {items.length < total && (
            <div className="flex justify-center">
              <HintButton hint="Show more screenshots" variant="outline" onClick={loadMore} disabled={loadingMore}>
                {loadingMore ? "Loading…" : `Load more (${total - items.length} left)`}
              </HintButton>
            </div>
          )}
        </>
      )}

      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="sm:max-w-5xl">
          {shown && (
            <>
              <DialogHeader>
                <DialogTitle className="truncate font-mono text-sm">{label(shown)}</DialogTitle>
                <DialogDescription className="truncate">{shown.title || shown.path}</DialogDescription>
              </DialogHeader>
              <WorkspaceImage
                workspace={workspace}
                path={shown.path}
                alt={label(shown)}
                eager
                fit="contain"
                className="max-h-[70vh] min-h-64 w-full rounded-md border"
              />
              <div className="flex flex-wrap items-center justify-end gap-2">
                {shown.url && (
                  <HintButton hint="Open the live page in a new tab" variant="outline" size="sm" asChild>
                    <a href={shown.url} target="_blank" rel="noreferrer noopener">
                      <ExternalLinkIcon className="mr-2 size-4" /> Open page
                    </a>
                  </HintButton>
                )}
                <HintButton hint="Save this picture"
                  size="sm"
                  onClick={() =>
                    downloadWorkspaceFile(workspace, shown.path).catch(() => toast.error("Download failed"))
                  }
                >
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
