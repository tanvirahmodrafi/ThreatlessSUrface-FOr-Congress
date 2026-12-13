import * as React from "react";
import { ImageOffIcon } from "lucide-react";
import { fetchWorkspaceFileBlob } from "@/lib/api/workspace-files";
import { cn } from "@/lib/utils";

/**
 * An image from a workspace folder, loaded through the authenticated API once
 * it scrolls into view (a plain <img src> would carry no auth header).
 */
export function WorkspaceImage({
  workspace,
  path,
  alt,
  className,
  eager = false,
  fit = "cover",
}: {
  workspace: string;
  path: string;
  alt: string;
  className?: string;
  eager?: boolean;
  fit?: "cover" | "contain";
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [visible, setVisible] = React.useState(eager);
  const [src, setSrc] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    if (visible || !ref.current) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: "200px" }
    );
    io.observe(ref.current);
    return () => io.disconnect();
  }, [visible]);

  React.useEffect(() => {
    if (!visible) return;
    let url: string | null = null;
    let cancelled = false;
    setFailed(false);
    fetchWorkspaceFileBlob(workspace, path)
      .then((blob) => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setSrc(url);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [visible, workspace, path]);

  return (
    <div ref={ref} className={cn("relative overflow-hidden bg-muted", className)}>
      {src ? (
        <img
          src={src}
          alt={alt}
          className={cn("size-full motion-safe:animate-in motion-safe:duration-300 motion-safe:fade-in", fit === "cover" ? "object-cover object-top" : "object-contain")}
        />
      ) : failed ? (
        <div className="flex size-full items-center justify-center text-muted-foreground">
          <ImageOffIcon className="size-6" />
        </div>
      ) : null}
    </div>
  );
}
