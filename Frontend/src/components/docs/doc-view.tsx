import * as React from "react"
import { toast } from "sonner"
import {
  ArrowRightIcon,
  ClockIcon,
  DownloadIcon,
  FileTextIcon,
  LinkIcon,
  MenuIcon,
  PrinterIcon,
  SearchIcon,
  Share2Icon,
} from "lucide-react"
import { ThemeToggle } from "@/components/layout/theme-toggle"
import { Button } from "@/components/ui/button"
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import type { DocsChangelogEntry, DocsContent, DocsLive, DocsSection } from "@/lib/api/docs"
import { docsToMarkdown, downloadText, formatWhen, GROUP_LABELS, slugify, visibleSections } from "@/lib/docs"
import { cn } from "@/lib/utils"
import { DocMarkdown } from "./doc-markdown"
import { SECTION_KINDS } from "./section-blocks"

const GROUPS = ["pitch", "technical"] as const

function readingMinutes(sections: DocsSection[]) {
  const words = sections.reduce((n, s) => n + s.body.split(/\s+/).length, 0)
  return Math.max(1, Math.round(words / 200))
}

function shareURL(id?: string) {
  return `${window.location.origin}/docs${id ? `#${id}` : ""}`
}

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`${what} copied`)
  } catch {
    toast.error("Could not copy to the clipboard")
  }
}

function scrollToSection(id: string) {
  const el = document.getElementById(id)
  if (!el) return
  el.scrollIntoView({ behavior: "smooth", block: "start" })
  history.replaceState(null, "", `#${id}`)
}

