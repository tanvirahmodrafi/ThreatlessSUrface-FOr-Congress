// Dates counted in whole days, so time zones never shift them.

const DAY_MS = 86_400_000

/** Days since 1970 for a date like "2026-12-13", with or without a time. */
export function dayNumber(date: string): number | null {
  const ms = Date.parse(`${date.slice(0, 10)}T00:00:00Z`)
  return Number.isNaN(ms) ? null : ms / DAY_MS
}

export function todayNumber() {
  const now = new Date()
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY_MS
}

/** "Dec 13" */
export const dayText = (day: number) => new Date(day * DAY_MS).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })

/** The same for a date as the server sends it, or "-" when there is none. */
export function shortDay(date: string) {
  const day = dayNumber(date)
  return day === null ? "-" : dayText(day)
}
