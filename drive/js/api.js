// HTTP client for /api/drive/v1: JSON, request cancellation, and retries with exponential backoff.
import { state } from "./state.js";
import { guestRequest } from "./guest.js";
const BASE = "/api/drive/v1";

export class ApiError extends Error {
    constructor(code, status, data = {}) { super(code); this.code = code; this.status = status; this.data = data; }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export const backoff = attempt => Math.min(30_000, 500 * 2 ** attempt) * (0.75 + Math.random() * 0.5);

// GETs (and requests marked retry: true) are retried on network errors, 429, and 5xx.
export async function request(method, path, { body, signal, retry = method === "GET", attempts = 4, headers = {}, raw = false } = {}) {
    if (state.guest) {
        try { return await guestRequest(method, path, body, signal); }
        catch (error) {
            if (signal?.aborted || error.name === "AbortError") throw new ApiError("aborted", 0);
            if (error.code) throw new ApiError(error.code, error.status || 400);
            throw error;
        }
    }
    const accountId = state.account?.id;
    const transfer = path === "/folders/path" || path === "/uploads" || path.startsWith("/uploads/");
    for (let attempt = 0; ; attempt++) {
        if (transfer && (state.guest || state.account?.id !== accountId)) throw new ApiError("accountLocked", 401);
        if (signal?.aborted) throw new ApiError("aborted", 0);
        let response;
        try {
            const init = { method, credentials: "same-origin", signal, headers: { ...headers } };
            if (body instanceof Blob || body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
                init.body = body;
                init.headers["content-type"] ||= "application/octet-stream";
            } else if (body !== undefined) {
                init.body = JSON.stringify(body);
                init.headers["content-type"] = "application/json";
            }
            response = await fetch(BASE + path, init);
        } catch (error) {
            if (error?.name === "AbortError" || signal?.aborted) throw new ApiError("aborted", 0);
            if (!retry || attempt >= attempts - 1) throw new ApiError(navigator.onLine === false ? "offline" : "network", 0);
            await sleep(backoff(attempt));
            continue;
        }
        // Large transfers can span a full rate-limit window. Honor the server's reset time.
        if (transfer && response.status === 429 && attempt < attempts - 1) {
            const delay = Number(response.headers.get("retry-after")) * 1000;
            if (delay > 0 && Number.isFinite(delay)) {
                const until = Date.now() + delay;
                while (Date.now() < until) {
                    if (signal?.aborted || state.guest || state.account?.id !== accountId) throw new ApiError("aborted", 0);
                    await sleep(Math.min(1000, until - Date.now()));
                }
                continue;
            }
        }
        if ((response.status === 429 || response.status >= 500) && retry && attempt < attempts - 1) {
            // Someone is waiting on this request: wait at most a few seconds between tries, then report the error.
            const after = Number(response.headers.get("retry-after"));
            await sleep(after > 0 ? Math.min(5_000, after * 1000) : backoff(attempt));
            continue;
        }
        if (raw && response.ok) return response;
        const data = (response.headers.get("content-type") || "").includes("json") ? await response.json().catch(() => ({})) : {};
        // A setting the organization turned off: say so (the action's own message follows).
        if (!response.ok && (response.status === 403 || response.status === 413)) window.MunetiosOrgPolicies?.report(data.error);
        if (!response.ok) throw new ApiError(data.error || "unavailable", response.status, data);
        return data;
    }
}

export const get = (path, options) => request("GET", path, options);
export const post = (path, body, options) => request("POST", path, { ...options, body: body ?? {} });
export const patch = (path, body, options) => request("PATCH", path, { ...options, body });
export const put = (path, body, options) => request("PUT", path, { ...options, body });
export const del = (path, options) => request("DELETE", path, options);
export const contentUrl = (id, { version = null, download = false } = {}) => `${BASE}/items/${id}/content${version || download ? "?" : ""}${version ? "version=" + encodeURIComponent(version) : ""}${version && download ? "&" : ""}${download ? "download=1" : ""}`;
export const query = params => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== "" && value !== false) search.set(key, value === true ? "1" : String(value));
    const text = search.toString();
    return text ? "?" + text : "";
};
