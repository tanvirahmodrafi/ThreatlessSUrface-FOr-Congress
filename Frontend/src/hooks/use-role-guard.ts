import { useAuth } from "@/providers/auth-provider"

const ROLE_LEVELS: Record<string, number> = {
  viewer: 1,
  analyst: 2,
  admin: 3,
  super_admin: 4,
}

export function roleLevel(role: string | undefined): number {
  return ROLE_LEVELS[role ?? ""] ?? 0
}

export function hasMinRole(userRole: string | undefined, minRole: string): boolean {
  return roleLevel(userRole) >= roleLevel(minRole)
}

export function useRoleGuard(minRole: string): { allowed: boolean; role: string } {
  const { user } = useAuth()
  const role = user?.role ?? ""
  return { allowed: hasMinRole(role, minRole), role }
}
