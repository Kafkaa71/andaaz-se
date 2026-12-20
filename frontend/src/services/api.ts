const rawBase = (import.meta.env.VITE_API_BASE_URL ?? "/api").trim();
const trimmedBase = rawBase.replace(/\/+$/, "");

export const API_CREDENTIALS: RequestCredentials = /^https?:\/\//i.test(rawBase)
  ? "include"
  : "same-origin";

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  if (!trimmedBase) {
    return normalizedPath;
  }
  if (trimmedBase.endsWith("/api") && normalizedPath.startsWith("/api/")) {
    return `${trimmedBase}${normalizedPath.slice(4)}`;
  }
  if (trimmedBase.endsWith("/api") && normalizedPath === "/api") {
    return trimmedBase;
  }
  return `${trimmedBase}${normalizedPath}`;
}
