import * as React from "react"
import {
  ActivityIcon,
  BoxesIcon,
  BugIcon,
  Building2Icon,
  FolderOpenIcon,
  GlobeIcon,
  MailIcon,
  PlayIcon,
  RadioIcon,
  UsersIcon,
  WorkflowIcon,
  type LucideIcon,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import type {
  DocsChangelogEntry,
  DocsContent,
  DocsLive,
  DocsSection,
  DocsTeamMember,
  FeatureStatus,
} from "@/lib/api/docs"
import { formatWhen, initials } from "@/lib/docs"
import { cn } from "@/lib/utils"

export interface SectionBlockProps {
  section: DocsSection
  content: DocsContent
  live?: DocsLive | null
  changelog?: DocsChangelogEntry[]
}

/**
 * Section kinds. Every section renders its Markdown body; a kind adds a block
 * after it. To add a kind, register it here (and in the editor's kind picker,
 * which reads this map). The backend stores unknown kinds as-is, so a new kind
 * needs no server change; put its payload in `section.data`.
 */
export const SECTION_KINDS: Record<string, { label: string; description: string; Block?: React.ComponentType<SectionBlockProps> }> = {
  markdown: { label: "Text", description: "Markdown, including tables and ```mermaid diagrams" },
  team: { label: "Team", description: "Team grid from the Team tab", Block: TeamBlock },
  contributors: { label: "Contributors", description: "Compact list linking to the Team section", Block: ContributorsBlock },
  features: { label: "Feature matrix", description: "Features with status, plus live engine capabilities", Block: FeaturesBlock },
  live_stats: { label: "Live metrics", description: "Counts read from the platform on every visit", Block: LiveStatsBlock },
  api_routes: { label: "API reference", description: "Endpoints from the live server's routing table", Block: ApiRoutesBlock },
  changelog: { label: "Changelog", description: "Published versions of this page", Block: ChangelogBlock },
}

// ── Team ───────────────────────────────────────────────────────────────────

const AVATAR_TONES = [
  "bg-info-soft text-info",
  "bg-success-soft text-success",
  "bg-purple-soft text-purple",
  "bg-warning-soft text-warning",
  "bg-pink-soft text-pink",
  "bg-cyan-soft text-cyan",
]

function toneFor(name: string) {
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return AVATAR_TONES[h % AVATAR_TONES.length]
}

/** Square, same size for everyone: a photo when there is one, initials when not. */
export function TeamAvatar({ member, className }: { member: Pick<DocsTeamMember, "name" | "photo">; className?: string }) {
  const [broken, setBroken] = React.useState(false)
  const showPhoto = member.photo && !broken
  return (
    <div className={cn("relative aspect-square w-full overflow-hidden rounded-2xl ring-1 ring-border", className)}>
      {showPhoto ? (
        <img
          src={member.photo}
          alt={member.name}
          loading="lazy"
          onError={() => setBroken(true)}
          className="size-full object-cover"
        />
      ) : (
        <div
          aria-hidden
          className={cn("flex size-full items-center justify-center text-3xl font-semibold tracking-tight", toneFor(member.name))}
        >
          {initials(member.name)}
        </div>
      )}
    </div>
  )
}

function TeamBlock({ content }: SectionBlockProps) {
  const { team } = content
  if (team.members.length === 0) {
    return <p className="text-sm text-muted-foreground">Team members have not been added yet.</p>
  }
  return (
    <div>
      {team.name && <p className="mb-4 text-sm font-medium text-muted-foreground">{team.name}</p>}
      <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {team.members.map((m) => (
          <li key={m.id} className="flex flex-col rounded-2xl border bg-card p-3 break-inside-avoid">
            <TeamAvatar member={m} />
            <div className="mt-3 min-w-0 px-1 pb-1">
              <div className="truncate text-sm font-semibold text-foreground" title={m.name}>
                {m.name}
              </div>
              {m.role && <div className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{m.role}</div>}
              {m.email && (
                <a
                  href={`mailto:${m.email}`}
                  className="mt-2 inline-flex max-w-full items-center gap-1.5 text-xs text-primary hover:underline"
                >
                  <MailIcon className="size-3 shrink-0" />
                  <span className="truncate">{m.email}</span>
                </a>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

function ContributorsBlock({ content }: SectionBlockProps) {
  if (content.team.members.length === 0) return null
  const teamSection = content.sections.find((s) => s.kind === "team" && !s.hidden)
  return (
    <ul className="divide-y rounded-xl border">
      {content.team.members.map((m) => (
        <li key={m.id} className="flex items-center gap-3 px-4 py-2.5">
          <TeamAvatar member={m} className="w-9 rounded-lg" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{m.name}</div>
            <div className="truncate text-xs text-muted-foreground">{m.role}</div>
          </div>
          {teamSection && (
            <a href={`#${teamSection.id}`} className="text-xs text-primary hover:underline print:hidden">
              Profile
            </a>
          )}
        </li>
      ))}
    </ul>
  )
}

// ── Features ───────────────────────────────────────────────────────────────

export const FEATURE_STATUS: Record<FeatureStatus, { label: string; variant: "success" | "info" | "warning" | "secondary" }> = {
  live: { label: "Live", variant: "success" },
  beta: { label: "Beta", variant: "info" },
  upcoming: { label: "Upcoming", variant: "warning" },
  planned: { label: "Planned", variant: "secondary" },
}

function FeaturesBlock({ section, live }: SectionBlockProps) {
  const features = section.features ?? []
  const counts = features.reduce<Record<string, number>>((acc, f) => ({ ...acc, [f.status]: (acc[f.status] ?? 0) + 1 }), {})
  return (
    <div className="space-y-5">
      {features.length > 0 && (
        <>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(FEATURE_STATUS) as FeatureStatus[])
              .filter((s) => counts[s])
              .map((s) => (
                <Badge key={s} variant={FEATURE_STATUS[s].variant}>
                  {counts[s]} {FEATURE_STATUS[s].label.toLowerCase()}
                </Badge>
              ))}
          </div>
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full border-collapse text-sm">
              <thead className="border-b bg-muted/50">
                <tr>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-muted-foreground">Feature</th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-muted-foreground">Status</th>
                  <th className="hidden px-3 py-2 text-left text-xs font-semibold text-muted-foreground sm:table-cell">
                    Description
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {features.map((f, i) => (
                  <tr key={`${f.name}-${i}`}>
                    <td className="px-3 py-2.5 align-top">
                      <div className="font-medium">{f.name}</div>
                      <div className="mt-0.5 text-xs text-muted-foreground sm:hidden">{f.description}</div>
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      <Badge variant={FEATURE_STATUS[f.status]?.variant ?? "secondary"}>
                        {FEATURE_STATUS[f.status]?.label ?? f.status}
                      </Badge>
                    </td>
                    <td className="hidden px-3 py-2.5 align-top text-muted-foreground sm:table-cell">{f.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {live && (
        <div className="rounded-xl border bg-muted/30 p-4">
          <LiveLabel live={live} title="Running engine" />
          <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-[8rem_1fr]">
            <dt className="text-muted-foreground">Version</dt>
            <dd className="font-mono text-xs">{live.engine_version}</dd>
            <dt className="text-muted-foreground">Step types</dt>
            <dd className="flex flex-wrap gap-1.5">
              {live.step_types.map((t) => (
                <Badge key={t} variant="outline" className="font-mono">
                  {t}
                </Badge>
              ))}
            </dd>
            <dt className="text-muted-foreground">Runners</dt>
            <dd className="flex flex-wrap gap-1.5">
              {live.runners.map((t) => (
                <Badge key={t} variant="outline" className="font-mono">
                  {t}
                </Badge>
              ))}
            </dd>
            <dt className="text-muted-foreground">API endpoints</dt>
            <dd className="tabular-nums">{live.api_total}</dd>
          </dl>
        </div>
      )}
    </div>
  )
}

// ── Live metrics ───────────────────────────────────────────────────────────

export function LiveLabel({ live, title = "Live" }: { live: DocsLive; title?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span className="relative flex size-2">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60 print:hidden" />
        <span className="relative inline-flex size-2 rounded-full bg-success" />
      </span>
      <span className="font-medium text-foreground">{title}</span>
      <span>· updated {new Date(live.generated_at).toLocaleTimeString()}</span>
    </div>
  )
}

const nf = new Intl.NumberFormat()

function Stat({ icon: Icon, label, value, detail }: { icon: LucideIcon; label: string; value: number; detail?: string }) {
  return (
    <div className="rounded-xl border bg-card p-4 break-inside-avoid">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Icon className="size-3.5" />
        {label}
      </div>
      <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">{nf.format(value)}</div>
      {detail && <div className="mt-1 text-xs text-muted-foreground">{detail}</div>}
    </div>
  )
}

function LiveStatsBlock({ live }: SectionBlockProps) {
  if (!live) return null
  const st = live.stats
  return (
    <div className="space-y-3">
      <LiveLabel live={live} title="Live from the platform" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {st && (
          <>
            <Stat icon={WorkflowIcon} label="Workflows" value={st.workflows.total} detail={`${st.workflows.flows} flows · ${st.workflows.modules} modules`} />
            <Stat icon={PlayIcon} label="Scans run" value={st.runs.total} detail={`${nf.format(st.runs.completed)} completed · ${st.runs.running} running`} />
            <Stat icon={GlobeIcon} label="Assets discovered" value={st.assets.total} detail={`${nf.format(st.assets.subdomains)} subdomains`} />
            <Stat
              icon={BugIcon}
              label="Security findings"
              value={st.vulnerabilities.security_total}
              detail={`${st.vulnerabilities.critical} critical · ${st.vulnerabilities.high} high`}
            />
            <Stat icon={FolderOpenIcon} label="Workspaces" value={st.workspaces} />
            <Stat icon={Building2Icon} label="Organisations" value={st.orgs} />
            <Stat icon={UsersIcon} label="Active users" value={st.users} />
            <Stat icon={ActivityIcon} label="Events (24h)" value={st.events_24h} />
          </>
        )}
        <Stat icon={RadioIcon} label="API endpoints" value={live.api_total} />
        <Stat icon={BoxesIcon} label="Step types" value={live.step_types.length} detail={`${live.runners.length} runners`} />
      </div>
      {!st && <p className="text-xs text-muted-foreground">Platform usage counts are not shown publicly.</p>}
    </div>
  )
}

// ── API reference ──────────────────────────────────────────────────────────

const METHOD_TONE: Record<string, string> = {
  GET: "bg-info-soft text-info",
  POST: "bg-success-soft text-success",
  PUT: "bg-warning-soft text-warning",
  PATCH: "bg-warning-soft text-warning",
  DELETE: "bg-destructive/10 text-destructive",
}

function ApiRoutesBlock({ live }: SectionBlockProps) {
  const [filter, setFilter] = React.useState("")
  if (!live) return null
  if (!live.api_groups) {
    return <LiveLabel live={live} title={`${live.api_total} REST endpoints`} />
  }
  const q = filter.trim().toLowerCase()
  const groups = live.api_groups
    .map((g) => ({ ...g, routes: q ? g.routes.filter((r) => `${r.method} ${r.path}`.toLowerCase().includes(q)) : g.routes }))
    .filter((g) => g.routes.length > 0)

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <LiveLabel live={live} title={`${live.api_total} endpoints in the routing table (admin preview only)`} />
        <Input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter endpoints"
          className="h-8 w-full sm:w-56 print:hidden"
          aria-label="Filter endpoints"
        />
      </div>
      <div className="divide-y rounded-xl border">
        {groups.map((g) => (
          <details key={g.name} open={!!q} className="group">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-2.5 hover:bg-muted/40">
              <span className="font-mono text-sm">/{g.name}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{g.routes.length}</span>
            </summary>
            <ul className="space-y-1 border-t bg-muted/20 px-4 py-2.5">
              {g.routes.map((r) => (
                <li key={`${r.method} ${r.path}`} className="flex items-baseline gap-2.5">
                  <span className={cn("w-14 shrink-0 rounded px-1.5 py-0.5 text-center font-mono text-[10px] font-semibold", METHOD_TONE[r.method] ?? "bg-muted")}>
                    {r.method}
                  </span>
                  <code className="font-mono text-xs [overflow-wrap:anywhere]">{r.path}</code>
                </li>
              ))}
            </ul>
          </details>
        ))}
        {groups.length === 0 && <p className="px-4 py-3 text-sm text-muted-foreground">No endpoint matches.</p>}
      </div>
    </div>
  )
}

// ── Changelog ──────────────────────────────────────────────────────────────

function ChangelogBlock({ changelog, live }: SectionBlockProps) {
  return (
    <div className="space-y-3">
      {live && (
        <p className="text-sm text-muted-foreground">
          Engine <span className="font-mono text-foreground">{live.engine_version}</span>
        </p>
      )}
      {changelog && changelog.length > 0 ? (
        <ol className="relative space-y-4 border-l pl-5">
          {changelog.map((c) => (
            <li key={c.version} className="relative">
              <span className="absolute top-1.5 -left-[25px] size-2.5 rounded-full border-2 border-background bg-primary" />
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="text-sm font-semibold">v{c.version}</span>
                <span className="text-xs text-muted-foreground">{formatWhen(c.created_at)}</span>
              </div>
              {c.note && <p className="mt-0.5 text-sm text-muted-foreground">{c.note}</p>}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted-foreground">No versions published yet.</p>
      )}
    </div>
  )
}
