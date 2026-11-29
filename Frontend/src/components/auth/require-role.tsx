import { Navigate } from "react-router"
import { useAuth } from "@/providers/auth-provider"
import { hasMinRole } from "@/hooks/use-role-guard"

export function RequireRole({
  minRole,
  children,
}: {
  minRole: string
  children: React.ReactNode
}) {
  const { user, isAuthenticated, isLoading } = useAuth()

  if (isLoading) return null
  if (!isAuthenticated || !user) return <Navigate to="/login" replace />
  if (!hasMinRole(user.role, minRole)) return <Navigate to="/" replace />

  return <>{children}</>
}
