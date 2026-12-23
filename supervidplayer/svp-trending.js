/*!
 * SuperVidPlayer Leaderboard (components/trending.html; the page was called Trending)
 *   /supervidplayer/leaderboard?tab=now|top|shorts|channels&category=music   (/supervidplayer/trending still opens it)
 *
 * - Now: the top public videos re-ranked by pace (views for their age), so new videos that are taking off rise first.
 * - Top 100: the most viewed public videos. Shorts: the most viewed Shorts. Channels: channels with the most followers.
 * - Category chips filter videos and Shorts (GET /api/supervidplayer/trending?category=…).
 * - Movement arrows compare with an earlier visit from this browser. The snapshot stays in localStorage and is never sent.
 */
(() => {
  "use strict";
  if (document.currentScript && !document.currentScript.isConnected) return;
  const page = window.SVPPages.host(document.currentScript, "[data-svp-trending-view]");
  const root = page.querySelector("[data-trending-page]");
  const ui = window.MunetiosExpressive;
  const posts = window.SVPPosts;
  const { h } = posts;
  const videos = window.SVPVideos;
  const lifecycle = new AbortController();
  const TABS = [
    { id: "now", api: "top-100", icon: "zap", label: "svpTrendNow" },
    { id: "top", api: "top-100", icon: "trophy", label: "svpTrendTop" },
    { id: "shorts", api: "top-shorts", icon: "smartphone", label: "svpTrendShorts" },
    { id: "channels", api: "top-channels", icon: "users", label: "svpTrendChannels" },
  ];
  const CATEGORIES = [
    ["", "layout-grid", "svpTrendAll"], ["music", "music", "category_music"], ["gaming", "gamepad-2", "category_gaming"],
    ["news", "newspaper", "category_news"], ["education", "graduation-cap", "category_education"], ["sports", "trophy", "category_sports"],
    ["entertainment", "clapperboard", "category_entertainment"], ["comedy", "laugh", "category_comedy"], ["film", "film", "category_film"],
    ["science", "flask-conical", "category_science"], ["howto", "lightbulb", "category_howto"], ["podcasts", "podcast", "category_podcasts"],
    ["travel", "plane", "category_travel"], ["pets", "paw-print", "category_pets"], ["autos", "car", "category_autos"],
    ["people", "user-round", "category_people"], ["nonprofits", "hand-heart", "category_nonprofits"],
  ];
  const SNAPSHOT_AGE = 6 * 3600 * 1000; // a new baseline for movement at most every six hours
  const params = new URLSearchParams(location.search);
  let tab = TABS.some(item => item.id === params.get("tab")) ? params.get("tab") : null;
  let category = CATEGORIES.some(([id]) => id && id === params.get("category")) ? params.get("category") : "";
  tab ||= window.SVPStorage.local.getItem("svp-trending-tab");
  if (!TABS.some(item => item.id === tab)) tab = "now";
  let request = null, loadedAt = null;

  const number = value => new Intl.NumberFormat(ui.locale).format(Number(value) || 0);
  const time = date => posts.nmAn(new Intl.DateTimeFormat(ui.locale, { hour: "numeric", minute: "2-digit" }).format(date));
  const hoursSince = video => {
    const published = Date.parse(video.publishedAt || video.createdAt);
    return Number.isFinite(published) ? Math.max(0, (Date.now() - published) / 3600000) : 24 * 365;
  };
  // Pace: views for the video's age. The +2 hours keeps a brand-new video with a handful of views from jumping to the top.
  const pace = video => (Number(video.viewCount) || 0) / Math.pow(hoursSince(video) + 2, 1.5);

  // ------------------------------------------------------------------ movement (this browser only)
  const snapshotKey = () => "svp-trend-snapshot:" + tab + ":" + (tab === "channels" ? "all" : category || "all");
  function movement(items) {
    let saved = null;
    try { saved = JSON.parse(window.SVPStorage.local.getItem(snapshotKey())); } catch { /* optional */ }
    const current = { at: Date.now(), ranks: Object.fromEntries(items.map(item => [String(item.id), item.rank])) };
    let baseline = saved?.previous || null;
    if (!saved?.current) saved = { current };
    else if (Date.now() - saved.current.at > SNAPSHOT_AGE) { baseline = saved.current; saved = { previous: saved.current, current }; }
    window.SVPStorage.local.setItem(snapshotKey(), JSON.stringify(saved));
    return baseline;
  }
  function moveChip(item, baseline) {
    if (!baseline) return null;
    const before = baseline.ranks[String(item.id)];
    if (before === undefined) return h("span", { class: "svp-trend-move is-new" }, [ui.icon("sparkles"), h("span", { i18n: "svpTrendNew" })]);
    const change = before - item.rank;
    if (!change) return h("span", { class: "svp-trend-move" }, [ui.icon("minus"), h("span", { class: "mu-visually-hidden", i18n: "svpTrendSame" })]);
    const up = change > 0;
    return h("span", { class: "svp-trend-move " + (up ? "is-up" : "is-down") },
      [ui.icon(up ? "arrow-up" : "arrow-down"), h("span", { text: number(Math.abs(change)), "aria-hidden": "true" }), h("span", { class: "mu-visually-hidden", text: ui.t(up ? "svpTrendUp" : "svpTrendDown", { n: number(Math.abs(change)) }) })]);
  }

  // ------------------------------------------------------------------ layout
  const title = h("h1", { id: "svpTrendTitle" }, [ui.icon("trophy"), h("span", { i18n: "trending" })]);
  const subtitle = h("p", { class: "svp-page-sub" });
  const updated = h("span", { class: "svp-lib-updated", role: "status" });
  const refresh = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-tonal", label: "svpTrendRefresh", "data-tooltip": "" }, [ui.icon("refresh-cw")]);
  refresh.addEventListener("click", () => load(), { signal: lifecycle.signal });
  const tabBar = h("div", { class: "mx-tabs svp-lib-tabs", label: "svpTrendTabs" }, TABS.map(item => h("button", {
    type: "button", role: "tab", id: "svpTrendTab-" + item.id, "aria-selected": String(item.id === tab), tabindex: item.id === tab ? "0" : "-1",
    "aria-controls": item.id === tab ? "svpTrendPanel" : null, "data-tab": item.id,
  }, [ui.icon(item.icon), h("span", { i18n: item.label })])));
  const chips = h("div", { class: "mx-chips svp-lib-chips", "data-select": "single", role: "group", label: "svpTrendCategories" }, CATEGORIES.map(([id, icon, key]) => {
    const check = ui.icon("check"), lead = ui.icon(icon);
    check.classList.add("mx-chip-check"); lead.classList.add("mx-chip-lead");
    return h("button", { type: "button", class: "mx-chip", "aria-pressed": String(id === category), "data-category": id }, [check, lead, h("span", { i18n: key })]);
  }));
  const note = h("p", { class: "svp-lib-note" }, [ui.icon("shield-check"), h("span", { i18n: "svpTrendMovementNote" })]);
  const panel = h("div", { class: "mx-tab-panel", id: "svpTrendPanel", role: "tabpanel", "aria-labelledby": "svpTrendTab-" + tab, tabindex: "-1" });
  const body = h("div", { "aria-live": "polite", "aria-busy": "true" });
  panel.append(body);
  root.replaceChildren(
    h("header", { class: "svp-lib-head" }, [h("div", { class: "svp-lib-head-text" }, [title, subtitle]), h("div", { class: "svp-lib-head-actions" }, [updated, refresh])]),
    tabBar, chips, panel, note,
  );

  // Tabs: the Expressive UI handles clicks and arrow keys; this follows aria-selected so both load the tab.
  new MutationObserver(() => {
    const selected = tabBar.querySelector('[role="tab"][aria-selected="true"]');
    if (!selected || selected.dataset.tab === tab) return;
    tabBar.querySelectorAll('[role="tab"]').forEach(node => { if (node === selected) node.setAttribute("aria-controls", "svpTrendPanel"); else node.removeAttribute("aria-controls"); });
    panel.hidden = false;
    panel.setAttribute("aria-labelledby", selected.id);
    tab = selected.dataset.tab;
    window.SVPStorage.local.setItem("svp-trending-tab", tab);
    load();
  }).observe(tabBar, { attributes: true, subtree: true, attributeFilter: ["aria-selected"] });
  chips.addEventListener("click", event => {
    const chip = event.target.closest(".mx-chip[data-category]");
    if (!chip || chip.dataset.category === category) return;
    chips.querySelectorAll(".mx-chip").forEach(node => node.setAttribute("aria-pressed", String(node === chip)));
    category = chip.dataset.category;
    load();
  }, { signal: lifecycle.signal });

  function syncAddress() {
    const next = new URLSearchParams();
    if (tab !== "now") next.set("tab", tab);
    if (category && tab !== "channels") next.set("category", category);
    // /leaderboard is the address; an older /trending link switches to it
    const address = "/supervidplayer/leaderboard" + (next.size ? "?" + next : "");
    if (/^\/supervidplayer\/(?:trending|leaderboard)\/?$/i.test(location.pathname) && location.pathname + location.search !== address) history.replaceState(history.state, "", address);
  }
  function syncHead() {
    subtitle.textContent = ui.t({ now: "svpTrendNowSub", top: "svpTrendTopSub", shorts: "svpTrendShortsSub", channels: "svpTrendChannelsSub" }[tab]);
    chips.hidden = tab === "channels";
    updated.textContent = loadedAt ? ui.t("svpTrendUpdated", { time: time(loadedAt) }) : "";
  }

  // ------------------------------------------------------------------ states
  function skeleton() {
    if (tab === "shorts") return h("ol", { class: "svp-trend-shorts", "aria-hidden": "true" }, Array.from({ length: 10 }, () => h("li", { class: "svp-trend-short" }, [h("span", { class: "mx-skeleton", style: "aspect-ratio:9/16;border-radius:24px;display:block" }), h("span", { class: "mx-skeleton mx-skeleton-text" }), h("span", { class: "mx-skeleton mx-skeleton-text", style: "width:60%" })])));
    return h("ol", { class: "svp-trend-list", "aria-hidden": "true" }, Array.from({ length: 8 }, () => h("li", { class: "svp-trend-skeleton mx-card" }, [
      h("span", { class: "mx-skeleton svp-lib-sk-rank" }),
      tab === "channels" ? h("span", { class: "mx-skeleton mx-skeleton-circle", style: "inline-size:64px;block-size:64px" }) : h("span", { class: "mx-skeleton svp-lib-sk-thumb" }),
      h("span", { class: "svp-lib-sk-lines" }, [h("span", { class: "mx-skeleton mx-skeleton-text" }), h("span", { class: "mx-skeleton mx-skeleton-text", style: "width:55%" })]),
    ])));
  }
  function stateView(icon, heading, text, actions = [], alert = false) {
    return h("div", { class: "svp-empty", role: alert ? "alert" : null }, [
      h("span", { class: "mx-shape mx-shape-clover mx-shape-morph", "aria-hidden": "true" }, [ui.icon(icon)]),
      h("h2", { text: heading }), text ? h("p", { text }) : null, actions.length ? h("div", { class: "svp-toolbar", style: "justify-content:center" }, actions) : null,
    ]);
  }
  function showAll() {
    const node = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [ui.icon("layout-grid"), h("span", { i18n: "svpTrendShowAll" })]);
    node.addEventListener("click", () => chips.querySelector('[data-category=""]').click());
    return node;
  }

  // ------------------------------------------------------------------ items
  function rankColumn(item, baseline) {
    return h("div", { class: "svp-trend-rank" }, [h("span", { class: "svp-trend-number", "aria-hidden": "true", text: number(item.rank) }), h("span", { class: "mu-visually-hidden", text: ui.t("svpTrendRank", { n: number(item.rank) }) }), moveChip(item, baseline)]);
  }
  function videoRow(item, baseline) {
    const extra = [];
    if (tab === "now") {
      const perHour = (Number(item.viewCount) || 0) / Math.max(1, hoursSince(item));
      extra.push(h("div", { class: "svp-trend-stats" }, [h("span", { class: "svp-chip-status" }, [ui.icon("trending-up"), h("span", { text: ui.t("svpTrendPace", { n: videos.compact(perHour) }) })])]));
    }
    if (item.category && item.category !== "standard" && !category) extra.push(h("div", { class: "svp-trend-stats" }, [h("span", { class: "svp-chip-status", i18n: "category_" + item.category })]));
    return h("li", { class: "svp-trend-item" + (item.rank <= 3 ? " is-podium" : "") }, [rankColumn(item, baseline), videos.card(item, { context: "search", layout: "row", extra })]);
  }
  function shortCard(item, baseline) {
    const move = moveChip(item, baseline);
    return h("li", { class: "svp-trend-short" + (item.rank <= 3 ? " is-podium" : "") }, [videos.card(item, { context: "search", layout: "grid", position: number(item.rank), extra: move ? [move] : [] })]);
  }
  function channelRow(item, baseline) {
    const href = item.username ? "/supervidplayer/@" + encodeURIComponent(item.username) : "/supervidplayer/channel/?id=" + encodeURIComponent(item.id);
    const name = h("a", { class: "svp-trend-channel-name", href }, [h("bdi", { text: item.name || item.username || "" })]);
    if (item.verified) { const badge = ui.icon("badge-check"); badge.setAttribute("aria-label", ui.t("svpVerified")); name.append(badge); }
    const meta = [item.username ? "@" + item.username : null, item.followerCount === null || item.followerCount === undefined ? ui.t("svpTrendFollowersHidden") : posts.plural("svpChFollowers", Number(item.followerCount) || 0)].filter(Boolean);
    return h("li", { class: "svp-trend-item svp-trend-channel" + (item.rank <= 3 ? " is-podium" : "") }, [
      rankColumn(item, baseline),
      h("a", { href, tabindex: "-1", "aria-hidden": "true" }, [posts.avatar(item, "mx-avatar-lg svp-trend-avatar")]),
      h("div", { class: "svp-trend-channel-text" }, [name, h("span", { class: "svp-trend-channel-meta", dir: "auto", text: meta.join(" · ") })]),
      h("a", { class: "mx-btn mx-btn-tonal", href }, [ui.icon("tv"), h("span", { i18n: "svpChViewChannel" })]),
    ]);
  }

  // ------------------------------------------------------------------ load
  async function load() {
    request?.abort();
    const operation = new AbortController();
    request = operation;
    const current = TABS.find(item => item.id === tab);
    syncAddress(); syncHead();
    refresh.disabled = true;
    body.setAttribute("aria-busy", "true");
    root.setAttribute("aria-busy", "true");
    body.replaceChildren(skeleton());
    if (!window.SVPRender) { refresh.disabled = false; return; }
    const done = page.hidden ? null : window.SVPProgress?.begin?.();
    const query = new URLSearchParams({ tab: current.api, limit: "100" });
    if (category && tab !== "channels") query.set("category", category);
    window.SVPPreferences?.apply?.(query);
    videos.excludedParams?.(query);
    try {
      const data = await window.SVPApi.request("videosLoad", "/trending?" + query, { signal: AbortSignal.any ? AbortSignal.any([operation.signal, lifecycle.signal]) : operation.signal });
      if (operation.signal.aborted) return;
      let items = Array.isArray(data?.items) ? data.items.filter(item => item && item.id !== undefined) : [];
      if (tab === "now") items = items.map(item => ({ item, score: pace(item) })).sort((a, b) => b.score - a.score).map(entry => entry.item);
      items = items.map((item, index) => ({ ...item, rank: index + 1 }));
      loadedAt = new Date();
      syncHead();
      if (!items.length) {
        const label = category ? ui.t(CATEGORIES.find(([id]) => id === category)[2]) : "";
        body.replaceChildren(category && tab !== "channels"
          ? stateView("search-x", ui.t("svpTrendEmptyCategory", { category: label }), ui.t("svpTrendEmptyCategoryBody"), [showAll()])
          : stateView(tab === "channels" ? "users" : "trophy", ui.t(tab === "channels" ? "svpTrendEmptyChannels" : "svpTrendEmpty"), ui.t("svpTrendEmptyBody"),
            [h("a", { class: "mx-btn mx-btn-filled", href: "/supervidplayer/home" }, [ui.icon("house"), h("span", { i18n: "svpTrendBrowse" })])]));
        note.hidden = true;
      } else {
        const baseline = movement(items);
        const list = tab === "shorts" ? h("ol", { class: "svp-trend-shorts" }, items.map(item => shortCard(item, baseline)))
          : h("ol", { class: "svp-trend-list" }, items.map(item => tab === "channels" ? channelRow(item, baseline) : videoRow(item, baseline)));
        body.replaceChildren(h("p", { class: "mu-muted", style: "margin:0 0 12px", text: ui.t(tab === "channels" ? "svpTrendChannelCount" : "svpTrendCount", { n: number(items.length) }) }), list);
        note.hidden = false;
        note.lastElementChild.dataset.mxI18n = baseline ? "svpTrendMovementNote" : "svpTrendMovementFirst";
      }
    } catch (error) {
      if (error?.name === "AbortError" || operation.signal.aborted) return;
      const retry = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [ui.icon("refresh-cw"), h("span", { i18n: "retry" })]);
      retry.addEventListener("click", () => load());
      body.replaceChildren(stateView(error?.code === "offline" ? "wifi-off" : "cloud-alert", ui.t(error?.code === "offline" ? "svpTrendOffline" : "svpTrendError"), ui.t("svpTrendErrorBody"), [retry], true));
      note.hidden = true;
    } finally {
      if (request === operation) {
        request = null;
        refresh.disabled = false;
        body.setAttribute("aria-busy", "false");
        root.removeAttribute("aria-busy");
        done?.();
        ui.translate(root); ui.enhance(root);
      }
    }
  }

  page.addEventListener("svp-view-hidden", () => request?.abort(), { signal: lifecycle.signal });
  page.addEventListener("component-loading", () => { lifecycle.abort(); request?.abort(); }, { once: true });
  document.addEventListener("mx-locale", syncHead, { signal: lifecycle.signal });
  page.setAttribute("data-svp-trending-ready", "");
  ui.translate(root); ui.enhance(root);
  syncHead();
  (window.SVPSettings?.ready || Promise.resolve()).then(() => { if (!lifecycle.signal.aborted) load(); });
  document.addEventListener("svp-render-ready", () => { if (!lifecycle.signal.aborted) load(); }, { once: true, signal: lifecycle.signal });
})();
