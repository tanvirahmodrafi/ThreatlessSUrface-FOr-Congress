import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import EngineSettingsPage from "@/pages/engine-settings"
import { SettingsPage as WorkspaceSettingsPage } from "@/pages/workspace"

/** Engine connection/config settings and the Surface workspace settings, on one page. */
export function SettingsPage() {
  return (
    <Tabs defaultValue="engine" className="gap-6">
      <TabsList>
        <TabsTrigger value="engine">Engine</TabsTrigger>
        <TabsTrigger value="workspace">Workspace</TabsTrigger>
      </TabsList>
      <TabsContent value="engine">
        <EngineSettingsPage />
      </TabsContent>
      <TabsContent value="workspace">
        <WorkspaceSettingsPage />
      </TabsContent>
    </Tabs>
  )
}
