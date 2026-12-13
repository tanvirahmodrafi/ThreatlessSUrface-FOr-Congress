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
  UserIcon,
} from "lucide-react"
import { SearchField, SearchIconButton, SearchWindow } from "@/components/layout/search-shell"
import { ThemeToggle } from "@/components/layout/theme-toggle"
import { Button } from "@/components/ui/button"
import { CommandGroup, CommandItem } from "@/components/ui/command"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import type { DocsChangelogEntry, DocsContent, DocsLive, DocsSection } from "@/lib/api/docs"
import { docsToMarkdown, downloadText, formatWhen, GROUP_LABELS, slugify, visibleSections } from "@/lib/docs"
import { BAR_GRID, BAR_ICON, SEARCH_GROUP, SEARCH_ROW } from "@/lib/bar"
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

/** Keeps the address on the section being read, so copying it or reloading comes back here. */
function setHash(id: string | undefined) {
  const url = id ? `#${id}` : window.location.pathname + window.location.search
  if (window.location.hash !== (id ? `#${id}` : "")) history.replaceState(history.state, "", url)
}

// How far down the window the reading line sits: a section counts as open once its title passes it.
const READING_LINE = 0.3

/** Which section is being read, and a way to go to another. */
function useActiveSection(ids: string[]) {
  const [active, setActive] = React.useState<string | undefined>(ids[0])
  // A section picked by hand stays active on the way there, and if the page is too short to bring it to the top.
  const picked = React.useRef<{ id: string; arrived: boolean } | null>(null)

  React.useEffect(() => {
    // The admin preview scrolls inside its own dialog, and is not at this address.
    const dialog = document.getElementById(ids[0] ?? "")?.closest<HTMLElement>('[role="dialog"]') ?? null
    const source = dialog ?? window
    const box = dialog ?? document.documentElement
    let frame = 0

    const read = () => {
      frame = 0
      const line = box.clientHeight * READING_LINE
      let index = -1
      ids.forEach((id, i) => {
        const el = document.getElementById(id)
        if (el && el.getBoundingClientRect().top <= line) index = i
      })
      // The last sections may be too short to ever reach the line.
      if (box.scrollTop > 0 && box.scrollTop + box.clientHeight >= box.scrollHeight - 2) index = ids.length - 1
      setActive(ids[Math.max(index, 0)])
      if (!dialog) setHash(ids[index])
    }
    const onScroll = () => {
      if (picked.current && !picked.current.arrived) return
      picked.current = null
      frame ||= requestAnimationFrame(read)
    }
    const onArrive = () => {
      if (picked.current) picked.current.arrived = true
    }
    const release = () => {
      picked.current = null
    }
    source.addEventListener("scroll", onScroll, { passive: true })
    source.addEventListener("scrollend", onArrive)
    for (const type of ["wheel", "touchmove", "keydown"]) source.addEventListener(type, release, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      source.removeEventListener("scroll", onScroll)
      source.removeEventListener("scrollend", onArrive)
      for (const type of ["wheel", "touchmove", "keydown"]) source.removeEventListener(type, release)
    }
  }, [ids])

  const goTo = React.useCallback((id: string, smooth = true) => {
    const el = document.getElementById(id)
    if (!el) return
    picked.current = { id, arrived: false }
    setActive(id)
    if (!el.closest('[role="dialog"]')) setHash(id)
    const calm = !smooth || window.matchMedia("(prefers-reduced-motion: reduce)").matches
    el.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" })
  }, [])

  return [active, goTo] as const
}

