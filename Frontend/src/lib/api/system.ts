import { http, getHttpBaseURL } from "./http";

export interface ServerInfo {
  message: string;
  version: string;
  repo: string;
  author: string;
  docs: string;
  license?: string;
}

export async function getServerInfo(): Promise<ServerInfo> {
  const baseURL = getHttpBaseURL();
  if (!baseURL) {
    throw new Error("0:API endpoint not configured");
  }
  const res = await http.get("/server-info");
  return res.data as ServerInfo;
}
