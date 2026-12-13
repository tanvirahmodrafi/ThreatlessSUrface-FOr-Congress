import * as React from "react"

const REST_MS = 50

/**
 * For charts with a details panel: the mark under the pointer lights up at once, and `onRest`
 * fires when the pointer stays on it, so crossing other marks on the way to the panel changes nothing.
 */
export function useRestingHover<T>(onRest: (mark: T) => void) {
  const [hovered, setHovered] = React.useState<T | null>(null)
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined)
  const stop = () => clearTimeout(timer.current)
  React.useEffect(() => () => clearTimeout(timer.current), [])
  return {
    hovered,
    enter: (mark: T) => {
      stop()
      setHovered(mark)
      timer.current = setTimeout(() => onRest(mark), REST_MS)
    },
    /** The pointer left one mark. */
    stop,
    /** The pointer left the chart. */
    clear: () => {
      stop()
      setHovered(null)
    },
  }
}

