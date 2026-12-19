// Requests to the Munetios Admin API (/api/admin/v1) and the app APIs the console uses with the administrator's own
// session (WebFilter and Classroom). Same-origin cookies only; JSON bodies; errors carry the server's error code.
const ADMIN = "/api/admin/v1";

export class ApiError extends Error {
  constructor(status, code, data) { super(code); this.status = status; this.code = code; this.data = data; }
}

export async function request(url, { method = "GET", body, signal } = {}) {
  let response;
  try {
    response = await fetch(url, {
      method, credentials: "same-origin", cache: "no-store",
      headers: body === undefined ? { Accept: "application/json" } : { "Content-Type": "application/json", Accept: "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal || AbortSignal.timeout(45000),
    });
  } catch (error) {
    throw new ApiError(0, error?.name === "TimeoutError" ? "timeout" : navigator.onLine === false ? "offline" : "network");
  }
  if (response.status === 204) return null;
  let data = null;
  try { data = await response.json(); } catch { /* empty or not JSON */ }
  if (!response.ok) throw new ApiError(response.status, data?.error || (response.status >= 500 ? "unavailable" : "invalidRequest"), data);
  return data;
}

export const api = (path, options) => request(ADMIN + path, options);
export const orgApi = (orgId, path = "", options) => api(`/orgs/${encodeURIComponent(orgId)}${path}`, options);
export const webfilter = (path, options) => request("/api/webfilter" + path, options);
export const classroom = (path, options) => request("/api/classroom/v1" + path, options);

// Builds a query string from defined, non-empty values.
export function query(params) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  const text = search.toString();
  return text ? "?" + text : "";
}

// Downloads a CSV export with the session cookie and saves it with its own file name.
export async function download(orgId, file, params) {
  const response = await fetch(`${ADMIN}/orgs/${encodeURIComponent(orgId)}/exports/${file}${query(params)}`, { credentials: "same-origin", cache: "no-store" });
  if (!response.ok) {
    let data = null;
    try { data = await response.json(); } catch { /* not JSON */ }
    throw new ApiError(response.status, data?.error || "unavailable", data);
  }
  const blob = await response.blob();
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = file;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
