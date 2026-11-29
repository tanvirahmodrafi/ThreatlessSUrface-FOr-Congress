/**
 * Product mode controls which sidebar sections and pages are visible.
 *
 * - "ctem": Threatless CTEM SaaS. Shows Command Center, Orgs, Workspaces,
 *   Admin, and Workspace settings. Hides raw engine tooling.
 * - "tango": Standalone Tango ASM. Shows everything.
 * - "continuum": Standalone Continuum scanner (future).
 *
 * Priority:
 * 1. localStorage.tl_product_mode (runtime toggle)
 * 2. import.meta.env.VITE_PRODUCT_MODE (build-time fallback)
 * 3. "ctem" (default)
 */

export type ProductMode = "ctem" | "tango" | "continuum"

const KEY = "tl_product_mode"
const VALID: ProductMode[] = ["ctem", "tango", "continuum"]

function isValid(v: unknown): v is ProductMode {
  return typeof v === "string" && VALID.includes(v as ProductMode)
}

export function getProductMode(): ProductMode {
  if (typeof window !== "undefined") {
    try {
      const stored = localStorage.getItem(KEY)
      if (isValid(stored)) return stored
    } catch {
      // Private window or blocked storage.
    }
  }
  const env = import.meta.env.VITE_PRODUCT_MODE
  if (isValid(env)) return env
  return "ctem"
}

export function setProductMode(mode: ProductMode): void {
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(KEY, mode)
    } catch {
      // Private window.
    }
  }
}
