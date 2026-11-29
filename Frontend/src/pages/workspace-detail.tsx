import { useParams } from "react-router";
import WorkspaceDetailClient from "@/components/assets/workspace-detail-client";

export default function WorkspaceDetailPage() {
  const { id = "" } = useParams();
  return <WorkspaceDetailClient workspaceId={id} />;
}
