import { Link, useLocation } from "react-router"
import { ArrowLeftIcon } from "lucide-react"
import { DeadEnd } from "@/components/shared/dead-end"
import { Button } from "@/components/ui/button"
import { ROUTES } from "@/lib/routes"

export function NotFoundPage() {
  const { pathname } = useLocation()
  return (
    <DeadEnd mark="404" title="Page not found" detail={pathname}>
      <Button asChild className="h-11 px-5">
        <Link to={ROUTES.overview}>
          <ArrowLeftIcon /> Go to overview
        </Link>
      </Button>
    </DeadEnd>
  )
}
