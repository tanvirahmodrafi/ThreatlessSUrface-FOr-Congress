/**
 * Open and close motion shared by menus, popovers and select lists: a quick start
 * that settles gently, and a shorter exit. Overrides the faster defaults.
 */
export const PANEL_MOTION =
  "duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] data-open:zoom-in-[0.97] data-closed:zoom-out-[0.98] data-closed:duration-150 data-closed:ease-out motion-reduce:animate-none!"

/**
 * The same for windows, as a fade only: scaling redraws their text at the end, which shows as a
 * small jump. Staying on its own layer keeps the letters drawn one way throughout.
 */
export const WINDOW_MOTION =
  "will-change-transform duration-200 ease-out data-closed:duration-150 motion-reduce:animate-none!"
