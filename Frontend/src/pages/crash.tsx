import { Link, useRouteError } from "react-router"
import { RotateCwIcon } from "lucide-react"
import { Wordmark } from "@/components/layout/wordmark"
import { DeadEnd } from "@/components/shared/dead-end"
import { Button } from "@/components/ui/button"
import { ROUTES } from "@/lib/routes"

/** Shown in place of a page that failed, with the sidebar still there. */
export function CrashPage() {
  const error = useRouteError()
  return (
    <DeadEnd mark="Error" title="This page crashed" tone="text-(--vivid-red)" detail={error instanceof Error ? error.message : undefined}>
      <Button className="h-11 px-5" onClick={() => window.location.reload()}>
        <RotateCwIcon /> Reload page
      </Button>
      <Button asChild variant="outline" className="h-11 px-5">
        <Link to={ROUTES.overview}>Go to overview</Link>
      </Button>
    </DeadEnd>
  )
}

/** The same, for when the app around the page failed too. */
export function AppCrashPage() {
  return (
    <div className="min-h-dvh bg-background px-6 py-8 sm:px-12">
      <Wordmark className="w-40" />
      <CrashPage />
    </div>
  )
}
