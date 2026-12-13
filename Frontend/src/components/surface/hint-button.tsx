// The one tooltip for anything pressable. `HintButton` for a Button, `Hint` around everything else.

import * as React from "react"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

/** Whether the keyboard moved the focus last, rather than a click or the app. */
let tabbed = false
window.addEventListener("keydown", (e) => (tabbed = e.key === "Tab"), true)
window.addEventListener("pointerdown", () => (tabbed = false), true)

/** Says what its child does, on hover and on keyboard focus. The child must pass its props on to one element. */
export function Hint({ text, side = "bottom", children }: { text: React.ReactNode; side?: "top" | "bottom"; children: React.ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger
        asChild
        // Closing a window or a list hands focus back to its button, which would pop the hint open unasked.
        onFocus={(e) => {
          if (!tabbed) e.preventDefault()
        }}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side={side} sideOffset={8}>
        {text}
      </TooltipContent>
    </Tooltip>
  )
}

/** A button that explains itself, also while it cannot be pressed: then say how to enable it. */
export function HintButton({ hint, disabled, onClick, className, ...props }: React.ComponentProps<typeof Button> & { hint: React.ReactNode }) {
  return (
    <Hint text={hint}>
      {/* Not the real `disabled`: browsers send no hover or focus to a disabled button, so the hint would never show. */}
      <Button
        type={props.asChild ? undefined : "button"}
        aria-disabled={disabled || undefined}
        className={cn(disabled && "cursor-not-allowed opacity-50", className)}
        onClick={disabled ? (e) => e.preventDefault() : onClick}
        {...props}
      />
    </Hint>
  )
}
