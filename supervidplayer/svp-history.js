/*!
 * SuperVidPlayer History (components/history.html): watch history grouped by day, and search history.
 * Signed in: saved to the Munetios account (GET /library/history, PATCH/DELETE /history, /library/search-history).
 * Signed out: kept only in this browser by SVPGuestHistory (svp-history-i18n.js); nothing is sent to Munetios.
 */
(() => {
  "use strict";
  if (document.currentScript && !document.currentScript.isConnected) return;
  const page = window.SVPPages.host(document.currentScript, "[data-svp-history-view]");
  const root = page.querySelector("[data-history-page]");
  const ui = window.MunetiosExpressive;
  const controls = window.MunetiosUI;
  const { h, nmAn } = window.SVPPosts;
  const videos = window.SVPVideos;
  const guest = window.SVPGuestHistory;
  const lifecycle = new AbortController();
  const clock = seconds => window.SVPPlayerTools?.clock ? window.SVPPlayerTools.clock(seconds) : String(Math.floor(seconds / 60)) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
  let tab = "watch", query = "", signedIn = false, settings = { saveHistory: true, paused: false };
  let watchItems = [], nextOffset = null, searches = [], searchTimer = null, loadToken = 0;
  try { if (new URLSearchParams(location.search).get("tab") === "search") tab = "search"; } catch { /* optional */ }

  const api = (operation, path, options = {}) => window.SVPApi.request(operation, path, { signal: lifecycle.signal, ...options });
  const fail = (error, key = "svpHistSaveFailed") => { if (error?.name !== "AbortError") ui.toast(ui.t(key), { type: "error" }); };
  const time = date => nmAn(new Intl.DateTimeFormat(ui.locale, { timeStyle: "short" }).format(date));
  const dayStart = date => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  function dayLabel(date) {
    const today = dayStart(new Date()), day = dayStart(date);
    if (day === today) return ui.t("svpHistToday");
    if (today - day > 0 && today - day <= 26 * 3600 * 1000) return ui.t("svpHistYesterday");
    const sameYear = date.getFullYear() === new Date().getFullYear();
    return new Intl.DateTimeFormat(ui.locale, { weekday: "long", month: "long", day: "numeric", year: sameYear ? undefined : "numeric" }).format(date);
  }
  function groupByDay(items, field) {
    const groups = new Map();
    for (const item of items) {
      const date = new Date(item[field]);
      const keyDay = Number.isFinite(date.getTime()) ? dayStart(date) : 0;
      if (!groups.has(keyDay)) groups.set(keyDay, { label: keyDay ? dayLabel(date) : ui.t("svpHistEarlier"), items: [] });
      groups.get(keyDay).items.push(item);
    }
    return [...groups.values()];
  }

  // ------------------------------------------------------------------ data
  async function loadWatch(reset = true) {
    const token = ++loadToken;
    if (!signedIn) {
      const entries = guest.list();
      settings = { saveHistory: true, paused: guest.paused() };
      const details = await Promise.all(entries.map(async entry => {
        try {
          const { video } = await api("videosLoad", "/watch?" + new URLSearchParams({ video: entry.id }));
          return { ...video, watchedAt: entry.watchedAt, playbackProgress: entry.position ? { positionSeconds: entry.position } : null };
        } catch (error) {
          if (error?.name === "AbortError") throw error;
          return { id: entry.id, unavailable: true, title: "", watchedAt: entry.watchedAt };
        }
      }));
      if (token !== loadToken) return false;
      const needle = query.trim().toLowerCase();
      watchItems = details.filter(item => !needle || !item.unavailable && `${item.title || ""} ${item.channelName || ""}`.toLowerCase().includes(needle));
      nextOffset = null;
      return true;
    }
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    else if (!reset && nextOffset !== null) params.set("offset", String(nextOffset));
    const data = await api("videosLoad", "/library/history?" + params);
    if (token !== loadToken) return false;
    settings = data.settings || settings;
    watchItems = reset || query.trim() ? data.videos || [] : [...watchItems, ...(data.videos || [])];
    nextOffset = data.nextOffset ?? null;
    return true;
  }
  async function loadSearches() {
    if (!signedIn) { searches = guest.searches(); settings = { saveHistory: true, paused: guest.paused() }; return; }
    const data = await api("request", "/library/search-history");
    searches = data.searches || [];
  }

  // ------------------------------------------------------------------ actions
  async function setPaused(paused) {
    try {
      if (signedIn) {
        const accountId = window.SVPSettings.getAccountId();
        const data = await api("saveChanges", "/history", { method: "PATCH", body: { accountId, paused } });
        settings = { ...settings, ...(data.settings ? { saveHistory: data.settings.saveHistory !== false, paused: data.settings.paused === true } : { paused }) };
        if (data.settings) window.SVPSettings.applyHistoryPolicy(data.settings);
      } else { guest.setPaused(paused); settings.paused = paused; }
      ui.toast(ui.t(paused ? "svpHistPausedToast" : "svpHistResumedToast"), { icon: paused ? "pause" : "history" });
    } catch (error) { fail(error); }
    renderShell();
  }
  async function removeVideo(item, node) {
    try {
      if (signedIn) await api("saveChanges", "/history?" + new URLSearchParams({ video: item.id }), { method: "DELETE" });
      else guest.remove(item.id);
      watchItems = watchItems.filter(entry => entry !== item);
      const group = node.closest(".svp-hist-group");
      node.remove();
      if (group && !group.querySelector(".svp-hist-item")) group.remove();
      if (!watchItems.length) renderPanel();
      ui.toast(ui.t("svpHistRemoved"), { icon: "trash-2" });
    } catch (error) { fail(error); }
  }
  async function removeSearch(item, node) {
    try {
      if (signedIn) await api("saveChanges", "/search/history?" + new URLSearchParams({ q: item.query }), { method: "DELETE" });
      else guest.removeSearch(item.query);
      searches = searches.filter(entry => entry !== item);
      const group = node.closest(".svp-hist-group");
      node.remove();
      if (group && !group.querySelector(".svp-hist-search")) group.remove();
      if (!searches.length) renderPanel();
      ui.toast(ui.t("svpHistSearchRemoved"), { icon: "trash-2" });
    } catch (error) { fail(error); }
  }
  async function clearAll() {
    const watch = tab === "watch";
    if (!await videos.confirm({ title: watch ? "svpHistClearWatchTitle" : "svpHistClearSearchTitle", body: watch ? "svpHistClearWatchBody" : "svpHistClearSearchBody", action: "svpHistClear" })) return;
    try {
      if (signedIn) await api("saveChanges", watch ? "/history" : "/search/history", { method: "DELETE" });
      else if (watch) guest.clear(); else guest.clearSearches();
      if (watch) watchItems = []; else searches = [];
      nextOffset = null;
      ui.toast(ui.t(watch ? "svpHistCleared" : "svpHistSearchCleared"), { icon: "trash-2" });
      renderPanel();
    } catch (error) { fail(error); }
  }

  // ------------------------------------------------------------------ rendering
  const panel = h("div", { class: "svp-hist-panel", id: "svpHistPanel", role: "tabpanel", "aria-labelledby": "svpHistTab-watch", "aria-live": "polite" });
  const switchInput = h("input", { type: "checkbox", role: "switch" });
  switchInput.addEventListener("change", () => setPaused(switchInput.checked), { signal: lifecycle.signal });
  const searchInput = h("input", { type: "search", placeholder: " ", autocomplete: "off" });
  const searchLabel = h("span", { class: "mx-field-label" });
  searchInput.addEventListener("input", () => {
    query = searchInput.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { if (tab === "search") renderPanel(); else refreshWatch(); }, tab === "search" || !signedIn ? 0 : 300);
  }, { signal: lifecycle.signal });
  const clearButton = h("button", { type: "button", class: "mu-btn mu-btn-danger svp-hist-clear" }, [ui.icon("trash-2"), h("span")]);
  clearButton.addEventListener("click", clearAll, { signal: lifecycle.signal });
  const notices = h("div", { class: "svp-hist-notices" });

  function tabButton(value, icon, key) {
    const node = h("button", { type: "button", role: "tab", id: "svpHistTab-" + value, "aria-selected": String(tab === value), "aria-controls": "svpHistPanel", tabindex: tab === value ? "0" : "-1", "data-tab": value }, [ui.icon(icon), h("span", { i18n: key })]);
    return node;
  }
  const tabs = h("div", { class: "mx-tabs svp-hist-tabs", role: "tablist", label: "history" }, [tabButton("watch", "history", "svpHistWatchTab"), tabButton("search", "search", "svpHistSearchTab")]);
  // Expressive UI selects the tab (click and arrow keys); this follows its choice
  const followTab = () => setTimeout(() => {
    const selected = tabs.querySelector("[aria-selected=true]")?.dataset.tab || "watch";
    if (selected === tab) return;
    tab = selected; query = ""; searchInput.value = "";
    panel.setAttribute("aria-labelledby", "svpHistTab-" + tab);
    try { history.replaceState(history.state, "", location.pathname + (tab === "search" ? "?tab=search" : "")); } catch { /* optional */ }
    renderShell(); refresh();
  });
  tabs.addEventListener("click", followTab, { signal: lifecycle.signal });
  tabs.addEventListener("keydown", followTab, { signal: lifecycle.signal });

  function renderShell() {
    switchInput.checked = settings.paused === true;
    switchInput.disabled = settings.saveHistory === false;
    searchLabel.dataset.mxI18n = tab === "watch" ? "svpHistSearchWatch" : "svpHistSearchSearches";
    clearButton.querySelector("span").dataset.mxI18n = tab === "watch" ? "svpHistClearWatch" : "svpHistClearSearch";
    const items = [];
    if (!signedIn) {
      const signIn = h("a", { class: "mx-btn mx-btn-tonal", href: "/signin/?" + new URLSearchParams({ continue: location.pathname + location.search }) }, [ui.icon("log-in"), h("span", { i18n: "signIn" })]);
      items.push(h("div", { class: "mx-alert", role: "note" }, [h("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [ui.icon("monitor-smartphone")]), h("div", { class: "mx-alert-body" }, [h("span", { class: "mx-alert-title", i18n: "svpHistGuestTitle" }), h("p", { i18n: "svpHistGuestBody" }), h("div", { class: "svp-toolbar" }, [signIn])])]));
    }
    if (settings.saveHistory === false) {
      items.push(h("div", { class: "mx-alert mx-alert-warning", role: "status" }, [h("span", { class: "mx-shape mx-shape-soft-triangle", "aria-hidden": "true" }, [ui.icon("history")]), h("div", { class: "mx-alert-body" }, [h("span", { class: "mx-alert-title", i18n: "svpHistOffTitle" }), h("p", { i18n: "svpHistOffBody" }), h("div", { class: "svp-toolbar" }, [h("a", { class: "mx-btn mx-btn-tonal", href: "/supervidplayer/settings" }, [ui.icon("settings"), h("span", { i18n: "svpHistOpenSettings" })])])])]));
    } else if (settings.paused) {
      const resume = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [ui.icon("play"), h("span", { i18n: "svpHistTurnOn" })]);
      resume.addEventListener("click", () => setPaused(false));
      items.push(h("div", { class: "mx-alert mx-alert-warning", role: "status" }, [h("span", { class: "mx-shape mx-shape-soft-triangle", "aria-hidden": "true" }, [ui.icon("pause")]), h("div", { class: "mx-alert-body" }, [h("span", { class: "mx-alert-title", i18n: "svpHistPausedTitle" }), h("p", { i18n: "svpHistPausedBody" }), h("div", { class: "svp-toolbar" }, [resume])])]));
    }
    notices.replaceChildren(...items);
    ui.translate(root); ui.enhance(notices);
  }

  function watchCard(item) {
    const position = Number(item.playbackProgress?.positionSeconds) || 0;
    const duration = Number(item.durationSeconds) || 0;
    const watched = new Date(item.watchedAt);
    const remove = h("button", { type: "button", class: "mx-icon-btn svp-hist-remove", label: "svpHistRemove", "data-mx-i18n-name": item.title || "" }, [ui.icon("x")]);
    const meta = h("div", { class: "svp-hist-meta" }, [
      Number.isFinite(watched.getTime()) ? h("span", { class: "svp-hist-time" }, [ui.icon("clock"), h("span", { text: ui.t("svpHistWatchedAt", { time: time(watched) }) })]) : null,
      position > 0 && duration > 0 && position < duration - 2 ? h("span", { class: "svp-chip-status" }, [ui.icon("play"), h("span", { text: ui.t("svpHistResumeAt", { time: clock(position) }) })]) : null,
      position > 0 && duration > 0 && position >= duration - 2 ? h("span", { class: "svp-chip-status is-ok" }, [ui.icon("circle-check"), h("span", { i18n: "svpHistWatched" })]) : null,
    ]);
    let card;
    if (item.unavailable) {
      card = h("article", { class: "svp-vcard svp-vcard-row svp-hist-unavailable" }, [
        h("span", { class: "svp-vcard-thumb", "aria-hidden": "true" }, [h("span", { class: "svp-vcard-placeholder" }, [ui.icon("video-off")])]),
        h("div", { class: "svp-vcard-body" }, [h("div", { class: "svp-vcard-text" }, [h("h3", { class: "svp-vcard-title", i18n: "svpHistUnavailable" }), meta])]),
      ]);
    } else {
      const params = position > 0 && duration > 0 && position < duration - 2 ? { t: String(Math.floor(position)) } : {};
      card = videos.card(item, { layout: "row", context: "history", params, extra: [meta] });
    }
    const row = h("li", { class: "svp-hist-item" }, [card, remove]);
    remove.addEventListener("click", () => removeVideo(item, row));
    return row;
  }
  function searchRow(item) {
    const date = new Date(item.searchedAt);
    const remove = h("button", { type: "button", class: "mx-icon-btn svp-hist-remove", label: "svpHistRemove", "data-mx-i18n-name": item.query }, [ui.icon("x")]);
    const row = h("li", { class: "svp-hist-search" }, [
      h("a", { class: "mx-list-item svp-hist-search-link", href: "/supervidplayer/search?" + new URLSearchParams({ q: item.query }) }, [
        h("span", { class: "mx-list-lead", "aria-hidden": "true" }, [ui.icon("search")]),
        h("span", { class: "mx-list-text" }, [h("bdi", { class: "mx-list-title", dir: "auto", text: item.query }), Number.isFinite(date.getTime()) ? h("span", { class: "mx-list-sub", text: ui.t("svpHistSearchedAt", { time: time(date) }) }) : null]),
      ]),
      remove,
    ]);
    remove.addEventListener("click", () => removeSearch(item, row));
    return row;
  }
  function empty(icon, title, body, action) {
    return h("div", { class: "svp-empty" }, [h("span", { class: "mx-shape mx-shape-clover mx-shape-morph", "aria-hidden": "true" }, [ui.icon(icon)]), h("h2", { i18n: title }), body ? h("p", { i18n: body }) : null, action || null]);
  }
  function renderPanel() {
    const nodes = [];
    if (tab === "watch") {
      clearButton.disabled = !watchItems.length && !query;
      if (!watchItems.length) nodes.push(query.trim() ? empty("search-x", "svpHistNoMatch") : empty("history", "svpHistEmpty", "svpHistEmptyBody", h("a", { class: "mx-btn mx-btn-filled", href: "/supervidplayer/home" }, [ui.icon("house"), h("span", { i18n: "svpHistBrowse" })])));
      for (const group of groupByDay(watchItems, "watchedAt")) {
        nodes.push(h("section", { class: "svp-hist-group" }, [h("h2", { class: "svp-section-title", text: group.label }), h("ul", { class: "svp-list svp-hist-list" }, group.items.map(watchCard))]));
      }
      if (nextOffset !== null && !query.trim()) {
        const more = h("button", { type: "button", class: "mx-btn mx-btn-tonal svp-hist-more" }, [ui.icon("chevron-down"), h("span", { i18n: "svpHistLoadMore" })]);
        more.addEventListener("click", async () => {
          more.disabled = true;
          try { if (await loadWatch(false)) renderPanel(); }
          catch (error) { more.disabled = false; fail(error, "svpHistLoadFailed"); }
        });
        nodes.push(more);
      }
    } else {
      const needle = query.trim().toLowerCase();
      const shown = searches.filter(item => !needle || item.query.toLowerCase().includes(needle));
      clearButton.disabled = !searches.length;
      if (!shown.length) nodes.push(needle ? empty("search-x", "svpHistNoMatch") : empty("search", "svpHistSearchEmpty", "svpHistSearchEmptyBody"));
      for (const group of groupByDay(shown, "searchedAt")) {
        nodes.push(h("section", { class: "svp-hist-group" }, [h("h2", { class: "svp-section-title", text: group.label }), h("ul", { class: "mx-list svp-hist-searches" }, group.items.map(searchRow))]));
      }
    }
    panel.replaceChildren(...nodes);
    panel.removeAttribute("aria-busy");
    ui.translate(panel); ui.enhance(panel);
  }
  function renderError() {
    const retry = h("button", { type: "button", class: "mx-btn" }, [ui.icon("refresh-cw"), h("span", { i18n: "retry" })]);
    retry.addEventListener("click", refresh);
    panel.replaceChildren(h("div", { class: "svp-empty", role: "alert" }, [h("span", { class: "mx-shape mx-shape-burst", "aria-hidden": "true" }, [ui.icon("circle-alert")]), h("p", { i18n: "svpHistLoadFailed" }), retry]));
    panel.removeAttribute("aria-busy");
    ui.translate(panel); ui.enhance(panel);
  }
  async function refreshWatch() {
    try { if (await loadWatch(true)) renderPanel(); }
    catch (error) { if (error?.name !== "AbortError") renderError(); }
  }
  async function refresh() {
    panel.setAttribute("aria-busy", "true");
    panel.replaceChildren(h("div", { class: "svp-list" }, Array.from({ length: 4 }, () => videos.skeleton("row"))));
    try {
      if (tab === "watch") { if (!await loadWatch(true)) return; }
      else await loadSearches();
      renderShell(); renderPanel();
    } catch (error) { if (error?.name !== "AbortError") renderError(); }
  }

  function mount() {
    const toolbar = h("div", { class: "svp-hist-controls mx-card" }, [
      h("label", { class: "mx-field" }, [h("span", { class: "mx-field-box" }, [ui.icon("search"), h("span", { class: "mx-field-control" }, [searchInput, searchLabel])])]),
      h("label", { class: "mx-list-item svp-hist-pause" }, [h("span", { class: "mx-list-text" }, [h("span", { class: "mx-list-title", i18n: "svpHistPause" }), h("span", { class: "mx-list-sub", i18n: "svpHistPauseNote" })]), h("span", { class: "mx-switch" }, [switchInput, h("span", { class: "mx-switch-track" }, [h("span", { class: "mx-switch-thumb" }, [ui.icon("check")])])])]),
      clearButton,
    ]);
    root.replaceChildren(
      h("div", { class: "svp-page-head" }, [h("div", {}, [h("h1", { id: "svpHistoryTitle", i18n: "history" }), h("p", { class: "svp-page-sub", i18n: "svpHistSub" })])]),
      notices, tabs,
      h("div", { class: "svp-hist-layout" }, [panel, toolbar]),
    );
    root.setAttribute("aria-labelledby", "svpHistoryTitle");
    root.removeAttribute("aria-busy");
    renderShell();
    ui.translate(root); ui.enhance(root);
  }

  // Guest history changes in another tab: reload the list
  addEventListener("storage", event => { if (!signedIn && event.key?.startsWith("svp-guest-history")) refresh(); }, { signal: lifecycle.signal });
  document.addEventListener("svp-history-policy-change", refresh, { signal: lifecycle.signal });
  document.addEventListener("mx-locale", () => { if (!panel.hasAttribute("aria-busy")) renderPanel(); }, { signal: lifecycle.signal });
  page.addEventListener("svp-view-hidden", () => clearTimeout(searchTimer), { signal: lifecycle.signal });
  page.addEventListener("component-loading", () => { clearTimeout(searchTimer); lifecycle.abort(); }, { once: true });
  page.setAttribute("data-svp-history-ready", "");
  window.SVPSettings.ready.then(() => {
    if (lifecycle.signal.aborted) return;
    signedIn = Boolean(window.SVPSettings.getAccountId());
    mount(); refresh();
  });
})();
