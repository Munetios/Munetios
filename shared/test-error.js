/*!
 * testError(): a developer tool for checking how Munetios apps handle failing requests.
 *
 *   testError()             API calls fail in this tab. For fetch, the status is 503.
 *   testError("signedOut")  The session acts as invalid: the account still shows as signed in,
 *                           but account and sync requests fail with 401.
 *   testError("lowConnection")  A weak connection: API calls take 1.2 to 3 seconds, and about one
 *                           in four fails with a network error ("Failed to fetch").
 *   testError(false)        Back to normal.
 *   simulateErrors(...)    Same controls if another script replaces testError.
 *   ?testError=1            Start with API errors when opening the page.
 *
 * Covers fetch, XMLHttpRequest, sendBeacon, EventSource and WebSocket calls to /api on this
 * site and to other sites. The app shell and local assets can still load. The setting lasts
 * through reloads in this tab when session storage is available.
 * Load this before other scripts so every request goes through it.
 */
(() => {
  "use strict";
  const installed = Symbol.for("munetios.errorSimulator.installed");
  if (window[installed]) return;
  const KEY = "munetios-test-error";
  const OLD_AI_KEY = "munetios-ai-test-error";
  const write = value => { try { value ? sessionStorage.setItem(KEY, value) : sessionStorage.removeItem(KEY); } catch {} };
  function read() {
    try { return sessionStorage.getItem(KEY) || ""; } catch { return null; }
  }

  let setting = read() || "";
  try {
    // Browsers can copy session storage into a window opened with an opener.
    if (setting && setting === window.opener?.sessionStorage.getItem(KEY)) {
      setting = "";
      write("");
    }
  } catch {}
  let mode = setting.split(":")[0];
  const failing = () => mode === "true" || mode === "signedOut";
  const weak = () => mode === "lowConnection";
  const lag = () => new Promise(resolve => setTimeout(resolve, 1200 + Math.random() * 1800));
  function storeMode() {
    // The suffix identifies this tab's stored setting. It isn't a security token.
    write(mode ? `${mode}:${Date.now()}-${Math.random()}` : "");
  }
  const url = new URL(location.href);
  const fromUrl = url.searchParams.get("testError") === "1";
  let legacy = false;
  try {
    legacy = sessionStorage.getItem(OLD_AI_KEY) === "1";
    sessionStorage.removeItem(OLD_AI_KEY);
  } catch {}
  if (fromUrl || legacy) {
    mode = "true";
    storeMode();
    if (fromUrl) {
      url.searchParams.delete("testError");
      try { history.replaceState(history.state, "", url); } catch {}
    }
  }

  const parse = input => {
    try { return new URL(typeof input === "string" ? input : input?.url || String(input), document.baseURI); } catch { return null; }
  };
  const isApiRequest = input => {
    const url = parse(input);
    if (!url || !/^(?:https?|wss?):$/.test(url.protocol)) return false;
    const origin = url.origin.replace(/^ws(s?):/, "http$1:");
    return origin !== location.origin || /^\/api(?:\/|$)/.test(url.pathname);
  };
  const methodOf = (input, init) => String(init?.method || (typeof input === "object" && input?.method) || "GET").toUpperCase();
  const headers = extra => ({ "Content-Type": "application/json", "Cache-Control": "no-store", "X-Munetios-Test-Mode": "true", ...extra });

  function failure(input, init) {
    const url = parse(input);
    const path = url ? url.pathname : "";
    if (mode === "signedOut" && url?.origin === location.origin) {
      // The session check answers like a revoked session; everything else is refused as signed out.
      if (path === "/api/auth/session" && methodOf(input, init) === "GET") {
        return new Response(JSON.stringify({ account: null, accounts: [], sessionRevoked: true, testMode: true }), { status: 200, headers: headers() });
      }
      return new Response(JSON.stringify({ error: "signedOut", testMode: true }), { status: 401, statusText: "Unauthorized", headers: headers() });
    }
    return new Response(JSON.stringify({ error: "testError", message: "This request was failed on purpose by testError().", status: 503, testMode: true }), {
      status: 503, statusText: "Service Unavailable", headers: headers({ "Retry-After": "30" })
    });
  }
  const log = (input, init) => {
    const url = parse(input);
    console.warn(`testError: ${methodOf(input, init)} ${url?.pathname || ""} failed on purpose.`);
  };

  const liveConnections = new Set();
  const nativeFetch = window.fetch ? window.fetch.bind(window) : null;
  if (nativeFetch) {
    window.fetch = (input, init) => {
      if (failing() && isApiRequest(input)) {
        const signal = init?.signal || (typeof input === "object" ? input?.signal : undefined);
        if (signal?.aborted) return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
        log(input, init);
        return Promise.resolve(failure(input, init));
      }
      if (weak() && isApiRequest(input)) {
        const signal = init?.signal || (typeof input === "object" ? input?.signal : undefined);
        return lag().then(() => {
          if (signal?.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
          if (Math.random() < 0.25) { log(input, init); throw new TypeError("Failed to fetch"); }
          return nativeFetch(input, init);
        });
      }
      if (!isApiRequest(input)) return nativeFetch(input, init);
      // API requests that are still open (such as an event stream read with fetch) end when testError() turns on.
      const controller = new AbortController();
      const outer = init?.signal || (typeof input === "object" ? input?.signal : undefined);
      if (outer?.aborted) return nativeFetch(input, init);
      outer?.addEventListener("abort", () => controller.abort(outer.reason), { once: true });
      const disconnect = () => controller.abort(new DOMException("testError ended this request.", "AbortError"));
      liveConnections.add(disconnect);
      return nativeFetch(input, { ...init, signal: controller.signal }).then(response => {
        if (!/text\/event-stream/.test(response.headers.get("content-type") || "")) liveConnections.delete(disconnect);
        return response;
      }, error => { liveConnections.delete(disconnect); throw error; });
    };
  }

  const XHR = window.XMLHttpRequest;
  if (XHR) {
    const open = XHR.prototype.open;
    const send = XHR.prototype.send;
    const abort = XHR.prototype.abort;
    const requests = new WeakMap();
    XHR.prototype.open = function (method, url, ...options) {
      const previous = requests.get(this);
      clearTimeout(previous?.timer);
      if (previous?.simulated) delete this.readyState;
      requests.set(this, { method, url, async: !options.length || options[0] === undefined || Boolean(options[0]) });
      return open.call(this, method, url, ...options);
    };
    XHR.prototype.send = function (body) {
      const request = requests.get(this);
      if (request?.simulated) throw new DOMException("Open the request before sending it again.", "InvalidStateError");
      if (failing() && this.readyState === XHR.OPENED && request && isApiRequest(request.url)) {
        log(request.url, { method: request.method });
        if (!request.async) throw new DOMException("Simulated request failure.", "NetworkError");
        request.simulated = true;
        request.timer = setTimeout(() => {
          delete request.timer;
          Object.defineProperty(this, "readyState", { configurable: true, value: XHR.DONE });
          this.dispatchEvent(new Event("readystatechange"));
          if (requests.get(this) !== request) return;
          this.dispatchEvent(new ProgressEvent("error"));
          if (requests.get(this) === request) this.dispatchEvent(new ProgressEvent("loadend"));
        }, 0);
        this.dispatchEvent(new ProgressEvent("loadstart"));
        return;
      }
      return send.call(this, body);
    };
    XHR.prototype.abort = function () {
      const request = requests.get(this);
      if (!request?.simulated) return abort.call(this);
      const pending = request.timer !== undefined;
      clearTimeout(request.timer);
      delete request.timer;
      abort.call(this);
      if (pending) {
        Object.defineProperty(this, "readyState", { configurable: true, value: XHR.DONE });
        this.dispatchEvent(new Event("readystatechange"));
        if (requests.get(this) === request) this.dispatchEvent(new ProgressEvent("abort"));
        if (requests.get(this) === request) this.dispatchEvent(new ProgressEvent("loadend"));
      }
      if (requests.get(this) === request) Object.defineProperty(this, "readyState", { configurable: true, value: XHR.UNSENT });
    };
  }

  if (navigator.sendBeacon) {
    const beacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url, data) => {
      if (failing() && isApiRequest(url)) { log(url, { method: "POST" }); return false; }
      return beacon(url, data);
    };
  }

  function stopLiveConnections() {
    for (const disconnect of liveConnections) disconnect();
    liveConnections.clear();
  }

  if (window.WebSocket) {
    window.WebSocket = new Proxy(window.WebSocket, {
      construct(Target, args, NewTarget) {
        if (failing() && isApiRequest(args[0])) {
          log(args[0]);
          throw new DOMException("Simulated WebSocket failure.", "NetworkError");
        }
        const socket = Reflect.construct(Target, args, NewTarget);
        if (isApiRequest(socket.url)) {
          const disconnect = () => socket.close();
          liveConnections.add(disconnect);
          socket.addEventListener("close", () => liveConnections.delete(disconnect), { once: true });
        }
        return socket;
      }
    });
  }

  if (window.EventSource) {
    window.EventSource = new Proxy(window.EventSource, {
      construct(Target, args, NewTarget) {
        if (failing() && isApiRequest(args[0])) {
          const url = parse(args[0]).href;
          log(url);
          const source = new EventTarget();
          source.addEventListener("error", event => source.onerror?.(event));
          const timer = setTimeout(() => source.dispatchEvent(new Event("error")), 0);
          Object.defineProperties(source, {
            url: { value: url },
            withCredentials: { value: Boolean(args[1]?.withCredentials) },
            readyState: { value: Target.CLOSED },
            close: { value: () => clearTimeout(timer) }
          });
          return source;
        }
        const source = Reflect.construct(Target, args, NewTarget);
        if (isApiRequest(source.url)) {
          const close = source.close.bind(source);
          const disconnect = () => {
            source.close();
            queueMicrotask(() => source.dispatchEvent(new Event("error")));
          };
          liveConnections.add(disconnect);
          source.close = () => {
            liveConnections.delete(disconnect);
            close();
          };
          source.addEventListener("error", () => {
            if (source.readyState === Target.CLOSED) liveConnections.delete(disconnect);
          });
        }
        return source;
      }
    });
  }

  window.addEventListener("pageshow", event => {
    if (!event.persisted) return;
    const previous = mode;
    mode = (read() ?? mode).split(":")[0];
    if (failing()) stopLiveConnections();
    if (mode !== previous) window.dispatchEvent(new Event("munetios-test-error-change"));
  });

  function simulateErrors(option = true) {
    mode = option === false || option === "off" ? "" : option === "signedOut" || option === 401 ? "signedOut"
      : option === "lowConnection" || option === "low" || option === "slow" ? "lowConnection" : "true";
    storeMode();
    if (failing()) stopLiveConnections();
    if (mode === "signedOut") console.info('testError: the session now acts as invalid in this tab. Account and sync requests fail with 401 while the account still shows as signed in. Run simulateErrors(false) to stop, or close the tab.');
    else if (mode === "lowConnection") console.info("testError: this tab now has a weak connection. API calls are slow and some fail. Run simulateErrors(false) to stop.");
    else if (mode) console.info("testError: API calls now fail in this tab. Run simulateErrors(false) to stop, or open the app in a fresh tab.");
    else console.info("testError: requests are back to normal. Reload to clear any errors already shown.");
    // Let the account check its session right away instead of waiting for the next check.
    try { window.MunetiosAccount?.refresh?.({ scheduleSync: true }); } catch {}
    window.dispatchEvent(new Event("munetios-test-error-change"));
    return mode ? (mode === "signedOut" || mode === "lowConnection" ? mode : 503) : false;
  }
  Object.defineProperty(simulateErrors, "mode", { get: () => mode });
  window.simulateErrors = simulateErrors;
  if (typeof window.testError === "undefined") window.testError = simulateErrors;
  if (typeof window.TestError === "undefined") window.TestError = simulateErrors;
  Object.defineProperty(window, installed, { value: true });
  if (weak()) console.info("testError: this tab has a weak connection (slow API calls, some fail). Run simulateErrors(false) to stop.");
  if (failing()) console.info(`testError is on in this tab (${mode === "signedOut" ? "invalid session" : "API unavailable"}). Run simulateErrors(false) to stop, or close the tab.`);
})();
