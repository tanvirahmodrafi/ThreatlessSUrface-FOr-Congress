import * as React from "react"
import { useNavigate } from "react-router"
import { toast } from "sonner"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import { ROUTES } from "@/lib/routes"
import { useSurface } from "@/lib/store"
import { cn } from "@/lib/utils"
import { AddHost } from "./add-host"
import { AuthEdit, AuthTest } from "./auth-modals"
import { DeepProgress } from "./deep-modals"
import { DeepStart } from "./deep-start"
import { ReportPreview } from "./misc-modals"
import { ScanProgress } from "./scan-modals"
import { ScanNew } from "./scan-new"
import { ScanReview } from "./scan-review"

/** Windows that are not the usual size. The first four have the dark panel beside the form. */
const WIDTH: Record<string, string> = {
  "scan-new": "sm:max-w-4xl",
  "deep-start": "sm:max-w-4xl",
  "scan-review": "sm:max-w-5xl",
  "add-asset": "sm:max-w-3xl",
  "report-preview": "sm:max-w-3xl",
}

/** The single dialog every workflow renders into; the store decides which body shows. */
export function ModalHost() {
  const { modal, closeModal } = useSurface()
  const navigate = useNavigate()
  // Keeps the last body on screen while the window fades out; otherwise it collapses first.
  const [shown, setShown] = React.useState(modal)
  if (modal && modal !== shown) setShown(modal)

  // Timers keep running after the dialog closes; completion raises a toast instead.
  const toBackground = () => {
    closeModal()
    navigate(ROUTES.assessments)
    toast.info("You can follow assessment progress here")
  }

  let body: React.ReactNode = null
  switch (shown?.type) {
    case "scan-new":
      body = <ScanNew initialMode={shown.mode} />
      break
    // One window for both, so the running view can turn into the result.
    case "scan-progress":
    case "scan-finish":
      body = <ScanProgress toBackground={toBackground} />
      break
    case "scan-review":
      body = <ScanReview toBackground={toBackground} />
      break
    case "deep-start":
      body = <DeepStart key={shown.assetId} assetId={shown.assetId} />
      break
    case "deep-progress":
    case "deep-finish":
      body = <DeepProgress toBackground={toBackground} />
      break
    case "auth-edit":
      body = <AuthEdit key={shown.profileId ?? "new"} profileId={shown.profileId} />
      break
    case "auth-test":
      body = <AuthTest profileId={shown.profileId} />
      break
    case "add-asset":
      body = <AddHost />
      break
    case "report-preview":
      body = <ReportPreview />
      break
  }

  return (
    <Dialog open={modal !== null} onOpenChange={(open) => !open && closeModal()}>
      <DialogContent
        className={cn("gap-0 overflow-hidden p-0", WIDTH[shown?.type ?? ""] ?? "sm:max-w-2xl")}
      >
        {body}
      </DialogContent>
    </Dialog>
  )
}
