import * as React from "react"
import { delay, errorText } from "@/lib/utils"

// A refresh shows placeholders at least this long, so a fast answer does not just flicker.
const MIN_REFRESH_MS = 400

/**
 * Loads data when `load` changes, and again on `reload` (quiet, after a change) or
 * `refresh` (asked for by the user, so it reports `refreshing`). Keeps the previous data
 * meanwhile, and ignores answers that arrive after a newer request.
 * `load` must be stable: a module function or a `useCallback`.
 */
export function useLoad<T>(load: () => Promise<T>) {
  // `by` is the load function the user refreshed; a new page or search is not a refresh.
  const [trigger, setTrigger] = React.useState<{ by: unknown }>({ by: null })
  const request = React.useMemo(() => ({ load, manual: trigger.by === load }), [load, trigger])
  const [state, setState] = React.useState<{ data?: T; error: string | null; done: unknown }>({ error: null, done: null })

  React.useEffect(() => {
    let current = true
    const answer = request.manual
      ? Promise.all([request.load(), delay(MIN_REFRESH_MS)]).then(([data]) => data)
      : request.load()
    answer.then(
      (data) => current && setState({ data, error: null, done: request }),
      (err) => current && setState((s) => ({ ...s, error: errorText(err), done: request })),
    )
    return () => {
      current = false
    }
  }, [request])

  const reload = React.useCallback(() => setTrigger({ by: null }), [])
  const refresh = React.useCallback(() => setTrigger({ by: load }), [load])
  const loading = state.done !== request
  return { data: state.data, error: state.error, loading, refreshing: loading && request.manual, reload, refresh }
}

/** Page number that goes back to the first page whenever `filters` changes. */
export function usePage(filters: string) {
  const [state, setState] = React.useState({ page: 0, filters })
  if (state.filters !== filters) setState({ page: 0, filters })
  const setPage = React.useCallback((page: number) => setState((s) => ({ ...s, page })), [])
  return [state.filters === filters ? state.page : 0, setPage] as const
}

export const PAGE_SIZES = [10, 20, 30, 40, 50]
const PAGE_SIZE_KEY = "tango_table_page_size"

/** Rows per page, remembered in this browser and shared by every table that offers the choice. */
export function usePageSize() {
  const [size, setSize] = React.useState(() => {
    const saved = Number(localStorage.getItem(PAGE_SIZE_KEY))
    return PAGE_SIZES.includes(saved) ? saved : 20
  })
  const save = React.useCallback((next: number) => {
    setSize(next)
    localStorage.setItem(PAGE_SIZE_KEY, String(next))
  }, [])
  return [size, save] as const
}

/** True once `active` has lasted `ms`, so quick loads show no placeholder at all. */
export function useSlow(active: boolean, ms = 300) {
  const [slow, setSlow] = React.useState(false)
  React.useEffect(() => {
    if (!active) return
    const timer = setTimeout(() => setSlow(true), ms)
    return () => {
      clearTimeout(timer)
      setSlow(false)
    }
  }, [active, ms])
  return active && slow
}

/** The value, once it has stopped changing for `ms`. */
export function useDebounced<T>(value: T, ms = 300) {
  const [settled, setSettled] = React.useState(value)
  React.useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}
