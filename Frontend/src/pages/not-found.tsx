import { Link } from "react-router"
import { ArrowLeftIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { EmptyState, Panel } from "@/components/surface/primitives"
import { ROUTES } from "@/lib/routes"

export function NotFoundPage() {
  return (
    <Panel>
      <EmptyState title="Page not found" description="This page does not exist." />
      <div className="flex justify-center pb-8">
        <Button asChild variant="outline">
          <Link to={ROUTES.overview}>
            <ArrowLeftIcon /> Back to overview
          </Link>
        </Button>
      </div>
    </Panel>
  )
}
