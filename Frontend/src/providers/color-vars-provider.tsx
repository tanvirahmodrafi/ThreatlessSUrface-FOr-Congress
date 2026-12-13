import * as React from "react";
import { presets } from "@/lib/theme-presets";

// Presets also list corner sizes, fonts and shadows. Only colours apply: the app keeps
// its own shape, whichever preset is picked.
const NOT_A_COLOR = /^(radius|font-|shadow)/;

function colorVars(styles: Record<string, string | undefined> = {}) {
  return Object.entries(styles)
    .filter(([key, value]) => value && !NOT_A_COLOR.test(key))
    .map(([key, value]) => `--${key}: ${value};`);
}

// Neutral shades, mixed from the preset's own text and surface colours. These go after
// the preset: many set --accent, our hover colour, to a second bright hue (often only in
// dark mode), which shows up as a stray colour trailing behind the mouse.
// --primary is the only accent; index.css derives the rest from it.
const NEUTRALS = [
  "--surface-2: color-mix(in oklab, var(--foreground) 3%, var(--card));",
  "--surface-3: color-mix(in oklab, var(--foreground) 8%, var(--card));",
  "--border-strong: color-mix(in oklab, var(--foreground) 15%, var(--border));",
  "--quiet: color-mix(in oklab, var(--muted-foreground) 80%, var(--background));",
  "--accent: var(--surface-3);",
  "--accent-foreground: var(--foreground);",
  "--sidebar-accent: color-mix(in oklab, var(--sidebar-foreground) 10%, var(--sidebar));",
  "--sidebar-accent-foreground: var(--sidebar-foreground);",
];

function getStored(key: string) {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(key);
}

function buildCss() {
  const presetName = getStored("tango_theme_preset");
  const preset = presetName ? presets[presetName] : undefined;

  const lightPrimary = getStored("tango_theme_light_primary");
  const lightSecondary = getStored("tango_theme_light_secondary");
  const darkPrimary = getStored("tango_theme_dark_primary");
  const darkSecondary = getStored("tango_theme_dark_secondary");

  const lightVars: string[] = [];
  const darkVars: string[] = [];

  if (preset) {
    lightVars.push(...colorVars(preset.light), ...NEUTRALS);
    darkVars.push(...colorVars(preset.dark), ...NEUTRALS);
  }

  if (lightPrimary) {
    lightVars.push(`--primary: ${lightPrimary};`);
    lightVars.push(`--ring: ${lightPrimary};`);
    lightVars.push(`--sidebar-primary: ${lightPrimary};`);
    lightVars.push(`--sidebar-ring: ${lightPrimary};`);
  }
  if (lightSecondary) {
    lightVars.push(`--secondary: ${lightSecondary};`);
  }
  if (darkPrimary) {
    darkVars.push(`--primary: ${darkPrimary};`);
    darkVars.push(`--ring: ${darkPrimary};`);
    darkVars.push(`--sidebar-primary: ${darkPrimary};`);
    darkVars.push(`--sidebar-ring: ${darkPrimary};`);
  }
  if (darkSecondary) {
    darkVars.push(`--secondary: ${darkSecondary};`);
  }

  const lightBlock = lightVars.length ? `html:not(.dark) { ${lightVars.join(" ")} }` : "";
  const darkBlock = darkVars.length ? `html.dark { ${darkVars.join(" ")} }` : "";
  const css = `${lightBlock}${darkBlock ? " " + darkBlock : ""}`;
  return css;
}

function applyCss(css: string) {
  if (typeof document === "undefined") return;
  let styleEl = document.getElementById("user-theme-colors") as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement("style");
    styleEl.id = "user-theme-colors";
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = css;
}

export function ColorVarsProvider() {
  // Before paint, so a reload never flashes the default colours.
  React.useLayoutEffect(() => {
    const css = buildCss();
    if (css) applyCss(css);

    const handler = () => {
      const updated = buildCss();
      applyCss(updated);
    };
    window.addEventListener("tango-theme-colors-updated", handler as EventListener);
    return () => {
      window.removeEventListener("tango-theme-colors-updated", handler as EventListener);
    };
  }, []);
  return null;
}
