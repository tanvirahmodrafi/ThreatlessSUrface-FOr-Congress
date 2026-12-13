import type * as React from "react"
import { Hint } from "@/components/surface/hint-button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"

type Option<T extends string> = T | { value: T; label: React.ReactNode }

/** A shadcn Select over a fixed list of string options. */
export function OptionSelect<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
  itemClassName,
  disabled,
  labelOnHover,
}: {
  value: T
  options: readonly Option<T>[]
  onChange: (value: T) => void
  label: string
  className?: string
  /** For each choice in the open list. */
  itemClassName?: string
  disabled?: boolean
  /** Shows the label as a hint, for a select with no visible one. */
  labelOnHover?: boolean
}) {
  const trigger = (
    <SelectTrigger aria-label={label} className={cn("text-xs", className)}>
      <SelectValue />
    </SelectTrigger>
  )
  return (
    <Select value={value} disabled={disabled} onValueChange={(v) => onChange(v as T)}>
      {labelOnHover ? <Hint text={label}>{trigger}</Hint> : trigger}
      <SelectContent>
        {options.map((o) => {
          const { value: v, label: l } = typeof o === "string" ? { value: o, label: o } : o
          return (
            <SelectItem key={v} value={v} className={itemClassName}>
              {l}
            </SelectItem>
          )
        })}
      </SelectContent>
    </Select>
  )
}
