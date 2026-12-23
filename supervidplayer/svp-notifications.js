/*
 * SuperVidPlayer notifications: the bell opens an anchored liquid glass panel (a bottom sheet on
 * narrow screens) with filter tabs, previews, unread dots, per-row menus, Mark all as read,
 * Load more, and an unread badge on the bell. Quiet hours from Wellbeing hide the badge.
 */
(function mountNotificationPanel(panel, bell, duplicate = false) {
  panel ||= document.getElementById("svpNotificationPanel");
  bell ||= document.querySelector("[data-svp-notifications-open]");


  if (!panel || !bell || panel.dataset.ready) return;
  panel.dataset.ready = "true";
  panel.setAttribute('data-svp-chrome-wrapper', 'notifications');
  const lifecycle = new AbortController();
  const listen = (target, type, handler, options = {}) => target.addEventListener(type, handler, { ...(typeof options === 'boolean' ? {capture:options} : options), signal:lifecycle.signal });

  const ui = window.MunetiosExpressive;
  const api = "/api/supervidplayer/notifications";
  const bellWrap = bell.closest(".svp-notif-bell") || bell;
  const badge = document.querySelector("[data-svp-notifications-badge]");
  const scrim = duplicate ? null : document.querySelector("[data-svp-notifications-scrim]");
  const list = panel.querySelector("[data-svp-notifications-list]");
  const stateBox = panel.querySelector("[data-svp-notifications-state]");
  const more = panel.querySelector("[data-svp-notifications-more]");
  const tabs = panel.querySelector("[data-svp-notifications-tabs]");
  const body = panel.querySelector(".svp-notif-body");
  const readAll = panel.querySelector("[data-svp-notifications-read-all]");
  const settingsLink = panel.querySelector("[data-svp-notifications-settings]");
  const quietNote = panel.querySelector("[data-svp-notifications-quiet]");
  const narrow = matchMedia("(width < 600px)");
  const POLL_MS = 120000;
  const STALE_MS = 60000;

  let items = [];
  let cursor = null;
  let loadedAt = 0;
  let pending = null;
  let countRequest;
  let failed = false;
  let filter = "all";
  let unread = 0;
  let open = false;
  let pollTimer = 0;

  const t = (key, vars) => ui.t(key, vars);
  const signedIn = () => Boolean(window.SVPSettings?.getAccountId?.());
  const quiet = () => window.SVPWellbeing?.isQuiet?.() === true;
  const kindOf = item => ["video", "short"].includes(item.type) ? "videos" : item.type === "post" ? "posts" : "mentions";
  const visibleItems = () => items.filter(item => filter === "all" || kindOf(item) === filter);

  function h(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (name === "class") node.className = value;
      else if (name === "text") node.textContent = value;
      else node.setAttribute(name, value === true ? "" : value);
    }
    for (const child of [].concat(children)) if (child) node.append(child);
    return node;
  }

  // ---------------------------------------------------------------- server
  function requestURL(options) {
    const query = new URLSearchParams(options);
    if (!signedIn()) {
      const preferences = window.SVPSettings?.get().notifications;
      for (const type of ["uploads", "posts"]) {
        if (preferences?.[type] === false) query.set(type, "0");
      }
      window.SVPPreferences?.apply(query);
    }
    return api + (query.size ? "?" + query : "");
  }
  const requestHeaders = () => signedIn() ? {} : window.SVPFollows.headers();
  const hasInbox = () => signedIn() || window.SVPFollows.list().length > 0;

  async function patch(payload) {
    const response = await fetch(requestURL(), { method: "PATCH", headers: { "Content-Type": "application/json", ...requestHeaders() }, body: JSON.stringify(payload), keepalive: true });
    if (!response.ok) throw new Error("Notification update failed");
    const data = await response.json().catch(() => ({}));
    if (Number.isFinite(data.unreadCount)) setUnread(data.unreadCount);
    return data;
  }

  async function refreshCount() {
    countRequest?.abort();
    if (!hasInbox()) { setUnread(0); return; }
    if (document.hidden) return;
    const controller = new AbortController();
    countRequest = controller;
    try {
      const response = await fetch(requestURL({ count: "1" }), { cache: "no-store", headers: requestHeaders(), signal: controller.signal });
      if (!response.ok) return;
      const data = await response.json();
      if (!controller.signal.aborted && Number.isFinite(data.unreadCount)) setUnread(data.unreadCount);
    } catch { /* keep the last count */ }
  }

  function setUnread(count) {
    unread = Math.max(0, Number(count) || 0);
    const show = unread > 0 && !quiet();
    badge.hidden = !show;
    badge.textContent = show ? new Intl.NumberFormat(ui.locale, { notation: "compact" }).format(unread) : "";
    if (show) { bell.dataset.mxI18nLabel = "svpNtfBellUnread"; bell.dataset.mxI18nName = new Intl.NumberFormat(ui.locale).format(unread); }
    else { bell.dataset.mxI18nLabel = "notifications"; bell.removeAttribute("data-mx-i18n-name"); }
    ui.translate(bell);
    readAll.disabled = unread === 0 && !items.some(item => !item.read);
  }

  async function load(append) {
    pending?.abort();
    countRequest?.abort();
    if (!hasInbox()) {
      pending = null;
      cursor = null;
      items = [];
      failed = false;
      body.setAttribute("aria-busy", "false");
      setUnread(0);
      render();
      return;
    }
    const controller = new AbortController();
    pending = controller;
    if (!append) { cursor = null; }
    failed = false;
    body.setAttribute("aria-busy", "true");
    renderState(true);
    try {
      const response = await fetch(requestURL(append && cursor ? { cursor } : undefined), { signal: controller.signal, cache: "no-store", headers: requestHeaders() });
      if (!response.ok) throw new Error("Notifications request failed");
      const data = await response.json();
      if (controller.signal.aborted) return;
      const incoming = Array.isArray(data.notifications) ? data.notifications : [];
      items = append ? items.concat(incoming.filter(item => !items.some(known => known.id === item.id))) : incoming;
      cursor = data.nextCursor || null;
      loadedAt = Date.now();
      if (Number.isFinite(data.unreadCount)) setUnread(data.unreadCount);
      pending = null;
      body.setAttribute("aria-busy", "false");
      render();
      // A filtered tab with nothing loaded yet keeps reading pages until it finds something
      if (!visibleItems().length && cursor && open) load(true);
    } catch {
      if (controller.signal.aborted) return;
      pending = null;
      failed = true;
      body.setAttribute("aria-busy", "false");
      render();
    }
  }

  // ---------------------------------------------------------------- rendering
  function relative(date) {
    if (window.SVPPosts?.timeAgo) return window.SVPPosts.timeAgo(date);
    const seconds = Math.round((date.getTime() - Date.now()) / 1000);
    const format = new Intl.RelativeTimeFormat(ui.locale, { numeric: "auto" });
    for (const [unit, size] of [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]]) {
      if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit);
    }
    return format.format(seconds, "second");
  }
  function fullDate(date) {
    if (window.SVPPosts?.fullDate) return window.SVPPosts.fullDate(date);
    return new Intl.DateTimeFormat(ui.locale, { dateStyle: "medium", timeStyle: "short" }).format(date).replace(/\bAM\b/g, "NM").replace(/\bPM\b/g, "AN");
  }
  const safe = url => window.SVPVideos?.safeMedia ? window.SVPVideos.safeMedia(url) : (/^(data:image\/|\/|https:)/i.test(url || "") ? url : null);
  const sourceName = item => item.actor?.name || item.channel?.name || "";

  function destination(item) {
    // SuperVidPlayer's automatic Community Guidelines decision about the reader's own video: its checks in Studio
    if (item.type === "guidelines" && item.video) return "/supervidplayer/studio/video/" + encodeURIComponent(item.video.id) + "/processing";
    if (item.video) return "/supervidplayer/watch/?v=" + encodeURIComponent(item.video.id) + (item.comment ? "&lc=" + encodeURIComponent(item.comment.id) : "");
    if (item.post) {
      const url = new URL("/supervidplayer/channel/", location.origin);
      url.searchParams.set("id", item.channelId || item.channel?.id || "");
      url.searchParams.set("tab", "posts");
      url.hash = "post-" + item.post.id;
      return url.pathname + url.search + url.hash;
    }
    if (item.channelId && ["channel-invite", "transfer"].includes(item.type)) return "/supervidplayer/channel/?id=" + encodeURIComponent(item.channelId);
    return "/supervidplayer/settings#notifications";
  }

  function title(item) {
    const who = sourceName(item);
    switch (item.type) {
      case "video": case "short": return item.video?.title || t("svpNtfNewVideo", { name: who });
      case "post": return (item.post?.content || "").trim() || t("svpNtfNewPost", { name: who });
      case "comment": return t("svpNtfCommented", { name: who }) + (item.comment?.content ? ": " + item.comment.content : "");
      case "reply": return t("svpNtfReplied", { name: who }) + (item.comment?.content ? ": " + item.comment.content : "");
      case "mention": return t("svpNtfMentioned", { name: who }) + (item.comment?.content ? ": " + item.comment.content : "");
      case "transfer": return t("svpTransferOwnership");
      case "channel-invite": return t("svpInvite");
      case "guidelines": return t(item.action === "blocked" ? "svpNtfGuidelinesBlocked" : "svpNtfGuidelinesLimited", { name: item.video?.title || "" });
      default: return item.reason || t("notifications");
    }
  }

  function preview(item) {
    const box = h("span", { class: "svp-notif-preview", "aria-hidden": "true" });
    const thumb = safe(item.video?.thumbnail) || safe(item.post?.image);
    if (thumb) {
      box.classList.add(item.video ? "is-video" : "is-image");
      if (item.video?.kind === "short" || item.type === "short") box.classList.add("is-short");
      box.append(h("img", { src: thumb, alt: "", loading: "lazy", decoding: "async" }));
      return box;
    }
    box.classList.add("is-avatar");
    const person = item.actor || item.channel || {};
    const avatar = safe(person.profilePictureUrl);
    if (avatar) box.append(h("img", { src: avatar, alt: "", loading: "lazy", decoding: "async" }));
    else box.append(ui.icon(item.video ? "video" : item.post ? "message-square" : ["comment", "reply"].includes(item.type) ? "message-circle" : item.type === "mention" ? "at-sign" : "bell"));
    return box;
  }

  function row(item) {
    const date = new Date(item.createdAt);
    const valid = Number.isFinite(date.getTime());
    const li = h("li", { class: "svp-notif-item" + (item.read ? "" : " is-unread"), "data-id": item.id });
    const link = h("a", { class: "svp-notif-link", href: destination(item) });
    const text = h("span", { class: "svp-notif-text" }, [
      h("span", { class: "svp-notif-title", dir: "auto", text: title(item) }),
      h("span", { class: "svp-notif-meta" }, [
        sourceName(item) ? h("bdi", { class: "svp-notif-channel", text: sourceName(item) }) : null,
        valid ? h("time", { datetime: date.toISOString(), title: fullDate(date), text: relative(date) }) : null,
      ]),
    ]);
    const dot = h("span", { class: "svp-notif-dot" }, [h("span", { class: "mx-visually-hidden", text: t("svpNtfUnread") })]);
    dot.hidden = item.read;
    link.append(preview(item), text, dot);
    link.addEventListener("click", event => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (!item.read) { item.read = true; setUnread(unread - 1); patch({ action: "read", notificationId: item.id }).catch(() => {}); }
      close(false);
    });
    const menuId = "svpNtfMenu-" + item.id.slice(0, 16);
    const trigger = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-sm svp-notif-more-btn", "data-mx-menu": menuId, "aria-haspopup": "menu", "aria-expanded": "false", "aria-label": t("svpNtfMoreFor", { name: title(item) }) });
    trigger.append(ui.icon("ellipsis-vertical"));
    const menu = h("div", { class: "mx-menu svp-notif-menu", id: menuId, role: "menu", hidden: true });
    trigger.addEventListener("click", () => fillMenu(menu, item), true);
    menu.addEventListener("mx-select", event => { menuAction(event.detail.item.dataset.action, item, trigger); });
    ui.bindMenu(trigger, menu, { portal: true, keepMounted: true });
    li.append(link, trigger);
    return li;
  }

  function fillMenu(menu, item) {
    const name = item.channel?.name || item.actor?.name || "";
    const entries = [
      item.read ? ["unread", "mail", "svpNtfMarkUnread"] : ["read", "mail-open", "svpMarkRead"],
      ["delete", "trash-2", "remove"],
      item.channelId ? ["mute", "bell-off", name ? "svpNtfMuteChannelNamed" : "svpNtfMuteChannel"] : null,
      "sep",
      ["settings", "settings", "svpNtfSettings"],
    ];
    menu.replaceChildren(...entries.filter(Boolean).map(entry => {
      if (entry === "sep") return h("div", { class: "mx-menu-sep", role: "separator" });
      const [action, icon, key] = entry;
      const button = h("button", { type: "button", class: "mx-menu-item" + (action === "delete" ? " is-danger" : ""), role: "menuitem", "data-action": action });
      button.append(ui.icon(icon), h("span", { text: t(key, { name }) }));
      return button;
    }));
  }

  async function menuAction(action, item, trigger) {
    const node = list.querySelector(`[data-id="${CSS.escape(item.id)}"]`);
    try {
      if (action === "settings") { goToSettings(); return; }
      if (action === "read" || action === "unread") {
        const wasRead = item.read;
        item.read = action === "read";
        if (wasRead !== item.read) setUnread(unread + (item.read ? -1 : 1));
        render();
        await patch({ action, notificationId: item.id }).catch(error => { item.read = wasRead; render(); throw error; });
      } else if (action === "delete") {
        if (node) node.inert = true;
        await patch({ action: "delete", notificationId: item.id });
        items = items.filter(entry => entry.id !== item.id);
        focusAfterRemoval(node);
        render();
        ui.toast(t("svpNtfRemoved"), { type: "success" });
      } else if (action === "mute") {
        const channelId = item.channelId;
        await patch({ action: "mute", channelId });
        const removed = items.filter(entry => entry.channelId === channelId);
        items = items.filter(entry => entry.channelId !== channelId);
        focusAfterRemoval(node);
        render();
        ui.toast(t("svpNtfMuted", { name: item.channel?.name || item.actor?.name || "" }), {
          icon: "bell-off",
          actions: [{ label: t("svpNtfUndo"), onClick: async () => {
            try { await patch({ action: "unmute", channelId }); items = items.concat(removed).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))); render(); }
            catch { ui.toast(t("svpNtfUpdateFailed"), { type: "error" }); }
          } }],
        });
      }
    } catch {
      if (node) node.inert = false;
      ui.toast(t("svpNtfUpdateFailed"), { type: "error" });
      if (trigger.isConnected) trigger.focus();
    }
  }

  function focusAfterRemoval(node) {
    if (!node || !panel.contains(document.activeElement) && document.activeElement !== document.body) return;
    const next = node.nextElementSibling || node.previousElementSibling;
    requestAnimationFrame(() => (next?.isConnected ? next.querySelector(".svp-notif-link") : tabs.querySelector("[aria-selected=true]"))?.focus());
  }

  function renderState(loading) {
    stateBox.replaceChildren();
    more.hidden = true;
    if (loading) {
      if (!visibleItems().length) for (let index = 0; index < 3; index++) stateBox.append(h("div", { class: "svp-notif-skeleton", "aria-hidden": "true" }, [h("span", { class: "mx-skeleton mx-skeleton-block" }), h("span", { class: "svp-notif-skeleton-text" }, [h("span", { class: "mx-skeleton mx-skeleton-text" }), h("span", { class: "mx-skeleton mx-skeleton-text" })])]));
      stateBox.append(h("span", { class: "mx-visually-hidden", text: t("loading") }));
      return;
    }
    if (failed) {
      const retry = h("button", { type: "button", class: "mx-btn" }, [ui.icon("refresh-cw"), h("span", { text: t("retry") })]);
      retry.addEventListener("click", () => load(items.length > 0));
      stateBox.append(h("div", { class: "mx-empty svp-notif-empty" }, [
        h("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [ui.icon("circle-alert")]),
        h("h3", { text: t("svpNtfLoadFailed") }), retry,
      ]));
      return;
    }
    if (!visibleItems().length && !cursor) {
      const guest = !signedIn() && filter === "all";
      stateBox.append(h("div", { class: "mx-empty svp-notif-empty" }, [
        h("span", { class: "mx-shape mx-shape-clover", "aria-hidden": "true" }, [ui.icon(guest ? "bell" : "inbox")]),
        h("h3", { text: t(guest ? "svpNtfGuestTitle" : filter === "all" ? "svpNtfEmptyTitle" : "svpNtfEmptyFilter") }),
        h("p", { text: t(guest ? "svpNtfGuestBody" : "svpNtfEmptyBody") }),
      ]));
      return;
    }
    more.hidden = !cursor;
  }

  function render() {
    const focusedId = document.activeElement?.closest?.(".svp-notif-item")?.dataset.id;
    const focusedMore = document.activeElement?.classList.contains("svp-notif-more-btn");
    list.replaceChildren(...visibleItems().map(row));
    ui.enhance(list);
    renderState(false);
    readAll.disabled = unread === 0 && !items.some(item => !item.read);
    quietNote.hidden = !quiet();
    if (focusedId) list.querySelector(`[data-id="${CSS.escape(focusedId)}"] ${focusedMore ? ".svp-notif-more-btn" : ".svp-notif-link"}`)?.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- open, close, position
  function place() {
    if (narrow.matches) { panel.style.removeProperty("top"); panel.style.removeProperty("left"); panel.style.removeProperty("right"); return; }
    const rect = bell.getBoundingClientRect();
    const rtl = getComputedStyle(bell).direction === "rtl";
    panel.style.top = Math.round(rect.bottom + 8) + "px";
    if (rtl) { panel.style.left = Math.max(8, Math.round(rect.left)) + "px"; panel.style.removeProperty("right"); }
    else { panel.style.right = Math.max(8, Math.round(innerWidth - rect.right)) + "px"; panel.style.removeProperty("left"); }
  }

  function openPanel() {
    if (open) return;
    open = true;
    document.body.append(panel);
    if (scrim) document.body.append(scrim);
    panel.hidden = false;
    panel.setAttribute("aria-modal", String(narrow.matches));
    if (scrim) scrim.hidden = !narrow.matches;
    bell.setAttribute("aria-expanded", "true");
    place();
    ui.translate(panel);
    void window.SVPSettings.ready.then(() => {
      if (!open) return;
      if (!loadedAt || Date.now() - loadedAt > STALE_MS || failed) load(false);
      else render();
    });
    requestAnimationFrame(() => (tabs.querySelector("[aria-selected=true]") || panel).focus({ preventScroll: true }));
  }

  function close(returnFocus = true) {
    if (!open) return;
    open = false;
    panel.hidden = true;
    if (duplicate) { lifecycle.abort(); clearInterval(pollTimer); panel.remove(); }
    if (scrim) scrim.hidden = true;
    bell.setAttribute("aria-expanded", String(Boolean(document.querySelector('[data-svp-chrome-wrapper="notifications"]:not([hidden])'))));
    if (returnFocus) bell.focus();
  }

  function goToSettings() {
    close(false);
    const url = "/supervidplayer/settings#notifications";
    if (window.SVPShell?.navigate) window.SVPShell.navigate(url);
    else location.href = url;
    setTimeout(() => document.dispatchEvent(new CustomEvent("svp-settings-section", { detail: "notifications" })), 0);
  }

  const insideUi = target => panel.contains(target) || bellWrap.contains(target) ||
    target.closest?.("[data-svp-chrome-wrapper], .mx-topbar-sticky, .mx-menu, .mu-toast-stack, .mu-modal, .mu-picker");

  if (!duplicate) bell.addEventListener('click', () => {
    if (!open) { openPanel(); return; }
    const wrapper = panel.cloneNode(true), ids = new Map(), suffix = '-copy-' + crypto.randomUUID();
    delete wrapper.dataset.ready;
    for (const node of [wrapper, ...wrapper.querySelectorAll('[id]')]) if (node.id) { ids.set(node.id, node.id + suffix); node.id += suffix; }
    for (const node of [wrapper, ...wrapper.querySelectorAll('*')]) for (const attr of ['aria-controls','aria-labelledby','aria-describedby','for']) if (node.hasAttribute(attr)) node.setAttribute(attr, node.getAttribute(attr).split(/\s+/).map(id=>ids.get(id)||id).join(' '));
    mountNotificationPanel(wrapper, bell, true);
  });
  panel.querySelector("[data-svp-notifications-close]").addEventListener("click", () => close());
  scrim?.addEventListener("click", () => close());
  settingsLink.addEventListener("click", event => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    goToSettings();
  });
  readAll.addEventListener("click", async () => {
    const previous = items.map(item => item.read);
    items.forEach(item => { item.read = true; });
    render();
    try { await patch({ action: "read-all" }); ui.toast(t("svpNtfAllRead"), { type: "success" }); }
    catch { items.forEach((item, index) => { item.read = previous[index]; }); render(); ui.toast(t("svpNtfUpdateFailed"), { type: "error" }); }
  });
  more.addEventListener("click", () => load(true));
  const syncFilter = () => {
    const selected = tabs.querySelector("[aria-selected=true]");
    const next = selected?.dataset.filter || "all";
    body.setAttribute("aria-labelledby", selected?.id || "svpNtfTabAll");
    if (next === filter) return;
    filter = next;
    render();
    if (!visibleItems().length && cursor && !pending) load(true);
  };
  tabs.addEventListener("click", () => queueMicrotask(syncFilter));
  tabs.addEventListener("keyup", syncFilter);

  listen(document, "pointerdown", event => { if (open && !insideUi(event.target)) close(false); }, true);
  listen(window, "keydown", event => {
    if (!open) return;
    if (event.key === "Escape") {
      if ([...document.querySelectorAll('[data-svp-chrome-wrapper="notifications"]:not([hidden])')].at(-1) !== panel) return;
      if (document.querySelector(".mx-menu:not([hidden]), .mu-picker")) return;
      event.preventDefault();
      close();
    } else if (event.key === "Tab" && narrow.matches && panel.contains(document.activeElement)) {
      // The bottom sheet is modal: keep focus inside it
      const focusable = [...panel.querySelectorAll("a[href], button:not(:disabled), [tabindex='0']")].filter(node => node.offsetParent !== null);
      const first = focusable[0], last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  }, true);
  panel.addEventListener("focusout", event => {
    if (!open || narrow.matches) return;
    const next = event.relatedTarget;
    if (next && !insideUi(next)) close(false);
  });
  listen(window, "resize", () => { if (open) { place(); panel.setAttribute("aria-modal", String(narrow.matches)); if (scrim) scrim.hidden = !narrow.matches; } });
  listen(narrow, "change", () => { if (open) { place(); panel.setAttribute("aria-modal", String(narrow.matches)); if (scrim) scrim.hidden = !narrow.matches; } });
  listen(window, "popstate", () => close(false));

  // ---------------------------------------------------------------- unread badge
  function refreshGuestInbox() {
    if (signedIn()) return;
    loadedAt = 0;
    items = [];
    if (open) load(false);
    else refreshCount();
  }
  listen(document, "svp-guest-follows-change", refreshGuestInbox);
  listen(window, "storage", event => {
    if (!event.key || event.key === "svp-guest-follows" || event.key === "svp-guest-id") refreshGuestInbox();
  });
  let guestPreferences;
  listen(document, "svp-settings-change", () => {
    const preferences = window.SVPSettings.get().notifications;
    const key = String(preferences.uploads) + String(preferences.posts);
    if (guestPreferences !== key) {
      guestPreferences = key;
      refreshGuestInbox();
    }
  });
  function schedule() {
    clearInterval(pollTimer);
    pollTimer = setInterval(() => { if (!quiet()) refreshCount(); else setUnread(unread); }, POLL_MS);
  }
  listen(document, "visibilitychange", () => { if (!document.hidden && !quiet()) refreshCount(); });
  listen(document, "svp-settings-change", () => { setUnread(unread); if (open) quietNote.hidden = !quiet(); });
  listen(document, "mx-locale", () => { setUnread(unread); if (open) render(); });
  if (duplicate) openPanel();
  else Promise.resolve(window.SVPSettings?.ready).finally(() => { refreshCount(); schedule(); });
})();
