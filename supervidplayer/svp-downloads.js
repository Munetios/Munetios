/*!
 * SuperVidPlayer Downloads (components/downloads.html): videos saved for offline playback in this browser.
 * Tabs by type (All, Videos, Shorts, Playlists, In progress, Failed), a storage meter with a per-type breakdown,
 * select mode for bulk removal, "Delete watched", queue reordering, and an offline badge.
 * Settings live in a modal (svp-download-settings.js → window.SVPDownloadSettings.open()).
 * Removing a download deletes only the local copy, never the video on Munetios servers.
 */
(() => {
  "use strict";
  if (document.currentScript && !document.currentScript.isConnected) return;
  const page = window.SVPPages.host(document.currentScript, "[data-svp-downloads-view]");
  const root = page.querySelector("[data-downloads]");
  const ui = window.MunetiosExpressive;
  const controls = window.MunetiosUI;
  const { h } = window.SVPPosts;
  const videos = window.SVPVideos;
  const offline = window.SVPOffline;
  const lifecycle = new AbortController();
  const signal = lifecycle.signal;
  const thumbs = new Map();   // videoId -> object URL (kept between live re-renders, revoked when the download goes)
  const watchedCache = new Map(); // key -> boolean
  const selected = new Set();
  const TABS = [
    ["all", "svpDlTabAll", "layout-list"],
    ["videos", "svpDlTabVideos", "film"],
    ["shorts", "svpDlTabShorts", "smartphone"],
    ["playlists", "svpDlTabPlaylists", "list-video"],
    ["active", "svpDlTabActive", "arrow-down-to-line"],
    ["failed", "svpDlTabFailed", "circle-alert"],
  ];
  const EMPTY = {
    all: ["arrow-down-to-line", "mx-shape-clover", "downloadsEmpty", "downloadsEmptyBody"],
    videos: ["film", "mx-shape-cookie", "svpDlEmptyVideos", "svpDlEmptyVideosBody"],
    shorts: ["smartphone", "mx-shape-pill", "svpDlEmptyShorts", "svpDlEmptyShortsBody"],
    playlists: ["list-video", "mx-shape-sunny", "svpDlEmptyPlaylists", "svpDlEmptyPlaylistsBody"],
    active: ["circle-check", "mx-shape-flower", "svpDlEmptyActive", "svpDlEmptyActiveBody"],
    failed: ["shield-check", "mx-shape-soft-triangle", "svpDlEmptyFailed", "svpDlEmptyFailedBody"],
  };
  const PENDING = ["downloading", "queued", "paused"];
  const store = (key, fallback) => { return window.SVPStorage.local.getItem(key) || fallback; };
  const save = (key, value) => { window.SVPStorage.local.setItem(key, value); };
  let view = store("svp-downloads-view", "list"), tab = store("svp-downloads-tab", "all");
  if (!TABS.some(([value]) => value === tab)) tab = "all";
  let query = "", sort = "newest", filter = "all", selecting = false, timer = null, data = null, visibleKeys = [];

  const number = value => new Intl.NumberFormat(ui.locale).format(value);
  const size = value => videos.formatBytes(value) || "0";
  function plural(base, n) {
    let one = false;
    try { one = new Intl.PluralRules(ui.locale).select(n) === "one"; } catch { one = n === 1; }
    return ui.t(base + (one ? "One" : "Other"), { n: number(n) });
  }
  const eta = (remaining, speed) => {
    if (!(speed > 0) || !(remaining > 0)) return "";
    const seconds = Math.round(remaining / speed);
    const unit = seconds >= 3600 ? ["hour", seconds / 3600] : seconds >= 60 ? ["minute", seconds / 60] : ["second", seconds];
    return ui.t("downloadRemaining", { time: new Intl.NumberFormat(ui.locale, { style: "unit", unit: unit[0], unitDisplay: "long", maximumFractionDigits: 0 }).format(Math.ceil(unit[1])) });
  };
  const errorToast = (error, operation) => ui.toast(window.SVPErrors.text(error, operation), { type: "error" });
  const button = (key, icon, classes, handler, attrs = {}) => {
    const node = h("button", { type: "button", class: classes, ...attrs }, [icon ? ui.icon(icon) : null, key ? h("span", { i18n: key }) : null]);
    node.addEventListener("click", async () => { node.disabled = true; try { await handler(node); } catch (error) { errorToast(error); } finally { if (node.isConnected) node.disabled = false; } });
    return node;
  };
  const iconButton = (label, icon, handler, attrs = {}) => button(null, icon, "mx-icon-btn", handler, { label, ...attrs });

  // ------------------------------------------------------------------ classification
  function isShort(entry) {
    const video = { ...(entry.video || {}), id: entry.videoId, title: entry.title, durationSeconds: Number(entry.durationSeconds || entry.video?.durationSeconds) || 0 };
    const detect = window.SVPShortDetect?.isShort;
    if (typeof detect === "function") { try { return Boolean(detect(video)); } catch { /* fall back to the shape rule */ } }
    const width = Number(video.width), height = Number(video.height);
    return video.durationSeconds > 0 && video.durationSeconds < 300 && width > 0 && height / width >= 1.7;
  }
  const isFailed = entry => entry.state === "failed" || entry.state === "revoked";
  const inTab = (entry, name) => name === "all" ? true
    : name === "videos" ? !isShort(entry)
      : name === "shorts" ? isShort(entry)
        : name === "active" ? PENDING.includes(entry.state)
          : name === "failed" ? isFailed(entry)
            : name === "playlists" ? Boolean(entry.playlists?.length) : false;
  const sizeOf = entry => entry.state === "done" ? entry.total || 0 : entry.bytes || 0;

  // ------------------------------------------------------------------ shell (built once; live updates refresh the parts)
  const subtitle = h("p", { class: "svp-page-sub" });
  const offlineBadge = h("span", { class: "svp-chip-status is-warning svp-dl-offline", role: "status", hidden: navigator.onLine !== false }, [ui.icon("wifi-off"), h("span", { i18n: "svpDlOffline" })]);
  const settingsButton = h("button", { type: "button", class: "mx-btn mx-btn-tonal svp-dl-settings-btn", "aria-haspopup": "dialog" }, [ui.icon("settings"), h("span", { i18n: "svpDlSettingsButton" })]);
  settingsButton.addEventListener("click", () => window.SVPDownloadSettings?.open());
  const head = h("div", { class: "svp-page-head svp-dl-head" }, [
    h("div", { class: "svp-dl-title" }, [h("h1", { id: "svpDownloadsTitle", i18n: "downloads" }), subtitle]),
    h("div", { class: "svp-dl-head-actions" }, [offlineBadge, settingsButton]),
  ]);
  const alerts = h("div", { class: "svp-dl-alerts", "aria-live": "polite" });
  const storageSlot = h("div", { class: "svp-dl-storage-slot" });

  const tabButtons = new Map();
  const panels = new Map();
  const tabBar = h("div", { class: "mx-tabs svp-dl-tabs", role: "tablist", label: "svpDlTabsLabel" }, TABS.map(([value, key, icon]) => {
    const count = h("span", { class: "mx-badge mx-badge-tonal svp-dl-count", text: "0" });
    const node = h("button", { type: "button", role: "tab", id: "svpDlTab-" + value, "aria-controls": "svpDlPanel-" + value, "aria-selected": String(value === tab), tabindex: value === tab ? "0" : "-1", "data-tab": value }, [ui.icon(icon), h("span", { i18n: key }), count]);
    tabButtons.set(value, { node, count });
    return node;
  }));
  // Expressive UI selects the tab (aria-selected, indicator, panel); this follows its choice, by click or arrow keys
  const followTab = () => setTimeout(() => {
    const chosen = tabBar.querySelector("[role=tab][aria-selected=true]")?.dataset.tab;
    if (!chosen || chosen === tab) return;
    tab = chosen; save("svp-downloads-tab", tab);
    renderPanel();
  });
  tabBar.addEventListener("click", followTab);
  tabBar.addEventListener("keydown", followTab);
  const panelHost = h("div", { class: "svp-dl-panels" }, TABS.map(([value]) => {
    const panel = h("div", { class: "mx-tab-panel svp-dl-panel", id: "svpDlPanel-" + value, role: "tabpanel", "aria-labelledby": "svpDlTab-" + value, tabindex: "-1", hidden: value !== tab });
    panels.set(value, panel);
    return panel;
  }));

  // Toolbar: search, sort, filter, view, select mode, delete watched
  const search = h("input", { type: "search", placeholder: " ", autocomplete: "off" });
  search.addEventListener("input", () => { query = search.value; renderPanel(); }, { signal });
  const sortSelect = h("select", { class: "mu-select", id: "svpDlSort" }, [
    ["newest", "downloadsSort_newest"], ["oldest", "svpDlSort_oldest"], ["title", "downloadsSort_title"], ["channel", "svpDlSort_channel"], ["size", "svpDlSort_largest"], ["smallest", "svpDlSort_smallest"],
  ].map(([value, key]) => h("option", { value, i18n: key })));
  sortSelect.addEventListener("change", () => { sort = sortSelect.value; renderPanel(); });
  const filterSelect = h("select", { class: "mu-select", id: "svpDlFilter" }, [
    ["all", "downloadsFilter_all"], ["unwatched", "svpDlFilter_unwatched"], ["watched", "svpDlFilter_watched"], ["captions", "downloadsFilter_captions"], ["followers_only", "downloadsFilter_followers_only"],
  ].map(([value, key]) => h("option", { value, i18n: key })));
  filterSelect.addEventListener("change", () => { filter = filterSelect.value; renderPanel(); });
  const viewToggle = h("div", { class: "mx-segmented", role: "radiogroup", label: "downloadsView" }, [["list", "list"], ["grid", "layout-grid"]].map(([value, icon]) => {
    const node = h("button", { type: "button", role: "radio", value, "aria-pressed": String(view === value), "aria-checked": String(view === value), label: "downloadsView_" + value }, [ui.icon(icon)]);
    node.addEventListener("click", () => {
      view = value; save("svp-downloads-view", view);
      viewToggle.querySelectorAll("[role=radio]").forEach(item => item.setAttribute("aria-checked", String(item === node)));
      panelHost.classList.toggle("svp-grid-view", view === "grid"); panelHost.classList.toggle("svp-list-view", view !== "grid");
    });
    return node;
  }));
  panelHost.classList.add(view === "grid" ? "svp-grid-view" : "svp-list-view");
  const selectButton = h("button", { type: "button", class: "mx-btn mx-btn-tonal", "aria-pressed": "false" }, [ui.icon("list-checks"), h("span", { i18n: "svpDlSelect" })]);
  selectButton.addEventListener("click", () => setSelecting(!selecting));
  const deleteWatched = button("svpDlDeleteWatched", "check-check", "mx-btn mx-btn-tonal", removeWatched);
  const toolbar = h("div", { class: "svp-toolbar svp-dl-toolbar" }, [
    h("label", { class: "mx-field" }, [h("span", { class: "mx-field-box" }, [h("span", { class: "mx-field-control" }, [search, h("span", { class: "mx-field-label", i18n: "downloadsSearch" })])])]),
    h("div", { class: "mx-select-field" }, [h("label", { class: "mu-field-label", for: "svpDlSort", i18n: "sortBy" }), sortSelect]),
    h("div", { class: "mx-select-field" }, [h("label", { class: "mu-field-label", for: "svpDlFilter", i18n: "downloadsFilter" }), filterSelect]),
    viewToggle, selectButton, deleteWatched,
  ]);

  // Select mode bar
  const selectionCount = h("span", { class: "svp-dl-selection-count", "aria-live": "polite" });
  const selectAll = h("button", { type: "button", class: "mx-btn" }, [ui.icon("square-check-big"), h("span", { i18n: "svpDlSelectAll" })]);
  selectAll.addEventListener("click", () => {
    const all = visibleKeys.length && visibleKeys.every(key => selected.has(key));
    for (const key of visibleKeys) all ? selected.delete(key) : selected.add(key);
    syncSelection();
  });
  const deleteSelected = button("svpDlDeleteSelected", "trash-2", "mu-btn mu-btn-danger", removeSelected);
  const doneSelecting = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [ui.icon("check"), h("span", { i18n: "svpDlSelectDone" })]);
  doneSelecting.addEventListener("click", () => setSelecting(false));
  const selectionBar = h("div", { class: "svp-dl-selection liquid-glass", role: "region", label: "svpDlSelectionLabel", hidden: true }, [selectionCount, h("div", { class: "svp-dl-selection-actions" }, [selectAll, deleteSelected, doneSelecting])]);

  root.replaceChildren(head, alerts, storageSlot, tabBar, toolbar, selectionBar, panelHost);
  ui.translate(root); ui.enhance(root);
  root.querySelectorAll("select.mu-select").forEach(node => controls.enhanceSelect?.(node));

  function setSelecting(value) {
    selecting = value;
    if (!value) selected.clear();
    selectButton.setAttribute("aria-pressed", String(value));
    selectionBar.hidden = !value;
    root.classList.toggle("is-selecting", value);
    renderPanel();
    if (value) selectionBar.querySelector("button")?.focus();
    else selectButton.focus();
  }
  function syncSelection() {
    for (const key of [...selected]) if (!data?.entries.some(entry => entry.key === key)) selected.delete(key);
    selectionCount.textContent = plural("svpDlSelected", selected.size);
    deleteSelected.disabled = !selected.size;
    const all = visibleKeys.length && visibleKeys.every(key => selected.has(key));
    selectAll.querySelector("span").dataset.mxI18n = all ? "svpDlSelectNone" : "svpDlSelectAll";
    selectAll.querySelector("span").textContent = ui.t(all ? "svpDlSelectNone" : "svpDlSelectAll");
    panelHost.querySelectorAll("input[data-select-key]").forEach(input => { input.checked = selected.has(input.dataset.selectKey); input.closest(".svp-download-card")?.classList.toggle("is-selected", input.checked); });
  }

  // ------------------------------------------------------------------ actions
  async function removeSelected() {
    if (!selected.size) return;
    if (!await videos.confirm({ title: "svpDlDeleteSelectedTitle", body: "svpDlDeleteSelectedBody" })) return;
    try {
      const n = await offline.removeMany([...selected]);
      ui.toast(plural("svpDlDeleted", n), { icon: "trash-2" });
      setSelecting(false);
    } catch (error) { errorToast(error, "downloadRemove"); }
  }
  async function removeWatched() {
    const list = await offline.watched();
    if (!list.length) { ui.toast(ui.t("svpDlNoneWatched"), { icon: "info" }); return; }
    if (!await videos.confirm({ title: "svpDlDeleteWatchedTitle", body: "svpDlDeleteWatchedBody" })) return;
    try { ui.toast(plural("svpDlDeleted", await offline.removeMany(list.map(entry => entry.key))), { icon: "trash-2" }); }
    catch (error) { errorToast(error, "downloadRemove"); }
  }

  // ------------------------------------------------------------------ storage meter
  function storageCard(entries, storage) {
    const parts = [
      ["videos", "svpDlTabVideos", entries.filter(entry => entry.state === "done" && !isShort(entry)).reduce((sum, entry) => sum + sizeOf(entry), 0)],
      ["shorts", "svpDlTabShorts", entries.filter(entry => entry.state === "done" && isShort(entry)).reduce((sum, entry) => sum + sizeOf(entry), 0)],
      ["partial", "svpDlStoragePartial", entries.filter(entry => entry.state !== "done").reduce((sum, entry) => sum + sizeOf(entry), 0)],
    ];
    if (storage.usage) parts.push(["other", "svpDlStorageOther", Math.max(0, storage.usage - storage.used)]);
    const total = storage.quota || parts.reduce((sum, [, , value]) => sum + value, 0) || 1;
    const free = storage.quota ? Math.max(0, storage.quota - (storage.usage || 0)) : null;
    const label = parts.filter(([, , value]) => value > 0).map(([, key, value]) => ui.t(key) + " " + size(value)).concat(free !== null ? [ui.t("downloadsAvailable", { size: size(free) })] : []).join(", ");
    const limit = Number(offline.preferences().storageWarning) || 0;
    return h("section", { class: "svp-storage mx-card svp-dl-storage", "aria-labelledby": "svpDlStorageTitle" }, [
      h("div", { class: "svp-dl-storage-head" }, [
        h("h2", { class: "svp-section-title", id: "svpDlStorageTitle" }, [ui.icon("hard-drive"), h("span", { i18n: "downloadsStorage" })]),
        h("div", { class: "svp-download-meta" }, [h("span", { text: ui.t("downloadsStorageUsed", { size: size(storage.used) }) }), free !== null ? h("span", { text: ui.t("downloadsAvailable", { size: size(free) }) }) : null]),
      ]),
      h("div", { class: "svp-dl-meter", role: "img", "aria-label": label || ui.t("downloadsStorage") }, [
        ...parts.filter(([, , value]) => value > 0).map(([type, , value]) => h("span", { class: "svp-dl-meter-part is-" + type, style: "inline-size:" + Math.max(0.6, value / total * 100) + "%" })),
        limit && storage.quota ? h("span", { class: "svp-dl-meter-limit", style: "inset-inline-start:" + Math.min(100, limit / total * 100) + "%" }) : null,
      ]),
      h("ul", { class: "svp-dl-legend", "aria-hidden": "true" }, [
        ...parts.filter(([, , value]) => value > 0).map(([type, key, value]) => h("li", {}, [h("span", { class: "svp-dl-dot is-" + type }), h("span", { i18n: key }), h("span", { class: "mu-muted", text: size(value) })])),
        free !== null ? h("li", {}, [h("span", { class: "svp-dl-dot is-free" }), h("span", { i18n: "svpDlStorageFree" }), h("span", { class: "mu-muted", text: size(free) })]) : null,
      ]),
      h("p", { class: "svp-dialog-note", i18n: storage.persisted ? "downloadPersisted" : "downloadEvictionNote" }),
    ]);
  }

  // ------------------------------------------------------------------ alerts (offline, waiting for network, storage nudge)
  function renderAlerts(entries, storage) {
    offlineBadge.hidden = navigator.onLine !== false;
    const nodes = [];
    const alert = (tone, shape, icon, title, body, action) => h("div", { class: "mx-alert " + tone, role: "status" }, [
      h("span", { class: "mx-shape " + shape, "aria-hidden": "true" }, [ui.icon(icon)]),
      h("div", { class: "mx-alert-body" }, [h("span", { class: "mx-alert-title", text: title }), body ? h("p", { text: body }) : null]),
      action,
    ]);
    const reason = offline.network.blocked();
    if (reason === "offline") nodes.push(alert("mx-alert-warning", "mx-shape-soft-triangle", "wifi-off", ui.t("svpDlOfflineTitle"), ui.t("svpDlOfflineBody")));
    else if (reason && entries.some(entry => entry.state === "queued")) {
      nodes.push(alert("", "mx-shape-cookie", reason === "wifi" ? "wifi" : "gauge", ui.t(reason === "wifi" ? "svpDlWaitingWifi" : "svpDlWaitingMetered"), ui.t("svpDlWaitingBody"), button("svpDlSettingsButton", "settings", "mx-btn", () => window.SVPDownloadSettings?.open())));
    }
    const limit = Number(offline.preferences().storageWarning) || 0;
    if (limit && storage.used > limit) nodes.push(alert("mx-alert-warning", "mx-shape-soft-triangle", "hard-drive", ui.t("svpDlStorageOver", { size: size(limit) }), ui.t("svpDlStorageOverBody"), button("svpDlDeleteWatched", "check-check", "mx-btn", removeWatched)));
    alerts.replaceChildren(...nodes);
  }

  // ------------------------------------------------------------------ cards
  const chip = (key, icon, tone, vars) => h("span", { class: "svp-chip-status " + tone }, [ui.icon(icon), h("span", { text: ui.t(key, vars) })]);
  async function thumbFor(videoId) {
    if (thumbs.has(videoId)) return thumbs.get(videoId);
    const url = await offline.thumbnail(videoId).catch(() => null);
    thumbs.set(videoId, url);
    return url;
  }

  async function card(entry, { queuePosition = 0, queueLength = 0 } = {}) {
    const thumbUrl = await thumbFor(entry.videoId);
    const done = entry.state === "done";
    const href = "/supervidplayer/watch?" + new URLSearchParams({ v: entry.videoId, offline: "1" });
    const short = isShort(entry);
    const thumb = h(done ? "a" : "span", { class: "svp-vcard-thumb" + (short ? " is-short" : ""), href: done ? href : null, tabindex: "-1", "aria-hidden": "true" }, [
      thumbUrl ? h("img", { src: thumbUrl, alt: "", loading: "lazy" }) : h("span", { class: "svp-vcard-placeholder" }, [ui.icon(short ? "smartphone" : "film")]),
      entry.durationSeconds ? h("span", { class: "svp-vcard-duration", text: window.SVPPlayerTools.clock(entry.durationSeconds) }) : null,
    ]);
    const percent = entry.total ? Math.min(100, entry.bytes / entry.total * 100) : 0;
    const meta = [entry.channelName, entry.quality === "original" ? ui.t("downloadOriginal") : entry.quality + "p", videos.formatBytes(entry.total || entry.bytes), entry.completedAt ? window.SVPPosts.fullDate(new Date(entry.completedAt)) : null].filter(Boolean);
    const status = [];
    if (short) status.push(chip("svpDlShortBadge", "smartphone", ""));
    if (done) {
      const payload = await offline.verifyLicense(entry.license).catch(() => null);
      if (payload && payload.exp * 1000 > Date.now()) status.push(chip("downloadReady", "circle-check", "is-ok"), chip("downloadExpires", "clock", "", { date: window.SVPPosts.fullDate(new Date(payload.exp * 1000)) }));
      else status.push(chip("downloadRenew", "refresh-cw", "is-warning"));
      if (watchedCache.get(entry.key)) status.push(chip("svpDlWatched", "eye", ""));
    }
    if (entry.state === "queued") {
      const reason = offline.network.blocked();
      if (queuePosition) status.push(chip("svpDlQueuePosition", "list-ordered", "", { n: number(queuePosition) }));
      if (reason) status.push(chip(reason === "offline" ? "svpDlWaitingOffline" : reason === "wifi" ? "svpDlWaitingWifi" : "svpDlWaitingMetered", reason === "offline" ? "wifi-off" : reason === "wifi" ? "wifi" : "gauge", "is-warning"));
    }
    if (entry.state === "failed") status.push(chip(entry.errorKey || "errDownload", "circle-alert", "is-danger"));
    if (entry.state === "revoked") status.push(chip("downloadRevoked", "ban", "is-danger"));
    if (entry.error === "quota") status.push(chip("downloadQuota", "hard-drive", "is-danger"));
    if (entry.visibility === "followers_only") status.push(h("span", { class: "svp-chip-followers" }, [ui.icon("users"), h("span", { i18n: "visibility_followers_only" })]));
    const progress = [...PENDING, "failed"].includes(entry.state) ? h("div", { class: "svp-download-progress" }, [
      h("div", { class: "svp-progress", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round(percent)), label: "downloadProgress" }, [h("span", { style: "inline-size:" + percent + "%" })]),
      h("div", { class: "svp-download-meta" }, [
        h("span", { text: new Intl.NumberFormat(ui.locale, { style: "percent", maximumFractionDigits: 0 }).format(percent / 100) }),
        h("span", { text: (videos.formatBytes(entry.bytes) || "0") + " / " + (videos.formatBytes(entry.total) || "…") }),
        entry.state === "downloading" && entry.speed ? h("span", { text: ui.t("downloadSpeed", { speed: videos.formatBytes(entry.speed) }) }) : null,
        entry.state === "downloading" ? h("span", { text: entry.preparing ? ui.t("downloadPreparing") : eta(entry.total - entry.bytes, entry.speed) }) : null,
      ]),
    ]) : null;

    const actions = [];
    if (done) actions.push(h("a", { class: "mx-btn mx-btn-filled", href }, [ui.icon("play"), h("span", { i18n: "playerPlay" })]));
    if (["downloading", "queued"].includes(entry.state)) actions.push(button("downloadPause", "pause", "mx-btn mx-btn-tonal", () => offline.pause(entry.key)));
    if (entry.state === "paused") actions.push(button("downloadResume", "play", "mx-btn mx-btn-tonal", () => offline.resume(entry.key)));
    if (entry.state === "failed") actions.push(button("retry", "refresh-cw", "mx-btn mx-btn-tonal", () => offline.retry(entry.key)));
    if (!done) actions.push(button("cancel", "x", "mx-btn", () => offline.cancel(entry.key)));
    // Queue order: which waiting download starts next
    if (queueLength > 1 && PENDING.includes(entry.state)) {
      actions.push(h("div", { class: "svp-dl-reorder", role: "group", label: "svpDlQueueOrder" }, [
        iconButton("svpDlMoveUp", "arrow-up", () => offline.move(entry.key, -1), { disabled: queuePosition <= 1 }),
        iconButton("svpDlMoveDown", "arrow-down", () => offline.move(entry.key, 1), { disabled: queuePosition >= queueLength }),
      ]));
    }
    const id = "svpDlMenu-" + entry.key.replace(/[^a-z0-9_-]/gi, "_");
    const menu = h("div", { class: "mx-menu liquid-glass mx-menu-end", id, role: "menu", hidden: true }, [
      PENDING.includes(entry.state) && queuePosition > 1 ? h("button", { type: "button", class: "mx-menu-item", role: "menuitem", "data-value": "first" }, [ui.icon("chevrons-up"), h("span", { i18n: "svpDlMoveFirst" })]) : null,
      done ? h("button", { type: "button", class: "mx-menu-item", role: "menuitem", "data-value": "quality" }, [ui.icon("sliders-horizontal"), h("span", { i18n: "downloadChangeQuality" })]) : null,
      h("button", { type: "button", class: "mx-menu-item", role: "menuitem", "data-value": "details" }, [ui.icon("info"), h("span", { i18n: "downloadDetails" })]),
      h("button", { type: "button", class: "mx-menu-item", role: "menuitem", "data-value": "online" }, [ui.icon("globe"), h("span", { i18n: "downloadOpenOnline" })]),
      !done ? null : h("button", { type: "button", class: "mx-menu-item is-danger", role: "menuitem", "data-value": "remove" }, [ui.icon("trash-2"), h("span", { i18n: "downloadRemove" })]),
    ]);
    menu.addEventListener("mx-select", async event => {
      const value = event.detail.value;
      try {
        if (value === "remove") { if (await videos.confirm({ title: "downloadRemoveTitle", body: "downloadRemoveBody" })) await offline.remove(entry.key); }
        else if (value === "online") window.SVPShell.navigate("/supervidplayer/watch?" + new URLSearchParams({ v: entry.videoId }));
        else if (value === "quality") videos.download({ id: entry.videoId, title: entry.title }, "offline");
        else if (value === "details") details(entry);
        else if (value === "first") await offline.move(entry.key, -Infinity);
      } catch (error) { errorToast(error); }
    });
    const more = h("button", { type: "button", class: "mx-icon-btn", "data-mx-menu": id, "aria-controls": id, label: "more" }, [ui.icon("ellipsis-vertical")]);
    ui.bindMenu(more, menu, { multiple: true, boundary: page });

    const titleId = "svpDlTitle-" + entry.key.replace(/[^a-z0-9_-]/gi, "_");
    let check = null;
    if (selecting) {
      const input = h("input", { type: "checkbox", checked: selected.has(entry.key), "data-select-key": entry.key, "aria-labelledby": titleId });
      input.addEventListener("change", () => { input.checked ? selected.add(entry.key) : selected.delete(entry.key); syncSelection(); });
      check = h("label", { class: "mu-check svp-dl-check" }, [input]);
    }
    return h("article", { class: "svp-download-card mx-card" + (selecting ? " is-selectable" : "") + (selected.has(entry.key) ? " is-selected" : ""), "data-key": entry.key, "aria-labelledby": titleId }, [
      check,
      thumb,
      h("div", { class: "svp-download-info" }, [
        h("h3", { dir: "auto", id: titleId }, [done ? h("a", { href, text: entry.title || entry.videoId, class: "svp-vcard-channel" }) : h("span", { text: entry.title || entry.videoId })]),
        h("div", { class: "svp-download-meta", text: meta.join(" · ") }),
        status.length ? h("div", { class: "svp-vcard-badges" }, status) : null,
        progress,
      ]),
      h("div", { class: "svp-download-actions" }, [...actions, h("div", { class: "mx-menu-anchor" }, [more])]),
    ]);
  }

  async function details(entry) {
    const payload = await offline.verifyLicense(entry.license).catch(() => null);
    const rows = [
      ["downloadDetailQuality", entry.quality === "original" ? ui.t("downloadOriginal") : entry.quality + "p"],
      ["downloadDetailSize", videos.formatBytes(entry.total || entry.bytes)],
      ["downloadDetailSaved", entry.completedAt ? window.SVPPosts.fullDate(new Date(entry.completedAt)) : "—"],
      ["downloadDetailChecked", entry.checkedAt ? window.SVPPosts.fullDate(new Date(entry.checkedAt)) : "—"],
      ["downloadDetailExpires", payload ? window.SVPPosts.fullDate(new Date(payload.exp * 1000)) : "—"],
      ["downloadDetailCaptions", number((entry.captions || []).length)],
      ["svpDlDetailType", ui.t(isShort(entry) ? "svpDlShortBadge" : "svpDlVideoBadge")],
    ];
    document.querySelectorAll("#" + CSS.escape("svpDownloadDetails") + "[hidden]").forEach(node => node.remove());
    const dialog = h("div", { class: "mu-modal svp-video-dialog", id: "svpDownloadDetails", hidden: true }, [h("div", { class: "mu-dialog liquid-glass", role: "dialog", "aria-modal": "true", "aria-labelledby": "svpDownloadDetailsTitle" }, [
      h("div", { class: "mx-dialog-hero" }, [h("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [ui.icon("info")]), h("h2", { id: "svpDownloadDetailsTitle", dir: "auto", text: entry.title })]),
      h("dl", { class: "svp-dialog-body svp-dl-details" }, rows.flatMap(([key, value]) => [h("dt", { class: "mu-muted", i18n: key }), h("dd", { text: value })])),
      h("p", { class: "svp-dialog-note", i18n: "downloadEvictionNote" }),
      h("div", { class: "mu-dialog-actions" }, [h("button", { type: "button", class: "mx-btn mx-btn-filled", "data-mu-close": "" }, [h("span", { i18n: "close" })])]),
    ])]);
    ui.translate(dialog); ui.enhance(dialog);
    controls.openModal(dialog);
  }

  // ------------------------------------------------------------------ panels
  function emptyState(name, filtered) {
    if (filtered) return h("div", { class: "svp-empty svp-dl-empty" }, [
      h("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [ui.icon("search-x")]),
      h("h2", { i18n: "downloadsNoMatch" }),
    ]);
    const [icon, shape, title, body] = EMPTY[name];
    return h("div", { class: "svp-empty svp-dl-empty" }, [
      h("span", { class: "mx-shape " + shape + " mx-shape-morph", "aria-hidden": "true" }, [ui.icon(icon)]),
      h("h2", { i18n: title }), h("p", { i18n: body }),
      name === "all" || name === "videos" || name === "shorts" ? h("a", { class: "mx-btn mx-btn-filled", href: name === "shorts" ? "/supervidplayer/shorts" : "/supervidplayer/home" }, [ui.icon(name === "shorts" ? "smartphone" : "house"), h("span", { i18n: "downloadsBrowse" })]) : null,
    ]);
  }

  function applyFilters(entries) {
    const needle = query.trim().toLowerCase();
    const shown = entries.filter(entry => (!needle || `${entry.title} ${entry.channelName}`.toLowerCase().includes(needle)) &&
      (filter === "all" || filter === "captions" && (entry.captions || []).length || filter === "followers_only" && entry.visibility === "followers_only"
        || filter === "watched" && watchedCache.get(entry.key) || filter === "unwatched" && !watchedCache.get(entry.key)));
    const time = entry => Date.parse(entry.completedAt || entry.createdAt) || 0;
    if (sort === "newest") shown.sort((a, b) => time(b) - time(a));
    else if (sort === "oldest") shown.sort((a, b) => time(a) - time(b));
    else if (sort === "title") shown.sort((a, b) => String(a.title).localeCompare(String(b.title), ui.locale));
    else if (sort === "channel") shown.sort((a, b) => String(a.channelName).localeCompare(String(b.channelName), ui.locale) || String(a.title).localeCompare(String(b.title), ui.locale));
    else if (sort === "size") shown.sort((a, b) => sizeOf(b) - sizeOf(a) || (b.total || 0) - (a.total || 0));
    else if (sort === "smallest") shown.sort((a, b) => sizeOf(a) - sizeOf(b) || (a.total || 0) - (b.total || 0));
    return shown;
  }

  const section = (key, items, extra = null) => h("section", { class: "svp-dl-section" }, [
    h("h2", { class: "svp-section-title" }, [h("span", { i18n: key }), h("span", { class: "mx-badge mx-badge-tonal", text: number(items.length) }), extra]),
    h("div", { class: "svp-list svp-download-list" }, items),
  ]);

  async function stateSections(shown, queueInfo) {
    const groups = [["downloading", "downloadsDownloading"], ["paused", "downloadsPaused"], ["queued", "downloadsQueued"], ["done", "downloadsDownloaded"], ["failed", "downloadsFailed"]];
    const nodes = [];
    for (const [state, key] of groups) {
      const items = shown.filter(entry => entry.state === state || state === "failed" && entry.state === "revoked");
      if (items.length) nodes.push(section(key, await Promise.all(items.map(entry => card(entry, queueInfo(entry))))));
    }
    return nodes;
  }

  async function playlistSections(entries, lists) {
    const nodes = [];
    for (const list of lists) {
      const items = entries.filter(entry => entry.playlists?.includes(list.playlistId));
      if (!items.length) continue;
      items.sort((a, b) => list.order.indexOf(a.videoId) - list.order.indexOf(b.videoId));
      const total = items.reduce((sum, entry) => sum + (entry.total || 0), 0), bytes = items.reduce((sum, entry) => sum + sizeOf(entry), 0);
      const percent = total ? bytes / total * 100 : 0;
      const doneCount = items.filter(entry => entry.state === "done").length;
      const firstId = list.order.find(id => items.some(entry => entry.videoId === id && entry.state === "done"));
      const remove = button("downloadRemove", "trash-2", "mx-btn", async () => { if (await videos.confirm({ title: "downloadRemoveTitle", body: "downloadRemovePlaylistBody" })) await offline.removePlaylist(list.playlistId).catch(error => errorToast(error, "downloadRemove")); });
      const thumbsRow = await Promise.all(items.slice(0, 4).map(async entry => { const url = await thumbFor(entry.videoId); return url ? h("img", { src: url, alt: "", loading: "lazy" }) : h("span", { class: "svp-vcard-placeholder" }, [ui.icon("film")]); }));
      nodes.push(h("section", { class: "mx-card svp-storage svp-dl-playlist", "aria-label": list.title }, [
        h("div", { class: "svp-dl-playlist-head" }, [
          h("div", { class: "svp-dl-playlist-thumbs", "aria-hidden": "true" }, thumbsRow),
          h("div", { class: "svp-dl-playlist-info" }, [
            h("h2", { class: "svp-section-title" }, [ui.icon("list-video"), h("bdi", { text: list.title })]),
            h("div", { class: "svp-download-meta" }, [h("span", { text: ui.t("downloadPlaylistDone", { n: number(doneCount), total: number(items.length) }) }), h("span", { text: size(bytes) })]),
          ]),
        ]),
        h("div", { class: "svp-progress", role: "progressbar", "aria-valuenow": String(Math.round(percent)), "aria-valuemin": "0", "aria-valuemax": "100", label: "downloadProgress" }, [h("span", { style: "inline-size:" + percent + "%" })]),
        h("div", { class: "svp-toolbar" }, [firstId ? h("a", { class: "mx-btn mx-btn-filled", href: "/supervidplayer/watch?" + new URLSearchParams({ v: firstId, offline: "1" }) }, [ui.icon("play"), h("span", { i18n: "playlistPlayAll" })]) : null, remove]),
        h("details", { class: "svp-dl-playlist-videos" }, [
          h("summary", {}, [ui.icon("chevron-down"), h("span", { text: plural("svpDlPlaylistVideos", items.length) })]),
          h("div", { class: "svp-list svp-download-list" }, await Promise.all(items.map(entry => card(entry)))),
        ]),
      ]));
    }
    return nodes;
  }

  let rendering = Promise.resolve();
  function renderPanel() { rendering = rendering.then(paintPanel, paintPanel); return rendering; }
  async function paintPanel() {
    if (!data) return;
    const { entries, lists } = data;
    const panel = panels.get(tab);
    for (const [name, node] of panels) if (name !== tab && node.childElementCount) node.replaceChildren();
    // Keep focus on the same control of the same card across live updates
    const active = document.activeElement;
    let focus = null;
    if (active && panel.contains(active)) {
      const host = active.closest("[data-key], .svp-dl-panel-actions, details");
      const scope = host || panel;
      focus = { key: host?.dataset?.key || null, actions: host?.classList.contains("svp-dl-panel-actions"), index: [...scope.querySelectorAll("a[href], button, input, summary")].indexOf(active) };
    }
    const openDetails = new Set([...panel.querySelectorAll("details[open][data-list]")].map(node => node.dataset.list));

    const queueList = entries.filter(entry => PENDING.includes(entry.state)).sort((a, b) => (Number.isFinite(a.rank) ? a.rank : Date.parse(a.createdAt)) - (Number.isFinite(b.rank) ? b.rank : Date.parse(b.createdAt)));
    const queueInfo = entry => { const index = queueList.findIndex(item => item.key === entry.key); return index < 0 ? {} : { queuePosition: index + 1, queueLength: queueList.length }; };
    const filtered = Boolean(query.trim()) || filter !== "all";
    const shown = applyFilters(entries.filter(entry => inTab(entry, tab)));
    let nodes = [];
    visibleKeys = shown.map(entry => entry.key);

    if (tab === "active") {
      const items = queueList.filter(entry => shown.includes(entry));
      if (items.length) {
        const running = items.filter(entry => ["downloading", "queued"].includes(entry.state)).length, paused = items.filter(entry => entry.state === "paused").length;
        nodes.push(h("div", { class: "svp-toolbar svp-dl-panel-actions" }, [
          running ? button("svpDlPauseAll", "pause", "mx-btn mx-btn-tonal", async () => { for (const entry of items) if (["downloading", "queued"].includes(entry.state)) await offline.pause(entry.key); }) : null,
          paused ? button("svpDlResumeAll", "play", "mx-btn mx-btn-tonal", async () => { for (const entry of items) if (entry.state === "paused") await offline.resume(entry.key); }) : null,
        ]));
        if (items.length > 1) nodes.push(h("p", { class: "svp-dialog-note", i18n: "svpDlQueueHint" }));
        nodes.push(section("svpDlQueue", await Promise.all(items.map(entry => card(entry, queueInfo(entry))))));
      }
    } else if (tab === "failed") {
      if (shown.length) {
        const retryable = shown.filter(entry => entry.state === "failed");
        nodes.push(h("div", { class: "svp-toolbar svp-dl-panel-actions" }, [
          retryable.length ? button("svpDlRetryAll", "refresh-cw", "mx-btn mx-btn-tonal", async () => { for (const entry of retryable) await offline.retry(entry.key); }) : null,
          button("svpDlClearFailed", "trash-2", "mx-btn", async () => { const n = await offline.removeMany(shown.map(entry => entry.key)); ui.toast(plural("svpDlDeleted", n), { icon: "trash-2" }); }),
        ]));
        nodes.push(section("downloadsFailed", await Promise.all(shown.map(entry => card(entry)))));
      }
    } else if (tab === "playlists") {
      nodes = await playlistSections(shown, lists);
      visibleKeys = shown.filter(entry => lists.some(list => entry.playlists?.includes(list.playlistId))).map(entry => entry.key);
    } else {
      nodes = await stateSections(shown, queueInfo);
      if (tab === "all" && !filtered) {
        const playlistNodes = await playlistSections(entries, lists);
        if (playlistNodes.length) nodes.push(h("section", { class: "svp-dl-section" }, [h("h2", { class: "svp-section-title" }, [ui.icon("list-video"), h("span", { i18n: "svpDlTabPlaylists" })]), ...playlistNodes]));
      }
    }
    if (!nodes.length) nodes.push(emptyState(tab, filtered && entries.some(entry => inTab(entry, tab))));
    panel.replaceChildren(...nodes);
    panel.querySelectorAll(".svp-dl-playlist").forEach((node, index) => { const details = node.querySelector("details"); if (details) { details.dataset.list = String(index); if (openDetails.has(String(index))) details.open = true; } });
    ui.translate(panel); ui.enhance(panel);
    syncSelection();
    if (focus) {
      const host = focus.key ? panel.querySelector('[data-key="' + CSS.escape(focus.key) + '"]') : focus.actions ? panel.querySelector(".svp-dl-panel-actions") : panel;
      const target = host ? [...host.querySelectorAll("a[href], button, input, summary")][focus.index] : null;
      (target && !target.disabled ? target : host && host !== panel ? host.querySelector("a[href], button:not(:disabled), input") : null)?.focus({ preventScroll: true }) || (document.activeElement === document.body && panel.focus({ preventScroll: true }));
    }
  }

  // ------------------------------------------------------------------ data
  async function refresh() {
    clearTimeout(timer); timer = null;
    let entries, storage, lists;
    try { [entries, storage, lists] = await Promise.all([offline.list(), offline.storage(), offline.playlists()]); }
    catch {
      const retry = h("button", { type: "button", class: "mx-btn" }, [ui.icon("refresh-cw"), h("span", { i18n: "retry" })]);
      retry.addEventListener("click", refresh);
      panels.get(tab).replaceChildren(h("div", { class: "svp-empty", role: "alert" }, [h("p", { text: ui.t("errDownloadsLoad") }), retry]));
      ui.translate(panels.get(tab)); ui.enhance(panels.get(tab));
      return;
    }
    // Forget thumbnails and watched state of removed downloads
    const ids = new Set(entries.map(entry => entry.videoId)), keys = new Set(entries.map(entry => entry.key));
    for (const [videoId, url] of thumbs) if (!ids.has(videoId)) { if (url) URL.revokeObjectURL(url); thumbs.delete(videoId); }
    for (const key of watchedCache.keys()) if (!keys.has(key)) watchedCache.delete(key);
    for (const entry of entries) if (entry.state === "done" && !watchedCache.has(entry.key)) watchedCache.set(entry.key, await offline.isWatched(entry).catch(() => false));
    data = { entries, storage, lists };

    const done = entries.filter(entry => entry.state === "done");
    subtitle.textContent = ui.t("downloadsCount", { n: number(done.length) });
    const nothing = !entries.length && !lists.length;
    storageSlot.hidden = tabBar.hidden = toolbar.hidden = nothing;
    if (nothing && selecting) setSelecting(false);
    storageSlot.replaceChildren(...(nothing ? [] : [storageCard(entries, storage)]));
    ui.translate(storageSlot);
    renderAlerts(entries, storage);
    for (const [name, { count, node }] of tabButtons) {
      const n = name === "playlists" ? lists.filter(list => entries.some(entry => entry.playlists?.includes(list.playlistId))).length : entries.filter(entry => inTab(entry, name)).length;
      count.textContent = number(n);
      count.hidden = !n && name !== "all";
      node.classList.toggle("is-empty", !n);
    }
    deleteWatched.hidden = !done.some(entry => watchedCache.get(entry.key));
    await renderPanel();
  }

  // Live progress: refresh at most twice a second; wait while a menu or dialog is open
  function schedule() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (signal.aborted || page.hidden || !page.isConnected) return;
      if (document.querySelector(".mx-menu:not([hidden]), .mu-modal:not([hidden])")) { schedule(); return; }
      refresh();
    }, 500);
  }
  offline.events.addEventListener("change", schedule, { signal });
  window.addEventListener("online", schedule, { signal });
  window.addEventListener("offline", schedule, { signal });
  document.addEventListener("mx-locale", () => { if (data) refresh(); }, { signal });
  page.addEventListener("svp-view-hidden", () => { clearTimeout(timer); timer = null; }, { signal });
  page.addEventListener("component-loading", () => {
    lifecycle.abort(); clearTimeout(timer);
    for (const url of thumbs.values()) if (url) URL.revokeObjectURL(url);
    thumbs.clear();
  }, { once: true });
  page.setAttribute("data-svp-downloads-ready", "");
  window.SVPSettings.ready.then(async () => { await offline.cleanupWatched(); refresh(); offline.revalidate(); });
})();
