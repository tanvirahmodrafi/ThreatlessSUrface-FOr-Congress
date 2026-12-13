// Class names shared by the main top bar and the docs page's bar.

import { HOVER_TRAIL } from "@/lib/hover-trail"
import { cn } from "@/lib/utils"

/** Icon buttons in a top bar. */
export const BAR_ICON = "size-9 rounded-md text-muted-foreground hover:text-foreground"

/** A bar with a left side, a search field in the middle and buttons on the right. */
export const BAR_GRID =
  "grid h-[60px] grid-cols-[1fr_auto] items-center gap-6 px-4 md:grid-cols-[1fr_minmax(0,26rem)_1fr] md:px-6"

export const SEARCH_KEYS = /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘ + K" : "Ctrl + K"

/** Rows and groups in the search window. */
export const SEARCH_ROW = cn(HOVER_TRAIL, "bg-popover gap-3 px-3 py-2.5 text-[13px] hover:bg-muted")
export const SEARCH_GROUP = "px-2 pb-2 **:[[cmdk-group-heading]]:px-3 **:[[cmdk-group-heading]]:text-quiet"
