import type { ProductUser } from "@/lib/api/product"

export function intelligenceAccountKey(
  user: ProductUser | null,
  isAuthenticated: boolean,
  isLoading: boolean,
  isMock: boolean,
) {
  if (isLoading || !isAuthenticated || isMock || !user || user.status !== "active" || user.uuid === "guest" || !user.uuid || !user.org_uuid) return null
  return `${user.org_uuid}:${user.uuid}`
}
