// What the engine is doing, told the way an agent works: text that shimmers while it is current, and a
// feed of the tools it runs with their output typing itself out underneath.

import * as React from "react"
import { CheckIcon } from "lucide-react"
import { motion } from "motion/react"
import type { RunLogLine } from "@/lib/live/use-run-logs"
import { cn } from "@/lib/utils"

/** Text with light passing through it. */
export function Shimmer({ children }: { children: React.ReactNode }) {
  return (
    <span className="bg-[linear-gradient(90deg,var(--foreground)_38%,color-mix(in_oklab,var(--foreground)_30%,var(--card))_50%,var(--foreground)_62%)] bg-[length:250%_100%] bg-clip-text text-transparent motion-safe:animate-[shimmer-text_2s_linear_infinite]">
      {children}
    </span>
  )
}

/** "run-nuclei-cves" as "Run nuclei cves". */
const toolName = (step: string) => {
  const words = step.replace(/[-_]+/g, " ").trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The message alone: the feed already says which tool is talking. */
export const logMessage = ({ line, step }: RunLogLine) => {
  const text = line.replace(/^\[INF\]\s*/, "")
  return step && text.startsWith(`${step}:`) ? text.slice(step.length + 1).trim() : text
}

/** Lines in a row from the same tool, oldest first. */
function byTool(lines: RunLogLine[]) {
  const groups: { key: number; step: string; lines: RunLogLine[] }[] = []
  for (const line of lines) {
    const last = groups.at(-1)
    if (last && last.step === line.step) last.lines.push(line)
    else groups.push({ key: line.seq, step: line.step, lines: [line] })
  }
  return groups
}

/** Uncovers itself from the left, as if being typed. */
export function Typed({ children }: { children: string }) {
  return (
    <motion.span
      className="block truncate"
      initial={{ clipPath: "inset(0 100% 0 0)" }}
      animate={{ clipPath: "inset(0 0% 0 0)" }}
      transition={{ duration: Math.min(0.7, children.length * 0.014), ease: "linear" }}
    >
      {children}
    </motion.span>
  )
}

export function ScanActivity({ lines, active }: { lines: RunLogLine[]; active: boolean }) {
  const box = React.useRef<HTMLDivElement>(null)
  const following = React.useRef(true)
  // Follows along unless the reader has scrolled up.
  React.useEffect(() => {
    if (box.current && following.current) box.current.scrollTo({ top: box.current.scrollHeight, behavior: "smooth" })
  }, [lines])
  const groups = byTool(lines)

  return (
    <div className="mt-4 overflow-hidden rounded-xl border bg-surface-2">
      <div
        ref={box}
        role="log"
        aria-label="Live engine output"
        onScroll={(e) => {
          const el = e.currentTarget
          // Generous, so a smooth scroll on its way down does not count as the reader leaving.
          following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 72
        }}
        className="h-40 overflow-y-auto overscroll-contain px-4 pb-3 text-xs"
      >
        {groups.length === 0 && (
          <p className="py-3">
            <Shimmer>Getting ready...</Shimmer>
          </p>
        )}
        {groups.map((group, g) => {
          const current = active && g === groups.length - 1
          return (
            <div key={group.key} className="motion-safe:animate-in motion-safe:duration-300 motion-safe:fade-in">
              {/* Stays in view while its output scrolls under it. */}
              <div className="sticky top-0 z-10 flex h-9 items-center gap-2.5 bg-surface-2 font-medium text-foreground after:absolute after:inset-x-0 after:top-full after:h-3 after:bg-linear-to-b after:from-surface-2 after:to-transparent">
                <span aria-hidden className="flex size-3.5 shrink-0 items-center justify-center text-primary">
                  {current ? <span className="size-1.5 rounded-full bg-current motion-safe:animate-pulse" /> : <CheckIcon className="size-3.5" />}
                </span>
                {current ? <Shimmer>{toolName(group.step) || "Engine"}</Shimmer> : toolName(group.step) || "Engine"}
              </div>
              <div className="ml-[6.5px] border-l pl-[17px] leading-5 text-muted-foreground">
                {group.lines.map((l) => (
                  <div key={l.seq} title={l.line} className={cn(l.stream === "stderr" && "text-warning")}>
                    <Typed>{logMessage(l)}</Typed>
                  </div>
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
