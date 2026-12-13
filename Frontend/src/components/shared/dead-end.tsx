import * as React from "react"
import { cn } from "@/lib/utils"

/** A screen with nowhere further to go: one huge word, what happened, and the way out. */
export function DeadEnd({ mark, title, detail, tone = "text-primary", children }: {
  mark: string
  title: string
  /** The address or error, shown as it is. */
  detail?: string
  tone?: string
  /** Buttons. */
  children: React.ReactNode
}) {
  return (
    <section className="flex min-h-[calc(100dvh-12rem)] flex-col justify-center">
      <p aria-hidden className={cn("-ml-[0.05em] text-[clamp(6.5rem,20vw,17rem)] leading-[0.85] font-extrabold tracking-[-0.06em]", tone)}>
        {mark}
      </p>
      <h1 className="mt-8 text-3xl font-bold tracking-tight text-foreground sm:text-4xl">{title}</h1>
      {detail && <p className="mt-3 line-clamp-2 max-w-2xl font-mono text-sm text-muted-foreground [overflow-wrap:anywhere]">{detail}</p>}
      <div className="mt-8 flex flex-wrap gap-3">{children}</div>
    </section>
  )
}
