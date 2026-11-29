/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Tango server origin, e.g. http://localhost:8002. Empty means same origin. */
  readonly VITE_API_URL?: string
  /** "true" skips the login screen. */
  readonly VITE_DISABLE_LOGIN?: string
  readonly VITE_WORKSPACE_PREFIX_KEY?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
