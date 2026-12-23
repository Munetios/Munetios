/*!
 * SuperVidPlayer Liked & disliked (components/liked.html): videos this viewer rated, from GET /library/reactions.
 * Signed out: the watch page rates with this tab's guest id (sessionStorage "svp-watch-guest"), so the list
 * covers this browser session only. Removing a rating clears it on the video (DELETE /library/reactions).
 */
(() => {
  "use strict";
  if (document.currentScript && !document.currentScript.isConnected) return;
  const page = window.SVPPages.host(document.currentScript, "[data-svp-liked-view]");
  const root = page.querySelector("[data-liked-page]");
  const ui = window.MunetiosExpressive;
  const controls = window.MunetiosUI;
  const { h, plural } = window.SVPPosts;
  const videos = window.SVPVideos;
  const lifecycle = new AbortController();
  let tab = "like", sort = "recent", query = "", signedIn = false, items = [], counts = { like: 0, dislike: 0 }, token = 0;
  try { if (new URLSearchParams(location.search).get("tab") === "disliked") tab = "dislike"; } catch { /* optional */ }
  sort = window.SVPStorage.local.getItem("svp-liked-sort") || "recent";

  function guestHeader() {
    if (signedIn) return {};
    const id = window.SVPStorage.session.getItem("svp-watch-guest");
    return id ? { "X-SVP-Guest-Id": id } : null;
  }
  const api = (operation, path, options = {}) => window.SVPApi.request(operation, path, { signal: lifecycle.signal, ...options });
  const fail = (error, key = "svpLikedSaveFailed") => { if (error?.name !== "AbortError") ui.toast(ui.t(key), { type: "error" }); };

  async function load() {
    const current = ++token;
    const headers = guestHeader();
    if (!headers) { items = []; counts = { like: 0, dislike: 0 }; return true; }
    const data = await api("videosLoad", "/library/reactions", { headers });
    if (current !== token) return false;
    items = data.videos || [];
    counts = data.counts || { like: items.filter(item => item.reaction === "like").length, dislike: items.filter(item => item.reaction === "dislike").length };
    return true;
  }
  function shown() {
    const needle = query.trim().toLowerCase();
    const list = items.filter(item => item.reaction === tab && (!needle || !item.unavailable && `${item.title || ""} ${item.channelName || ""}`.toLowerCase().includes(needle)));
    const text = value => String(value || "");
    const at = value => Date.parse(value || "") || 0;
    if (sort === "oldest") list.sort((a, b) => at(a.reactedAt) - at(b.reactedAt));
    else if (sort === "title") list.sort((a, b) => text(a.title).localeCompare(text(b.title), ui.locale));
    else if (sort === "channel") list.sort((a, b) => text(a.channelName).localeCompare(text(b.channelName), ui.locale) || text(a.title).localeCompare(text(b.title), ui.locale));
    else if (sort === "duration") list.sort((a, b) => (Number(b.durationSeconds) || 0) - (Number(a.durationSeconds) || 0));
    else list.sort((a, b) => at(b.reactedAt) - at(a.reactedAt));
    return list;
  }

  function play(shuffle) {
    const list = shown().filter(item => !item.unavailable);
    if (!list.length) return;
    if (shuffle) for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
    const [first, ...rest] = list;
    window.SVPQueue.clear();
    for (const item of rest) window.SVPQueue.add(item);
    window.SVPShell.navigate(videos.watchUrl(first));
  }
  async function remove(item, node) {
    const headers = guestHeader() || {};
    const reaction = item.reaction;
    try {
      await api("saveChanges", "/library/reactions?" + new URLSearchParams({ video: item.id }), { method: "DELETE", headers });
      items = items.filter(entry => entry !== item);
      counts[reaction] = Math.max(0, (counts[reaction] || 0) - 1);
      node.remove();
      renderSummary();
      if (!shown().length) renderList();
      ui.toast(ui.t(reaction === "like" ? "svpLikedRemoved" : "svpLikedDislikeRemoved"), {
        icon: reaction === "like" ? "thumbs-up" : "thumbs-down",
        actions: item.unavailable ? [] : [{ label: ui.t("undo"), onClick: async () => {
          try {
            await api("saveChanges", "/watch", { method: "POST", body: { action: "reaction", videoId: item.id, reaction }, headers });
            items.push(item); counts[reaction] = (counts[reaction] || 0) + 1;
            renderSummary(); renderList();
          } catch (error) { fail(error); }
        } }],
      });
    } catch (error) { fail(error); }
  }

  // ------------------------------------------------------------------ rendering
  const list = h("div", { class: "svp-hist-panel", id: "svpLikedPanel", role: "tabpanel", "aria-labelledby": "svpLikedTab-like", "aria-live": "polite" });
  const summary = h("p", { class: "svp-page-sub" });
  const playAll = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [ui.icon("play"), h("span", { i18n: "playlistPlayAll" })]);
  const shuffle = h("button", { type: "button", class: "mx-btn mx-btn-tonal" }, [ui.icon("shuffle"), h("span", { i18n: "svpLikedShuffle" })]);
  playAll.addEventListener("click", () => play(false), { signal: lifecycle.signal });
  shuffle.addEventListener("click", () => play(true), { signal: lifecycle.signal });
  const searchInput = h("input", { type: "search", placeholder: " ", autocomplete: "off" });
  searchInput.addEventListener("input", () => { query = searchInput.value; renderList(); }, { signal: lifecycle.signal });
  const sortSelect = h("select", { class: "mu-select" }, ["recent", "oldest", "title", "channel", "duration"].map(value => h("option", { value, i18n: "svpLikedSort_" + value })));
  sortSelect.value = sort;
  sortSelect.addEventListener("change", () => { sort = sortSelect.value; window.SVPStorage.local.setItem("svp-liked-sort", sort); renderList(); }, { signal: lifecycle.signal });
  const tabButton = (value, icon, key) => h("button", { type: "button", role: "tab", id: "svpLikedTab-" + value, "aria-selected": String(tab === value), "aria-controls": "svpLikedPanel", tabindex: tab === value ? "0" : "-1", "data-tab": value }, [ui.icon(icon), h("span", { i18n: key }), h("span", { class: "mx-badge mx-badge-tonal", "data-count": value })]);
  const tabs = h("div", { class: "mx-tabs svp-hist-tabs", role: "tablist", label: "likedDisliked" }, [tabButton("like", "thumbs-up", "svpLikedTab"), tabButton("dislike", "thumbs-down", "svpLikedDislikedTab")]);
  const followTab = () => setTimeout(() => {
    const selected = tabs.querySelector("[aria-selected=true]")?.dataset.tab || "like";
    if (selected === tab) return;
    tab = selected;
    list.setAttribute("aria-labelledby", "svpLikedTab-" + tab);
    try { history.replaceState(history.state, "", location.pathname + (tab === "dislike" ? "?tab=disliked" : "")); } catch { /* optional */ }
    renderSummary(); renderList();
  });
  tabs.addEventListener("click", followTab, { signal: lifecycle.signal });
  tabs.addEventListener("keydown", followTab, { signal: lifecycle.signal });

  function renderSummary() {
    const number = new Intl.NumberFormat(ui.locale);
    tabs.querySelectorAll("[data-count]").forEach(node => { node.textContent = number.format(counts[node.dataset.count] || 0); });
    summary.textContent = plural("svpLikedCount", counts[tab] || 0);
    const playable = items.some(item => item.reaction === tab && !item.unavailable);
    playAll.disabled = shuffle.disabled = !playable;
  }
  function renderList() {
    const values = shown();
    const nodes = [];
    if (!values.length) {
      const empty = query.trim() ? ["search-x", "svpLikedNoMatch", null] : tab === "like" ? ["thumbs-up", "svpLikedEmpty", "svpLikedEmptyBody"] : ["thumbs-down", "svpLikedDislikedEmpty", "svpLikedDislikedEmptyBody"];
      nodes.push(h("div", { class: "svp-empty" }, [h("span", { class: "mx-shape mx-shape-clover mx-shape-morph", "aria-hidden": "true" }, [ui.icon(empty[0])]), h("h2", { i18n: empty[1] }), empty[2] ? h("p", { i18n: empty[2] }) : null]));
    } else {
      nodes.push(h("ol", { class: "svp-list svp-hist-list" }, values.map((item, index) => {
        const label = item.reaction === "like" ? "svpLikedRemoveLike" : "svpLikedRemoveDislike";
        const removeButton = h("button", { type: "button", class: "mx-icon-btn svp-hist-remove", label, "data-mx-i18n-name": item.title || "" }, [ui.icon(item.reaction === "like" ? "thumbs-up" : "thumbs-down")]);
        removeButton.setAttribute("aria-pressed", "true");
        const date = new Date(item.reactedAt);
        const meta = h("div", { class: "svp-hist-meta" }, [Number.isFinite(date.getTime()) ? h("span", { class: "svp-hist-time" }, [ui.icon("clock"), h("span", { text: ui.t("svpLikedRatedAt", { date: window.SVPPosts.fullDate(date) }) })]) : null]);
        const card = item.unavailable
          ? h("article", { class: "svp-vcard svp-vcard-row svp-hist-unavailable" }, [h("span", { class: "svp-vcard-thumb", "aria-hidden": "true" }, [h("span", { class: "svp-vcard-placeholder" }, [ui.icon("video-off")])]), h("div", { class: "svp-vcard-body" }, [h("div", { class: "svp-vcard-text" }, [h("h3", { class: "svp-vcard-title", i18n: "svpHistUnavailable" }), meta])])])
          : videos.card(item, { layout: "row", context: "liked", position: index + 1, extra: [meta] });
        const row = h("li", { class: "svp-hist-item" }, [card, removeButton]);
        removeButton.addEventListener("click", () => remove(item, row));
        return row;
      })));
    }
    list.replaceChildren(...nodes);
    list.removeAttribute("aria-busy");
    ui.translate(list); ui.enhance(list);
  }
  function renderError() {
    const retry = h("button", { type: "button", class: "mx-btn" }, [ui.icon("refresh-cw"), h("span", { i18n: "retry" })]);
    retry.addEventListener("click", refresh);
    list.replaceChildren(h("div", { class: "svp-empty", role: "alert" }, [h("span", { class: "mx-shape mx-shape-burst", "aria-hidden": "true" }, [ui.icon("circle-alert")]), h("p", { i18n: "svpLikedLoadFailed" }), retry]));
    ui.translate(list); ui.enhance(list);
  }
  async function refresh() {
    list.setAttribute("aria-busy", "true");
    list.replaceChildren(h("div", { class: "svp-list" }, Array.from({ length: 4 }, () => videos.skeleton("row"))));
    try { if (await load()) { renderSummary(); renderList(); } }
    catch (error) { if (error?.name !== "AbortError") renderError(); }
  }
  function mount() {
    const notice = signedIn ? h("p", { class: "svp-hist-note" }, [ui.icon("lock"), h("span", { i18n: "svpLikedPrivate" })]) : h("div", { class: "mx-alert", role: "note" }, [
      h("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [ui.icon("monitor-smartphone")]),
      h("div", { class: "mx-alert-body" }, [h("span", { class: "mx-alert-title", i18n: "svpHistGuestTitle" }), h("p", { i18n: "svpLikedGuestBody" }), h("div", { class: "svp-toolbar" }, [h("a", { class: "mx-btn mx-btn-tonal", href: "/signin/?" + new URLSearchParams({ continue: location.pathname + location.search }) }, [ui.icon("log-in"), h("span", { i18n: "signIn" })])])]),
    ]);
    root.replaceChildren(
      h("div", { class: "svp-page-head" }, [h("div", {}, [h("h1", { id: "svpLikedTitle", i18n: "likedDisliked" }), summary]), h("div", { class: "svp-toolbar" }, [playAll, shuffle])]),
      notice, tabs,
      h("div", { class: "svp-toolbar" }, [
        h("label", { class: "mx-field" }, [h("span", { class: "mx-field-box" }, [ui.icon("search"), h("span", { class: "mx-field-control" }, [searchInput, h("span", { class: "mx-field-label", i18n: "svpLikedSearch" })])])]),
        h("label", { class: "mx-select-field" }, [h("span", { class: "mu-field-label", i18n: "sortBy" }), sortSelect]),
      ]),
      list,
    );
    root.setAttribute("aria-labelledby", "svpLikedTitle");
    root.removeAttribute("aria-busy");
    ui.translate(root); ui.enhance(root);
    controls.enhanceSelect?.(sortSelect);
  }

  document.addEventListener("mx-locale", () => { renderSummary(); if (!list.hasAttribute("aria-busy")) renderList(); }, { signal: lifecycle.signal });
  page.addEventListener("component-loading", () => lifecycle.abort(), { once: true });
  page.setAttribute("data-svp-liked-ready", "");
  window.SVPSettings.ready.then(() => {
    if (lifecycle.signal.aborted) return;
    signedIn = Boolean(window.SVPSettings.getAccountId());
    mount(); refresh();
  });
})();
