import * as React from "react";
import { useTheme } from "@/components/theme-provider";
import { useSearchParams } from "react-router";
import { Light as SyntaxHighlighter } from "react-syntax-highlighter";
import jsonLang from "react-syntax-highlighter/dist/esm/languages/hljs/json";
import yamlLang from "react-syntax-highlighter/dist/esm/languages/hljs/yaml";
import markdownLang from "react-syntax-highlighter/dist/esm/languages/hljs/markdown";
import xmlLang from "react-syntax-highlighter/dist/esm/languages/hljs/xml";
import github from "react-syntax-highlighter/dist/esm/styles/hljs/github";
import atomOneDark from "react-syntax-highlighter/dist/esm/styles/hljs/atom-one-dark";
import {
  fetchArtifacts,
  fetchArtifactContent,
  buildWorkspaceArtifactUrl,
} from "@/lib/api/artifacts";
import type { Artifact } from "@/lib/api-types/artifact";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { PageTabs } from "@/components/surface/page-tabs";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import ReactMarkdown from "react-markdown";
import { cn, formatBytes } from "@/lib/utils";
import { OptionSelect } from "@/components/surface/option-select";
import { PageHeader, Panel, Pill } from "@/components/surface/primitives";
import { nextSort, RecordTable, Stacked, type Column, type Sort } from "@/components/surface/record-table";
import { useLoad, usePage, usePageSize } from "@/hooks/use-load";
import { useOrg } from "@/providers/org-provider";
import {
  ArchiveIcon,
  BookCheckIcon,
  BookSearchIcon,
  ClipboardIcon,
  DownloadIcon,
  ExternalLinkIcon,
  LoaderIcon,
  RefreshCcwIcon,
  ChevronLeftIcon,
} from "lucide-react";
import { toast } from "sonner";

function inferLanguage(contentType?: string): string {
  const v = (contentType ?? "").trim().toLowerCase();
  if (v === "md" || v === "markdown") return "markdown";
  if (v === "json") return "json";
  if (v === "yaml" || v === "yml") return "yaml";
  if (v === "html" || v === "htm") return "xml";
  return "text";
}

function inferLanguageForArtifact(artifact: Artifact | null): string {
  if (!artifact) return "text";
  const p = (artifact.artifactPath ?? "").trim().toLowerCase();
  if (p.endsWith(".md") || p.endsWith(".markdown")) return "markdown";
  if (p.endsWith(".json")) return "json";
  if (p.endsWith(".yaml") || p.endsWith(".yml")) return "yaml";
  if (p.endsWith(".html") || p.endsWith(".htm")) return "xml";
  return inferLanguage(artifact.contentType);
}

function inferMime(contentType?: string): string {
  const v = (contentType ?? "").trim().toLowerCase();
  if (v === "md" || v === "markdown") return "text/markdown";
  if (v === "json") return "application/json";
  if (v === "yaml" || v === "yml") return "text/yaml";
  if (v === "log") return "text/plain";
  if (v === "txt") return "text/plain";
  return "text/plain";
}

function inferDownloadName(artifact: Artifact | null): string {
  if (!artifact) return "artifact.txt";
  const p = (artifact.artifactPath ?? "").replace(/\\/g, "/");
  const base = p.split("/").filter(Boolean).pop();
  if (base && base.includes(".")) return base;
  const ct = (artifact.contentType ?? "").trim().toLowerCase();
  const ext = ct && ct !== "unknown" && ct !== "folder" ? ct : "txt";
  const name = (artifact.name ?? "artifact").trim() || "artifact";
  return name.includes(".") ? name : `${name}.${ext}`;
}

function isMarkdownArtifact(artifact: Artifact | null): boolean {
  if (!artifact) return false;
  const ct = (artifact.contentType ?? "").trim().toLowerCase();
  if (ct === "md" || ct === "markdown") return true;
  const p = (artifact.artifactPath ?? "").trim().toLowerCase();
  return p.endsWith(".md") || p.endsWith(".markdown");
}

