import * as React from "react"
import type { AlertItem } from "@/lib/api/intelligence"

type AlertsContextValue = {
  items: AlertItem[]
  unread: number
  enabled: boolean | null
  error: boolean
  refresh: () => Promise<void>
}

export const AlertsContext = React.createContext<AlertsContextValue | null>(null)

export function useAlerts() {
  const value = React.useContext(AlertsContext)
  if (!value) throw new Error("useAlerts must be used within an AlertsProvider")
  return value
}
