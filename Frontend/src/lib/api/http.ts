import axios, { type AxiosInstance, type AxiosResponse } from "axios";
import { getActiveOrgUUID, isOrgScopedPath } from "./active-org";
import { API_PREFIX } from "@/lib/api/prefix";

function resolveBaseURL(): string {
  const normalize = (raw: string): string => {
    const trimmed = raw.trim().replace(/\/+$/, "");
    if (!trimmed) return "";
    if (trimmed === API_PREFIX) return "";
    if (trimmed.endsWith(API_PREFIX)) {
      return trimmed.slice(0, Math.max(0, trimmed.length - API_PREFIX.length)).replace(/\/+$/, "");
    }
    return trimmed;
  };

  if (typeof window !== "undefined") {
    const saved = localStorage.getItem("tango_api_endpoint");
    if (saved) {
      const normalized = normalize(saved);
      if (normalized.startsWith("/")) return window.location.origin;
      return normalized;
    }
  }
  const envUrl = import.meta.env.VITE_API_URL;
  if (envUrl) {
    const normalized = normalize(envUrl);
    if (typeof window !== "undefined" && normalized.startsWith("/")) return window.location.origin;
    return normalized;
  }
  if (typeof window !== "undefined") return window.location.origin;
  return "";
}

export const http: AxiosInstance = axios.create({
  baseURL: resolveBaseURL(),
  headers: { "Content-Type": "application/json" },
  withCredentials: true,
});

http.interceptors.request.use((config) => {
  if (typeof window !== "undefined") {
    const token = localStorage.getItem("tango_token");
    if (token) {
      config.headers = config.headers || {};
      (config.headers as Record<string, string>)["Authorization"] = `Bearer ${token}`;
    }
  }

  // Scope org-aware list endpoints to the active org. Doing it here rather than
  // in each API module means every existing list page picks the filter up with
  // no change. An explicit `org` on the call always wins, and no active org
  // means no param at all - the response then spans every org.
  if (typeof config.url === "string" && config.url.startsWith(`${API_PREFIX}/`)) {
    const params = (config.params || {}) as Record<string, unknown>;
    if (typeof params.org === "undefined" && isOrgScopedPath(config.url.slice(API_PREFIX.length))) {
      const orgUUID = getActiveOrgUUID();
      if (orgUUID) {
        config.params = { ...params, org: orgUUID };
      }
    }
  }
  return config;
});

// The engine allows 120 requests a minute per user. Polling a scan while the
// live data refreshes every workspace can pass that briefly, so a 429 waits as
// long as the server's Retry-After says (capped) and tries again, instead of
// failing whatever was loading.
const MAX_RATE_LIMIT_RETRIES = 3;
const MAX_RETRY_WAIT_MS = 15_000;

function retryDelayMs(retryAfter: unknown, attempt: number): number {
  const seconds = Number(retryAfter);
  const base = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 1000 * 2 ** attempt;
  // Spread out the requests that were refused together.
  return Math.min(MAX_RETRY_WAIT_MS, base) + Math.random() * 500;
}

http.interceptors.response.use(
  (response: AxiosResponse) => response,
  async (error) => {
    const status = error?.response?.status;
    const config = error?.config as (typeof error.config & { __rateLimitRetries?: number }) | undefined;
    if (status === 429 && config) {
      const attempt = config.__rateLimitRetries ?? 0;
      if (attempt < MAX_RATE_LIMIT_RETRIES) {
        config.__rateLimitRetries = attempt + 1;
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs(error.response.headers?.["retry-after"], attempt)));
        return http.request(config);
      }
    }
    const message =
      error?.response?.data?.message ||
      error?.message ||
      "Request failed";
    if (status === 401 && typeof window !== "undefined") {
      const msg = String(message).toLowerCase();
      if (msg.includes("api key")) {
        return Promise.reject(new Error(`${status || 0}:${message}`));
      }
      // The engine answers a wrong current password with 401 too. That is a
      // typo in a form, not an expired session, so it must not sign the user out.
      const url = String(error?.config?.url ?? "");
      if (url.endsWith("/product/change-password") && msg.includes("current password")) {
        return Promise.reject(new Error(`${status || 0}:${message}`));
      }
      localStorage.setItem("tango_force_logged_out", "true");
      localStorage.removeItem("tango_token");
      // A stale token on the public docs page must not bounce the visitor to
      // the sign-in screen; they did not need to be signed in.
      const onDocs = window.location.pathname === "/docs" || window.location.pathname.startsWith("/docs/");
      // With the local auth gate disabled (VITE_DISABLE_LOGIN) there is no
      // sign-in screen to reach and isAuthenticated stays true, so a hard
      // redirect here fights the login route and loops forever. Let the 401
      // surface to the caller instead.
      const authDisabled =
        import.meta.env.DEV && import.meta.env.VITE_DISABLE_LOGIN === "true";
      if (!authDisabled && window.location.pathname !== "/login" && !onDocs) {
        window.location.href = "/login";
      }
    }
    return Promise.reject(new Error(`${status || 0}:${message}`));
  }
);

export function getHttpBaseURL(): string {
  return (http.defaults.baseURL as string) || "";
}
