import { useTheme } from "@/components/theme-provider"
import { cn } from "@/lib/utils"

/** The Threatless wordmark: the light-ink file on light backgrounds, the reverse on dark. */
export function Wordmark({ className, onDark }: { className?: string; /** On a surface that is dark in both themes. */ onDark?: boolean }) {
  const { theme } = useTheme()
  const variant = theme === "light" && !onDark ? "light" : "dark"
  return <img src={`/threatless-wordmark-${variant}.svg`} alt="Threatless" className={cn("block h-auto", className)} />
}
