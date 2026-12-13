import * as React from "react"
import { usePage, usePageSize } from "@/hooks/use-load"
import { useSurface } from "@/lib/store"
import { delay } from "@/lib/utils"

/** Search, paging and refresh for a `RecordTable` over data the store already holds. `filter` names whatever else narrows the rows. */
export function useListControls(filter = "") {
  const { refresh } = useSurface()
  const [search, setSearch] = React.useState("")
  const [pageSize, setPageSize] = usePageSize()
  const [page, setPage] = usePage(`${filter}|${search}`)
  const [refreshing, setRefreshing] = React.useState(false)
  const onRefresh = async () => {
    setRefreshing(true)
    await Promise.all([refresh(), delay(400)])
    setRefreshing(false)
  }
  return {
    query: search.trim().toLowerCase(),
    table: {
      loading: false,
      refreshing,
      error: null,
      onRefresh: () => void onRefresh(),
      page,
      onPage: setPage,
      pageSize,
      onPageSize: setPageSize,
    },
    search,
    setSearch,
  }
}
