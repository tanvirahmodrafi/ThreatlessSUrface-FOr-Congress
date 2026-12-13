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

export const PAGE_SIZE = 20
export const PREVIEW_SIZE = 5

export function alertFeedQuery(list: boolean, yesterday: boolean) {
  const params = new URLSearchParams({ limit: String(list ? PAGE_SIZE : PREVIEW_SIZE) })
  if (list) {
    params.set("summary", "true")
    if (yesterday) params.set("period", "yesterday")
  }
  return params.toString()
}
