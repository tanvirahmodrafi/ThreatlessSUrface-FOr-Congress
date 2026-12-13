// Buttons that several page headers share.

import { ArrowLeftIcon, PlusIcon } from "lucide-react"
import { Link } from "react-router"
import { HintButton } from "@/components/surface/hint-button"
import { useSurface } from "@/lib/store"

export function NewScanButton() {
  const { openModal } = useSurface()
  return (
    <HintButton hint="Scan a domain for hosts and weaknesses" onClick={() => openModal({ type: "scan-new", mode: "Autopilot" })}>
      <PlusIcon /> New scan
    </HintButton>
  )
}

/** Back to the list a page belongs to. */
export function BackLink({ to, label }: { to: string; label: string }) {
  return (
    <HintButton asChild variant="outline" hint={`Back to all ${label.toLowerCase()}`}>
      <Link to={to}>
        <ArrowLeftIcon /> {label}
      </Link>
    </HintButton>
  )
}
