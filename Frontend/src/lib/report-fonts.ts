// The app's fonts, written into the report file so it looks the same on any computer.
// Loaded only when a report is made.

import mono from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?inline"
import sans from "@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2?inline"

const face = (family: string, weights: string, url: string) =>
  `@font-face{font-family:"${family}";font-weight:${weights};src:url("${url}") format("woff2")}`

export const REPORT_FONTS = face("Manrope", "200 800", sans) + face("JetBrains Mono", "100 800", mono)