/** Tracks which section is under the reading line, for the table of contents. */
function useActiveSection(ids: string[]) {
  const [active, setActive] = React.useState<string | undefined>(ids[0])
  React.useEffect(() => {
    const els = ids.map((id) => document.getElementById(id)).filter((el): el is HTMLElement => !!el)
    if (els.length === 0) return
    const io = new IntersectionObserver(
      (entries) => {
        const hit = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
        if (hit) setActive(hit.target.id)
      },
      { rootMargin: "-15% 0px -70% 0px" },
    )
    els.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [ids])
  return active
}

function TableOfContents({
  content,
  active,
  onNavigate,
}: {
  content: DocsContent
  active?: string
  onNavigate?: () => void
}) {
  return (
    <nav aria-label="Sections" className="space-y-6 text-sm">
      {GROUPS.map((group) => {
        const sections = visibleSections(content, group)
        if (sections.length === 0) return null
        return (
          <div key={group}>
            <div className="mb-2 flex items-center justify-between px-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              {GROUP_LABELS[group]}
              <span className="font-normal normal-case">{readingMinutes(sections)} min</span>
            </div>
            <ul className="space-y-0.5">
              {sections.map((s) => (
                <li key={s.id}>
                  <a
                    href={`#${s.id}`}
                    onClick={(e) => {
                      e.preventDefault()
                      scrollToSection(s.id)
                      onNavigate?.()
                    }}
                    aria-current={active === s.id ? "location" : undefined}
                    className={cn(
                      "block rounded-md px-2 py-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                      active === s.id && "bg-muted font-medium text-foreground",
                    )}
                  >
                    {s.title}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
    </nav>
  )
}

function SearchDialog({
  content,
  open,
  onOpenChange,
}: {
  content: DocsContent
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const teamSection = content.sections.find((s) => s.kind === "team" && !s.hidden)
  const go = (id: string) => {
    onOpenChange(false)
    // Let the dialog close and release scroll lock before scrolling.
    setTimeout(() => scrollToSection(id), 50)
  }
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Search the docs" description="Find a section">
      <CommandInput placeholder="Search sections, features, people…" />
      <CommandList>
        <CommandEmpty>Nothing matches.</CommandEmpty>
        {GROUPS.map((group) => {
          const sections = visibleSections(content, group)
          if (sections.length === 0) return null
          return (
            <CommandGroup key={group} heading={GROUP_LABELS[group]}>
              {sections.map((s) => (
                <CommandItem
                  key={s.id}
                  value={`${s.title} ${s.id}`}
                  keywords={[s.body, ...(s.features ?? []).map((f) => `${f.name} ${f.description}`)]}
                  onSelect={() => go(s.id)}
                >
                  <FileTextIcon />
                  {s.title}
                </CommandItem>
              ))}
            </CommandGroup>
          )
        })}
        {teamSection && content.team.members.length > 0 && (
          <CommandGroup heading="People">
            {content.team.members.map((m) => (
              <CommandItem key={m.id} value={`${m.name} ${m.role}`} keywords={[m.email]} onSelect={() => go(teamSection.id)}>
                {m.name}
                <span className="ml-auto truncate text-xs text-muted-foreground">{m.role}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </CommandDialog>
  )
}

function SectionView({
  section,
  index,
  content,
  live,
  changelog,
}: {
  section: DocsSection
  index: number
  content: DocsContent
  live?: DocsLive | null
  changelog?: DocsChangelogEntry[]
}) {
  const Block = SECTION_KINDS[section.kind]?.Block
  return (
    <section id={section.id} aria-labelledby={`${section.id}-title`} className="scroll-mt-24 border-t py-12 first:border-t-0 first:pt-4">
      <div className="group mb-5 flex items-baseline gap-3">
        <span className="font-mono text-xs text-muted-foreground tabular-nums">{String(index).padStart(2, "0")}</span>
        <h2 id={`${section.id}-title`} className="text-2xl font-semibold tracking-tight text-foreground md:text-[1.75rem]">
          {section.title}
        </h2>
        <button
          type="button"
          onClick={() => void copy(shareURL(section.id), "Link")}
          className="self-center rounded p-1 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-foreground focus-visible:opacity-100 print:hidden"
          aria-label={`Copy link to ${section.title}`}
        >
          <LinkIcon className="size-4" />
        </button>
      </div>
      <DocMarkdown>{section.body}</DocMarkdown>
      {Block && (
        <div className={cn(section.body.trim() && "mt-6")}>
          <Block section={section} content={content} live={live} changelog={changelog} />
        </div>
      )}
    </section>
  )
}

export function DocView({
  content,
  live,
  changelog,
  version,
  publishedAt,
  banner,
  actions,
}: {
  content: DocsContent
  live?: DocsLive | null
  changelog?: DocsChangelogEntry[]
  version?: number
  publishedAt?: string | null
  /** Shown above the hero, e.g. the admin preview notice. */
  banner?: React.ReactNode
  /** Extra header buttons, e.g. Edit for admins. */
  actions?: React.ReactNode
}) {
  const [searchOpen, setSearchOpen] = React.useState(false)
  const [tocOpen, setTocOpen] = React.useState(false)
  const pitch = React.useMemo(() => visibleSections(content, "pitch"), [content])
  const technical = React.useMemo(() => visibleSections(content, "technical"), [content])
  const ids = React.useMemo(() => [...pitch, ...technical].map((s) => s.id), [pitch, technical])
  const active = useActiveSection(ids)

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing)) {
        e.preventDefault()
        setSearchOpen((o) => !o)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  // The content arrives after first paint, so the browser's own jump to
  // #anchor has nothing to land on. Do it once the sections exist.
  React.useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1))
    if (id) requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView())
  }, [])

  const exportMarkdown = () =>
    downloadText(`${slugify(content.product.name)}-docs.md`, docsToMarkdown(content, live, changelog))

  let n = 0
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b bg-background/85 backdrop-blur print:hidden">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-2 px-4 md:px-6">
          <Sheet open={tocOpen} onOpenChange={setTocOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open sections">
                <MenuIcon />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-80 overflow-y-auto">
              <SheetHeader>
                <SheetTitle>{content.product.name}</SheetTitle>
              </SheetHeader>
              <div className="px-2 pb-6">
                <TableOfContents content={content} active={active} onNavigate={() => setTocOpen(false)} />
              </div>
            </SheetContent>
          </Sheet>
          <a href="#top" className="truncate text-sm font-semibold tracking-tight" onClick={(e) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: "smooth" }) }}>
            {content.product.name}
          </a>
          <span className="hidden text-sm text-muted-foreground sm:inline">/ docs</span>
          <div className="ml-auto flex items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              className="w-9 justify-center px-0 text-muted-foreground sm:w-48 sm:justify-start sm:px-3"
              onClick={() => setSearchOpen(true)}
              aria-label="Search"
            >
              <SearchIcon />
              <span className="hidden sm:inline">Search…</span>
              <kbd className="ml-auto hidden rounded border bg-muted px-1.5 font-mono text-[10px] sm:inline">⌘K</kbd>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" aria-label="Export and share">
                  <Share2Icon />
                  <span className="hidden md:inline">Export</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => void copy(shareURL(), "Share link")}>
                  <LinkIcon /> Copy share link
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={exportMarkdown}>
                  <DownloadIcon /> Download Markdown
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setTimeout(() => window.print(), 100)}>
                  <PrinterIcon /> Save as PDF
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {actions}
            <ThemeToggle />
          </div>
        </div>
      </header>

      {banner}

      <div className="mx-auto grid max-w-7xl gap-12 px-4 md:px-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <aside className="hidden lg:block print:hidden">
          <div className="sticky top-14 max-h-[calc(100vh-3.5rem)] overflow-y-auto py-10 pr-2">
            <TableOfContents content={content} active={active} />
          </div>
        </aside>

        <main id="top" className="min-w-0 max-w-3xl pb-24">
          <div className="pt-12 pb-10 md:pt-16">
            <p className="mb-4 text-xs font-semibold tracking-widest text-primary uppercase">Pitch deck · Technical documentation</p>
            <h1 className="text-4xl font-semibold tracking-tight text-balance md:text-5xl">{content.product.name}</h1>
            {content.product.tagline && (
              <p className="mt-4 text-xl leading-snug text-balance text-muted-foreground">{content.product.tagline}</p>
            )}
            {content.product.summary && <p className="mt-6 text-base leading-7 text-foreground/85">{content.product.summary}</p>}
            <div className="mt-8 flex flex-wrap gap-3 print:hidden">
              {pitch[0] && (
                <Button onClick={() => scrollToSection(pitch[0].id)}>
                  The pitch · {readingMinutes(pitch)} min
                  <ArrowRightIcon />
                </Button>
              )}
              {technical[0] && (
                <Button variant="outline" onClick={() => scrollToSection(technical[0].id)}>
                  Technical deep dive · {readingMinutes(technical)} min
                </Button>
              )}
              {content.product.cta_label && content.product.cta_url && (
                <Button variant="ghost" asChild>
                  <a href={content.product.cta_url} target={content.product.cta_url.startsWith("http") ? "_blank" : undefined} rel="noreferrer">
                    {content.product.cta_label}
                  </a>
                </Button>
              )}
            </div>
            <dl className="mt-10 flex flex-wrap gap-x-8 gap-y-3 text-sm">
              {live && (
                <div>
                  <dt className="text-xs text-muted-foreground">Engine</dt>
                  <dd className="font-mono">{live.engine_version}</dd>
                </div>
              )}
              {live && (
                <div>
                  <dt className="text-xs text-muted-foreground">API endpoints</dt>
                  <dd className="tabular-nums">{live.api_total}</dd>
                </div>
              )}
              {live?.stats && (
                <div>
                  <dt className="text-xs text-muted-foreground">Scans run</dt>
                  <dd className="tabular-nums">{live.stats.runs.total.toLocaleString()}</dd>
                </div>
              )}
              {!!version && (
                <div>
                  <dt className="text-xs text-muted-foreground">Document</dt>
                  <dd>
                    v{version}
                    {publishedAt && <span className="text-muted-foreground"> · {formatWhen(publishedAt)}</span>}
                  </dd>
                </div>
              )}
            </dl>
          </div>

          {GROUPS.map((group) => {
            const sections = group === "pitch" ? pitch : technical
            if (sections.length === 0) return null
            return (
              <div key={group} className="border-t pt-6 print:break-before-page">
                <div className="mb-2 flex items-center gap-2 text-xs font-semibold tracking-widest text-primary uppercase">
                  {GROUP_LABELS[group]}
                  <span className="flex items-center gap-1 font-normal tracking-normal text-muted-foreground normal-case">
                    <ClockIcon className="size-3" /> {readingMinutes(sections)} min read
                  </span>
                </div>
                {sections.map((s) => (
                  <SectionView key={s.id} section={s} index={++n} content={content} live={live} changelog={changelog} />
                ))}
              </div>
            )
          })}

          <footer className="mt-12 border-t pt-6 text-xs text-muted-foreground">
            {content.product.name}
            {live && <> · live data refreshed {new Date(live.generated_at).toLocaleTimeString()}</>}
          </footer>
        </main>
      </div>

      <SearchDialog content={content} open={searchOpen} onOpenChange={setSearchOpen} />
    </div>
  )
}
