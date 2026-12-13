// A few choices side by side, one picked: one click where a dropdown takes two.

import * as React from "react"
import { MotionConfig, motion } from "motion/react"
import { RadioGroup as RadioGroupPrimitive } from "radix-ui"
import { cn } from "@/lib/utils"

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
}: {
  value: T
  /** `main` draws the choice in the theme colour while it is picked. */
  options: readonly { value: T; label: string; main?: boolean }[]
  onChange: (value: T) => void
  label: string
  className?: string
}) {
  const id = React.useId()
  return (
    <MotionConfig reducedMotion="user">
      <RadioGroupPrimitive.Root
        value={value}
        onValueChange={(v) => onChange(v as T)}
        aria-label={label}
        orientation="horizontal"
        className={cn("inline-flex shrink-0 rounded-lg border bg-surface-2 p-0.5", className)}
      >
        {options.map((o) => (
          <RadioGroupPrimitive.Item
            key={o.value}
            value={o.value}
            className={cn(
              "relative h-7 flex-1 cursor-pointer rounded-md px-2.5 text-xs whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=checked]:font-semibold",
              o.main ? "data-[state=checked]:text-primary-foreground" : "data-[state=checked]:text-foreground",
            )}
          >
            {/* One highlight that slides to the picked choice. */}
            {o.value === value && (
              <motion.span
                layoutId={id}
                aria-hidden
                transition={{ type: "spring", duration: 0.45, bounce: 0.15 }}
                className={cn("absolute inset-0 rounded-md", o.main ? "bg-primary" : "bg-foreground/12")}
              />
            )}
            <span className="relative">{o.label}</span>
          </RadioGroupPrimitive.Item>
        ))}
      </RadioGroupPrimitive.Root>
    </MotionConfig>
  )
}
