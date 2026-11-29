import type { DocsChangelogEntry, DocsContent, DocsLive, DocsSection } from "@/lib/api/docs"

export const GROUP_LABELS = {
  pitch: "Pitch deck",
  technical: "Technical documentation",
} as const

export function visibleSections(content: DocsContent, group?: DocsSection["group"]) {
  return content.sections.filter((s) => !s.hidden && (!group || s.group === group))
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return "?"
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase()
}

export function slugify(text: string) {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "section"
  )
}

/** Long dates with the viewer's own timezone name, so a window is unambiguous. */
export function formatWhen(iso: string | null | undefined) {
  if (!iso) return ""
  // dateStyle/timeStyle cannot be combined with timeZoneName (it throws), so
  // the fields are spelled out.
  return new Date(iso).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  })
}

/** The whole document as one Markdown file, in page order, hidden sections left out. */
export function docsToMarkdown(content: DocsContent, live?: DocsLive | null, changelog?: DocsChangelogEntry[]) {
  const out: string[] = [`# ${content.product.name}`, ""]
  if (content.product.tagline) out.push(`_${content.product.tagline}_`, "")
  if (content.product.summary) out.push(content.product.summary, "")

  for (const group of ["pitch", "technical"] as const) {
    const sections = visibleSections(content, group)
    if (sections.length === 0) continue
    out.push(`## ${GROUP_LABELS[group]}`, "")
    for (const s of sections) {
      out.push(`### ${s.title}`, "")
      if (s.body.trim()) out.push(s.body.trim(), "")
      out.push(...kindMarkdown(s, content, live, changelog))
    }
  }
  if (live) out.push("---", "", `_Engine ${live.engine_version}. Exported ${new Date().toISOString()}._`, "")
  return out.join("\n")
}

function kindMarkdown(s: DocsSection, content: DocsContent, live?: DocsLive | null, changelog?: DocsChangelogEntry[]) {
  const out: string[] = []
  switch (s.kind) {
    case "team":
    case "contributors":
      if (content.team.members.length === 0) break
      if (content.team.name) out.push(`**${content.team.name}**`, "")
      out.push("| Name | Role | Email |", "|---|---|---|")
      for (const m of content.team.members) out.push(`| ${m.name} | ${m.role} | ${m.email} |`)
      out.push("")
      break
    case "features":
      if (!s.features?.length) break
      out.push("| Feature | Status | Description |", "|---|---|---|")
      for (const f of s.features) out.push(`| ${f.name} | ${f.status} | ${f.description} |`)
      out.push("")
      break
    case "live_stats":
      if (live?.stats) {
        const st = live.stats
        out.push(
          `- Workflows: ${st.workflows.total} (${st.workflows.flows} flows, ${st.workflows.modules} modules)`,
          `- Scans run: ${st.runs.total} (${st.runs.completed} completed)`,
          `- Workspaces: ${st.workspaces}`,
          `- Assets discovered: ${st.assets.total}`,
          `- Security findings: ${st.vulnerabilities.security_total}`,
          `- API endpoints: ${live.api_total}`,
          "",
        )
      }
      break
    case "api_routes":
      if (!live) break
      out.push(`${live.api_total} endpoints under \`/tango/api\`.`, "")
      for (const g of live.api_groups ?? []) {
        out.push(`- **${g.name}**: ${g.routes.length}`)
      }
      out.push("")
      break
    case "changelog":
      for (const c of changelog ?? []) {
        out.push(`- **v${c.version}** (${c.created_at.slice(0, 10)})${c.note ? `: ${c.note}` : ""}`)
      }
      out.push("")
      break
  }
  return out
}

export function downloadText(filename: string, text: string, type = "text/markdown") {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

/** Every team photo is stored at this size, so the grid stays uniform whatever is uploaded. */
export const TEAM_PHOTO_PX = 320

/**
 * Centre-crops an uploaded image to a square and re-encodes it as a JPEG data
 * URL. Re-encoding also strips EXIF (GPS included) and anything that is not
 * pixels, so an SVG or a polyglot file cannot ride along.
 */
export async function resizeTeamPhoto(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
    throw new Error("Upload a PNG, JPEG, WebP or GIF image")
  }
  const bitmap = await createImageBitmap(file)
  const side = Math.min(bitmap.width, bitmap.height)
  const canvas = document.createElement("canvas")
  canvas.width = TEAM_PHOTO_PX
  canvas.height = TEAM_PHOTO_PX
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error("Image processing is not available in this browser")
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(
    bitmap,
    (bitmap.width - side) / 2,
    (bitmap.height - side) / 2,
    side,
    side,
    0,
    0,
    TEAM_PHOTO_PX,
    TEAM_PHOTO_PX,
  )
  bitmap.close()
  return canvas.toDataURL("image/jpeg", 0.85)
}
