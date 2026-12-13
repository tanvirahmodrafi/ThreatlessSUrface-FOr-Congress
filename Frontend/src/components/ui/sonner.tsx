import type * as React from "react"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CheckIcon, InfoIcon, Loader2Icon, TriangleAlertIcon, XIcon } from "lucide-react"
import { useTheme } from "@/components/theme-provider"

// The look lives in index.css under ".toaster", so every toast() call gets it.
// Its shape needs the icon: call toast.info(), not a plain toast().
export function Toaster(props: ToasterProps) {
  const { theme } = useTheme()

  return (
    <>
      <MeltFilter />
      <Sonner
        theme={theme as ToasterProps["theme"]}
        className="toaster"
        duration={5000}
        expand
        gap={10}
        icons={{
          success: <CheckIcon strokeWidth={3.25} />,
          info: <InfoIcon strokeWidth={2.75} />,
          warning: <TriangleAlertIcon strokeWidth={2.75} />,
          error: <XIcon strokeWidth={3.25} />,
          loading: <Loader2Icon strokeWidth={3} className="animate-spin" />,
        }}
        style={{ "--width": "392px" } as React.CSSProperties}
        {...props}
      />
    </>
  )
}

/** Blurs a shape and cuts it sharp again, which rounds its corners and fills its inner ones. The text is drawn back on top. */
function MeltFilter() {
  return (
    <svg aria-hidden className="absolute size-0">
      <filter id="toast-melt" x="-5%" y="-10%" width="110%" height="120%" colorInterpolationFilters="sRGB">
        <feGaussianBlur in="SourceAlpha" stdDeviation="7" />
        <feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -8.5" result="shape" />
        <feFlood style={{ floodColor: "var(--toast-surface)" }} />
        <feComposite in2="shape" operator="in" result="base" />
        <feComposite in="SourceGraphic" in2="base" operator="atop" />
      </filter>
    </svg>
  )
}
