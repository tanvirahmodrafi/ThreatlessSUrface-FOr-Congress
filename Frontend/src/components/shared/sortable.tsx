// A vertical list to drag into order. Rows follow the pointer and the others slide aside;
// rows also slide when `ids` changes by other means, such as move up and down buttons.

import * as React from "react"
import { MotionConfig, Reorder, useDragControls } from "motion/react"
import { cn } from "@/lib/utils"

const DragContext = React.createContext({ lift: () => {}, drop: () => {} })

const SLIDE = { type: "spring", stiffness: 520, damping: 42, mass: 0.8 } as const

export function SortableList({
  ids,
  onSort,
  renderItem,
  className,
  label,
}: {
  ids: string[]
  /** Called once, when the row is dropped. Must be stable. */
  onSort: (ids: string[]) => void
  /** Returns a `SortableItem` keyed by its id. */
  renderItem: (id: string) => React.ReactNode
  className?: string
  label: string
}) {
  // The order while dragging. It stays in here, so the page does no work until the drop.
  const [order, setOrder] = React.useState<string[] | null>(null)
  const latest = React.useRef<string[] | null>(null)
  const lifted = React.useRef(false)

  const change = (next: string[]) => {
    // Moved with the keyboard: there is no drop to wait for.
    if (!lifted.current) return onSort(next)
    latest.current = next
    setOrder(next)
  }
  const drag = React.useMemo(
    () => ({
      lift: () => {
        lifted.current = true
      },
      drop: () => {
        if (latest.current) onSort(latest.current)
        lifted.current = false
        latest.current = null
        setOrder(null)
      },
    }),
    [onSort],
  )

  const shown = order ?? ids
  return (
    <MotionConfig reducedMotion="user" transition={SLIDE}>
      <DragContext value={drag}>
        <Reorder.Group as="ul" axis="y" values={shown} onReorder={change} layoutScroll aria-label={label} className={className}>
          {shown.map(renderItem)}
        </Reorder.Group>
      </DragContext>
    </MotionConfig>
  )
}

/**
 * One row. Anything inside marked `data-drag-handle` starts a drag; a row without a handle
 * stays where the others put it. Style the lifted row with `group-data-[dragging]/sortable:`.
 */
export function SortableItem({ id, className, children }: { id: string; className?: string; children: React.ReactNode }) {
  const controls = useDragControls()
  const { lift, drop } = React.use(DragContext)
  const [dragging, setDragging] = React.useState(false)
  const moved = React.useRef(false)

  return (
    <Reorder.Item
      as="li"
      value={id}
      dragListener={false}
      dragControls={controls}
      dragMomentum={false}
      // The row's own buttons take the focus.
      tabIndex={-1}
      data-dragging={dragging || undefined}
      className={cn("group/sortable relative outline-none", className)}
      onPointerDown={(e) => {
        moved.current = false
        if (e.button === 0 && (e.target as Element).closest("[data-drag-handle]")) controls.start(e)
      }}
      onDragStart={() => {
        moved.current = true
        lift()
        setDragging(true)
      }}
      onDragEnd={() => {
        setDragging(false)
        drop()
      }}
      // Letting go of a row must not also click what is under the pointer.
      onClickCapture={(e) => {
        if (moved.current && e.detail > 0) {
          e.preventDefault()
          e.stopPropagation()
        }
        moved.current = false
      }}
    >
      {children}
    </Reorder.Item>
  )
}
