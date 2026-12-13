import { cn } from "@/lib/utils"
import { Collapsible as CollapsiblePrimitive } from "radix-ui"

function Collapsible({
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.Root>) {
  return <CollapsiblePrimitive.Root data-slot="collapsible" {...props} />
}

function CollapsibleTrigger({
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.CollapsibleTrigger>) {
  return (
    <CollapsiblePrimitive.CollapsibleTrigger
      data-slot="collapsible-trigger"
      {...props}
    />
  )
}

/** Height and opacity move together, so content fades in instead of being cut by the moving edge. */
function CollapsibleContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.CollapsibleContent>) {
  return (
    <CollapsiblePrimitive.CollapsibleContent
      data-slot="collapsible-content"
      // Clip with a margin rather than hide, so focus rings at the edge stay whole.
      className="group/content overflow-clip fill-mode-forwards [overflow-clip-margin:4px] data-[state=closed]:animate-collapsible-up data-[state=closed]:duration-250 data-[state=open]:animate-collapsible-down data-[state=open]:duration-300 motion-reduce:animate-none!"
      {...props}
    >
      <div
        className={cn(
          "fill-mode-forwards group-data-[state=closed]/content:animate-out group-data-[state=closed]/content:fade-out group-data-[state=closed]/content:duration-150 group-data-[state=open]/content:animate-in group-data-[state=open]/content:fade-in group-data-[state=open]/content:slide-in-from-top-2 group-data-[state=open]/content:duration-300 motion-reduce:animate-none!",
          className
        )}
      >
        {children}
      </div>
    </CollapsiblePrimitive.CollapsibleContent>
  )
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent }
