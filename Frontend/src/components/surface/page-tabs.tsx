// The tab strip under a page title. Goes inside <Tabs className="gap-5">, above the tab contents.

import * as React from "react"
import { TabsList, TabsTrigger } from "@/components/ui/tabs"

export function PageTabs({ tabs }: { tabs: readonly (readonly [value: string, label: React.ReactNode])[] }) {
  return (
    <div className="no-scrollbar overflow-x-auto overflow-y-hidden border-b pb-1.5">
      <TabsList variant="line" className="h-10 gap-1">
        {tabs.map(([value, label]) => (
          <TabsTrigger key={value} value={value} className="px-3 text-[13px]">
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
    </div>
  )
}
