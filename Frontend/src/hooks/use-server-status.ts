import * as React from "react"
import { getServerInfo } from "@/lib/api/system"

export interface ServerStatus {
  /** null while the first check is in flight. */
  up: boolean | null
  version: string | null
  license: string | null
}

const POLL_MS = 60_000

/** Polls the Tango server's /server-info so the shell can show engine health. */
export function useServerStatus(): ServerStatus {
  const [status, setStatus] = React.useState<ServerStatus>(() => ({
    up: null,
    version: null,
    license: null,
  }))

  React.useEffect(() => {
    let mounted = true
    const check = async () => {
      try {
        const info = await getServerInfo()
        if (mounted) setStatus({ up: true, version: info.version, license: info.license ?? "open-source" })
      } catch {
        if (mounted) setStatus({ up: false, version: null, license: null })
      }
    }
    check()
    const id = setInterval(check, POLL_MS)
    return () => {
      mounted = false
      clearInterval(id)
    }
  }, [])

  return status
}