function isHtmlArtifact(artifact: Artifact | null): boolean {
  if (!artifact) return false;
  const ct = (artifact.contentType ?? "").trim().toLowerCase();
  if (ct === "html" || ct === "htm") return true;
  const p = (artifact.artifactPath ?? "").trim().toLowerCase();
  return p.endsWith(".html") || p.endsWith(".htm");
}

function buildReportSrcDoc(inputHtml: string): string {
  const safe = String(inputHtml ?? "");
  return `<!doctype html><html><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  :root{color-scheme: light dark;}
  html,body{margin:0;padding:0;background:transparent;font-family:ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica Neue,Arial,Noto Sans;}
  body{padding:16px;}
  img{max-width:100%;height:auto;}
  pre{white-space:pre-wrap;word-break:break-word;}
</style></head><body>${safe}</body></html>`;
}

export default function InventoryArtifactsPage() {
  const { resolvedTheme } = useTheme();
  const [searchParams] = useSearchParams();
  const workspaceParam = (searchParams.get("workspace") ?? "").trim();
  const CodeHighlighter = SyntaxHighlighter as unknown as React.ComponentType<any>;
  const [selectedWorkspace, setSelectedWorkspace] = React.useState<string>(() =>
    workspaceParam ? workspaceParam : "all"
  );
  const [selectedArtifactType, setSelectedArtifactType] = React.useState<string>("all");
  const [selectedContentType, setSelectedContentType] = React.useState<string>("all");
  const [search, setSearch] = React.useState<string>("");
  const [verifyExistOnly, setVerifyExistOnly] = React.useState<boolean>(true);

  const [selectedArtifact, setSelectedArtifact] = React.useState<Artifact | null>(null);
  const [detailTab, setDetailTab] = React.useState<string>("details");
  const [contentLoading, setContentLoading] = React.useState(false);
  const [contentText, setContentText] = React.useState<string>("");
  const [contentError, setContentError] = React.useState<string>("");

  const orgId = useOrg().activeOrg?.uuid;
  const [pageSize, setPageSize] = usePageSize();
  const [page, setPage] = usePage(`${orgId}|${selectedWorkspace}|${selectedArtifactType}|${verifyExistOnly}`);
  const [sortState, setSortState] = React.useState<Sort>({ field: "sizeBytes", direction: "desc" });

  const loadList = React.useCallback(
    () =>
      fetchArtifacts({
        page: page + 1,
        pageSize,
        verifyExist: verifyExistOnly ? true : undefined,
        filters: {
          workspace: selectedWorkspace === "all" ? undefined : selectedWorkspace,
          artifactType: selectedArtifactType !== "all" ? selectedArtifactType : undefined,
        },
      }),
    // The org is added server side; it is listed so that switching asks again.
    [page, pageSize, selectedWorkspace, selectedArtifactType, verifyExistOnly, orgId] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const { data: artifactsResponse, error, loading: isLoading, refreshing, refresh } = useLoad(loadList);

  React.useEffect(() => {
    SyntaxHighlighter.registerLanguage("json", jsonLang);
    SyntaxHighlighter.registerLanguage("yaml", yamlLang);
    SyntaxHighlighter.registerLanguage("markdown", markdownLang);
    SyntaxHighlighter.registerLanguage("xml", xmlLang);
  }, []);

  const openDetails = React.useCallback((a: Artifact) => {
    setSelectedArtifact(a);
    setDetailTab("content");
    setContentLoading(false);
    setContentError("");
    setContentText("");
  }, []);

  const loadArtifactContent = React.useCallback(async (a: Artifact) => {
    setSelectedArtifact(a);
    setContentLoading(true);
    setContentError("");
    setContentText("");
    try {
      const text = await fetchArtifactContent({
        workspace: a.workspace,
        artifactPath: a.artifactPath,
      });
      setContentText(text);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      setContentError(msg || "Failed to fetch artifact content");
      toast.error("Failed to fetch artifact content", {
        description: msg,
      });
    } finally {
      setContentLoading(false);
    }
  }, []);

  const openContent = React.useCallback(
    (a: Artifact) => {
      setDetailTab("content");
      void loadArtifactContent(a);
    },
    [loadArtifactContent]
  );

  const openArtifactInNewTab = React.useCallback((a: Artifact) => {
    const url = buildWorkspaceArtifactUrl({
      workspace: a.workspace,
      artifactPath: a.artifactPath,
    });
    if (!url) {
      toast.error("Workspace Prefix Key not set", {
        description:
          "Add it in Settings → API Configuration to open raw artifacts in a new tab.",
      });
      return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  }, []);

  const artifactTypes = React.useMemo(() => {
    const set = new Set<string>(["report", "output", "state_file", "screenshot"]);
    (artifactsResponse?.data ?? []).forEach((a) => {
      const t = (a.artifactType ?? "").trim();
      if (t) set.add(t);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [artifactsResponse?.data]);

  const workspaceOptions = React.useMemo(() => {
    const set = new Set<string>();
    (artifactsResponse?.data ?? []).forEach((a) => {
      const ws = String(a.workspace ?? "").trim();
      if (ws) set.add(ws);
    });
    const selected = (selectedWorkspace ?? "").trim();
    if (selected && selected !== "all") set.add(selected);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [artifactsResponse?.data, selectedWorkspace]);

  const contentTypes = React.useMemo(() => {
    const set = new Set<string>([
      "md",
      "json",
      "yaml",
      "yml",
      "log",
      "txt",
      "folder",
      "unknown",
    ]);
    (artifactsResponse?.data ?? []).forEach((a) => {
      const t = (a.contentType ?? "").trim().toLowerCase();
      if (t) set.add(t);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [artifactsResponse?.data]);

  const artifacts = React.useMemo(() => artifactsResponse?.data ?? [], [artifactsResponse?.data]);

  const filteredArtifacts = React.useMemo(() => {
    let items = artifacts;
    const ct = selectedContentType.trim().toLowerCase();
    if (ct !== "all") {
      items = items.filter((a) => (a.contentType ?? "").trim().toLowerCase() === ct);
    }
    const q = search.trim().toLowerCase();
    if (q) {
      items = items.filter((a) =>
        [a.name, a.workspace, a.artifactType, a.contentType, a.artifactPath, a.description, a.runId]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(q)
      );
    }
    return items;
  }, [artifacts, search, selectedContentType]);

  // Rows stay together by workspace; the chosen column orders them inside it.
  const sortedArtifacts = React.useMemo(() => {
    const way = sortState.direction === "asc" ? 1 : -1;
    const field = sortState.field as "name" | "workspace" | "artifactType" | "contentType" | "sizeBytes";
    return [...filteredArtifacts].sort((a, b) => {
      const group = a.workspace.localeCompare(b.workspace);
      if (group) return field === "workspace" ? group * way : group;
      const [x, y] = [a[field], b[field]];
      const cmp = typeof x === "number" && typeof y === "number" ? x - y : String(x ?? "").localeCompare(String(y ?? ""));
      return (cmp || a.id.localeCompare(b.id)) * way;
    });
  }, [filteredArtifacts, sortState]);

  const columns: Column<Artifact>[] = [
    { header: "Name", sort: "name", className: "w-[30%]", cell: (a) => <Stacked main={a.name} title={a.artifactPath} /> },
    { header: "Workspace", sort: "workspace", className: "w-[20%] font-mono text-[11px]", cell: (a) => <span className="block truncate">{a.workspace}</span> },
    { header: "Artifact Type", sort: "artifactType", className: "w-[15%]", cell: (a) => <Pill>{a.artifactType || "unknown"}</Pill> },
    { header: "Content Type", sort: "contentType", className: "w-[15%]", cell: (a) => <span className="block truncate text-muted-foreground">{a.contentType || "unknown"}</span> },
    { header: "Size", sort: "sizeBytes", className: "w-[10%] text-right tabular-nums", cell: (a) => formatBytes(a.sizeBytes || 0) },
    {
      header: "",
      className: "w-[10%] text-right",
      cell: (a) => (
        <span className="flex justify-end gap-1">
          <Button variant="ghost" size="icon-sm" aria-label={`View ${a.name}`} title="View content" onClick={() => openContent(a)}>
            <BookSearchIcon />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={`Open ${a.name} in a new tab`} title="Open raw in new tab" onClick={() => openArtifactInNewTab(a)}>
            <ExternalLinkIcon />
          </Button>
        </span>
      ),
    },
  ];

  const contentLanguage = React.useMemo(() => {
    return inferLanguageForArtifact(selectedArtifact);
  }, [selectedArtifact]);

  const reportSrcDoc = React.useMemo(() => {
    if (!selectedArtifact) return "";
    if (!isHtmlArtifact(selectedArtifact)) return "";
    return buildReportSrcDoc(contentText);
  }, [contentText, selectedArtifact]);

  React.useEffect(() => {
    if (!selectedArtifact) return;
    if (selectedArtifact.contentType === "folder") return;
    if (contentLoading) return;
    if (contentText || contentError) return;
    void loadArtifactContent(selectedArtifact);
  }, [contentError, contentLoading, contentText, loadArtifactContent, selectedArtifact]);

  React.useEffect(() => {
    if (!selectedArtifact) return;
    if (detailTab !== "render") return;
    if (!isMarkdownArtifact(selectedArtifact) && !isHtmlArtifact(selectedArtifact)) return;
    if (contentLoading) return;
    if (contentText || contentError) return;
    void loadArtifactContent(selectedArtifact);
  }, [contentError, contentLoading, contentText, detailTab, loadArtifactContent, selectedArtifact]);

  const list = (
    <RecordTable
      rows={artifactsResponse && sortedArtifacts}
      columns={columns}
      rowKey={(a) => a.id}
      noun={["artifact", "artifacts"]}
      loading={isLoading}
      refreshing={refreshing}
      error={error}
      onRefresh={refresh}
      search={{ value: search, onChange: setSearch, placeholder: "Search artifacts" }}
      filters={
        <>
          <OptionSelect
            label="Filter by workspace"
            className="w-44"
            value={selectedWorkspace}
            onChange={setSelectedWorkspace}
            options={[{ value: "all", label: "All workspaces" }, ...workspaceOptions]}
          />
          <OptionSelect
            label="Filter by artifact type"
            className="w-36"
            value={selectedArtifactType}
            onChange={setSelectedArtifactType}
            options={[{ value: "all", label: "All artifact types" }, ...artifactTypes]}
          />
          <OptionSelect
            label="Filter by content type"
            className="w-36"
            value={selectedContentType}
            onChange={setSelectedContentType}
            options={[{ value: "all", label: "All content types" }, ...contentTypes]}
          />
          <Button
            variant="outline"
            size="sm"
            aria-pressed={verifyExistOnly}
            className={cn("text-xs font-normal", verifyExistOnly && "border-primary text-primary-fg")}
            onClick={() => setVerifyExistOnly((v) => !v)}
          >
            <BookCheckIcon /> Existing files only
          </Button>
        </>
      }
      sort={sortState}
      onSort={(field) => setSortState((s) => nextSort(s, field))}
      groupBy={(a) => a.workspace || "unknown"}
      onRowClick={openDetails}
      page={page}
      onPage={setPage}
      total={artifactsResponse?.pagination.totalItems}
      pageSize={pageSize}
      onPageSize={setPageSize}
    />
  );

  return (
    <>
      <PageHeader title="Artifacts" description="Reports, logs and output files the scans wrote." />
      {selectedArtifact ? (
            <Panel className="p-4">
              <Tabs value={detailTab} onValueChange={setDetailTab} className="mt-0 flex flex-col h-[calc(100vh-14rem)]">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setSelectedArtifact(null);
                      setContentLoading(false);
                      setContentError("");
                      setContentText("");
                      setDetailTab("details");
                    }}
                  >
                    <ChevronLeftIcon className="size-4" />
                    Back
                  </Button>

                  <div className="ml-auto flex items-center gap-3">
                    <div className="min-w-0 flex items-center gap-2">
                      <div className="flex items-center gap-1 text-xs text-muted-foreground shrink-0">
                        <ArchiveIcon className="size-4" />
                        <span>Artifact</span>
                      </div>
                      <div className="text-sm font-medium truncate">{selectedArtifact.name}</div>
                      <Pill>
                        {selectedArtifact.artifactType || "unknown"}
                      </Pill>
                      <Pill>
                        {selectedArtifact.contentType || "unknown"}
                      </Pill>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => openContent(selectedArtifact)}
                        disabled={contentLoading}
                      >
                        <RefreshCcwIcon className={`mr-2 size-4 ${contentLoading ? "animate-spin" : ""}`} />
                        Refresh Artifact Content
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(contentText);
                            toast.success("Copied to clipboard");
                          } catch {
                            toast.error("Failed to copy");
                          }
                        }}
                        disabled={contentLoading || !contentText}
                      >
                        <ClipboardIcon className="mr-2 size-4" />
                        Copy
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => openArtifactInNewTab(selectedArtifact)}
                      >
                        <ExternalLinkIcon className="mr-2 size-4" />
                        Open Raw in New Tab
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          const name = inferDownloadName(selectedArtifact);
                          const blob = new Blob([contentText], {
                            type: inferMime(selectedArtifact.contentType),
                          });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement("a");
                          a.href = url;
                          a.download = name;
                          document.body.appendChild(a);
                          a.click();
                          a.remove();
                          URL.revokeObjectURL(url);
                        }}
                        disabled={contentLoading || !contentText}
                      >
                        <DownloadIcon className="mr-2 size-4" />
                        Download
                      </Button>
                    </div>
                  </div>
                </div>

                <PageTabs
                  tabs={[
                    ["details", "Details"],
                    ["content", "Content"],
                    ["render", "Report view"],
                  ]}
                />

                <TabsContent value="details" className="flex-1 m-0 min-h-0">
                  <ScrollArea className="h-full">
                    <div className="pt-2 space-y-3 text-sm">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <div className="text-muted-foreground">Workspace</div>
                          <div className="font-mono break-all">{selectedArtifact.workspace}</div>
                        </div>
                        <div>
                          <div className="text-muted-foreground">Run ID</div>
                          <div className="font-mono break-all">{selectedArtifact.runId || "-"}</div>
                        </div>
                        <div>
                          <div className="text-muted-foreground">Artifact Type</div>
                          <Pill>
                            {selectedArtifact.artifactType || "unknown"}
                          </Pill>
                        </div>
                        <div>
                          <div className="text-muted-foreground">Content Type</div>
                          <Pill>
                            {selectedArtifact.contentType || "unknown"}
                          </Pill>
                        </div>
                        <div>
                          <div className="text-muted-foreground">Size</div>
                          <div className="font-mono">{formatBytes(selectedArtifact.sizeBytes || 0)}</div>
                        </div>
                        <div>
                          <div className="text-muted-foreground">Lines</div>
                          <div className="font-mono">{selectedArtifact.lineCount}</div>
                        </div>
                      </div>

                      {selectedArtifact.description ? (
                        <div>
                          <div className="text-muted-foreground">Description</div>
                          <div>{selectedArtifact.description}</div>
                        </div>
                      ) : null}

                      <div>
                        <div className="text-muted-foreground">Artifact Path</div>
                        <div className="font-mono text-xs break-all">{selectedArtifact.artifactPath}</div>
                      </div>
                    </div>
                  </ScrollArea>
                </TabsContent>

                <TabsContent value="content" className="flex-1 m-0 min-h-0">
                  <div className="flex flex-col h-full">
                    <div className="mt-2 rounded-md border bg-muted/20 overflow-hidden flex-1 min-h-0">
                      <ScrollArea className="h-full">
                        <div className="p-4">
                          {contentLoading ? (
                            <div className="flex items-center gap-2 text-sm text-muted-foreground">
                              <LoaderIcon className="size-4 animate-spin" />
                              Loading...
                            </div>
                          ) : contentError ? (
                            <div className="text-sm text-destructive whitespace-pre-wrap break-words">
                              {contentError}
                            </div>
                          ) : contentText ? (
                            <CodeHighlighter
                              language={contentLanguage}
                              style={resolvedTheme === "dark" ? atomOneDark : github}
                              customStyle={{
                                margin: 0,
                                background: "transparent",
                                fontSize: "0.8rem",
                                whiteSpace: "pre-wrap",
                                wordBreak: "break-word",
                              }}
                              codeTagProps={{
                                style: {
                                  whiteSpace: "pre-wrap",
                                  wordBreak: "break-word",
                                },
                              }}
                            >
                              {contentText}
                            </CodeHighlighter>
                          ) : (
                            <div className="text-sm text-muted-foreground">
                              Click Refresh Artifact Content to view artifact data.
                            </div>
                          )}
                        </div>
                      </ScrollArea>
                    </div>
                  </div>
                </TabsContent>

                <TabsContent value="render" className="flex-1 m-0 min-h-0">
                  <div className="flex flex-col h-full">
                    <div className="mt-2 rounded-md border bg-muted/20 overflow-hidden flex-1 min-h-0">
                      {isHtmlArtifact(selectedArtifact) ? (
                        contentLoading ? (
                          <div className="p-4 flex items-center gap-2 text-sm text-muted-foreground">
                            <LoaderIcon className="size-4 animate-spin" />
                            Loading...
                          </div>
                        ) : contentError ? (
                          <div className="p-4 text-sm text-destructive whitespace-pre-wrap break-words">
                            {contentError}
                          </div>
                        ) : !contentText ? (
                          <div className="p-4 text-sm text-muted-foreground">
                            Click Refresh Artifact Content to render report.
                          </div>
                        ) : (
                          <iframe
                            className="w-full h-full bg-transparent"
                            sandbox=""
                            referrerPolicy="no-referrer"
                            srcDoc={reportSrcDoc}
                          />
                        )
                      ) : isMarkdownArtifact(selectedArtifact) ? (
                        <ScrollArea className="h-full">
                          <div className="p-4 text-sm">
                            {contentLoading ? (
                              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                                <LoaderIcon className="size-4 animate-spin" />
                                Loading...
                              </div>
                            ) : contentError ? (
                              <div className="text-sm text-destructive whitespace-pre-wrap break-words">
                                {contentError}
                              </div>
                            ) : !contentText ? (
                              <div className="text-sm text-muted-foreground">
                                Click Refresh Artifact Content to render report.
                              </div>
                            ) : (
                              <div className="space-y-3">
                                <ReactMarkdown
                                  components={{
                                    h1: (props) => (
                                      <h1 {...props} className="text-xl font-semibold" />
                                    ),
                                    h2: (props) => (
                                      <h2 {...props} className="text-lg font-semibold" />
                                    ),
                                    h3: (props) => (
                                      <h3 {...props} className="text-base font-semibold" />
                                    ),
                                    p: (props) => (
                                      <p {...props} className="leading-relaxed" />
                                    ),
                                    ul: (props) => (
                                      <ul {...props} className="list-disc pl-6 space-y-1" />
                                    ),
                                    ol: (props) => (
                                      <ol {...props} className="list-decimal pl-6 space-y-1" />
                                    ),
                                    li: (props) => <li {...props} className="leading-relaxed" />,
                                    a: (props) => (
                                      <a
                                        {...props}
                                        className="text-primary underline underline-offset-4"
                                        target="_blank"
                                        rel="noreferrer"
                                      />
                                    ),
                                    code: (props) => (
                                      <code
                                        {...props}
                                        className="rounded bg-muted px-1 py-0.5 font-mono text-xs"
                                      />
                                    ),
                                    pre: (props) => (
                                      <pre
                                        {...props}
                                        className="rounded-md border bg-background p-3 overflow-x-auto"
                                      />
                                    ),
                                    blockquote: (props) => (
                                      <blockquote
                                        {...props}
                                        className="border-l-2 pl-3 text-muted-foreground"
                                      />
                                    ),
                                  }}
                                >
                                  {contentText}
                                </ReactMarkdown>
                              </div>
                            )}
                          </div>
                        </ScrollArea>
                      ) : (
                        <div className="p-4 text-sm text-muted-foreground">
                          Render Report supports HTML or Markdown artifacts.
                        </div>
                      )}
                    </div>
                  </div>
                </TabsContent>
              </Tabs>
            </Panel>
      ) : (
        list
      )}
    </>
  );
}
