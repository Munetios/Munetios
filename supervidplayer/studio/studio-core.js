/*!
 * SuperVidPlayer Studio core (studio-core.js): API client, account and channel state, section routing with deep links,
 * refresh and Back/Forward, stale-response guards, shared form controls (custom listboxes and pickers only: no native
 * select, date or time inputs), dialogs, and the top bar (channel switcher, notifications, Create, account).
 *
 *   Studio.register(name, { right, render(ctx) })   a section; ctx = { view, route, signal, alive(), channelId }
 *   Studio.navigate(path, { replace })              in-app navigation; links to /supervidplayer/studio/... are handled too
 *   Studio.api(path, { method, body, query, signal })
 */
(() => {
  "use strict";
  const ui = window.MunetiosExpressive;
  const mu = window.MunetiosUI;
  const BASE = "/supervidplayer/studio";
  const API = "/api/supervidplayer/";
  const CHANNEL_KEY = "svp-studio-channel";
  const t = (key, vars) => ui.t(key, vars);
  const doc = document;

  // ------------------------------------------------------------------ DOM helper
  function h(tag, props, children) {
    const node = doc.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
      if (value === undefined || value === null || value === false) continue;
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = value;
      else if (key === "i18n") { node.dataset.mxI18n = value; node.textContent = t(value); }
      else if (key === "i18nLabel") { node.dataset.mxI18nLabel = value; node.setAttribute("aria-label", t(value)); }
      else if (key === "i18nPlaceholder") { node.dataset.mxI18nPlaceholder = value; node.placeholder = t(value); }
      else if (key === "dataset") Object.assign(node.dataset, value);
      else if (key === "style") node.setAttribute("style", value);
      else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
      else if (key === "value") node.value = value;
      else if (key === "checked") node.checked = Boolean(value);
      else node.setAttribute(key, value === true ? "" : String(value));
    }
    for (const child of [].concat(children ?? [])) {
      if (child === null || child === undefined || child === false) continue;
      node.append(...[child instanceof Node ? child : doc.createTextNode(String(child))].filter(Boolean));
    }
    return node;
  }
  const icon = (name) => { const node = ui.icon(name); node.setAttribute("aria-hidden", "true"); return node; };
  let uid = 0;
  const id = (prefix = "st") => prefix + "-" + (++uid).toString(36);

  // ------------------------------------------------------------------ formatting (AM / PM)
  const locale = () => ui.locale || "en-US";
  const meridiem = (text) => String(text).replace(/\ba\.\s?m\./gi, "AM").replace(/\bp\.\s?m\./gi, "PM");
  const fmt = {
    number: (n) => new Intl.NumberFormat(locale()).format(Number(n) || 0),
    compact: (n) => new Intl.NumberFormat(locale(), { notation: "compact", maximumFractionDigits: 1 }).format(Number(n) || 0),
    percent: (n) => new Intl.NumberFormat(locale(), { style: "percent", maximumFractionDigits: 1 }).format(Number(n) || 0),
    // Always one decimal, for like ratios
    ratio: (n) => new Intl.NumberFormat(locale(), { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Number(n) || 0),
    date: (value) => { const d = new Date(value); return Number.isFinite(d.getTime()) ? new Intl.DateTimeFormat(locale(), { dateStyle: "medium" }).format(d) : ""; },
    dateTime: (value) => { const d = new Date(value); return Number.isFinite(d.getTime()) ? meridiem(new Intl.DateTimeFormat(locale(), { dateStyle: "medium", timeStyle: "short" }).format(d)) : ""; },
    day: (iso) => { const [y, m, d] = String(iso).split("-").map(Number); return new Intl.DateTimeFormat(locale(), { month: "short", day: "numeric" }).format(new Date(y, m - 1, d)); },
    duration(seconds) {
      const s = Math.max(0, Math.round(Number(seconds) || 0));
      const hours = Math.floor(s / 3600), minutes = Math.floor((s % 3600) / 60), rest = s % 60;
      const two = (n) => String(n).padStart(2, "0");
      return hours ? hours + ":" + two(minutes) + ":" + two(rest) : minutes + ":" + two(rest);
    },
    hours: (seconds) => new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format((Number(seconds) || 0) / 3600),
    bytes(n) {
      const units = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"];
      let value = Number(n) || 0, unit = 0;
      while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
      return new Intl.NumberFormat(locale(), { style: "unit", unit: units[unit], unitDisplay: "short", maximumFractionDigits: unit ? 1 : 0 }).format(value);
    },
    relative(value) {
      const diff = (new Date(value).getTime() - Date.now()) / 1000;
      if (!Number.isFinite(diff)) return "";
      const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: "auto" });
      const steps = [[60, "second"], [3600, "minute"], [86400, "hour"], [604800, "day"], [2629800, "week"], [31557600, "month"], [Infinity, "year"]];
      const sizes = { second: 1, minute: 60, hour: 3600, day: 86400, week: 604800, month: 2629800, year: 31557600 };
      const [, unit] = steps.find(([limit]) => Math.abs(diff) < limit);
      return rtf.format(Math.round(diff / sizes[unit]), unit);
    },
  };
  // ISO date (local) and "YYYY-MM-DDTHH:MM" (local) for the shared pickers
  const pad = (n) => String(n).padStart(2, "0");
  const isoDay = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  const localDateTime = (value) => { const d = new Date(value); return Number.isFinite(d.getTime()) ? isoDay(d) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes()) : ""; };
  const fromLocalDateTime = (value) => { if (!value) return null; const [day, time = "00:00"] = value.split("T"); const [y, m, d] = day.split("-").map(Number); const [hh, mm] = time.split(":").map(Number); return new Date(y, m - 1, d, hh, mm).toISOString(); };

  // ------------------------------------------------------------------ API
  class StudioError extends Error {
    constructor(status, code, data) { super(code); this.status = status; this.code = code; this.data = data; }
  }
  async function api(path, { method = "GET", body, query, signal, raw = false } = {}) {
    const url = new URL(path.startsWith("/") ? path : API + path, location.origin);
    for (const [key, value] of Object.entries(query || {})) if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value);
    let response;
    try {
      response = await fetch(url, {
        method, credentials: "same-origin", cache: "no-store", signal,
        headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (error) {
      if (error.name === "AbortError") throw error;
      throw new StudioError(0, "network");
    }
    if (raw && response.ok) return response;
    let data = null;
    try { data = await response.json(); } catch { /* not JSON */ }
    if (!response.ok) {
      const error = new StudioError(response.status, data?.error || "http_" + response.status, data);
      if (response.status === 401 && !path.startsWith("/api/auth/")) sessionLost();
      throw error;
    }
    return data;
  }
  const aborted = (error) => error?.name === "AbortError";
  // Error text: specific causes first, then the caller's "Couldn't…/Failed to… Try again." message
  function errorText(error, fallback) {
    const code = error?.code, status = error?.status;
    if (code === "network") return t("stErrNetwork");
    const organization = window.MunetiosOrgPolicies?.errorMessage(code);
    if (organization) return organization;
    if (status === 401) return t("stErrSignedOut");
    if (code === "channel_restricted") return t("stErrRestricted");
    if (status === 403) return t("stErrForbidden");
    if (code === "edit_conflict") return t("stErrConflict");
    if (code === "invalid_publish_date") return t("stErrPublishDate");
    if (code === "title_required") return t("stErrTitleRequired");
    if (code === "invalid_chapters") return t("stErrChapters");
    if (code === "invalid_captions") return t("stErrCaptionsFile");
    if (code === "invalid_image") return t("stErrImage");
    if (code === "invalid_video" || code === "invalid_file") return t("stErrVideoFile");
    if (code === "file_too_large") return t("stErrVideoTooLarge");
    if (code === "live_coming_soon") return t("stLiveComingSoonBody");
    if (code === "edit_too_short") return t("stErrEditTooShort");
    if (code === "review_requested") return t("stErrSvRequested");
    if (code === "already_reviewed") return t("stErrSvReviewed");
    if (code === "review_not_needed") return t("stSvAllClear");
    if (code === "invalid_edit") return t("stErrInvalidEdit");
    if (code === "no_changes") return t("stErrNoEditChanges");
    if (code === "payload_too_large" || status === 413) return t("stErrTooLarge");
    if (status === 429 || code === "rate_limited") return t("stErrTooMany");
    if (code === "processing_unavailable" || code === "service_unavailable" || status === 503) return t("stErrUnavailable");
    if (status === 404) return t("stErrNotFound");
    return t(fallback || "stErrGeneric");
  }

  // ------------------------------------------------------------------ state
  const state = {
    sessionKnown: false, account: null, accounts: [], revoked: false,
    channels: null, channelsError: false, channelId: "", access: null, accessError: null,
    renderReady: false, settings: null, moderation: null,
  };
  const listeners = new Map();
  const on = (name, fn) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); return () => listeners.get(name).delete(fn); };
  const emit = (name, detail) => (listeners.get(name) || []).forEach((fn) => { try { fn(detail); } catch (error) { console.error(error); } });
  const can = (right) => Boolean(state.access?.rights?.includes(right));
  const channel = () => state.access?.channel || null;
  const roleKey = (role) => "stRole_" + (role || "none");

  function storeChannel(value) { try { localStorage.setItem(CHANNEL_KEY, value); } catch { /* optional */ } }
  function storedChannel() { try { return localStorage.getItem(CHANNEL_KEY) || ""; } catch { return ""; } }

  async function loadSession() {
    try {
      const data = await api("/api/auth/session");
      state.account = data?.account || null;
      state.accounts = Array.isArray(data?.accounts) ? data.accounts : [];
      state.revoked = Boolean(data?.sessionRevoked && !data?.account);
    } catch {
      state.account = null;
      state.revoked = false;
    }
    state.sessionKnown = true;
  }
  async function loadChannels() {
    try {
      const data = await api("channels");
      state.channels = Array.isArray(data?.channels) ? data.channels : [];
      state.channelsError = false;
    } catch (error) {
      state.channels = state.channels || [];
      state.channelsError = !aborted(error);
    }
  }
  let accessRequest = 0;
  async function loadAccess(channelId) {
    const ticket = ++accessRequest;
    state.access = null;
    state.accessError = null;
    state.settings = null;
    if (!channelId) return;
    try {
      const data = await api("studio/access", { query: { channelId } });
      if (ticket !== accessRequest) return;
      state.access = data;
    } catch (error) {
      if (ticket !== accessRequest) return;
      state.accessError = error.status === 403 || error.status === 404 ? "forbidden" : "failed";
      state.accessErrorObject = error;
    }
  }
  // Studio settings (upload defaults and more) for the selected channel; loaded once per channel
  async function settings(force = false) {
    if (state.settings && !force) return state.settings;
    const channelId = state.channelId;
    const data = await api("studio/settings", { query: { channelId } });
    if (channelId === state.channelId) state.settings = data;
    return data;
  }
  function sessionLost() {
    if (state.revoked) return;
    state.revoked = true;
    paintChrome();
  }

  // ------------------------------------------------------------------ routing
  const sections = {};
  const register = (name, definition) => { sections[name] = definition; };
  const navSection = { video: "content", "create-channel": "customization", ask: "content", live: "content" };
  function parseRoute(loc = location) {
    const parts = loc.pathname.replace(/^\/supervidplayer\/studio\/?/i, "").split("/").filter(Boolean).map((part) => { try { return decodeURIComponent(part); } catch { return part; } });
    return { section: (parts[0] || "dashboard").toLowerCase(), parts: parts.slice(1), params: new URLSearchParams(loc.search) };
  }
  // Every Studio link keeps the selected channel in its URL (?channel=), so a link or refresh opens the same channel
  function href(path, params = {}) {
    const url = new URL(path.startsWith("/") ? path : BASE + "/" + path, location.origin);
    for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value);
    if (state.channelId && !url.searchParams.has("channel")) url.searchParams.set("channel", state.channelId);
    return url.pathname + url.search + url.hash;
  }
  let guard = null; // () => true when there are unsaved changes
  const setGuard = (fn) => { guard = fn; };
  async function leaveAllowed() {
    if (!guard || !guard()) return true;
    const ok = await confirm({ title: t("stUnsavedTitle"), body: t("stUnsavedBody"), confirmLabel: t("stDiscard"), danger: true, icon: "triangle-alert" });
    if (ok) guard = null;
    return ok;
  }
  addEventListener("beforeunload", (event) => { if (guard && guard()) { event.preventDefault(); event.returnValue = ""; } });

  let lastUrl = location.pathname + location.search;
  async function navigate(path, { replace = false, keepFocus = false } = {}) {
    if (!(await leaveAllowed())) return;
    const target = href(path);
    if (replace) history.replaceState({ studio: true }, "", target);
    else if (target !== location.pathname + location.search + location.hash) history.pushState({ studio: true }, "", target);
    lastUrl = location.pathname + location.search;
    await syncChannelFromUrl();
    await renderRoute({ focus: !keepFocus });
  }
  addEventListener("popstate", async () => {
    const next = location.pathname + location.search;
    if (guard && guard()) {
      // Back/Forward with unsaved changes: stay until the creator chooses
      const target = next;
      history.pushState({ studio: true }, "", lastUrl);
      if (!(await leaveAllowed())) return;
      history.replaceState({ studio: true }, "", target);
    }
    lastUrl = location.pathname + location.search;
    await syncChannelFromUrl();
    await renderRoute({ focus: true });
  });
  doc.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest?.("a[href]");
    if (!link || link.target && link.target !== "_self" || link.hasAttribute("download") || link.origin !== location.origin) return;
    if (!/^\/supervidplayer\/studio(?:\/|$)/i.test(link.pathname)) return;
    event.preventDefault();
    void navigate(link.pathname + link.search + link.hash);
  });

  async function syncChannelFromUrl() {
    const requested = new URLSearchParams(location.search).get("channel") || "";
    if (requested && requested !== state.channelId) await useChannel(requested, { push: false });
  }
  // Switching channels: in-flight work for the old channel is discarded (its view is aborted, and every
  // response checks ctx.alive() before it shows anything)
  async function useChannel(channelId, { push = true } = {}) {
    if (push && !(await leaveAllowed())) return false;
    state.channelId = channelId;
    if (channelId && state.channels?.some((item) => item.id === channelId)) storeChannel(channelId);
    currentView?.abort();
    setBusy(true);
    await loadAccess(channelId);
    setBusy(false);
    if (state.channelId !== channelId) return false;
    if (push) {
      const url = new URL(location.href);
      url.searchParams.set("channel", channelId);
      history.pushState({ studio: true }, "", url.pathname + url.search);
      lastUrl = url.pathname + url.search;
    }
    paintChrome();
    emit("channel", channelId);
    return true;
  }
  async function selectChannel(channelId) {
    if (channelId === state.channelId) return;
    if (await useChannel(channelId)) await renderRoute({ focus: false });
  }

  // ------------------------------------------------------------------ section rendering
  const main = () => doc.querySelector("[data-st-main]");
  let currentView = null;
  let renderTicket = 0;
  function setBusy(on) { const bar = doc.querySelector("[data-st-progress]"); if (bar) bar.hidden = !on; }
  function markNav(section) {
    const active = navSection[section] || section;
    doc.querySelectorAll("[data-st-nav]").forEach((item) => {
      const isActive = item.dataset.stNav === active;
      if (isActive) item.setAttribute("aria-current", "page"); else item.removeAttribute("aria-current");
      const path = item.dataset.stNav === "dashboard" ? BASE : BASE + "/" + item.dataset.stNav;
      item.setAttribute("href", href(path));
    });
  }
  function setTitle(key, extra) {
    const name = typeof key === "string" && key.startsWith("st") ? t(key) : key || "";
    doc.title = [extra, name, t("stStudioTitle")].filter(Boolean).join(" · ");
  }
  async function renderRoute({ focus = false } = {}) {
    const route = parseRoute();
    const ticket = ++renderTicket;
    currentView?.abort();
    guard = null;
    const controller = new AbortController();
    currentView = controller;
    markNav(route.section);
    const view = h("div", { class: "st-view", "data-st-view": "" });
    const holder = main().querySelector("[data-st-view]");
    holder.replaceWith(view);
    const channelId = state.channelId;
    const ctx = {
      view, route, signal: controller.signal, channelId,
      alive: () => !controller.signal.aborted && ticket === renderTicket && state.channelId === channelId,
      rerender: () => renderRoute({ focus: false }),
    };
    const definition = sections[route.section];
    try {
      if (!definition) { setTitle("stNotFoundTitle"); view.append(stateView({ icon: "map-pin-off", title: "stNotFoundTitle", body: "stNotFoundBody", actions: [linkButton("stGoDashboard", BASE, "layout-dashboard")] })); }
      else if (!state.account) renderSignedOut(view);
      else if (window.MunetiosOrgPolicies?.off("supervidplayer." + ORG_SECTIONS[route.section])) {
        setTitle(definition.title);
        view.append(stateView({ icon: "lock", title: definition.title, body: window.MunetiosOrgPolicies.message("off"), actions: [linkButton("stGoDashboard", BASE, "layout-dashboard")] }));
      }
      else if (definition.needsChannel !== false && !state.channels?.length) renderNoChannel(view, route.section);
      else if (definition.needsChannel !== false && state.accessError === "forbidden") renderForbidden(view, definition);
      else if (definition.needsChannel !== false && state.accessError === "failed") renderAccessFailed(view);
      else if (definition.right && !can(definition.right) && !(definition.readable && definition.readable())) renderRoleLimit(view, definition);
      else {
        setTitle(definition.title);
        await definition.render(ctx);
      }
    } catch (error) {
      if (aborted(error) || !ctx.alive()) return;
      console.error(error);
      view.replaceChildren(stateView({ icon: "circle-alert", tone: "error", title: "stErrPageTitle", body: errorText(error, "stErrPage"), actions: [actionButton("stTryAgain", "refresh-cw", () => renderRoute())] }));
    }
    if (focus && ticket === renderTicket) {
      const heading = view.querySelector("h1");
      if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
      scrollTo({ top: 0, behavior: "instant" });
    }
  }

  // ------------------------------------------------------------------ shared states
  // Sections the organization can turn off (Munetios Admin); their links and menu items are hidden by org-policies.js
  const ORG_SECTIONS = { "create-channel": "createChannels", live: "liveStreaming" };
  function stateView({ icon: name = "sparkles", shape = "cookie-12", title, body, actions = [], tone = "", headingLevel = "h1" }) {
    return h("section", { class: "st-card st-state" + (tone === "error" ? " st-state-error" : "") }, [
      h("span", { class: "mx-shape mx-shape-" + shape, "aria-hidden": "true" }, [icon(name)]),
      h(headingLevel, typeof title === "string" && title.startsWith("st") ? { i18n: title } : { text: title }),
      body ? h("p", typeof body === "string" && body.startsWith("st") && !body.includes(" ") ? { i18n: body } : { text: body }) : null,
      actions.length ? h("div", { class: "st-row", style: "justify-content:center" }, actions) : null,
    ]);
  }
  function actionButton(key, iconName, onClick, filled = true) {
    return h("button", { type: "button", class: "mx-btn " + (filled ? "mx-btn-filled" : "mx-btn-glass"), onClick }, [iconName ? icon(iconName) : null, h("span", { i18n: key })]);
  }
  function linkButton(key, path, iconName, filled = true, external = false) {
    return h("a", { class: "mx-btn " + (filled ? "mx-btn-filled" : "mx-btn-glass"), href: external ? path : href(path) }, [iconName ? icon(iconName) : null, h("span", { i18n: key })]);
  }
  function signInUrl() { return "/signin/?" + new URLSearchParams({ continue: location.pathname + location.search }); }
  function renderSignedOut(view) {
    setTitle("stSignInTitle");
    view.append(...[stateView({
      icon: state.revoked ? "log-in" : "clapperboard", title: state.revoked ? "stSessionEndedTitle" : "stSignInTitle", body: state.revoked ? "stSessionEndedBody" : "stSignInBody",
      actions: [h("a", { class: "mx-btn mx-btn-filled", href: signInUrl() }, [icon("log-in"), h("span", { i18n: state.revoked ? "stSignInAgain" : "stSignIn" })]), linkButton("stBackToSvp", "/supervidplayer/", "arrow-left", false, true)],
    })].filter(Boolean));
  }
  function renderNoChannel(view, section) {
    setTitle("stNoChannelTitle");
    if (state.channelsError) {
      view.append(stateView({ icon: "circle-alert", tone: "error", title: "stErrChannelsTitle", body: "stErrChannels", actions: [actionButton("stTryAgain", "refresh-cw", async () => { await loadChannels(); await chooseInitialChannel(); paintChrome(); renderRoute(); })] }));
      return;
    }
    if (section === "create-channel" || section === "audio") return sections[section].render({ view, route: parseRoute(), signal: currentView.signal, alive: () => true, channelId: "" });
    view.append(stateView({ icon: "circle-plus", shape: "flower", title: "stNoChannelTitle", body: window.MunetiosOrgPolicies?.off("supervidplayer.createChannels") ? window.MunetiosOrgPolicies.message("off") : "stNoChannelBody", actions: [linkButton("stCreateChannel", BASE + "/create-channel", "circle-plus"), linkButton("stBackToSvp", "/supervidplayer/", "arrow-left", false, true)] }));
  }
  function renderForbidden(view) {
    setTitle("stForbiddenTitle");
    const actions = [];
    if (state.channels?.length) actions.push(actionButton("stOpenYourChannel", "repeat-2", () => selectChannel(state.channels[0].id)));
    actions.push(linkButton("stBackToSvp", "/supervidplayer/", "arrow-left", false, true));
    view.append(stateView({ icon: "lock", tone: "error", title: "stForbiddenTitle", body: "stForbiddenBody", actions }));
  }
  function renderAccessFailed(view) {
    setTitle("stErrChannelTitle");
    view.append(stateView({ icon: "circle-alert", tone: "error", title: "stErrChannelTitle", body: errorText(state.accessErrorObject, "stErrChannel"), actions: [actionButton("stTryAgain", "refresh-cw", async () => { await loadAccess(state.channelId); paintChrome(); renderRoute(); })] }));
  }
  function renderRoleLimit(view, definition) {
    setTitle(definition.title);
    view.append(stateView({ icon: "shield-alert", title: "stRoleLimitTitle", body: t("stRoleLimitBody", { role: t(roleKey(state.access?.role)) }), actions: [linkButton("stGoDashboard", BASE, "layout-dashboard")] }));
  }
  // A section's own load failure, with a retry
  function failure(container, error, key, retry) {
    container.replaceChildren(...[h("div", { class: "st-inline-error", role: "alert" }, [icon("circle-alert"), h("span", { text: errorText(error, key) }), retry ? actionButton("stTryAgain", "refresh-cw", retry, false) : null])].filter(Boolean));
  }
  function skeleton(lines = 3) {
    return h("div", { class: "st-stack", "aria-hidden": "true" }, Array.from({ length: lines }, () => h("span", { class: "mx-skeleton mx-skeleton-text" })));
  }

  // ------------------------------------------------------------------ form controls
  function field(labelKey, control, { help, labelId, forId, error } = {}) {
    const label = labelId ? h("span", { class: "st-field-label", id: labelId }) : h("label", { class: "st-field-label", for: forId });
    if (typeof labelKey === "string" && /^st[A-Z]/.test(labelKey)) { label.dataset.mxI18n = labelKey; label.textContent = t(labelKey); } else label.textContent = labelKey || "";
    const wrap = h("div", { class: "st-field" }, [label, control]);
    if (help) wrap.append(...[h("span", { class: "st-field-help", id: (forId || labelId) + "-help", ...(/^st[A-Z]/.test(help) && !help.includes(" ") ? { i18n: help } : { text: help }) })].filter(Boolean));
    const err = h("span", { class: "st-field-error", id: (forId || labelId) + "-error", role: "alert" });
    wrap.append(err);
    if (error) err.textContent = error;
    wrap.setError = (message) => { err.textContent = message || ""; const target = control.matches?.("input, textarea") ? control : control.querySelector?.("input, textarea, button"); if (target) target.setAttribute("aria-invalid", message ? "true" : "false"); };
    return wrap;
  }
  function textInput(labelKey, { value = "", max, multiline = false, type = "text", placeholder, help, required = false, onInput, rows, autocomplete = "off", dir = "auto" } = {}) {
    const inputId = id("in");
    const input = h(multiline ? "textarea" : "input", { id: inputId, class: multiline ? "st-textarea" : "st-input", ...(multiline ? { rows: rows || 5 } : { type, autocomplete }), maxlength: max, placeholder, required, dir, "aria-describedby": [help ? inputId + "-help" : "", inputId + "-error"].filter(Boolean).join(" ") });
    input.value = value ?? "";
    const wrap = field(labelKey, input, { help, forId: inputId });
    if (max) {
      const counter = h("span", { class: "st-counter", "aria-hidden": "true" });
      const paint = () => { counter.textContent = fmt.number(input.value.length) + " / " + fmt.number(max); };
      input.addEventListener("input", paint);
      paint();
      wrap.insertBefore(counter, wrap.querySelector(".st-field-error"));
    }
    if (onInput) input.addEventListener("input", () => onInput(input.value));
    wrap.input = input;
    return wrap;
  }
  // Options: [{ value, label | key, icon, sub }]
  function options(list) { return list.map((item) => ({ ...item, label: item.label ?? t(item.key) })); }
  function select(labelKey, { value = "", items = [], onChange, help, placeholder, disabled = false } = {}) {
    const labelId = id("lb");
    const box = ui.listbox({ labelledBy: labelId, value, options: options(items), placeholder: placeholder ? t(placeholder) : t("listboxChoose"), onChange, disabled });
    const wrap = field(labelKey, box, { help, labelId });
    wrap.box = box;
    wrap.setItems = (next) => { ui.setListboxOptions(box, options(next)); };
    return wrap;
  }
  // Custom date / time / date-and-time field (Munetios UI pickers). value: "YYYY-MM-DD", "HH:MM" or "YYYY-MM-DDTHH:MM"
  function picker(labelKey, { kind = "date", value = "", clearable = false, onChange, help, placeholder = "stPickerEmpty" } = {}) {
    const labelId = id("pk");
    const valueId = labelId + "-value";
    const button = h("button", { type: "button", class: "mu-picker-field", "data-mu-picker": kind, "aria-labelledby": labelId + " " + valueId, "aria-haspopup": "dialog", "aria-expanded": "false", "data-clearable": clearable || null });
    button.dataset.value = value || "";
    button.dataset.locale = locale();
    button.append(icon({ date: "calendar", time: "clock", datetime: "calendar-clock" }[kind]), h("span", { class: "mu-picker-value", id: valueId }));
    const paint = () => {
      const label = button.querySelector(".mu-picker-value");
      label.textContent = button.dataset.value ? mu.formatPickerValue(kind, button.dataset.value, locale()) : t(placeholder);
      label.classList.toggle("st-muted", !button.dataset.value);
    };
    paint();
    button.addEventListener("mu-pick", (event) => { paint(); if (onChange) onChange(event.detail.value || ""); });
    const wrap = field(labelKey, button, { help, labelId });
    wrap.button = button;
    Object.defineProperty(wrap, "value", { get: () => button.dataset.value || "", set: (next) => { button.dataset.value = next || ""; paint(); } });
    ui.onLocale(() => { button.dataset.locale = locale(); paint(); });
    return wrap;
  }
  function switchRow(titleKey, { sub, checked = false, onChange, disabled = false } = {}) {
    const inputId = id("sw");
    const input = h("input", { type: "checkbox", id: inputId, role: "switch", checked, disabled });
    const title = h("span", { class: "st-list-title" });
    if (/^st[A-Z]/.test(titleKey)) { title.dataset.mxI18n = titleKey; title.textContent = t(titleKey); } else title.textContent = titleKey;
    const text = h("span", { class: "st-list-text" }, [title]);
    if (sub) text.append(...[h("span", { class: "st-list-sub", style: "white-space:normal", ...(/^st[A-Z]/.test(sub) ? { i18n: sub } : { text: sub }) })].filter(Boolean));
    const row = h("label", { class: "st-switch-row", for: inputId }, [text, h("span", { class: "mx-switch" }, [input, h("span", { class: "mx-switch-track" }, [h("span", { class: "mx-switch-thumb" }, [icon("check")])])])]);
    if (onChange) input.addEventListener("change", () => onChange(input.checked));
    row.input = input;
    return row;
  }
  function radios(labelKey, { name, value, items, onChange }) {
    const legend = h("legend", { class: "st-field-label", i18n: labelKey });
    const set = h("fieldset", { class: "st-field st-choices", style: "border:0;margin:0;padding:0;min-inline-size:0" }, [legend]);
    for (const item of items) {
      const input = h("input", { type: "radio", name, value: item.value, checked: item.value === value });
      input.addEventListener("change", () => { if (input.checked && onChange) onChange(item.value); });
      const text = h("span", { class: "st-list-text" }, [h("span", { class: "st-list-title", style: "white-space:normal", i18n: item.key })]);
      if (item.sub) text.append(h("span", { class: "st-list-sub", style: "white-space:normal", i18n: item.sub }));
      set.append(...[h("label", { class: "st-choice" }, [input, item.icon ? icon(item.icon) : null, text])].filter(Boolean));
    }
    set.value = () => set.querySelector("input:checked")?.value;
    return set;
  }
  function tagsInput(labelKey, { value = [], help, onChange, max = 100 } = {}) {
    const inputId = id("tg");
    let tags = [...value];
    const holder = h("div", { class: "st-tags" });
    const input = h("input", { id: inputId, type: "text", autocomplete: "off", maxlength: max, "aria-describedby": help ? inputId + "-help" : null, i18nPlaceholder: "stTagsPlaceholder" });
    const paint = () => {
      holder.replaceChildren(...tags.map((tag, index) => h("span", { class: "mx-chip mx-chip-input" }, [
        h("bdi", { text: tag }),
        h("button", { type: "button", class: "mx-chip-remove", "aria-label": t("stRemoveTag", { tag }), onClick: () => { tags.splice(index, 1); paint(); onChange?.(tags.slice()); input.focus(); } }, [icon("x")]),
      ])), input);
    };
    const commit = () => {
      const parts = input.value.split(",").map((part) => part.trim().replace(/^#/, "")).filter(Boolean);
      if (!parts.length) return;
      for (const part of parts) if (!tags.includes(part)) tags.push(part.slice(0, max));
      input.value = "";
      paint();
      onChange?.(tags.slice());
    };
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === ",") { event.preventDefault(); commit(); }
      else if (event.key === "Backspace" && !input.value && tags.length) { tags.pop(); paint(); onChange?.(tags.slice()); }
    });
    input.addEventListener("blur", commit);
    paint();
    const wrap = field(labelKey, holder, { help, forId: inputId });
    wrap.get = () => tags.slice();
    wrap.set = (next) => { tags = [...next]; paint(); };
    return wrap;
  }
  // Picks an image file and gives back a data: URL (downscaled so uploads stay small)
  function readImage(file, maxSide = 2048) {
    return new Promise((resolve, reject) => {
      if (!/^image\/(png|jpeg|webp|gif)$/.test(file?.type || "")) { reject(new StudioError(422, "invalid_image")); return; }
      const reader = new FileReader();
      reader.onerror = () => reject(new StudioError(422, "invalid_image"));
      reader.onload = () => {
        const image = new Image();
        image.onerror = () => reject(new StudioError(422, "invalid_image"));
        image.onload = () => {
          const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
          if (scale === 1 && file.size < 1.5 * 1024 * 1024) { resolve(reader.result); return; }
          const canvas = doc.createElement("canvas");
          canvas.width = Math.round(image.naturalWidth * scale);
          canvas.height = Math.round(image.naturalHeight * scale);
          canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL("image/jpeg", 0.9));
        };
        image.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }
  async function readThumbnail(file) {
    try { return await window.SVPThumbnail.read(file); }
    catch { throw new StudioError(422, "invalid_image"); }
  }
  function imageInput(labelKey, { value = "", shape = "", onChange, help, maxSide } = {}) {
    const labelId = id("im");
    const preview = h("span", { class: "st-image-preview" + (shape ? " is-" + shape : ""), role: "img", "aria-labelledby": labelId });
    const file = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif", hidden: true });
    const choose = h("button", { type: "button", class: "mx-btn mx-btn-glass", "aria-describedby": labelId }, [icon("image-up"), h("span", { i18n: "stChooseImage" })]);
    const remove = h("button", { type: "button", class: "mx-btn mx-btn-text" }, [icon("trash-2"), h("span", { i18n: "stRemoveImage" })]);
    let current = value;
    const paint = () => { preview.style.backgroundImage = current ? "url(" + JSON.stringify(current) + ")" : ""; remove.hidden = !current; };
    choose.addEventListener("click", () => file.click());
    remove.addEventListener("click", () => { current = ""; paint(); onChange?.(""); });
    const wrap = field(labelKey, h("div", { class: "st-image-pick" }, [preview, choose, remove, file]), { help, labelId });
    file.addEventListener("change", async () => {
      const picked = file.files[0];
      file.value = "";
      if (!picked) return;
      try { current = await readImage(picked, maxSide); paint(); wrap.setError(""); onChange?.(current); }
      catch (error) { wrap.setError(errorText(error, "stErrImage")); }
    });
    paint();
    wrap.get = () => current;
    return wrap;
  }

  // Tabs (Expressive UI). items: [{ value, key, icon, href? }]; a tab with href navigates (deep links), else onSelect
  function tabs(items, active, { label, onSelect } = {}) {
    const bar = h("div", { class: "mx-tabs", role: "tablist", "aria-label": label ? t(label) : null }, items.map((item) => {
      const tab = h("button", { type: "button", role: "tab", id: item.id || null, "aria-selected": String(item.value === active), "aria-controls": item.panel || null, "data-value": item.value }, [item.icon ? icon(item.icon) : null, h("span", { i18n: item.key }), item.count !== undefined ? h("span", { class: "mx-badge mx-badge-tonal", text: fmt.number(item.count) }) : null]);
      tab.addEventListener("click", () => { if (item.href) void navigate(item.href, { keepFocus: true }); else onSelect?.(item.value); });
      return tab;
    }));
    const wrap = h("div", { class: "st-tabs-scroll" }, [bar]);
    requestAnimationFrame(() => ui.enhance(wrap));
    return wrap;
  }

  // ------------------------------------------------------------------ dialogs
  function dialog({ title, sub, icon: iconName = "sparkles", body = [], foot = [], narrow = true, label, onClose, className = "" }) {
    const headingId = id("dlg");
    const close = h("button", { type: "button", class: "mx-icon-btn", i18nLabel: "stClose", "data-mu-close": "" }, [icon("x")]);
    const heading = h("h2", { id: headingId }, [typeof title === "string" && /^st[A-Z]/.test(title) ? t(title) : title]);
    if (typeof title === "string" && /^st[A-Z]/.test(title)) heading.dataset.mxI18n = title;
    const box = h("div", { class: "mu-dialog liquid-glass st-dialog" + (narrow ? " is-narrow" : "") + (className ? " " + className : ""), role: "dialog", "aria-modal": "true", "aria-labelledby": headingId, "aria-label": label || null }, [
      h("div", { class: "st-dialog-head" }, [h("div", { class: "st-row", style: "flex-wrap:nowrap" }, [h("span", { class: "mx-shape mx-shape-cookie", style: "--mx-shape-size:48px", "aria-hidden": "true" }, [icon(iconName)]), h("div", {}, [heading, sub ? h("p", typeof sub === "string" && /^st[A-Z]/.test(sub) ? { i18n: sub } : { text: sub }) : null])]), close]),
      h("div", { class: "st-dialog-body" }, body),
      foot.length ? h("div", { class: "st-dialog-foot" }, foot) : null,
    ]);
    const modal = h("div", { class: "mu-modal", hidden: true }, [box]);
    const api = {
      modal, box, body: box.querySelector(".st-dialog-body"), foot: box.querySelector(".st-dialog-foot"),
      open() { mu.openModal(modal); return api; },
      close() { if (!modal.hidden) mu.closeModal(modal); },
    };
    new MutationObserver(() => { if (modal.hidden) onClose?.(); }).observe(modal, { attributes: true, attributeFilter: ["hidden"] });
    return api;
  }
  function confirm({ title, body, confirmLabel, cancelLabel, danger = false, icon: iconName = "circle-help" }) {
    return new Promise((resolve) => {
      let answered = false;
      const yes = h("button", { type: "button", class: "mx-btn mx-btn-filled" + (danger ? " is-danger" : ""), text: confirmLabel || t("stConfirm") });
      const no = h("button", { type: "button", class: "mx-btn mx-btn-glass", text: cancelLabel || t("stCancel") });
      const d = dialog({ title, icon: iconName, body: [h("p", { text: body, style: "margin:0" })], foot: [h("div", { class: "st-row" }, [no, yes])], onClose: () => { if (!answered) resolve(false); } });
      yes.addEventListener("click", () => { answered = true; d.close(); resolve(true); });
      no.addEventListener("click", () => { answered = true; d.close(); resolve(false); });
      d.open();
      requestAnimationFrame(() => no.focus());
    });
  }
  const toast = (message, type = "info") => ui.toast(message, { type, icon: type === "error" ? "circle-alert" : type === "success" ? "circle-check" : "info" });

  // ------------------------------------------------------------------ avatars and status chips
  function fillAvatar(node, name, picture) {
    const valid = /^(data:image\/(png|jpeg|webp|gif);base64,|\/api\/supervidplayer\/|https:\/\/)/i.test(picture || "");
    if (!valid) { node.replaceChildren(...[name ? h("span", { text: Array.from(name)[0].toUpperCase() }) : icon("circle-user")].filter(Boolean)); return node; }
    const img = h("img", { alt: "", src: picture });
    img.addEventListener("error", () => img.replaceWith(name ? h("span", { text: Array.from(name)[0].toUpperCase() }) : icon("circle-user")), { once: true });
    node.replaceChildren(img);
    return node;
  }
  const avatar = (name, picture, size = "sm") => fillAvatar(h("span", { class: "mx-avatar mx-avatar-" + size, "aria-hidden": "true" }), name, picture);
  function status(key, tone = "", iconName) { return h("span", { class: "st-status" + (tone ? " is-" + tone : "") }, [iconName ? icon(iconName) : null, h("span", { i18n: key })]); }
  // Video state the backend reports: uploading, processing, failed, scheduled, draft, published (with visibility)
  function videoState(video) {
    if (video.status === "uploading") return { key: "stStateUploading", tone: "info", icon: "upload", filter: "uploading" };
    if (video.status === "failed") return { key: "stStateFailed", tone: "bad", icon: "circle-x", filter: "failed" };
    if (video.status === "removed") return { key: "stStateRemoved", tone: "bad", icon: "ban", filter: "failed" };
    if (video.status === "processing") return { key: "stStateProcessing", tone: "warn", icon: "loader", filter: "processing" };
    if (video.visibility === "scheduled") return { key: "stStateScheduled", tone: "info", icon: "calendar-clock", filter: "scheduled" };
    if (!video.published || video.visibility === "draft") return { key: "stStateDraft", tone: "", icon: "file-pen", filter: "draft" };
    return { key: "stStatePublished", tone: "ok", icon: "circle-check", filter: "published" };
  }
  // Failed videos and duplicate uploads are deleted automatically after 7 days (deletesAt comes from the server)
  function deletionNote(video) {
    if (!video?.deletesAt) return null;
    return h("span", { class: "st-delete-note" }, [icon("trash-2"), h("span", { text: t(video.status === "failed" ? "stDeletesFailedOn" : "stDeletesDuplicateOn", { date: fmt.date(video.deletesAt) }) })]);
  }
  const visibilityKey = (value) => ({ public: "stVisPublic", unlisted: "stVisUnlisted", private: "stVisPrivate", followers_only: "stVisFollowers", channels_i_followed: "stVisChannelsFollowed", family: "stVisFamily", draft: "stVisDraft", scheduled: "stVisScheduled" })[value] || "stVisDraft";
  const visibilityIcon = (value) => ({ public: "globe", unlisted: "link", private: "lock", followers_only: "users", channels_i_followed: "users", family: "house", draft: "file-pen", scheduled: "calendar-clock" })[value] || "file-pen";
  const publicChannelUrl = (item = channel()) => item?.username ? "/supervidplayer/@" + encodeURIComponent(item.username) : "/supervidplayer/channel/" + encodeURIComponent(item?.id || "");

  // ------------------------------------------------------------------ top bar
  function paintChrome() {
    const account = state.account;
    const current = channel() || state.channels?.find((item) => item.id === state.channelId) || null;
    // Account button
    const accountAvatar = doc.querySelector("[data-st-account-avatar]");
    if (accountAvatar) fillAvatar(accountAvatar, account?.displayName || account?.email || "", account?.picture);
    // Channel switcher (rendered by svp-render.js)
    const switcher = doc.querySelector("[data-st-channel-switch]");
    if (switcher) {
      switcher.hidden = !account || !state.channels?.length;
      fillAvatar(switcher.querySelector("[data-st-channel-avatar]"), current?.name || "", current?.profilePictureUrl || current?.avatar);
      const name = switcher.querySelector("[data-st-channel-name]");
      name.textContent = current?.name || t("stNoChannelShort");
      switcher.setAttribute("aria-label", t("stSwitchChannelLabel", { name: current?.name || t("stNoChannelShort") }));
    }
    const brand = doc.querySelector("[data-st-brand]");
    if (brand) brand.setAttribute("href", href(BASE));
    // Ask: signed in with a valid session (rendered by svp-render.js)
    doc.querySelectorAll("[data-st-ask]").forEach((button) => { button.hidden = !account || state.revoked; });
    // Create menu items follow the role
    doc.querySelectorAll("#studioCreateMenu [data-st-needs]").forEach((item) => { item.hidden = !account || state.revoked || !can(item.dataset.stNeeds); });
    const createChannel = doc.querySelector('#studioCreateMenu [data-value="channel"]');
    if (createChannel) createChannel.hidden = !account || state.revoked;
    // Moderation console link: platform moderators, after svp-render.js loads (the loading sidebar keeps its fixed set)
    doc.querySelectorAll("[data-st-moderation-link]").forEach((link) => { link.hidden = !(state.renderReady && account && !state.revoked && state.moderation?.console); });
    const create = doc.querySelector(".st-create-btn");
    if (create) create.disabled = !account || state.revoked;
    markNav(parseRoute().section);
    paintCount();
  }
  function renderAccountMenu() {
    const menu = doc.getElementById("studioAccountMenu");
    const account = state.account;
    const nodes = [];
    const item = (key, iconName, attrs) => h(attrs.href ? "a" : "button", { class: "mx-menu-item", role: "menuitem", tabindex: "-1", type: attrs.href ? null : "button", ...attrs }, [icon(iconName), h("span", { i18n: key })]);
    if (!account) {
      nodes.push(h("div", { class: "st-menu-caption", i18n: state.revoked ? "stSessionEndedBody" : "stSignedOutCaption" }));
      nodes.push(item(state.revoked ? "stSignInAgain" : "stSignIn", "log-in", { href: signInUrl() }));
    } else {
      const current = channel();
      nodes.push(h("div", { class: "st-menu-heading" }, [avatar(account.displayName || account.email, account.picture, "md"), h("span", { class: "st-menu-text" }, [h("bdi", { text: account.displayName || account.email }), account.displayName ? h("small", { text: account.email }) : null])]));
      if (state.channels?.length) {
        nodes.push(h("hr", { class: "mx-menu-sep" }), h("div", { class: "st-menu-caption", i18n: "stYourChannels" }));
        for (const entry of state.channels) {
          const row = h("button", { type: "button", class: "mx-menu-item", role: "menuitemradio", tabindex: "-1", "aria-checked": String(entry.id === state.channelId), "data-value": "channel:" + entry.id }, [
            avatar(entry.name, entry.profilePictureUrl || entry.avatar), h("span", { class: "st-menu-text" }, [h("bdi", { text: entry.name }), h("small", { i18n: entry.ownerAccountId === account.id || entry.isOwner ? "stRole_primaryOwner" : roleKey(entry.role) })]),
          ]);
          nodes.push(row);
        }
      }
      nodes.push(h("hr", { class: "mx-menu-sep" }));
      nodes.push(item("stBackToSvp", "arrow-left", { href: "/supervidplayer/" }));
      if (current) nodes.push(item("stViewChannel", "external-link", { href: publicChannelUrl(current), "data-st-external": "" }));
      nodes.push(item("stMunetiosAccount", "circle-user", { href: "/account/?" + new URLSearchParams({ from: location.pathname + location.search }) }));
      nodes.push(item("stAddAccount", "user-plus", { href: "/signin/?" + new URLSearchParams({ continue: location.pathname + location.search, add: "1" }) }));
      const signOut = item("stSignOut", "log-out", { "data-value": "signout" });
      signOut.classList.add("is-danger");
      nodes.push(signOut);
    }
    menu.replaceChildren(...nodes);
    ui.translate(menu);
  }
  function renderChannelMenu() {
    const menu = doc.getElementById("studioChannelMenu");
    const nodes = [h("div", { class: "st-menu-caption", i18n: "stSwitchChannel" })];
    for (const entry of state.channels || []) {
      nodes.push(h("button", { type: "button", class: "mx-menu-item", role: "menuitemradio", tabindex: "-1", "aria-checked": String(entry.id === state.channelId), "data-value": "channel:" + entry.id }, [
        avatar(entry.name, entry.profilePictureUrl || entry.avatar), h("span", { class: "st-menu-text" }, [h("bdi", { text: entry.name }), h("small", { text: entry.username ? "@" + entry.username : "" })]),
      ]));
    }
    nodes.push(h("hr", { class: "mx-menu-sep" }), h("a", { class: "mx-menu-item", role: "menuitem", tabindex: "-1", href: href(BASE + "/create-channel") }, [icon("circle-plus"), h("span", { i18n: "stCreateChannel" })]));
    menu.replaceChildren(...nodes);
    ui.translate(menu);
  }
  let unread = 0;
  function paintCount() {
    const badge = doc.querySelector("[data-st-notify-count]");
    if (!badge) return;
    badge.hidden = !unread || !state.account;
    badge.textContent = unread > 99 ? "99+" : fmt.number(unread);
    const button = badge.closest("button");
    button.setAttribute("aria-label", unread ? t("stNotificationsUnread", { n: fmt.number(unread) }) : t("stNotifications"));
  }
  async function refreshCount() {
    if (!state.account || state.revoked) return;
    try { unread = Number((await api("notifications", { query: { count: "1" } }))?.unreadCount) || 0; paintCount(); } catch { /* keeps the last count */ }
  }
  function notificationText(item) {
    const channelName = item.channel?.name || "";
    switch (item.type) {
      case "channel-invite": return t("stNotifyInvite", { channel: channelName });
      case "moderation": return t("stNotifyModeration", { channel: channelName });
      case "transfer": return t("stNotifyTransfer", { channel: channelName });
      case "guidelines": return t(item.action === "blocked" ? "stNotifyGuidelinesBlocked" : "stNotifyGuidelinesLimited", { title: item.video?.title || "" });
      case "copyright": return item.action === "match" ? t("stNotifyCopyrightMatch") : t("stNotifyCopyright", { channel: channelName });
      case "comment": case "reply": return t("stNotifyComment", { name: item.actor?.name || channelName, text: item.comment?.content || "" });
      case "video": return t("stNotifyVideo", { channel: channelName, title: item.video?.title || "" });
      default: return item.video?.title ? t("stNotifyVideo", { channel: channelName, title: item.video.title }) : t("stNotifyPost", { channel: channelName });
    }
  }
  async function renderNotifications() {
    const menu = doc.getElementById("studioNotifyMenu");
    menu.replaceChildren(h("div", { class: "st-menu-caption", i18n: "loading" }));
    if (!state.account || state.revoked) { menu.replaceChildren(h("div", { class: "st-menu-caption", i18n: "stNotifySignedOut" })); return; }
    try {
      const data = await api("notifications");
      unread = Number(data.unreadCount) || 0;
      paintCount();
      const nodes = [h("div", { class: "st-row-between", style: "padding:6px 10px" }, [h("strong", { class: "st-menu-caption", style: "padding:0", i18n: "stNotifications" }),
        unread ? h("button", { type: "button", class: "mx-btn mx-btn-text", style: "min-block-size:40px", "data-st-read-all": "" }, [h("span", { i18n: "stMarkAllRead" })]) : null])];
      if (!data.notifications?.length) nodes.push(h("div", { class: "st-menu-caption", i18n: "stNotifyEmpty" }));
      for (const item of data.notifications || []) {
        const target = item.type === "guidelines" && item.video ? href(BASE + "/video/" + encodeURIComponent(item.video.id) + "/processing") : item.video ? "/supervidplayer/watch?v=" + encodeURIComponent(item.video.id) : item.post ? "/supervidplayer/channel/" + encodeURIComponent(item.channelId || "") : item.type === "copyright" ? href(BASE + "/copyright" + (item.action === "match" ? "/matches" : "")) : item.type === "channel-invite" ? href(BASE + "/settings/permissions") : "/supervidplayer/";
        nodes.push(h("a", { class: "mx-menu-item st-notify-item" + (item.read ? "" : " is-unread"), role: "menuitem", tabindex: "-1", href: target }, [
          h("span", { class: "st-menu-text" }, [h("span", { style: "white-space:normal;overflow-wrap:anywhere", text: notificationText(item) }), h("small", { text: fmt.relative(item.createdAt) })]),
        ]));
      }
      menu.replaceChildren(...nodes);
      ui.translate(menu);
      menu.querySelectorAll(".mx-menu-item").forEach((node) => { node.tabIndex = -1; });
    } catch (error) {
      menu.replaceChildren(h("div", { class: "st-menu-caption", text: errorText(error, "stErrNotifications") }), h("button", { type: "button", class: "mx-menu-item", role: "menuitem", tabindex: "-1", "data-value": "notify-retry" }, [icon("refresh-cw"), h("span", { i18n: "stTryAgain" })]));
    }
  }
  async function signOut() {
    const ok = await confirm({ title: t("stSignOutTitle"), body: t("stSignOutBody"), confirmLabel: t("stSignOut"), icon: "log-out" });
    if (!ok) return;
    try {
      await api("/api/auth/signout", { method: "POST", body: { accountId: state.account?.id } });
      location.href = "/supervidplayer/";
    } catch (error) { toast(errorText(error, "stErrSignOut"), "error"); }
  }
  function bindTopbar() {
    // Menus fill in right before they open (the trigger click runs in the capture phase, before Expressive opens it)
    addEventListener("click", (event) => {
      const trigger = event.target.closest?.("[data-mx-menu]");
      if (!trigger) return;
      const target = trigger.getAttribute("data-mx-menu");
      if (target === "studioAccountMenu") renderAccountMenu();
      else if (target === "studioChannelMenu") renderChannelMenu();
      else if (target === "studioNotifyMenu" && doc.getElementById("studioNotifyMenu").hidden) void renderNotifications();
    }, true);
    doc.addEventListener("mx-select", async (event) => {
      const value = event.detail?.value || "";
      if (value.startsWith("channel:")) { await selectChannel(value.slice(8)); return; }
      if (value === "signout") { void signOut(); return; }
      if (value === "notify-retry") { event.preventDefault(); void renderNotifications(); return; }
      if (event.target.id === "studioCreateMenu") {
        if (value === "upload") window.Studio.upload?.open();
        else if (value === "post") window.Studio.composer?.open();
        else if (value === "channel") void navigate(BASE + "/create-channel");
        else if (value === "live") void navigate(BASE + "/live");
      }
    });
    doc.addEventListener("click", async (event) => {
      if (event.target.closest?.("[data-st-read-all]")) {
        event.preventDefault();
        try { await api("notifications", { method: "PATCH", body: { action: "read-all" } }); unread = 0; paintCount(); void renderNotifications(); }
        catch (error) { toast(errorText(error, "stErrNotificationsRead"), "error"); }
      }
      const ask = event.target.closest?.("[data-st-ask]");
      if (ask) {
        const input = doc.querySelector("[data-st-search] input");
        const q = input.value.trim();
        if (!q) { input.focus(); toast(t("stAskEmptyQuestion")); return; }
        void navigate(BASE + "/ask?" + new URLSearchParams({ q }));
      }
      if (event.target.closest?.("[data-st-search-toggle]")) {
        const bar = doc.querySelector("[data-st-topbar]");
        const open = !bar.classList.contains("is-searching");
        bar.classList.toggle("is-searching", open);
        event.target.closest("[data-st-search-toggle]").setAttribute("aria-expanded", String(open));
        if (open) doc.querySelector("[data-st-search] input").focus();
      }
    });
    const form = doc.querySelector("[data-st-search]");
    const input = form.querySelector("input");
    const clear = form.querySelector("[data-st-search-clear]");
    input.addEventListener("input", () => { clear.hidden = !input.value; });
    clear.addEventListener("click", () => { input.value = ""; clear.hidden = true; input.focus(); });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && doc.querySelector("[data-st-ask]:not([hidden])")) { event.preventDefault(); doc.querySelector("[data-st-ask]").click(); }
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const q = input.value.trim();
      const route = parseRoute();
      const tab = route.section === "content" && ["videos", "shorts", "posts"].includes(route.parts[0]) ? route.parts[0] : "videos";
      void navigate(BASE + "/content/" + tab + (q ? "?" + new URLSearchParams({ q }) : ""));
    });
    // Parts rendered by svp-render.js (Studio name and channel, Ask, Copyright) are painted once they arrive
    doc.addEventListener("component-rendered", () => { state.renderReady = true; paintChrome(); });
    doc.addEventListener("svp-render-ready", () => { state.renderReady = true; doc.documentElement.setAttribute("data-st-render", "ready"); });
    ui.onLocale(() => { paintChrome(); });
  }

  // ------------------------------------------------------------------ start
  async function chooseInitialChannel() {
    const params = new URLSearchParams(location.search);
    const requested = params.get("channel") || "";
    const stored = storedChannel();
    const list = state.channels || [];
    state.channelId = requested || (list.some((item) => item.id === stored) ? stored : list[0]?.id || "");
    await loadAccess(state.channelId);
    if (state.channelId && !requested) {
      const url = new URL(location.href);
      url.searchParams.set("channel", state.channelId);
      history.replaceState({ studio: true }, "", url.pathname + url.search + url.hash);
    }
    if (!state.accessError && state.channelId && list.some((item) => item.id === state.channelId)) storeChannel(state.channelId);
  }
  async function start() {
    bindTopbar();
    setBusy(true);
    await loadSession();
    if (state.account && !state.revoked) {
      await loadChannels();
      await chooseInitialChannel();
      void refreshCount();
      setInterval(refreshCount, 120000);
    }
    setBusy(false);
    paintChrome();
    lastUrl = location.pathname + location.search;
    await renderRoute();
    emit("ready");
  }
  async function refreshChannels(selectId) {
    await loadChannels();
    if (selectId) { await useChannel(selectId, { push: false }); }
    paintChrome();
  }

  window.Studio = {
    BASE, h, icon, id, t, fmt, api, errorText, aborted, StudioError, state, on, emit, can, channel, roleKey,
    register, navigate, href, parseRoute, setGuard, renderRoute, selectChannel, refreshChannels, loadAccess, settings,
    tabs, stateView, actionButton, linkButton, failure, skeleton, field, textInput, select, picker, switchRow, radios, tagsInput, imageInput, readImage, readThumbnail,
    dialog, confirm, toast, avatar, fillAvatar, status, videoState, deletionNote, visibilityKey, visibilityIcon, publicChannelUrl, paintChrome,
    isoDay, localDateTime, fromLocalDateTime, meridiem, start, setBusy, setTitle,
  };
})();
