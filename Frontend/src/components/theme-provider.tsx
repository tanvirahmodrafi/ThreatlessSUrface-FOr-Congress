// Minimal light/dark theme context. The `dark` class on <html> drives the
// Tailwind dark variant; the choice is remembered per browser.

import * as React from "react"

export type Theme = "light" | "dark"

const STORAGE_KEY = "tl-theme"

interface ThemeContextValue {
  theme: Theme
  // Same as `theme`: there is no "system" mode, so the resolved value never
  // differs. Kept so code written against next-themes reads unchanged.
  resolvedTheme: Theme
  setTheme: (theme: Theme) => void
}

const ThemeContext = React.createContext<ThemeContextValue | null>(null)

function storedTheme(): Theme {
  try {
    return localStorage.getItem(STORAGE_KEY) === "light" ? "light" : "dark"
  } catch {
    return "dark"
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = React.useState<Theme>(storedTheme)

  React.useLayoutEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark")
    document.documentElement.style.colorScheme = theme
    try {
      localStorage.setItem(STORAGE_KEY, theme)
    } catch {
      // Storage may be unavailable; the theme still applies for this session.
    }
  }, [theme])

  const value = React.useMemo(() => ({ theme, resolvedTheme: theme, setTheme }), [theme])
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeContextValue {
  const ctx = React.useContext(ThemeContext)
  if (!ctx) throw new Error("useTheme must be used inside <ThemeProvider>")
  return ctx
}
