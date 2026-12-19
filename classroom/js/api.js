// Requests to the Classroom API and to other Munetios APIs on the same origin (Drive, WebFilter, Meet).
// Every request times out, so nothing can load forever.
export class ApiError extends Error {
  constructor(code, status = 0, data = null) { super(code); this.code = code; this.status = status; this.data = data; }
}
let accountId = null;
export function setAccount(id) { accountId = id ? String(id) : null; }

export async function request(method, url, body, { timeout = 20000, headers = {}, raw = false } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const init = { method, credentials: "same-origin", cache: "no-store", signal: controller.signal, headers: { ...headers } };
  if (url.startsWith("/api/classroom/") && accountId) init.headers["X-Munetios-Classroom-Account"] = accountId;
  if (body !== undefined) {
    if (body instanceof Blob || body instanceof ArrayBuffer || ArrayBuffer.isView(body)) init.body = body;
    else { init.headers["Content-Type"] = "application/json"; init.body = JSON.stringify(body); }
  }
  let response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    throw new ApiError(controller.signal.aborted ? "timeout" : navigator.onLine === false ? "offline" : "network");
  } finally {
    clearTimeout(timer);
  }
  if (raw && response.ok) return response;
  const type = response.headers.get("content-type") || "";
  const data = type.includes("json") ? await response.json().catch(() => null) : null;
  // A setting the organization turned off: say so (the action's own message follows).
  if (response.status === 403) window.MunetiosOrgPolicies?.report(data?.error);
  if (!response.ok) throw new ApiError(data?.error || (response.status === 404 ? "notFound" : "serverError"), response.status, data);
  return data;
}

const BASE = "/api/classroom/v1";
export const api = {
  get: (path, options) => request("GET", BASE + path, undefined, options),
  post: (path, body = {}) => request("POST", BASE + path, body),
  put: (path, body = {}) => request("PUT", BASE + path, body),
  patch: (path, body = {}) => request("PATCH", BASE + path, body),
  del: path => request("DELETE", BASE + path),
};
