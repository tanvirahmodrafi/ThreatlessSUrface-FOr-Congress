import { useTheme } from "@/components/theme-provider"
import { AnimatedThemeToggler } from "@/components/ui/animated-theme-toggler"
import { buttonVariants } from "@/components/ui/button"

/** The theme button used everywhere: Magic UI's animated toggler with this app's button styles and theme state. */
export function ThemeToggle({
  variant = "ghost",
  size = "icon",
  className,
  label,
}: {
  variant?: "default" | "outline" | "ghost"
  size?: "default" | "sm" | "icon"
  className?: string
  /** Visible text next to the icon. */
  label?: string
}) {
  const { theme, setTheme } = useTheme()
  return (
    <AnimatedThemeToggler
      theme={theme}
      onThemeChange={setTheme}
      duration={700}
      className={buttonVariants({ variant, size, className })}
      aria-label={label ?? (theme === "dark" ? "Switch to light theme" : "Switch to dark theme")}
    >
      {label}
    </AnimatedThemeToggler>
  )
}