function TableOfContents({
  content,
  active,
  onNavigate,
}: {
  content: DocsContent
  active?: string
  onNavigate: (id: string) => void
}) {
  const nav = React.useRef<HTMLElement>(null)
  const [marker, setMarker] = React.useState<{ top: number; height: number } | null>(null)

  React.useLayoutEffect(() => {
    const el = nav.current
    if (!el) return
    const place = () => {
      const link = el.querySelector<HTMLElement>("[aria-current]")
      setMarker(link && link.offsetHeight > 0 ? { top: link.offsetTop, height: link.offsetHeight } : null)
      return link
    }
    const link = place()
    // Bring the active link into view when the list itself is long enough to scroll.
    const box = link?.closest<HTMLElement>("[data-toc-scroll]")
    if (link && box) {
      const l = link.getBoundingClientRect()
      const b = box.getBoundingClientRect()
      if (l.top < b.top + 40 || l.bottom > b.bottom - 40) {
        box.scrollTo({ top: box.scrollTop + l.top - b.top - b.height / 2, behavior: "smooth" })
      }
    }
    const observer = new ResizeObserver(place)
    observer.observe(el)
    return () => observer.disconnect()
  }, [active, content])

  return (
    <nav ref={nav} aria-label="Sections" className="relative space-y-6 border-l text-[13px]">
      {marker && (
        <span
          aria-hidden
          style={{ transform: `translateY(${marker.top}px)`, height: marker.height }}
          className="absolute top-0 right-0 -left-px rounded-r-md border-l-[3px] border-primary bg-accent transition-[transform,height] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none"
        />
      )}
      {GROUPS.map((group) => {
        const sections = visibleSections(content, group)
        if (sections.length === 0) return null
        return (
          <div key={group}>
            <div className="eyebrow mb-1.5 pl-4 text-quiet">{GROUP_LABELS[group]}</div>
            <ul>
              {sections.map((s) => (
                <li key={s.id}>
                  <a
                    href={`#${s.id}`}
                    onClick={(e) => {
                      e.preventDefault()
                      onNavigate(s.id)
                    }}
                    aria-current={active === s.id ? "location" : undefined}
                    className={cn(
                      "block rounded-r-md py-2 pr-3 pl-4 leading-5 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                      active === s.id ? "font-medium text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                    )}
                  >
                    <span className="relative">{s.title}</span>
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
  onNavigate,
}: {
  content: DocsContent
  open: boolean
  onOpenChange: (open: boolean) => void
  onNavigate: (id: string) => void
}) {
  const [query, setQuery] = React.useState("")
  const teamSection = content.sections.find((s) => s.kind === "team" && !s.hidden)
  const setOpen = (next: boolean) => {
    onOpenChange(next)
    if (!next) setQuery("")
  }
  const go = (id: string) => {
    setOpen(false)
    // Let the dialog close and release scroll lock before scrolling.
    setTimeout(() => onNavigate(id), 50)
  }
  return (
    <SearchWindow
      open={open}
      onOpenChange={setOpen}
      title="Search the docs"
      description="Find a section"
      placeholder="Search sections, features, people..."
      empty="Nothing matches."
      query={query}
      onQuery={setQuery}
      filter
    >
      {GROUPS.map((group) => {
        const sections = visibleSections(content, group)
        if (sections.length === 0) return null
        return (
          <CommandGroup key={group} heading={GROUP_LABELS[group]} className={SEARCH_GROUP}>
            {sections.map((s) => (
              <CommandItem
                key={s.id}
                value={`${s.title} ${s.id}`}
                keywords={[s.body, ...(s.features ?? []).map((f) => `${f.name} ${f.description}`)]}
                onSelect={() => go(s.id)}
                className={SEARCH_ROW}
              >
                <FileTextIcon className="text-quiet" />
                {s.title}
              </CommandItem>
            ))}
          </CommandGroup>
        )
      })}
      {teamSection && content.team.members.length > 0 && (
        <CommandGroup heading="People" className={SEARCH_GROUP}>
          {content.team.members.map((m) => (
            <CommandItem key={m.id} value={`${m.name} ${m.role} ${m.id}`} keywords={[m.email]} onSelect={() => go(teamSection.id)} className={SEARCH_ROW}>
              <UserIcon className="text-quiet" />
              {m.name}
              <span className="ml-auto truncate text-xs text-quiet">{m.role}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      )}
    </SearchWindow>
  )
}

const SectionView = React.memo(function SectionView({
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
})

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
  const [active, goTo] = useActiveSection(ids)
  const activeTitle = content.sections.find((s) => s.id === active)?.title
  const goToFromSheet = (id: string) => {
    setTocOpen(false)
    // Let the sheet close and release scroll lock before scrolling.
    setTimeout(() => goTo(id), 50)
  }

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing)) {
        e.preventDefault()
        // In the admin preview the app's own search listens for the same keys.
        e.stopPropagation()
        setSearchOpen((o) => !o)
      }
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [])

  // The content arrives after first paint, so the browser's own jump to
  // #anchor has nothing to land on. Do it once the sections exist.
  React.useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1))
    if (id) requestAnimationFrame(() => goTo(id, false))
  }, [goTo])

  const exportMarkdown = () =>
    downloadText(`${slugify(content.product.name)}-docs.md`, docsToMarkdown(content, live, changelog))

  let n = 0
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className={cn(BAR_GRID, "sticky top-0 z-30 border-b bg-sidebar print:hidden")}>
        <div className="flex min-w-0 items-center gap-3">
          <Sheet open={tocOpen} onOpenChange={setTocOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className={cn(BAR_ICON, "-ml-2 lg:hidden")} aria-label="Open sections">
                <MenuIcon />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-80 overflow-y-auto">
              <SheetHeader>
                <SheetTitle>{content.product.name}</SheetTitle>
              </SheetHeader>
              <div className="px-4 pb-6">
                <TableOfContents content={content} active={active} onNavigate={goToFromSheet} />
              </div>
            </SheetContent>
          </Sheet>
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-baseline gap-2 text-sm">
            <a
              href="#top"
              className="hidden shrink-0 rounded-sm text-quiet transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring sm:block"
              onClick={(e) => {
                e.preventDefault()
                // The admin preview scrolls inside its own dialog.
                const scroller = e.currentTarget.closest('[role="dialog"]') ?? window
                scroller.scrollTo({ top: 0, behavior: "smooth" })
              }}
            >
              {content.product.name}
            </a>
            <span aria-hidden className="hidden text-quiet/50 sm:block">
              /
            </span>
            <strong className="truncate font-semibold tracking-tight text-foreground">{activeTitle ?? "Docs"}</strong>
          </nav>
        </div>

        <SearchField label="Search the docs..." onClick={() => setSearchOpen(true)} />

        <div className="flex items-center justify-end gap-1">
          <SearchIconButton onClick={() => setSearchOpen(true)} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className={BAR_ICON} aria-label="Export and share" title="Export">
                <DownloadIcon className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void copy(shareURL(), "Share link")}>
                <LinkIcon /> Copy share link
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={exportMarkdown}>
                <FileTextIcon /> Download Markdown
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setTimeout(() => window.print(), 100)}>
                <PrinterIcon /> Save as PDF
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <ThemeToggle className={BAR_ICON} />
          {actions}
        </div>
      </header>

      {banner}

      <div className="mx-auto grid max-w-7xl gap-12 px-4 md:px-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <aside className="hidden lg:block print:hidden">
          <div data-toc-scroll className="no-scrollbar sticky top-[60px] max-h-[calc(100vh-60px)] overflow-y-auto overscroll-contain py-10">
            <TableOfContents content={content} active={active} onNavigate={goTo} />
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
                <Button onClick={() => goTo(pitch[0].id)}>
                  The pitch · {readingMinutes(pitch)} min
                  <ArrowRightIcon />
                </Button>
              )}
              {technical[0] && (
                <Button variant="outline" onClick={() => goTo(technical[0].id)}>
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

      <SearchDialog content={content} open={searchOpen} onOpenChange={setSearchOpen} onNavigate={goTo} />
    </div>
  )
}
