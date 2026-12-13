import * as React from "react"
import { ChevronRightIcon } from "lucide-react"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { cn } from "@/lib/utils"

/** A line that folds extra detail open and closed. `aside` sits at the right end of the line. */
export function Disclosure({
  title,
  aside,
  className,
  children,
}: {
  title: React.ReactNode
  aside?: React.ReactNode
  /** Styles the clickable line. */
  className?: string
  children: React.ReactNode
}) {
  return (
    <Collapsible>
      <CollapsibleTrigger
        className={cn(
          "group/disclosure flex items-center gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          className,
        )}
      >
        <ChevronRightIcon className="size-3.5 shrink-0 text-quiet transition-transform duration-300 ease-out group-data-[state=open]/disclosure:rotate-90 motion-reduce:transition-none" />
        {title}
        {aside && <span className="ml-auto">{aside}</span>}
      </CollapsibleTrigger>
      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  )
}
