import { useTheme } from "@/components/theme-provider"
import { cn } from "@/lib/utils"

/** The Threatless wordmark: the light-ink file on light backgrounds, the reverse on dark. */
export function Wordmark({ className }: { className?: string }) {
  const { theme } = useTheme()
  const variant = theme === "light" ? "light" : "dark"
  return <img src={`/threatless-wordmark-${variant}.svg`} alt="Threatless" className={cn("block h-auto", className)} />
}
