import { http } from "./http";
import { API_PREFIX } from "@/lib/api/prefix";
import type {
  RegistryMetadata,
  RegistryMode,
  BinaryInstallResponse,
  WorkflowInstallResponse,
} from "@/lib/api-types/registry";

export async function getRegistryMetadata(params?: {
  registry_mode?: RegistryMode;
}): Promise<RegistryMetadata> {
  const registry_mode = params?.registry_mode ?? "direct-fetch";
  const res = await http.get(`${API_PREFIX}/registry-info`, {
    params: { registry_mode },
  });
  return (res.data || {}) as RegistryMetadata;
}

export async function installBinaries(params: {
  names?: string[];
  install_all?: boolean;
  install_optional?: boolean;
  registry_url?: string;
  registry_mode?: RegistryMode;
}): Promise<BinaryInstallResponse> {
  const body: Record<string, any> = {
    type: "binary",
  };
  if (Array.isArray(params.names) && params.names.length > 0) {
    body.names = params.names;
  }
  if (params.install_all) {
    body.install_all = true;
  }
  if (params.install_optional) {
    body.install_optional = true;
  }
  if (params.registry_url) {
    body.registry_url = params.registry_url;
  }
  if (params.registry_mode) {
    body.registry_mode = params.registry_mode;
  }
  const res = await http.post(`${API_PREFIX}/registry-install`, body);
  return res.data as BinaryInstallResponse;
}

export async function installWorkflow(source: string): Promise<WorkflowInstallResponse> {
  const body = { type: "workflow", source };
  const res = await http.post(`${API_PREFIX}/registry-install`, body);
  return res.data as WorkflowInstallResponse;
}
