// Munetios Meet API client. Every request is same-origin; the participant secret travels in a header,
// never in a URL. The event stream is read with fetch() so the header can be sent.
const BASE = "/api/meet/v1";

export class ApiError extends Error {
  constructor(code, status, data = {}) { super(code); this.code = code; this.status = status; this.data = data; }
}

async function request(method, path, { body, participant, raw, headers = {}, signal } = {}) {
  let response;
  try {
    response = await fetch(BASE + path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      signal,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(participant ? { "X-Meet-Participant": `${participant.pid}.${participant.secret}` } : {}),
        ...headers,
      },
      body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new ApiError(navigator.onLine ? "network" : "offline", 0);
  }
  if (response.status === 204) return null;
  const type = response.headers.get("content-type") || "";
  const data = type.includes("application/json") ? await response.json().catch(() => ({})) : await response.blob();
  if (!response.ok) {
    const retry = Number(response.headers.get("retry-after")) || 0;
    throw new ApiError(data?.error || (response.status === 429 ? "rateLimited" : "unavailable"), response.status, { ...data, retryAfter: retry });
  }
  return data;
}

export const api = {
  config: () => request("GET", "/config"),
  dashboard: () => request("GET", "/dashboard"),
  meeting: code => request("GET", `/meetings/${encodeURIComponent(code)}`),
  createMeeting: body => request("POST", "/meetings", { body }),
  updateMeeting: (code, body) => request("POST", `/meetings/${encodeURIComponent(code)}/update`, { body }),
  deleteMeeting: code => request("DELETE", `/meetings/${encodeURIComponent(code)}`),
  invitations: code => request("GET", `/meetings/${encodeURIComponent(code)}/invitations`),
  invite: (code, emails, expiresInHours) => request("POST", `/meetings/${encodeURIComponent(code)}/invitations`, { body: { emails, expiresInHours } }),
  revokeInvitation: id => request("POST", `/invitations/${encodeURIComponent(id)}/revoke`, { body: {} }),
  respondInvitation: (id, response) => request("POST", `/invitations/${encodeURIComponent(id)}/respond`, { body: { response } }),
  join: (code, body) => request("POST", `/meetings/${encodeURIComponent(code)}/join`, { body }),
  saved: () => request("GET", "/saved"),
  saveLink: (code, label) => request("POST", "/saved", { body: { code, label } }),
  removeSaved: code => request("DELETE", `/saved/${encodeURIComponent(code)}`),
  preferences: () => request("GET", "/preferences"),
  savePreferences: prefs => request("PUT", "/preferences", { body: { prefs } }),
  blocked: () => request("GET", "/blocked"),
  block: body => request("POST", "/blocked", { body }),
  unblock: id => request("DELETE", `/blocked/${encodeURIComponent(id)}`),
  recordings: () => request("GET", "/recordings"),
  addRecording: body => request("POST", "/recordings", { body }),
  deleteRecording: id => request("DELETE", `/recordings/${encodeURIComponent(id)}`),
  clearHistory: () => request("DELETE", "/history"),
  clearData: () => request("DELETE", "/data"),
};

// One joined (or waiting) participant: actions plus a self-healing event stream.
export class MeetingSession {
  constructor(code, joinResult) {
    this.code = code;
    this.participant = { pid: joinResult.pid, secret: joinResult.secret };
    this.rtc = joinResult.rtc;
    this.listeners = new Set();
    this.stateListeners = new Set();
    this.controller = null;
    this.closed = false;
    this.connected = false;
    this.attempt = 0;
    this.retryTimer = null;
  }
  path(suffix) { return `/meetings/${encodeURIComponent(this.code)}${suffix}`; }
  post(suffix, body) { return request("POST", this.path(suffix), { body: body ?? {}, participant: this.participant }); }
  get(suffix) { return request("GET", this.path(suffix), { participant: this.participant }); }
  on(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  onConnection(listener) { this.stateListeners.add(listener); return () => this.stateListeners.delete(listener); }
  setConnected(value, reason) {
    if (this.connected === value) return;
    this.connected = value;
    for (const listener of this.stateListeners) listener(value, reason);
  }
  emit(event) { for (const listener of this.listeners) { try { listener(event); } catch (error) { console.error(error); } } }

  async open() {
    if (this.closed) return;
    clearTimeout(this.retryTimer);
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    let response;
    try {
      response = await fetch(BASE + this.path("/stream"), {
        headers: { "X-Meet-Participant": `${this.participant.pid}.${this.participant.secret}`, Accept: "text/event-stream" },
        cache: "no-store", credentials: "same-origin", signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      return this.retry("network");
    }
    if (response.status === 401 || response.status === 404) {
      this.setConnected(false, "gone");
      this.emit({ type: "sessionGone" });
      return;
    }
    if (!response.ok || !response.body) return this.retry("server");
    this.attempt = 0;
    this.setConnected(true);
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let index;
        while ((index = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          const data = block.split("\n").filter(line => line.startsWith("data: ")).map(line => line.slice(6)).join("\n");
          if (!data) continue;
          let event;
          try { event = JSON.parse(data); } catch { continue; }
          this.emit(event);
        }
      }
    } catch { /* aborted or network error */ }
    if (controller.signal.aborted || this.closed) return;
    this.retry("closed");
  }
  retry(reason) {
    if (this.closed) return;
    this.setConnected(false, reason);
    const delay = Math.min(10000, 500 * 2 ** this.attempt) + Math.random() * 400;
    this.attempt++;
    this.retryTimer = setTimeout(() => void this.open(), navigator.onLine ? delay : 1500);
  }
  reconnectNow() { if (!this.closed && !this.connected) { this.attempt = 0; void this.open(); } }
  async leave() {
    this.closed = true;
    clearTimeout(this.retryTimer);
    try { await this.post("/leave"); } catch { /* the server removes us after the grace period */ }
    this.controller?.abort();
  }
  close() { this.closed = true; clearTimeout(this.retryTimer); this.controller?.abort(); }
  // Attachments go up as raw bytes; their name travels encoded in a header.
  upload(file) {
    return request("POST", this.path("/attachments"), { raw: file, participant: this.participant, headers: { "Content-Type": file.type || "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) } });
  }
  async attachmentUrl(id) {
    const blob = await request("GET", this.path(`/attachments/${encodeURIComponent(id)}`), { participant: this.participant });
    return URL.createObjectURL(blob);
  }
  async pictureUrl(pid) {
    const blob = await request("GET", this.path(`/participants/${encodeURIComponent(pid)}/picture`), { participant: this.participant });
    return URL.createObjectURL(blob);
  }
}

export function sendBeaconLeave(session) {
  // Best effort when the tab closes: fetch with keepalive carries the participant header.
  try {
    fetch(BASE + session.path("/leave"), { method: "POST", keepalive: true, credentials: "same-origin", headers: { "Content-Type": "application/json", "X-Meet-Participant": `${session.participant.pid}.${session.participant.secret}` }, body: "{}" });
  } catch { /* ignored */ }
}
