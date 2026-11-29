import { useNavigate } from "react-router"
import { toast } from "sonner"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import { ROUTES } from "@/lib/routes"
import { useSurface } from "@/lib/store"
import { cn } from "@/lib/utils"
import { AuthEdit, AuthTest } from "./auth-modals"
import { DeepFinish, DeepProgress, DeepStart } from "./deep-modals"
import { AddAsset, ReportPreview } from "./misc-modals"
import { GuidedAdd, ScanFinish, ScanNew, ScanProgress, ScanReview } from "./scan-modals"

const WIDE = new Set(["scan-review", "deep-start", "auth-edit", "report-preview"])

/** The single dialog every workflow renders into; the store decides which body shows. */
export function ModalHost() {
  const { modal, closeModal } = useSurface()
  const navigate = useNavigate()

  // Timers keep running after the dialog closes; completion raises a toast instead.
  const toBackground = () => {
    closeModal()
    navigate(ROUTES.assessments)
    toast("You can follow assessment progress here")
  }

  let body: React.ReactNode = null
  switch (modal?.type) {
    case "scan-new":
      body = <ScanNew initialMode={modal.mode} />
      break
    case "scan-progress":
      body = <ScanProgress toBackground={toBackground} />
      break
    case "scan-review":
      body = <ScanReview toBackground={toBackground} />
      break
    case "guided-add":
      body = <GuidedAdd />
      break
    case "scan-finish":
      body = <ScanFinish />
      break
    case "deep-start":
      body = <DeepStart key={modal.assetId} assetId={modal.assetId} />
      break
    case "deep-progress":
      body = <DeepProgress toBackground={toBackground} />
      break
    case "deep-finish":
      body = <DeepFinish />
      break
    case "auth-edit":
      body = <AuthEdit key={modal.profileId ?? "new"} profileId={modal.profileId} />
      break
    case "auth-test":
      body = <AuthTest profileId={modal.profileId} />
      break
    case "add-asset":
      body = <AddAsset />
      break
    case "report-preview":
      body = <ReportPreview />
      break
  }

  return (
    <Dialog open={modal !== null} onOpenChange={(open) => !open && closeModal()}>
      <DialogContent
        className={cn("gap-0 overflow-hidden p-0", WIDE.has(modal?.type ?? "") ? "sm:max-w-3xl" : "sm:max-w-xl")}
      >
        {body}
      </DialogContent>
    </Dialog>
  )
}
