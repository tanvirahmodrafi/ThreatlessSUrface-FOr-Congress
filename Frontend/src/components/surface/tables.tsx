// Table cells and headings in the app's look.

import type * as React from "react"
import { TableCell, TableHead } from "@/components/ui/table"
import { cn } from "@/lib/utils"
import { Pill } from "./primitives"

export function Th({ className, ...props }: React.ComponentProps<typeof TableHead>) {
  return (
    <TableHead
      className={cn("h-9 bg-surface-2 text-[10px] font-semibold tracking-wider text-quiet uppercase first:pl-5 last:pr-5", className)}
      {...props}
    />
  )
}

export function Td({ className, ...props }: React.ComponentProps<typeof TableCell>) {
  return <TableCell className={cn("py-3 text-xs first:pl-5 last:pr-5", className)} {...props} />
}

export function StatusCodePill({ code }: { code: number }) {
  return <Pill tone={code === 200 ? "positive" : code === 401 ? "warning" : "neutral"}>{code}</Pill>
}
