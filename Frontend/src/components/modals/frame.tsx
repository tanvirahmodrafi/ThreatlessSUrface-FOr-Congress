// Shared dialog furniture: the frame every modal renders into, and form fields.

import type * as React from "react"
import { SmoothHeight } from "@/components/shared/smooth-height"
import { DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"

/** Scrolls when its content is too tall. */
function Body({ children }: { children: React.ReactNode }) {
  return (
    <SmoothHeight>
      <div className="max-h-[calc(86vh-12rem)] overflow-y-auto overscroll-contain">
        <div className="px-5 py-5">{children}</div>
      </div>
    </SmoothHeight>
  )
}

export function Frame({
  title,
  subtitle,
  children,
  footer,
}: {
  title: React.ReactNode
  subtitle: React.ReactNode
  children: React.ReactNode
  footer?: React.ReactNode
}) {
  return (
    <>
      <div className="px-5 pt-5 pr-12">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="mt-1 [overflow-wrap:anywhere]">{subtitle}</DialogDescription>
      </div>
      <Body>{children}</Body>
      {footer && <div className="flex flex-wrap justify-end gap-2 px-5 pb-5">{footer}</div>}
    </>
  )
}

export function Field({
  label,
  hint,
  htmlFor,
  className,
  children,
}: {
  label: React.ReactNode
  hint?: React.ReactNode
  htmlFor?: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-2 [&_[data-slot=input]]:h-9! [&_[data-slot=select-trigger]]:h-9! [&_[data-slot=select-trigger]]:w-full",
        className,
      )}
    >
      <Label htmlFor={htmlFor} className="text-xs">
        {label}
      </Label>
      {children}
      {hint && <div className="text-[11px] leading-relaxed text-quiet">{hint}</div>}
    </div>
  )
}
