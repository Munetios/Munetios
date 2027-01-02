/*!
 * New SuperVidPlayer Studio core: the API client, account and channel state, addresses, the pages that stay when they're
 * left, shared form controls (custom listboxes and pickers only), dialogs, and Studio's own top bar and sidebar.
 * start.js loads it before the sections, which are classic scripts that use window.Studio.
 *
 *   Studio.register(name, { right, render(ctx), keep })   a section; ctx = { view, route, signal, alive(), channelId, onHide(fn), onShow(fn), setHold(fn) }
 *   Studio.navigate(path, { replace })              in-app navigation; links to Studio pages are handled too
 *   Studio.api(path, { method, body, query, signal })
 *
 * Addresses: /studio, /studio/<section> and, for the rest of a path, ?id= (a video) and ?at= (a tab), so every one opens on
 * any host. href("video/ID/analytics") makes /studio/video?id=ID&at=analytics.
 *
 * A page that's left stays in the document, hidden, and the same one comes back. When something was saved since it was
 * drawn, a new copy loads out of sight and takes its place only once it's complete, so an error never empties a page.
 */
import { bindTopbarButton, closeAll, closeLayer, layout, openLayer } from "../svp-popover.js";
import { request as ask } from "../svp-search.js";

{
  const ui = window.MunetiosExpressive;
  const mu = window.MunetiosUI;
  const pages = window.SVPPages;
  const prefs = window.SVPSettings;
  const SITE = pages.base;
  const BASE = SITE + "studio";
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
  // The language dates, numbers and names of countries are written in. Browsers don't know Corsican: Italian is the closest
  const locale = () => (ui.locale === "co" ? "it" : ui.locale || "en-US");
  const meridiem = (text) => String(text).replace(/\ba\.?\s?m\b\.?/gi, "AM").replace(/\bp\.?\s?m\b\.?/gi, "PM").replace(/(^|[^\d:])0(\d(?::|\sh\s)\d\d)/g, "$1$2");
  const fmt = {
    number: (n) => new Intl.NumberFormat(locale()).format(Number(n) || 0),
    compact: (n) => new Intl.NumberFormat(locale(), { notation: "compact", maximumFractionDigits: 1 }).format(Number(n) || 0),
    percent: (n) => new Intl.NumberFormat(locale(), { style: "percent", maximumFractionDigits: 1 }).format(Number(n) || 0),
    // Always one decimal, for like ratios
    decimal: (n) => new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format(Number(n) || 0),
    ratio: (n) => new Intl.NumberFormat(locale(), { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Number(n) || 0),
    date: (value) => { const d = new Date(value); return Number.isFinite(d.getTime()) ? new Intl.DateTimeFormat(locale(), { dateStyle: "medium" }).format(d) : ""; },
    dateTime: (value) => { const d = new Date(value); return Number.isFinite(d.getTime()) ? meridiem(new Intl.DateTimeFormat(locale(), { dateStyle: "medium", timeStyle: "short", hour12: true }).format(d)) : ""; },
    time: (value) => meridiem(new Intl.DateTimeFormat(locale(), { hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(value))),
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
  async function api(path, { method = "GET", body, query, signal, raw = false, keepalive = false } = {}) {
    const url = new URL(path.startsWith("/") ? path : API + path, location.origin);
    for (const [key, value] of Object.entries(query || {})) if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value);
    let response;
    try {
      response = await fetch(url, {
        method, credentials: "same-origin", cache: "no-store", signal, keepalive,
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
    // What was saved since a kept page was drawn makes it load again
    if (method !== "GET" && !/^(\/api\/auth\/|notifications)/.test(path)) state.changes++;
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
    if (code === "same_file") return t("stErrSameFile");
    if (code === "replacement_in_progress") return t("stErrReplaceRunning");
    if (code === "replace_unavailable") return t("stErrReplaceLive");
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
    sessionFailed: false, changes: 0, settings: null, moderation: null,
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
      state.sessionFailed = false;
    } catch {
      state.sessionFailed = !state.account; // what's known stays
    }
    state.sessionKnown = true;
  }
  async function loadChannels() {
    try {
      const data = await api("channels");
      // Their own, the first one they made on top, then the ones they help with (ownChannels() in svp-search.js)
      const made = (one) => Date.parse(one.createdAt || one.joinedAt) || 0;
      state.channels = (Array.isArray(data?.channels) ? data.channels : []).sort((a, b) => Number(b.isOwner === true) - Number(a.isOwner === true) || made(a) - made(b));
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


  // ------------------------------------------------------------------ addresses
  const sections = {};
  const register = (name, definition) => { sections[name] = definition; };
  const navSection = { video: "content", "create-channel": "customization", ask: "content", live: "content" };
  const REST = { video: ["id", "at"], subtitles: ["id"] }; // what the rest of a path is, in the address
  const restOf = (section) => REST[section] || ["at"];
  const decode = (part) => { try { return decodeURIComponent(part); } catch { return part; } };
  const here = () => location.pathname + location.search;
  const inStudio = () => pages.page() === "studio";
  function parseRoute(loc = location) {
    const path = loc.pathname.startsWith(BASE) ? loc.pathname.slice(BASE.length) : "";
    const [first = "dashboard", ...more] = path.split("/").filter(Boolean).map(decode);
    const section = first.toLowerCase(), params = new URLSearchParams(loc.search);
    const parts = more.length ? more : restOf(section).map((name) => params.get(name)).filter(Boolean);
    for (const name of restOf(section)) params.delete(name);
    return { section, parts, params };
  }
  // Every Studio link keeps the selected channel in its URL (?channel=), so a link or refresh opens the same channel
  function href(path, params = {}) {
    const url = new URL(path.startsWith("/") ? path : BASE + "/" + path, location.origin);
    if (url.pathname === BASE || url.pathname.startsWith(BASE + "/")) {
      const [section, ...rest] = url.pathname.slice(BASE.length).split("/").filter(Boolean).map(decode);
      const query = new URLSearchParams();
      if (section) restOf(section).forEach((name, index) => { if (rest[index]) query.set(name, rest[index]); });
      for (const [key, value] of url.searchParams) query.set(key, value);
      url.pathname = BASE + (section ? "/" + section : "");
      url.search = query;
    }
    for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value);
    if (state.channelId && !url.searchParams.has("channel")) url.searchParams.set("channel", state.channelId);
    return url.pathname + url.search + url.hash;
  }

  // ------------------------------------------------------------------ pages that stay
  const views = new Map(); // address -> { key, node, controller, title, guard, changes, hides }
  let current = null; // the page that shows
  let asleep = true; // another SuperVidPlayer page shows
  let lastUrl = here();
  let focusNext = false;
  const main = () => doc.querySelector("[data-st-main]");
  /** Nobody can see this part now, so it doesn't need new answers. */
  const idle = (node) => doc.hidden || Boolean(node && !(node.isConnected && node.checkVisibility()));
  const dirty = (view = current) => Boolean(view?.guard?.());
  function drop(view) {
    view.controller.abort();
    if (views.get(view.key) === view) views.delete(view.key);
    view.node.remove();
    if (current === view) current = null;
  }
  function dropAll() { for (const view of [...views.values()]) drop(view); }
  function rest(view) {
    for (const media of view.node.querySelectorAll("video, audio")) media.pause();
    view.hides.forEach((fn) => fn());
    view.next?.controller.abort(); // it loads again the next time
    if (view.keep) view.node.hidden = true; else drop(view);
  }
  /** Changes the address of the page that shows, for a filter or a tab it drew itself. With `ctx`, only while that page is the
      one that shows: an answer or a search that comes late can't change the address of the tab someone went to. */
  function replaceUrl(address, ctx) {
    if (ctx && (asleep || current?.ctx !== ctx)) return;
    history.replaceState(history.state, "", address);
    if (!current) return;
    if (views.get(current.key) === current) views.delete(current.key);
    current.key = lastUrl = here();
    const other = views.get(current.key);
    if (other) drop(other); // it was at this address before
    views.set(current.key, current);
  }
  async function leaveAllowed() {
    if (!dirty()) return true;
    const ok = await confirm({ title: t("stUnsavedTitle"), body: t("stUnsavedBody"), confirmLabel: t("stDiscard"), danger: true, icon: "triangle-alert" });
    if (ok && current) drop(current);
    return ok;
  }
  addEventListener("beforeunload", (event) => { if ([...views.values()].some(dirty)) { event.preventDefault(); event.returnValue = ""; } });

  let rendering = Promise.resolve();
  async function navigate(path, { replace = false, keepFocus = false } = {}) {
    if (!(await leaveAllowed())) return;
    const target = href(path);
    focusNext = !keepFocus;
    if (replace) { history.replaceState(history.state, "", target); doc.dispatchEvent(new Event("svp-route-change")); }
    else pages.go(target);
    await rendering;
  }
  // Back and Forward with unsaved changes: stay until the creator chooses. Before the rest of SuperVidPlayer hears about it
  addEventListener("popstate", async (event) => {
    if (asleep || !dirty()) return;
    event.stopImmediatePropagation();
    const target = here();
    history.pushState(null, "", lastUrl);
    if (await leaveAllowed()) pages.go(target);
  }, true);
  async function sync() {
    if (!inStudio()) {
      if (asleep) return;
      asleep = true;
      if (current) rest(current);
      closeAll();
      return;
    }
    asleep = false;
    lastUrl = here();
    const focus = focusNext;
    focusNext = false;
    if (!started) return;
    await syncChannel();
    if (inStudio()) await renderRoute({ focus });
  }
  const follow = () => { rendering = sync().catch((error) => console.error("SuperVidPlayer Studio could not open the page", error)); };
  doc.addEventListener("svp-route-change", follow);
  addEventListener("popstate", follow);
  const plainClick = (event) => event.button === 0 && !event.defaultPrevented && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
  // Links inside Studio don't load the site again. Leaving it does (SVPPages.go)
  doc.addEventListener("click", async (event) => {
    if (!plainClick(event)) return;
    const link = event.target.closest?.("a[href]");
    if (!link || link.target && link.target !== "_self" || link.hasAttribute("download") || link.origin !== location.origin || !link.pathname.startsWith(SITE)) return;
    const toStudio = link.pathname === BASE || link.pathname.startsWith(BASE + "/");
    if (!toStudio && (asleep || !link.closest(".st-app, .st-floating, .mu-modal"))) return;
    if (/\.\w+$/.test(link.pathname)) return;
    event.preventDefault();
    const address = link.pathname + link.search + link.hash;
    const layer = link.closest(".svp-layer");
    if (layer) closeAll();
    if (toStudio) return void navigate(address);
    if (!(await leaveAllowed())) return;
    pages.go(address);
    scrollTo({ top: 0, behavior: "instant" });
  });

  // The channel is in the address, so a link or a refresh opens the same one
  async function syncChannel() {
    const asked = new URLSearchParams(location.search).get("channel") || "";
    if (!asked) { if (state.channelId) { const url = new URL(location.href); url.searchParams.set("channel", state.channelId); history.replaceState(history.state, "", url.pathname + url.search + url.hash); lastUrl = here(); } return; }
    if (asked !== state.channelId) await useChannel(asked);
  }
  // Switching channels: in-flight work for the old channel is discarded (its pages go, and every response checks
  // ctx.alive() before it shows anything)
  async function useChannel(channelId) {
    state.channelId = channelId;
    if (channelId && state.channels?.some((item) => item.id === channelId)) storeChannel(channelId);
    dropAll();
    setBusy(true);
    await loadAccess(channelId);
    setBusy(false);
    if (state.channelId !== channelId) return false;
    paintChrome();
    emit("channel", channelId);
    return true;
  }
  async function selectChannel(channelId) {
    if (channelId === state.channelId || !(await leaveAllowed())) return;
    const url = new URL(location.href);
    url.searchParams.set("channel", channelId);
    pages.go(url.pathname + url.search);
    await rendering;
  }

  // ------------------------------------------------------------------ drawing a page
  function setBusy(on) { const bar = doc.querySelector("[data-st-progress]"); if (bar) bar.hidden = !on; }
  function markNav(section) {
    const active = navSection[section] || section;
    doc.querySelectorAll("[data-st-nav]").forEach((item) => {
      const isActive = item.dataset.stNav === active;
      if (isActive) item.setAttribute("aria-current", "page"); else item.removeAttribute("aria-current");
      item.setAttribute("href", href(item.dataset.stNav === "dashboard" ? BASE : BASE + "/" + item.dataset.stNav));
    });
  }
  function setTitle(key, extra, view = current) {
    const name = typeof key === "string" && key.startsWith("st") ? t(key) : key || "";
    const title = [extra, name, t("stStudioTitle")].filter(Boolean).join(" · ");
    if (view) view.title = title;
    if (inStudio() && view === current) doc.title = title;
  }
  function makeView(key) {
    const controller = new AbortController(), channelId = state.channelId, route = parseRoute(new URL(key, location.origin));
    const node = h("div", { class: "st-view", "data-st-view": "" });
    const view = { key, node, controller, title: "", guard: null, hold: null, changes: state.changes, hides: new Set(), shows: new Set(), route, keep: sections[route.section]?.keep !== false };
    view.ctx = {
      view: node, route, signal: controller.signal, channelId,
      alive: () => !controller.signal.aborted && state.channelId === channelId,
      rerender: () => { if (current === view || !current) { drop(view); return renderRoute(); } drop(view); },
      onHide: (fn) => view.hides.add(fn),
      onShow: (fn) => view.shows.add(fn), // when it comes back, not the first time
      setHold: (fn) => { view.hold = fn; }, // true: keep this one as it is, even when something else was saved
      setTitle: (key, extra) => setTitle(key, extra, view),
      setGuard: (fn) => { view.guard = fn; },
    };
    return view;
  }
  async function fill(view) {
    const { node, ctx, route } = view;
    const definition = sections[route.section];
    // The banner starts with the page's own icon, once: what someone changes in the browser's tools stays
    const banner = () => {
      const head = node.querySelector(":scope > .st-page-head");
      if (!head || "icon" in head.dataset || !PAGE_ICONS[route.section] || head.querySelector(".mx-avatar")) return;
      head.dataset.icon = "";
      head.prepend(h("span", { class: "mx-shape mx-shape-cookie-12 st-page-icon", "aria-hidden": "true" }, [icon(PAGE_ICONS[route.section])]));
    };
    const watching = new MutationObserver(banner);
    watching.observe(node, { childList: true });
    ctx.signal.addEventListener("abort", () => watching.disconnect(), { once: true });
    try {
      if (!definition) { setTitle("stNotFoundTitle"); node.append(stateView({ icon: "map-pin-off", title: "stNotFoundTitle", body: "stNotFoundBody", actions: [linkButton("stGoDashboard", BASE, "layout-dashboard")] })); }
      else if (state.sessionFailed) renderOffline(node, definition);
      else if (!state.account) renderSignedOut(node);
      else if (window.MunetiosOrgPolicies?.off("supervidplayer." + ORG_SECTIONS[route.section])) {
        setTitle(definition.title);
        node.append(stateView({ icon: "lock", title: definition.title, body: window.MunetiosOrgPolicies.message("off"), actions: [linkButton("stGoDashboard", BASE, "layout-dashboard")] }));
      }
      else if (definition.needsChannel !== false && !state.channels?.length) renderNoChannel(view);
      else if (definition.needsChannel !== false && state.accessError === "forbidden") renderForbidden(node);
      else if (definition.needsChannel !== false && state.accessError === "failed") renderAccessFailed(node, definition);
      else if (definition.right && !can(definition.right) && !(definition.readable && definition.readable())) renderRoleLimit(node, definition);
      else {
        setTitle(definition.title, "", view);
        await definition.render(ctx);
      }
    } catch (error) {
      if (aborted(error) || !ctx.alive()) return;
      console.error(error);
      node.replaceChildren(pageTitle(definition.title), stateView({ icon: "circle-alert", tone: "error", title: "stErrPageTitle", body: errorText(error, "stErrPage"), headingLevel: "h2", actions: [actionButton("stTryAgain", "refresh-cw", ctx.rerender)] }));
      node.querySelector(".st-state button")?.setAttribute("data-svp-retry", "");
    }
  }
  const pageTitle = (key) => h("header", { class: "st-page-head" }, [h("h1", { i18n: key })]);
  const broken = (node) => node.querySelector(".st-state-error, .st-inline-error[role=alert]:not([hidden]), .svp-page-error");
  async function renderRoute({ focus = false } = {}) {
    const key = here(), route = parseRoute();
    markNav(route.section);
    if (current && current.key !== key) rest(current);
    const kept = views.get(key);
    if (kept) {
      current = kept;
      kept.node.hidden = false;
      kept.shows.forEach((fn) => fn());
      if (kept.title) doc.title = kept.title;
      ui.enhance(kept.node); // the marks under tabs need a size
      if (broken(kept.node) || kept.changes !== state.changes && !dirty(kept) && !kept.hold?.()) void renew(kept);
    } else {
      main().querySelector(":scope > .st-skeleton")?.remove();
      current = makeView(key);
      views.set(key, current);
      main().append(current.node);
      await fill(current);
    }
    if (focus && current?.key === key) {
      const heading = current.node.querySelector("h1");
      if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
      scrollTo({ top: 0, behavior: "instant" });
    }
  }
  /** Loads a kept page again out of sight. The new one takes its place once it's complete, and only if nothing failed. */
  async function renew(old) {
    if (old.renewing) return;
    old.renewing = true;
    const next = old.next = makeView(old.key);
    next.node.hidden = true;
    next.node.setAttribute("data-st-loading", "");
    old.node.after(next.node);
    await fill(next);
    const until = Date.now() + 20000;
    while (next.ctx.alive() && Date.now() < until && next.node.querySelector(".mx-skeleton, [aria-busy=true]")) await new Promise((resolve) => setTimeout(resolve, 60));
    old.renewing = false;
    old.next = null;
    const moved = old.key !== next.key; // another tab or filter was chosen in it meanwhile
    const failed = moved || Boolean(broken(next.node)) || Boolean(next.node.querySelector(".mx-skeleton, [aria-busy=true]"));
    if (failed || !next.ctx.alive() || views.get(old.key) !== old || dirty(old) || old.hold?.() || old.node.contains(doc.activeElement) && doc.activeElement.matches("input, textarea")) { next.controller.abort(); next.node.remove(); return; }
    const shows = current === old, top = scrollY;
    next.node.removeAttribute("data-st-loading");
    next.title = old.title;
    drop(old);
    views.set(next.key, next);
    if (!shows) return;
    current = next;
    if (asleep) return;
    next.node.hidden = false;
    ui.enhance(next.node);
    scrollTo({ top, behavior: "instant" });
  }

  // ------------------------------------------------------------------ shared states
  // Sections the organization can turn off (Munetios Admin); their links and menu items are hidden by org-policies.js
  const PAGE_ICONS = { content: "clapperboard", analytics: "chart-column", community: "messages-square", subtitles: "captions", customization: "wand-sparkles", audio: "music", settings: "settings", copyright: "copyright", moderation: "shield-check", live: "radio-tower", ask: "sparkles", video: "film", "create-channel": "circle-plus" };
  const ORG_SECTIONS = { "create-channel": "createChannels", live: "liveStreaming" };
  function stateView({ icon: name = "sparkles", shape = "cookie-12", title, body, actions = [], tone = "", headingLevel = "h1" }) {
    return h("section", { class: "st-card st-state" + (tone === "error" ? " st-state-error" : "") }, [
      h("span", { class: "mx-shape mx-shape-" + shape, "aria-hidden": "true" }, [icon(name)]),
      h(headingLevel, typeof title === "string" && /^(st|svp)[A-Z]/.test(title) ? { i18n: title } : { text: title }),
      body ? h("p", typeof body === "string" && /^(st|svp)[A-Z]/.test(body) && !body.includes(" ") ? { i18n: body } : { text: body }) : null,
      actions.length ? h("div", { class: "st-row", style: "justify-content:center" }, actions) : null,
    ]);
  }
  function actionButton(key, iconName, onClick, filled = true) {
    return h("button", { type: "button", class: "mx-btn " + (filled ? "mx-btn-filled" : "mx-btn-glass"), onClick }, [iconName ? icon(iconName) : null, h("span", { i18n: key })]);
  }
  function linkButton(key, path, iconName, filled = true, external = false) {
    return h("a", { class: "mx-btn " + (filled ? "mx-btn-filled" : "mx-btn-glass"), href: external ? path : href(path) }, [iconName ? icon(iconName) : null, h("span", { i18n: key })]);
  }
  const signInUrl = (more = {}) => pages.signin({ continue: here(), ...more });
  /** The account couldn't be reached. The top bar, the sidebar and the page's name stay. */
  function renderOffline(view, definition) {
    setTitle(definition.title);
    const box = h("div");
    view.append(pageTitle(definition.title), box);
    pages.failed(box, async (button) => { button.disabled = true; await reload(); }, "svpErrYourAccount");
  }
  function renderSignedOut(view) {
    setTitle("stSignInTitle");
    view.append(stateView({
      icon: state.revoked ? "log-in" : "clapperboard", title: state.revoked ? "stSessionEndedTitle" : "stSignInTitle", body: state.revoked ? "stSessionEndedBody" : "stSignInBody",
      actions: [h("a", { class: "mx-btn mx-btn-filled", href: signInUrl() }, [icon("log-in"), h("span", { i18n: state.revoked ? "stSignInAgain" : "stSignIn" })]), h("a", { class: "mx-btn mx-btn-glass", href: pages.signup({ continue: here() }) }, [icon("user-plus"), h("span", { i18n: "svpSignUp" })]), linkButton("stBackToSvp", SITE, "arrow-left", false, true)],
    }));
  }
  function renderNoChannel(view) {
    const { section } = view.route;
    setTitle("stNoChannelTitle");
    if (state.channelsError) {
      view.node.append(stateView({ icon: "circle-alert", tone: "error", title: "stErrChannelsTitle", body: "stErrChannels", actions: [actionButton("stTryAgain", "refresh-cw", reload)] }));
      return;
    }
    if (section === "create-channel" || section === "audio") return sections[section].render(view.ctx);
    view.node.append(stateView({ icon: "circle-plus", shape: "flower", title: "stNoChannelTitle", body: window.MunetiosOrgPolicies?.off("supervidplayer.createChannels") ? window.MunetiosOrgPolicies.message("off") : "stNoChannelBody", actions: [linkButton("stCreateChannel", BASE + "/create-channel", "circle-plus"), linkButton("stBackToSvp", SITE, "arrow-left", false, true)] }));
  }
  function renderForbidden(view) {
    setTitle("stForbiddenTitle");
    const actions = [];
    if (state.channels?.length) actions.push(actionButton("stOpenYourChannel", "repeat-2", () => selectChannel(state.channels[0].id)));
    actions.push(linkButton("stBackToSvp", SITE, "arrow-left", false, true));
    view.append(stateView({ icon: "lock", tone: "error", title: "stForbiddenTitle", body: "stForbiddenBody", actions }));
  }
  function renderAccessFailed(view, definition) {
    setTitle("stErrChannelTitle");
    view.append(pageTitle(definition.title), stateView({ icon: "circle-alert", tone: "error", title: "stErrChannelTitle", headingLevel: "h2", body: errorText(state.accessErrorObject, "stErrChannel"), actions: [actionButton("stTryAgain", "refresh-cw", reload)] }));
    view.querySelector(".st-state button").setAttribute("data-svp-retry", "");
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
    if (typeof labelKey === "string" && /^(st|svp)[A-Z]/.test(labelKey)) { label.dataset.mxI18n = labelKey; label.textContent = t(labelKey); } else label.textContent = labelKey || "";
    const wrap = h("div", { class: "st-field" }, [label, control]);
    if (help) wrap.append(...[h("span", { class: "st-field-help", id: (forId || labelId) + "-help", ...(/^(st|svp)[A-Z]/.test(help) && !help.includes(" ") ? { i18n: help } : { text: help }) })].filter(Boolean));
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
    if (/^(st|svp)[A-Z]/.test(titleKey)) { title.dataset.mxI18n = titleKey; title.textContent = t(titleKey); } else title.textContent = titleKey;
    const text = h("span", { class: "st-list-text" }, [title]);
    if (sub) text.append(...[h("span", { class: "st-list-sub", style: "white-space:normal", ...(/^(st|svp)[A-Z]/.test(sub) ? { i18n: sub } : { text: sub }) })].filter(Boolean));
    const row = h("label", { class: "st-switch-row", for: inputId }, [text, h("span", { class: "mx-switch" }, [input, h("span", { class: "mx-switch-track" }, [h("span", { class: "mx-switch-thumb" }, [icon("check")])])])]);
    if (onChange) input.addEventListener("change", () => onChange(input.checked));
    row.input = input;
    return row;
  }
  // "Allow anyone to like or dislike this video multiple times", in the upload steps and the video's options. saved() is
  // the video as the server has it: turning the option off there takes likes and dislikes away, so it asks first
  function multipleReactionsRow({ saved, checked, onChange }) {
    const row = switchRow("stMultipleReactions", { sub: "stMultipleReactionsHelp", checked, onChange: async (next) => {
      const video = saved() || {};
      if (!next && video.multipleReactions && (Number(video.likeCount) || 0) + (Number(video.dislikeCount) || 0) > 1) {
        row.input.checked = true;
        if (!(await confirm({ title: t("stMultipleOffTitle"), body: t("stMultipleOffBody"), confirmLabel: t("stMultipleOffConfirm"), danger: true, icon: "triangle-alert" }))) return;
        row.input.checked = false;
      }
      onChange(next);
    } });
    return row;
  }
  // Expressive UI checkbox. With text it's a full row; without, "label" names it for screen readers
  function check({ checked = false, label, text = [], onChange, className = "" } = {}) {
    const input = h("input", { type: "checkbox", checked, "aria-label": label });
    if (onChange) input.addEventListener("change", () => onChange(input.checked));
    const node = h("label", { class: "mx-check" + (className ? " " + className : "") }, [input, ...[].concat(text)]);
    node.input = input;
    return node;
  }
  // The game a Gaming video is about: found automatically, or picked from the catalog (Expressive UI listbox)
  function gamePicker(video, onChange) {
    let games = [], selected = video.gameId || video.game?.id || video.gameDetection?.gameId || "";
    const items = () => { const needle = search.value.trim().toLocaleLowerCase(); return [{ value: "", key: "svpGameAutomatic" }, ...games.filter((game) => game.id === selected || [game.title, ...(game.aliases || [])].join(" ").toLocaleLowerCase().includes(needle)).map((game) => ({ value: game.id, label: game.title }))]; };
    const search = h("input", { type: "search", class: "st-input", autocomplete: "off", i18nPlaceholder: "svpGamesSearch", i18nLabel: "svpGamesSearch" });
    const preview = h("div", { class: "mu-list" });
    const paintGame = () => { const game = games.find((item) => item.id === selected); preview.replaceChildren(...(game ? [window.SVPGames.card(game)] : [])); };
    const help = h("p", { class: "st-field-help", style: "margin:0", i18n: "svpGameDetectionHelp" });
    const list = select(t("svpGame"), { value: selected, items: [{ value: "", key: "svpGameAutomatic" }], onChange: (value) => { selected = value; paintGame(); onChange({ gameId: selected || null }); } });
    const refill = () => { list.setItems(items()); list.box.value = selected; };
    search.addEventListener("input", refill);
    const box = h("div", { class: "st-stack", hidden: video.category !== "gaming" }, [list, search, preview, help]);
    window.SVPGames.load().then((found) => { games = found; refill(); paintGame(); }).catch(() => { help.removeAttribute("data-mx-i18n"); help.textContent = t("couldNotLoad"); });
    box.setCategory = (category) => { box.hidden = category !== "gaming"; };
    return box;
  }
  // A second sidebar for one page's sections: links on wide screens, a menu that opens in place on narrow ones.
  // items: [{ value, key, icon, href }]; head: what sits above them
  function subnav(items, active, { label, head } = {}) {
    const listId = id("sub");
    const current = items.find((item) => item.value === active) || items[0];
    const toggle = h("button", { type: "button", class: "mx-btn mx-btn-glass st-subnav-toggle", "aria-expanded": "false", "aria-controls": listId }, [icon(current.icon), h("span", { i18n: current.key }), icon("chevron-down")]);
    const nav = h("nav", { class: "st-subnav", "aria-label": t(label) }, [head || null, toggle, h("div", { class: "st-subnav-list", id: listId }, items.map((item) => h("a", { class: "mx-sidebar-item", href: href(item.href), "data-value": item.value, "aria-current": item.value === active ? "page" : null }, [icon(item.icon), h("span", { class: "mx-sidebar-text", i18n: item.key })])))]);
    toggle.addEventListener("click", () => { const open = nav.classList.toggle("is-open"); toggle.setAttribute("aria-expanded", String(open)); });
    nav.addEventListener("keydown", (event) => { if (event.key === "Escape" && nav.classList.contains("is-open")) { nav.classList.remove("is-open"); toggle.setAttribute("aria-expanded", "false"); toggle.focus(); } });
    return nav;
  }
  function radios(labelKey, { name, value, items, onChange }) {
    const legend = h("legend", { class: "st-field-label", i18n: labelKey });
    const set = h("fieldset", { class: "st-field st-choices", style: "border:0;margin:0;padding:0;min-inline-size:0" }, [legend]);
    for (const item of items) {
      const input = h("input", { type: "radio", name, value: item.value, checked: item.value === value });
      input.addEventListener("change", () => { if (input.checked && onChange) onChange(item.value); });
      const text = h("span", { class: "st-list-text" }, [h("span", { class: "st-list-title", style: "white-space:normal", i18n: item.key })]);
      if (item.sub) text.append(h("span", { class: "st-list-sub", style: "white-space:normal", i18n: item.sub }));
      set.append(...[h("label", { class: "st-choice mx-radio" }, [input, item.icon ? icon(item.icon) : null, text])].filter(Boolean));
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
      tab.addEventListener("click", () => {
        if (!item.href) return onSelect?.(item.value);
        const keyboard = bar.contains(doc.activeElement) && doc.activeElement.matches(":focus-visible");
        // The other tab is a page of its own. This one stays and comes back later, so its own tab stays the chosen one
        setTimeout(() => { const own = bar.querySelector(`[data-value="${CSS.escape(active)}"]`); if (own) ui.selectTab(own); });
        if (item.value === active) return;
        void navigate(item.href, { keepFocus: true }).then(() => { if (keyboard && !bar.checkVisibility()) current?.node.querySelector('.mx-tabs [aria-selected="true"]')?.focus({ preventScroll: true }); });
      });
      return tab;
    }));
    // The arrow keys move the shared tabs; the page follows
    bar.addEventListener("keydown", (event) => { if (/^(ArrowLeft|ArrowRight|Home|End)$/.test(event.key)) bar.dataset.moving = ""; });
    bar.addEventListener("keyup", (event) => {
      if (!("moving" in bar.dataset) || !/^(ArrowLeft|ArrowRight|Home|End)$/.test(event.key)) return;
      delete bar.dataset.moving;
      event.target.closest?.('[role="tab"]')?.click();
    });
    const wrap = h("div", { class: "st-tabs-scroll" }, [bar]);
    // The chosen tab is in view even when the bar is wider than the screen
    requestAnimationFrame(() => { ui.enhance(wrap); const chosen = bar.querySelector('[aria-selected="true"]'); if (chosen && wrap.scrollWidth > wrap.clientWidth) { const a = chosen.getBoundingClientRect(), b = wrap.getBoundingClientRect(); wrap.scrollLeft += a.left - b.left - (b.width - a.width) / 2; } });
    return wrap;
  }

  // ------------------------------------------------------------------ dialogs
  function dialog({ title, sub, icon: iconName = "sparkles", body = [], foot = [], narrow = true, label, onClose, className = "" }) {
    const headingId = id("dlg");
    const close = h("button", { type: "button", class: "mx-icon-btn", i18nLabel: "stClose", "data-mu-close": "" }, [icon("x")]);
    const heading = h("h2", { id: headingId }, [typeof title === "string" && /^(st|svp)[A-Z]/.test(title) ? t(title) : title]);
    if (typeof title === "string" && /^(st|svp)[A-Z]/.test(title)) heading.dataset.mxI18n = title;
    const box = h("div", { class: "mu-dialog liquid-glass st-dialog" + (narrow ? " is-narrow" : "") + (className ? " " + className : ""), role: "dialog", "aria-modal": "true", "aria-labelledby": headingId, "aria-label": label || null }, [
      h("div", { class: "st-dialog-head" }, [h("div", { class: "st-row", style: "flex-wrap:nowrap" }, [h("span", { class: "mx-shape mx-shape-cookie", style: "--mx-shape-size:48px", "aria-hidden": "true" }, [icon(iconName)]), h("div", {}, [heading, sub ? h("p", typeof sub === "string" && /^(st|svp)[A-Z]/.test(sub) ? { i18n: sub } : { text: sub }) : null])]), close]),
      h("div", { class: "st-dialog-body" }, body),
      foot.length ? h("div", { class: "st-dialog-foot" }, foot) : null,
    ]);
    const modal = h("div", { class: "mu-modal", hidden: true, id: "studio-" + (typeof title === "string" && /^(st|svp)[A-Z]/.test(title) ? title : iconName) }, [box]);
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
  // Failed videos and duplicate uploads are deleted automatically after 7 days (deletesAt comes from the server).
  // Finished drafts without a chosen visibility are published as Unlisted after 7 days (publishesAt).
  function deletionNote(video) {
    if (video?.publishesAt) return h("span", { class: "st-delete-note" }, [icon("calendar-clock"), h("span", { text: t("stDraftPublishesOn", { date: fmt.date(video.publishesAt) }) })]);
    if (!video?.deletesAt) return null;
    return h("span", { class: "st-delete-note" }, [icon("trash-2"), h("span", { text: t(video.status === "failed" ? "stDeletesFailedOn" : "stDeletesDuplicateOn", { date: fmt.date(video.deletesAt) }) })]);
  }
  const visibilityKey = (value) => ({ public: "stVisPublic", unlisted: "stVisUnlisted", private: "stVisPrivate", followers_only: "stVisFollowers", channels_i_followed: "stVisChannelsFollowed", family: "stVisFamily", draft: "stVisDraft", scheduled: "stVisScheduled" })[value] || "stVisDraft";
  const visibilityIcon = (value) => ({ public: "globe", unlisted: "link", private: "lock", followers_only: "users", channels_i_followed: "users", family: "house", draft: "file-pen", scheduled: "calendar-clock" })[value] || "file-pen";
  const publicChannelUrl = (item = channel(), more = {}) => pages.channel({ c: item?.username ? "@" + item.username : item?.id || "", ...more });

  // ------------------------------------------------------------------ top bar and sidebar
  const accountName = () => state.account?.displayName || state.account?.email || "";
  function paintChrome() {
    const account = state.account;
    const now = channel() || state.channels?.find((item) => item.id === state.channelId) || null;
    const face = doc.querySelector("[data-st-account-avatar]");
    if (face) fillAvatar(face, accountName(), account?.picture);
    const switcher = doc.getElementById("studioChannelBtn");
    if (!switcher) return;
    switcher.hidden = !account || !state.channels?.length;
    fillAvatar(switcher.querySelector("[data-st-channel-avatar]"), now?.name || "", now?.profilePictureUrl || now?.avatar);
    const name = switcher.querySelector("[data-st-channel-name]"), words = now?.name || t("stNoChannelShort");
    if (name.dataset.name !== words) { name.dataset.name = words; name.textContent = words; }
    switcher.querySelector("[data-st-channel-role]").textContent = state.access?.role ? t(roleKey(state.access.role)) : "";
    switcher.setAttribute("aria-label", t("stSwitchChannelLabel", { name: words }));
    doc.querySelector("[data-st-brand]")?.setAttribute("href", href(BASE));
    doc.querySelectorAll("[data-st-ask]").forEach((button) => { button.hidden = !account || state.revoked; });
    doc.querySelectorAll("[data-st-moderation-link]").forEach((link) => { link.hidden = !(account && !state.revoked && state.moderation?.console); });
    // Sections someone's role can't open aren't offered
    doc.querySelectorAll("[data-st-nav][data-st-right]").forEach((link) => { link.hidden = Boolean(state.access) && !link.dataset.stRight.split(" ").some(can); });
    for (const id of ["studioCreateBtn", "studioNotificationsBtn"]) doc.getElementById(id).hidden = !account || state.revoked;
    const view = doc.querySelector("[data-st-view-channel]");
    view.hidden = !now;
    if (now) view.href = publicChannelUrl(now);
    markNav(parseRoute().section);
    paintCount();
    paintUploads();
  }
  /** The sidebar's own upload card: how far everything is, from any page of Studio. */
  function paintUploads() {
    const card = doc.querySelector("[data-st-side-uploads]");
    const list = window.Studio.upload?.sessions().filter((item) => item.state !== "cancelled") || [];
    if (!card) return;
    const active = list.filter((item) => ["queued", "preparing", "uploading", "paused", "processing"].includes(item.state));
    card.hidden = !active.length;
    if (!active.length) return;
    const total = active.reduce((sum, item) => sum + (item.size || 0), 0) || 1;
    const done = active.reduce((sum, item) => sum + (item.size || 0) * (item.state === "processing" ? 1 : item.progress || 0), 0) / total;
    card.querySelector("[data-st-side-words]").textContent = t("stUploadsRunning", { n: fmt.number(active.length) });
    card.querySelector("[data-st-side-percent]").textContent = fmt.percent(Math.round(done * 100) / 100);
    card.querySelector(".st-progressbar").style.setProperty("--value", Math.round(done * 100) + "%");
    card.querySelector(".st-progressbar").setAttribute("aria-valuenow", String(Math.round(done * 100)));
  }

  /* Wrappers under the top bar's buttons: they stay open until someone clicks outside, and the same one comes back */
  function menu(className, label, nodes) {
    const panel = h("div", { class: "mx-menu svp-topbar-menu st-floating " + className, role: "menu", "aria-label": label }, nodes);
    return panel;
  }
  const line = () => h("div", { class: "mx-menu-sep", role: "separator" });
  function menuRow(iconName, words, act, { sub, className = "", role = "menuitem" } = {}) {
    const row = h(typeof act === "string" ? "a" : "button", { class: "mx-menu-item" + (className ? " " + className : ""), role, ...(typeof act === "string" ? { href: act } : { type: "button" }) }, [
      typeof iconName === "string" ? icon(iconName) : iconName, h("span", { class: "svp-menu-text" }, [h("bdi", { text: words }), sub ? h("span", { class: "svp-menu-sub", text: sub }) : null]),
    ]);
    if (typeof act === "function") row.addEventListener("click", act);
    return row;
  }
  const channelRows = (own) => (state.channels || []).map((entry) => {
    const row = menuRow(avatar(entry.name, entry.profilePictureUrl || entry.avatar), entry.name, () => { own.close(true); void selectChannel(entry.id); }, { sub: entry.username ? "@" + entry.username : t(entry.isOwner ? "stRole_primaryOwner" : roleKey(entry.role)), role: "menuitemradio" });
    row.setAttribute("aria-checked", String(entry.id === state.channelId));
    return row;
  });
  bindTopbarButton("studioChannelBtn", (own) => ({ panel: menu("st-channel-menu", t("stSwitchChannel"), [
    h("h2", { class: "svp-menu-title", i18n: "stSwitchChannel" }), ...channelRows(own), line(), menuRow("circle-plus", t("stCreateChannel"), href(BASE + "/create-channel")),
  ]) }));
  bindTopbarButton("studioAccountBtn", (own) => {
    const { account } = state;
    if (!account) return { panel: menu("st-account-menu", t("stAccount"), [
      h("p", { class: "svp-menu-note", i18n: state.revoked ? "stSessionEndedBody" : "stSignedOutCaption" }), menuRow("log-in", t(state.revoked ? "stSignInAgain" : "stSignIn"), signInUrl()), menuRow("user-plus", t("svpSignUp"), pages.signup({ continue: here() })), line(), menuRow("arrow-left", t("stBackToSvp"), SITE),
    ]) };
    const now = channel();
    return { panel: menu("st-account-menu", t("stAccount"), [
      h("div", { class: "svp-menu-identity" }, [avatar(accountName(), account.picture, "md"), h("span", { class: "svp-menu-text" }, [h("bdi", { text: accountName() }), account.email && account.email !== accountName() ? h("bdi", { class: "svp-menu-sub", text: account.email }) : null])]),
      line(),
      menuRow("arrow-left", t("stBackToSvp"), SITE),
      now ? menuRow("square-user", t("stViewChannel"), publicChannelUrl(now)) : null,
      menuRow("circle-user", t("svpAccountSettings"), pages.account()),
      menuRow("user-plus", t("stAddAccount"), signInUrl({ add: "1" })),
      line(),
      ...otherAccounts(own),
      menuRow("log-out", t("stSignOut"), () => { own.close(true); void signOut(); }, { className: "is-danger" }),
    ].filter(Boolean)) };
  });
  /** The other accounts signed in in this browser. Choosing one loads Studio again with it. */
  function otherAccounts(own) {
    const others = (state.accounts || []).filter((one) => one?.id && one.id !== state.account?.id);
    if (!others.length) return [];
    return [h("h2", { class: "svp-menu-title", text: t("svpAccountSwitch") }), ...others.map((one) => {
      const name = one.displayName || one.email || "";
      return menuRow(avatar(name, one.picture), name, () => { own.close(true); void switchAccount(one.id); }, { sub: one.email && one.email !== name ? one.email : "" });
    }), line()];
  }
  async function switchAccount(accountId) {
    if (!(await leaveAllowed())) return;
    try {
      await api("/api/auth/switch", { method: "POST", body: { accountId } });
      prefs.switched();
      location.href = BASE;
    } catch (error) { console.error("Studio could not switch accounts", error); toast(t("svpAccountSwitchFailed"), "error"); }
  }
  async function signOut() {
    if (/\bNotComeOne\b/i.test(navigator.userAgent)) { toast(t("stErrSignOutUnavailable"), "error"); return; } // the server refuses it too
    if (!(await leaveAllowed())) return;
    const ok = await confirm({ title: t("stSignOutTitle"), body: t("stSignOutBody"), confirmLabel: t("stSignOut"), icon: "log-out" });
    if (!ok) return;
    try {
      await api("/api/auth/signout", { method: "POST", body: { accountId: state.account?.id } });
      prefs.signedOut();
      location.href = SITE;
    } catch (error) { toast(error?.code === "signOutUnavailable" ? t("stErrSignOutUnavailable") : errorText(error, "stErrSignOut"), "error"); }
  }

  // ------------------------------------------------------------------ notifications
  let unread = 0;
  function paintCount() {
    const badge = doc.querySelector("[data-st-notify-count]");
    if (!badge) return;
    badge.hidden = !unread || !state.account;
    badge.textContent = new Intl.NumberFormat(locale(), { notation: "compact" }).format(unread);
    doc.getElementById("studioNotificationsBtn").setAttribute("aria-label", unread ? t("stNotificationsUnread", { n: fmt.number(unread) }) : t("stNotifications"));
  }
  // Studio's own feed: comments on your channels, analytics, and system notices. Followed channels stay in the main app's bell.
  const NOTIFY = { for: "studio" };
  const NOTIFY_GROUPS = [
    { value: "all", key: "stNotifyAll", icon: "bell", empty: "stNotifyEmpty" },
    { value: "comments", key: "stComments", icon: "message-circle", empty: "stNotifyEmptyComments" },
    { value: "analytics", key: "stAnalytics", icon: "chart-column", empty: "stNotifyEmptyAnalytics" },
    { value: "system", key: "stNotifySystem", icon: "shield", empty: "stNotifyEmptySystem" },
  ];
  const NOTIFY_ICONS = { analytics: "chart-column", views: "trending-up", followers: "users", week: "calendar-days", moderation: "shield-alert", guidelines: "shield-alert", "draft-published": "link", copyright: "copyright", collaboration: "handshake", "channel-invite": "user-plus", transfer: "arrow-right-left" };
  let notifyGroup = "all", notifyTicket = 0;
  const setUnread = (data) => { unread = Number(data?.unreadCount) || 0; paintCount(); doc.querySelectorAll("[data-st-read-all]").forEach((all) => { all.hidden = !unread; }); };
  async function refreshCount() {
    if (!state.account || state.revoked) return;
    try { setUnread(await api("notifications", { query: { ...NOTIFY, count: "1" } })); } catch { /* keeps the last count */ }
  }
  const signed = (n) => new Intl.NumberFormat(locale(), { signDisplay: "exceptZero" }).format(Number(n) || 0);
  function notificationText(item) {
    const channelName = item.channel?.name || "", title = item.video?.title || item.title || t("stUntitled"), stats = item.stats || {};
    switch (item.type) {
      case "analytics":
        if (item.action === "views") return t("stNotifyViewsMilestone", { title, n: fmt.number(stats.count) });
        if (item.action === "followers") return t("stNotifyFollowersMilestone", { channel: channelName, n: fmt.number(stats.count) });
        return t("stNotifyWeek", { channel: channelName });
      case "collaboration": return t("stNotifyCollaboration", { channel: channelName, title });
      case "channel-invite": return t("stNotifyInvite", { channel: channelName });
      case "transfer": return t("stNotifyTransfer", { channel: channelName });
      case "draft-published": return t("stNotifyDraftPublished", { title });
      case "guidelines": return t(item.action === "blocked" ? "stNotifyGuidelinesBlocked" : "stNotifyGuidelinesLimited", { title });
      case "copyright": return item.action === "match" ? t("stNotifyCopyrightMatch") : t("stNotifyCopyright", { channel: channelName });
      case "comment": return t("stNotifyComment", { name: item.actor?.name || channelName, text: item.comment?.content || "" });
      case "reply": return t("stNotifyReply", { name: item.actor?.name || channelName, text: item.comment?.content || "" });
      default: return t("stNotifyModeration", { channel: channelName });
    }
  }
  // The second line: which video a comment is on, or the week's numbers
  function notificationDetail(item) {
    if (item.group === "comments") return item.video ? item.video.title || t("stUntitled") : item.post?.content || "";
    if (item.action !== "week") return "";
    const { views = 0, previousViews = 0, followers = 0, comments = 0 } = item.stats || {};
    return t("stNotifyWeekStats", { views: fmt.number(views), change: signed(views - previousViews), followers: signed(followers), comments: fmt.number(comments) });
  }
  function notificationHref(item) {
    // Opens on the channel the notice is about, when it's one of yours
    const channel = state.channels?.some((entry) => entry.id === item.channelId) ? item.channelId : undefined;
    const video = item.video ? encodeURIComponent(item.video.id) : "";
    switch (item.type) {
      case "comment": case "reply": return href(BASE + "/community", { state: "published", video: item.video?.id, channel });
      case "analytics": return video ? href(BASE + "/video/" + video + "/analytics", { channel }) : href(BASE + "/analytics", { channel });
      case "collaboration": return href(BASE, { channel: item.forChannelId });
      case "channel-invite": case "transfer": return href(BASE + "/settings/permissions");
      case "draft-published": return video ? href(BASE + "/video/" + video, { channel }) : href(BASE + "/content", { channel });
      case "guidelines": return video ? href(BASE + "/video/" + video + "/processing", { channel }) : href(BASE + "/copyright", { channel });
      case "copyright": return href(BASE + "/copyright" + (item.action === "match" ? "/matches" : ""), { channel });
      default: return href(BASE + "/copyright", { channel });
    }
  }
  function notificationRow(item) {
    const detail = notificationDetail(item);
    const mark = item.group === "comments"
      ? avatar(item.actor?.name || item.channel?.name || "", item.actor?.profilePictureUrl || "")
      : h("span", { class: "st-notify-icon is-" + item.group, "aria-hidden": "true" }, [icon(NOTIFY_ICONS[item.action] || NOTIFY_ICONS[item.type] || "shield-alert")]);
    const row = h("a", { class: "mx-menu-item st-notify-item" + (item.read ? "" : " is-unread"), role: "menuitem", tabindex: "-1", href: notificationHref(item) }, [
      mark,
      h("span", { class: "st-menu-text" }, [
        h("span", { class: "st-notify-text", dir: "auto", text: notificationText(item) }),
        detail ? h("small", { class: "st-notify-detail", dir: "auto", text: detail }) : null,
        h("small", { title: fmt.dateTime(item.createdAt), text: fmt.relative(item.createdAt) }),
      ]),
    ]);
    row.addEventListener("click", () => {
      if (item.read) return;
      item.read = true;
      row.classList.remove("is-unread");
      api("notifications", { method: "PATCH", query: NOTIFY, body: { action: "read", notificationId: item.id }, keepalive: true }).then(setUnread).catch(() => {});
    });
    return row;
  }
  const notifyButton = (iconName, key, act) => { const button = menuRow(iconName, t(key), act); button.classList.add("st-notify-act"); return button; };
  bindTopbarButton("studioNotificationsBtn", () => {
    const list = h("div", { class: "st-notify-list" });
    const readAll = notifyButton("check-check", "stMarkAllRead", async () => {
      try {
        setUnread(await api("notifications", { method: "PATCH", query: NOTIFY, body: { action: "read-all" } }));
        void load();
      } catch (error) { toast(errorText(error, "stErrNotificationsRead"), "error"); }
    });
    readAll.classList.add("st-notify-read");
    readAll.dataset.stReadAll = "";
    let group = NOTIFY_GROUPS[0], ticket = 0;
    const filters = h("div", { class: "st-notify-filters", role: "group", "aria-label": t("stNotifyFilter") }, NOTIFY_GROUPS.map((entry) => {
      const button = menuRow(entry.icon, t(entry.key), () => {
        group = entry;
        for (const other of filters.children) other.setAttribute("aria-checked", String(other === button));
        void load();
      }, { role: "menuitemradio" });
      button.setAttribute("aria-checked", String(entry === group));
      return button;
    }));
    // One page of the chosen kind; "Load more" adds the next one below
    async function load(cursor = "") {
      const mine = ++ticket, asked = group;
      list.setAttribute("aria-busy", "true");
      const waiting = h("div", { class: "st-stack st-notify-waiting", "aria-hidden": "true" }, Array.from({ length: cursor ? 1 : 4 }, () => h("span", { class: "mx-skeleton mx-skeleton-text" })));
      const more = list.querySelector(".st-notify-act");
      list.querySelector("[data-st-notify-error]")?.remove();
      const hadFocus = list.contains(doc.activeElement);
      if (cursor) more?.replaceWith(waiting); else if (!list.querySelector(".st-notify-item") || list.dataset.group !== asked.value) list.replaceChildren(waiting);
      let nodes;
      try {
        const data = await api("notifications", { query: { ...NOTIFY, group: asked.value === "all" ? "" : asked.value, cursor } });
        if (mine !== ticket) return;
        setUnread(data);
        list.dataset.group = asked.value;
        nodes = (data.notifications || []).map(notificationRow);
        if (!nodes.length && !cursor && !data.nextCursor) nodes.push(h("div", { class: "st-notify-empty" }, [icon(asked.icon), h("span", { i18n: asked.empty })]));
        if (data.nextCursor) nodes.push(notifyButton("chevron-down", "stLoadMore", () => load(data.nextCursor)));
      } catch (error) {
        if (mine !== ticket) return;
        if (!cursor && list.querySelector(".st-notify-item")) { list.removeAttribute("aria-busy"); return; } // the ones that are here stay
        const retry = notifyButton("refresh-cw", "stTryAgain", () => load(cursor));
        retry.dataset.svpRetry = "";
        nodes = [h("div", { class: "st-menu-caption", role: "alert", "data-st-notify-error": "", text: errorText(error, "stErrNotifications") }), retry];
      }
      if (cursor) waiting.replaceWith(...nodes); else list.replaceChildren(...nodes);
      list.removeAttribute("aria-busy");
      if (cursor && hadFocus) nodes.find((node) => node.matches?.(".mx-menu-item"))?.focus();
      layout();
    }
    const panel = menu("st-notify-menu", t("stNotifications"), [h("div", { class: "st-notify-head" }, [h("h2", { class: "st-notify-title", i18n: "stNotifications" }), readAll]), filters, list]);
    return { panel, live: true, onOpen: () => { setUnread({ unreadCount: unread }); void load(); } };
  });

  // ------------------------------------------------------------------ search: pages, actions and videos, from anywhere (Ctrl + K)
  const JUMPS = [
    ["dashboard", "layout-dashboard", "stDashboard"], ["content/videos", "clapperboard", "stTabVideos", "upload"], ["content/shorts", "zap", "stTabShorts", "upload"], ["content/posts", "square-pen", "stTabPosts", "content"], ["content/playlists", "list-video", "stTabPlaylists", "content"],
    ["analytics", "chart-column", "stAnalytics", "analytics"], ["community", "messages-square", "stCommunity", "moderate"], ["subtitles", "captions", "stSubtitles", "captions"],
    ["customization/profile", "id-card", "stTabProfile", "profile"], ["customization/branding", "palette", "stTabBranding", "profile"], ["customization/home", "house", "stTabHome", "profile"],
    ["audio", "music", "stAudioLibrary"], ["copyright", "copyright", "stCopyright", "content"], ["settings", "settings", "stSettings"], ["create-channel", "circle-plus", "stCreateChannel"],
  ];
  const plain = (text) => String(text || "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase(locale());
  let known = null; // { channelId, changes, videos } the channel's videos, for the search
  async function channelVideos() {
    if (!can("upload") && !can("content")) return [];
    if (known?.channelId !== state.channelId || known.changes !== state.changes) {
      const { channelId, changes } = state;
      known = { channelId, changes, videos: api("videos", { query: { channelId } }).then((data) => data.videos || []) };
      known.videos.catch(() => { known = null; });
    }
    return known.videos;
  }
  function bindSearch() {
    const form = doc.querySelector("[data-st-search]");
    const input = form.querySelector("input"), clear = form.querySelector("[data-st-search-clear]");
    let layer = null, chosen = -1, asked = 0;
    const close = () => { if (layer) closeLayer(layer); };
    const rows = () => [...(layer?.panel.querySelectorAll(".mx-menu-item") || [])];
    function choose(index) {
      const all = rows();
      chosen = all.length ? (index + all.length) % all.length : -1;
      all.forEach((row, at) => { row.classList.toggle("is-chosen", at === chosen); row.setAttribute("aria-selected", String(at === chosen)); });
      if (chosen >= 0) { all[chosen].scrollIntoView({ block: "nearest" }); input.setAttribute("aria-activedescendant", all[chosen].id); } else input.removeAttribute("aria-activedescendant");
    }
    const row = (iconName, words, act, sub) => { const node = menuRow(iconName, words, typeof act === "string" ? act : () => { close(); act(); }, { sub, role: "option" }); node.id = id("find"); node.tabIndex = -1; return node; };
    const group = (key, nodes) => (nodes.length ? [h("div", { class: "st-menu-caption", i18n: key }), ...nodes] : []);
    async function draw() {
      if (!layer) return;
      const mine = ++asked, needle = plain(input.value.trim());
      const has = (words) => !needle || plain(words).includes(needle);
      const actions = [["upload", "stUploadVideo", "upload", () => window.Studio.upload.open()], ["square-pen", "stCreatePost", "publish", () => window.Studio.composer.open()], ["radio", "stOpenLiveCount", "analytics", () => window.Studio.liveCount.open({ channelId: state.channelId })]]
        .filter(([, key, right]) => can(right) && has(t(key))).map(([name, key, , act]) => row(name, t(key), act));
      const jumps = JUMPS.filter(([, , key, right]) => (!right || can(right)) && has(t(key))).map(([path, name, key]) => row(name, t(key), href(path === "dashboard" ? BASE : BASE + "/" + path)));
      const show = (videos) => {
        const shown = videos.slice(0, needle ? videos.length : 5).map((video) => row(video.thumbnail ? h("span", { class: "st-thumb is-small" }, [h("img", { src: video.thumbnail, alt: "" })]) : video.kind === "short" ? "zap" : "film", video.title || t("stUntitled"), href(BASE + "/video/" + encodeURIComponent(video.id)), t(videoState(video).key)));
        layer.panel.replaceChildren(...group("stContent", needle ? shown : []), ...group("stFindActions", actions), ...group("stFindPages", jumps), ...group("stRecentVideos", needle ? [] : shown));
        if (!layer.panel.childElementCount) layer.panel.append(h("p", { class: "svp-menu-note", i18n: "stNoMatches" }));
        chosen = -1;
        layout();
      };
      show([]);
      try {
        const videos = (await channelVideos()).filter((video) => has(video.title) || needle && (video.tags || []).some(has));
        if (layer && mine === asked) show(videos.sort((a, b) => String(b.publishedAt || b.createdAt).localeCompare(String(a.publishedAt || a.createdAt))));
      } catch { /* pages and actions still work */ }
    }
    function open() {
      if (layer || !state.account || state.revoked) return;
      const panel = h("div", { class: "mx-menu svp-topbar-menu st-floating st-find", role: "listbox", "aria-label": t("stSearchChannel"), id: "studioFind" });
      layer = openLayer({ anchor: () => input, under: () => form, panel, onClose: () => { layer = null; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); } });
      input.setAttribute("aria-expanded", "true");
      void draw();
    }
    input.addEventListener("click", open);
    input.addEventListener("input", () => { clear.hidden = !input.value; if (layer) void draw(); else open(); });
    clear.addEventListener("click", () => { input.value = ""; clear.hidden = true; input.focus(); void draw(); });
    input.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); if (!layer) open(); choose(chosen + (event.key === "ArrowDown" ? 1 : chosen < 0 ? 0 : -1)); }
      else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); close(); askStudio(); }
      else if (event.key === "Enter" && chosen >= 0) { event.preventDefault(); rows()[chosen].click(); close(); }
      else if (event.key === "Tab") close();
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      close();
      const q = input.value.trim(), route = parseRoute();
      const tab = route.section === "content" && ["videos", "shorts", "posts"].includes(route.parts[0]) ? route.parts[0] : "videos";
      void navigate(BASE + "/content/" + tab + (q ? "?" + new URLSearchParams({ q }) : ""));
    });
    function askStudio() {
      const q = input.value.trim();
      if (!q) { input.focus(); toast(t("stAskEmptyQuestion")); return; }
      void navigate(BASE + "/ask?" + new URLSearchParams({ q }));
    }
    form.querySelector("[data-st-ask]").addEventListener("click", () => { close(); askStudio(); });
    const toggle = doc.querySelector("[data-st-search-toggle]"), bar = doc.querySelector("[data-st-topbar]");
    const show = (on) => { bar.classList.toggle("is-searching", on); toggle.setAttribute("aria-expanded", String(on)); if (on) input.focus(); else close(); };
    toggle.addEventListener("click", () => show(!bar.classList.contains("is-searching")));
    addEventListener("keydown", (event) => {
      if (asleep || event.key.toLowerCase() !== "k" || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || doc.querySelector(".mu-modal:not([hidden])")) return;
      event.preventDefault();
      show(true);
      input.select();
      open();
    });
  }

  // ------------------------------------------------------------------ start
  let started = false;
  async function chooseChannel() {
    const asked = new URLSearchParams(location.search).get("channel") || "", stored = storedChannel();
    const list = state.channels || [];
    state.channelId = asked || (list.some((item) => item.id === stored) ? stored : list[0]?.id || "");
    await loadAccess(state.channelId);
    if (!state.accessError && state.channelId && list.some((item) => item.id === state.channelId)) storeChannel(state.channelId);
  }
  /** Everything about who's signed in and their channels, again. */
  async function reload() {
    setBusy(true);
    await loadSession();
    if (state.account && !state.revoked && !state.sessionFailed) {
      await loadChannels();
      await chooseChannel();
      void refreshCount();
    }
    setBusy(false);
    dropAll();
    paintChrome();
    if (!inStudio()) return;
    await syncChannel();
    await renderRoute();
  }
  async function start() {
    bindSearch();
    asleep = !inStudio();
    await reload();
    started = true;
    if (inStudio() && current?.key !== here()) await renderRoute(); // someone went to another page meanwhile
    setInterval(() => { if (!asleep && !doc.hidden) void refreshCount(); }, 120000);
    on("uploads", paintUploads);
    emit("ready");
    runAction();
    // Signed in or out in another tab
    let account = prefs.accountId();
    void prefs.ready.then(() => { account = prefs.accountId(); });
    doc.addEventListener("svp-settings-change", () => {
      if (prefs.accountId() === account) return;
      account = prefs.accountId();
      state.account = null;
      void reload();
    });
  }
  /** ?create= from the Create menu opens what was chosen, then leaves the address, so Back or Refresh doesn't open it again. */
  function runAction() {
    if (!inStudio()) return;
    const url = new URL(location.href), action = url.searchParams.get("create") || (url.searchParams.has("upload") ? "upload" : "");
    if (!action) return;
    for (const name of ["create", "upload"]) url.searchParams.delete(name);
    replaceUrl(url.pathname + url.search + url.hash);
    if (!state.account || state.revoked || !state.channelId) return;
    if (action === "upload" || action === "short") window.Studio.upload.open(null, { kind: action === "short" ? "short" : "" });
    else if (action === "post") window.Studio.composer.open();
  }
  doc.addEventListener("svp-route-change", () => { if (started) void rendering.then(runAction); });
  async function refreshChannels(selectId) {
    await loadChannels();
    if (selectId && selectId !== state.channelId) await useChannel(selectId);
    paintChrome();
  }

  window.Studio = {
    SITE, BASE, h, icon, id, t, locale, fmt, api, errorText, aborted, StudioError, state, on, emit, can, channel, roleKey,
    register, navigate, href, parseRoute, replaceUrl, renderRoute, selectChannel, refreshChannels, loadAccess, settings, idle, plain,
    tabs, stateView, actionButton, linkButton, failure, skeleton, field, textInput, select, picker, check, gamePicker, subnav, switchRow, multipleReactionsRow, radios, tagsInput, imageInput, readImage, readThumbnail,
    dialog, confirm, toast, avatar, fillAvatar, status, videoState, deletionNote, visibilityKey, visibilityIcon, publicChannelUrl, paintChrome, signInUrl,
    isoDay, localDateTime, fromLocalDateTime, meridiem, start, setBusy, setTitle, wrappers: { bindTopbarButton, closeAll, layout }, menuRow, svp: ask,
  };
}
