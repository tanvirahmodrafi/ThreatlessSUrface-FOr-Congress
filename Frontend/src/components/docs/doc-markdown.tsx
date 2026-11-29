import * as React from "react"
import ReactMarkdown, { type Components } from "react-markdown"
import remarkGfm from "remark-gfm"
import { cn } from "@/lib/utils"
import { MermaidDiagram } from "./mermaid-diagram"

/*
 * The docs page reads like a long-form document, so it gets a larger type ramp
 * than the shared `Markdown` component, which is tuned for scanner output in a
 * dense 12.5px UI. Raw HTML is never rendered (react-markdown's default) and
 * link URLs go through its safe-protocol filter, so admin-authored content
 * cannot inject script.
 */
const components: Components = {
  h1: (props) => <h3 {...props} className="mt-8 text-xl font-semibold tracking-tight text-foreground first:mt-0" />,
  h2: (props) => <h3 {...props} className="mt-8 text-lg font-semibold tracking-tight text-foreground first:mt-0" />,
  h3: (props) => <h4 {...props} className="mt-6 text-base font-semibold text-foreground first:mt-0" />,
  h4: (props) => <h5 {...props} className="mt-5 text-sm font-semibold text-foreground first:mt-0" />,
  p: (props) => <p {...props} className="leading-7" />,
  ul: (props) => <ul {...props} className="list-disc space-y-1.5 pl-6 marker:text-muted-foreground" />,
  ol: (props) => <ol {...props} className="list-decimal space-y-1.5 pl-6 marker:text-muted-foreground" />,
  li: (props) => <li {...props} className="leading-7" />,
  strong: (props) => <strong {...props} className="font-semibold text-foreground" />,
  a: ({ href, ...props }) => {
    const external = !!href && /^https?:/.test(href)
    return (
      <a
        {...props}
        href={href}
        className="font-medium text-primary underline underline-offset-4 [overflow-wrap:anywhere]"
        {...(external ? { target: "_blank", rel: "noreferrer" } : {})}
      />
    )
  },
  img: ({ alt, ...props }) => (
    <img {...props} alt={alt ?? ""} loading="lazy" className="my-4 max-w-full rounded-xl border" />
  ),
  blockquote: (props) => (
    <blockquote
      {...props}
      className="rounded-r-lg border-l-4 border-primary/40 bg-muted/50 py-2 pr-3 pl-4 text-muted-foreground"
    />
  ),
  hr: () => <hr className="my-6 border-border" />,
  // Fenced blocks arrive as <pre><code>. `pre` passes through so `code` can
  // decide between a Mermaid diagram, a code block and inline code.
  pre: ({ children }) => <>{children}</>,
  code: ({ className, children, ...props }) => {
    const text = String(children ?? "")
    const lang = /language-(\w+)/.exec(className ?? "")?.[1]
    if (lang === "mermaid") return <MermaidDiagram code={text.trim()} />
    if (lang || text.includes("\n")) {
      return (
        <pre className="my-4 overflow-x-auto rounded-xl border bg-muted/50 p-4 font-mono text-xs leading-relaxed">
          <code className={className}>{text.replace(/\n$/, "")}</code>
        </pre>
      )
    }
    return (
      <code {...props} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.85em] [overflow-wrap:anywhere]">
        {children}
      </code>
    )
  },
  table: (props) => (
    <div className="my-4 overflow-x-auto rounded-xl border">
      <table {...props} className="w-full border-collapse text-sm" />
    </div>
  ),
  thead: (props) => <thead {...props} className="border-b bg-muted/50" />,
  tbody: (props) => <tbody {...props} className="divide-y" />,
  th: (props) => <th {...props} className="px-3 py-2 text-left text-xs font-semibold text-muted-foreground" />,
  td: (props) => <td {...props} className="px-3 py-2 align-top" />,
}

export const DocMarkdown = React.memo(function DocMarkdown({
  children,
  className,
}: {
  children: string
  className?: string
}) {
  if (!children.trim()) return null
  return (
    <div className={cn("space-y-4 text-[15px] text-foreground/85", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  )
})
