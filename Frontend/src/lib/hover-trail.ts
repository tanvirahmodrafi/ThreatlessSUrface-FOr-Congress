/**
 * Rows light up instantly and fade slowly, so sweeping the mouse down a list
 * leaves a soft trail. Pair it with a hover background. The data variants give
 * command lists (`data-selected`) and menus (`data-highlighted`), which mark the
 * current row themselves, the same instant response.
 *
 * Two rules keep it to one clean fade:
 * - Give the row the solid colour of the surface it sits on (`bg-card`, `bg-popover`).
 *   Fading to transparent can dip darker than the background at the end in dark mode.
 * - Never put another colour transition on something inside the row. It restarts while
 *   the row fades and finishes late, which looks like a second trail.
 */
export const HOVER_TRAIL =
  "transition-colors duration-500 delay-75 ease-out hover:duration-0 hover:delay-0 data-[selected=true]:duration-0 data-[selected=true]:delay-0 data-highlighted:duration-0 data-highlighted:delay-0 motion-reduce:transition-none"
