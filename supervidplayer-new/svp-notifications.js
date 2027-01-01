/*!
 * New SuperVidPlayer notifications: a wrapper under the bell with tabs, groups by day, and a menu for every notification.
 * svp-topbar.js uses it. Notification settings opens that part of Settings.
 */
import { bindTopbarButton, closeAll, closeLayer, closeOrphans, openLayer, toggle, uniqueId } from "./svp-popover.js";

const ui = window.MunetiosExpressive;
const API = "/api/supervidplayer/notifications";
const t = (key, vars) => ui.t(key, vars);

function el(tag, className, children = []) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...[].concat(children));
  return node;
}
function iconButton(icon, label) {
  const node = el("button", "mx-icon-btn", ui.icon(icon));
  node.type = "button";
  node.setAttribute("aria-label", label);
  return node;
}
const safeImage = (url) => (/^(data:image\/(png|jpeg|webp|gif);base64,|\/(?!\/)|https:)/i.test(url || "") ? url : "");

/* ------------------------------------------------------------- one notification */
// Every page is this SuperVidPlayer's. A comment's link has &lc=, which shows that comment.
function destination(item) {
  const pages = window.SVPPages;
  const channel = item.channelId || item.channel?.id || "";
  const short = item.video?.kind === "short";
  const comment = item.comment && { lc: item.comment.id };
  if ((item.type === "guidelines" || item.type === "draft-published") && channel) return pages.yours({ channel, ...(short && { show: "shorts" }) });
  if (item.video && !INVITES[item.type]) return short && !comment ? pages.shorts({ v: item.video.id }) : pages.watch({ v: item.video.id, ...comment });
  if (item.post && channel) return pages.channel({ c: channel, tab: "posts", post: item.post.id, ...(comment && { comments: "1", ...comment }) });
  if (channel) return pages.channel({ c: channel });
  return pages.settings({ section: "notifications" });
}
// What asks for an answer: a click opens a dialog for it instead of a page
const INVITES = {
  collaboration: { about: "svpInvCollabAbout", path: "/studio/collaborations", body: (item) => ({ channelId: item.forChannelId, videoId: item.video?.id }), no: "decline" },
  "channel-invite": { about: "svpInvChannelAbout", path: "/channel/permissions", body: (item) => ({ channelId: item.channelId }), no: "decline" },
  transfer: { about: "svpInvTransferAbout", path: "/channel/transfer", body: (item) => ({ channelId: item.channelId }), no: "cancel" },
};
/** Asks for the answer to an invitation. `done()` runs once it has one, or can't have one anymore. */
async function openInvite(item, returnTo, done) {
  const { openDialog, request, whatFailed } = await import("./svp-search.js");
  const invite = INVITES[item.type];
  const button = (icon, key, className) => {
    const node = el("button", className, [ui.icon(icon), el("span", "", t(key))]);
    node.type = "button";
    return node;
  };
  const answers = [["x", "svpDecline", "mx-btn", invite.no], ["check", "svpAccept", "mx-btn mx-btn-filled", "accept"]].map(([icon, key, className, action]) => {
    const node = button(icon, key, className);
    node.addEventListener("click", async () => {
      for (const one of answers) one.disabled = true;
      error.textContent = "";
      try {
        await request(invite.path, { method: "POST", body: { ...invite.body(item), action } });
        ui.toast(t(action === "accept" ? "svpInvAccepted" : "svpInvDeclined"), { icon });
      } catch (problem) {
        console.error("SuperVidPlayer could not answer the invitation", problem);
        const gone = problem.status === 404 || problem.code === "transfer_unavailable";
        if (!gone) {
          error.textContent = whatFailed("svpErrInvite", problem);
          for (const one of answers) one.disabled = false;
          return;
        }
        ui.toast(t("svpInvGone"), { type: "error" });
      }
      window.MunetiosUI.closeModal(modal);
      done();
    });
    return node;
  });
  const error = el("p", "svp-dialog-error");
  error.setAttribute("role", "alert");
  const channel = el("p", "svp-ntf-invite");
  channel.dir = "auto";
  channel.textContent = item.type === "collaboration" ? "" : nameOf(item);
  channel.hidden = !channel.textContent;
  const modal = openDialog("svpInviteModal", TYPE_ICONS[item.type], describe(item), [channel, el("p", "svp-search-explain", t(invite.about)), error], answers, returnTo);
  if (item.type === "collaboration" || channel.textContent) return;
  try { // these notifications don't say which channel it is
    channel.textContent = (await request(`/channel?${new URLSearchParams({ key: item.channelId, limit: "1" })}`)).channel?.name || "";
    channel.hidden = !channel.textContent;
  } catch (problem) { console.error("SuperVidPlayer could not load the channel's name", problem); }
}

const nameOf = (item) => item.actor?.name || item.channel?.name || "";
function describe(item) {
  const name = nameOf(item);
  const comment = item.comment?.content ? `: ${item.comment.content}` : "";
  switch (item.type) {
    case "video":
    case "short": return item.video?.title || t("svpNtfNewVideo", { name });
    case "post": return item.post?.content?.trim() || t("svpNtfNewPost", { name });
    case "comment": return t("svpNtfCommented", { name }) + comment;
    case "reply": return t("svpNtfReplied", { name }) + comment;
    case "mention": return t("svpNtfMentioned", { name }) + comment;
    case "collaboration": return t("svpNtfCollaboration", { name, title: item.video?.title || "" });
    case "transfer": return t("svpTransferOwnership");
    case "channel-invite": return t("svpInvite");
    case "draft-published": return t("svpNtfDraftPublished", { name: item.video?.title || "" });
    case "guidelines": return t(item.action === "blocked" ? "svpNtfGuidelinesBlocked" : "svpNtfGuidelinesLimited", { name: item.video?.title || "" });
    default: return item.reason || t("notifications");
  }
}
const TYPE_ICONS = {
  video: "video", short: "zap", post: "message-square", comment: "message-circle", reply: "message-circle", mention: "at-sign",
  collaboration: "users", "channel-invite": "users", transfer: "users", guidelines: "shield-alert", "draft-published": "link",
};
const FILTERS = {
  all: ["svpNtfAll", () => true],
  unread: ["svpNtfUnreadTab", (item) => !item.read],
  videos: ["svpNtfVideos", (item) => item.type === "video" || item.type === "short"],
  posts: ["svpNtfPosts", (item) => item.type === "post"],
  mentions: ["svpNtfMentions", (item) => ["comment", "reply", "mention"].includes(item.type)],
};

function timeAgo(value) {
  const seconds = Math.round((new Date(value) - Date.now()) / 1000);
  if (!Number.isFinite(seconds)) return "";
  const format = new Intl.RelativeTimeFormat(ui.locale, { numeric: "auto" });
  for (const [unit, size] of [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]]) {
    if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit);
  }
  return format.format(seconds, "second");
}
function dayGroup(value) {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const at = new Date(value);
  if (at >= midnight) return "today";
  midnight.setDate(midnight.getDate() - 6);
  return at >= midnight ? "svpNtfThisWeek" : "svpNtfEarlier";
}

function preview(item) {
  const box = el("span", "svp-ntf-preview");
  box.setAttribute("aria-hidden", "true");
  const icon = TYPE_ICONS[item.type] || "bell";
  const thumbnail = safeImage(item.video?.thumbnail || item.post?.image);
  const picture = thumbnail || safeImage((item.actor || item.channel)?.profilePictureUrl);
  const plain = () => {
    box.className = "svp-ntf-preview is-round";
    const initial = nameOf(item) && Array.from(nameOf(item))[0].toUpperCase();
    box.replaceChildren(...(initial ? [initial, el("span", "svp-ntf-type", ui.icon(icon))] : [ui.icon(icon)]));
  };
  if (!picture) return plain(), box;
  const image = el("img");
  image.alt = "";
  image.loading = "lazy";
  image.addEventListener("error", plain, { once: true });
  image.src = picture;
  if (!thumbnail) box.classList.add("is-round");
  else if (item.type === "short" || item.video?.kind === "short") box.classList.add("is-short");
  box.append(image, el("span", "svp-ntf-type", ui.icon(icon)));
  return box;
}

/* ------------------------------------------------------------- the panel */
// Notification quiet hours: the bell doesn't show a number
const quiet = () => window.SVPWellbeing?.isQuiet() === true;

export default function setUpNotifications() {
  let signedIn = false;
  let items = [];
  let cursor = null;
  let unread = 0;
  let state = "ready"; // ready, loading or failed
  let run = 0; // answers for an earlier account or an earlier load are ignored
  const views = new Set(); // the open panels: { own, filter, count, readAll, tabs, body }
  const lacks = (view) => !items.some(FILTERS[view.filter][1]);

  async function call(query = "") {
    const response = await fetch(API + query, { cache: "no-store", signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error(`Notifications returned ${response.status}`);
    return response.json();
  }
  async function patch(body) {
    const response = await fetch(API, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      keepalive: true, // finishes while another page opens
    });
    if (!response.ok) throw new Error(`Notifications returned ${response.status}`);
    const data = await response.json();
    if (Number.isFinite(data.unreadCount)) setUnread(data.unreadCount);
  }

  function setUnread(count) {
    unread = Math.max(0, Number(count) || 0);
    const bell = document.getElementById("notificationsBtn");
    const badge = document.getElementById("notificationsBadge");
    const short = new Intl.NumberFormat(ui.locale, { notation: "compact" }).format(unread);
    if (badge) {
      badge.hidden = !unread || quiet();
      badge.textContent = unread ? short : "";
    }
    if (bell) {
      bell.dataset.mxI18nLabel = unread ? "svpNtfBellUnread" : "notifications";
      bell.dataset.mxI18nName = new Intl.NumberFormat(ui.locale).format(unread);
      ui.translate(bell);
    }
    for (const view of views) {
      view.count.hidden = !unread;
      view.count.textContent = short;
      view.readAll.disabled = !unread;
    }
  }

  async function load(more) {
    if (!signedIn) return render();
    const current = ++run;
    state = "loading";
    render();
    try {
      const data = await call(more && cursor ? `?cursor=${encodeURIComponent(cursor)}` : "");
      if (current !== run) return;
      const incoming = data.notifications || [];
      const known = new Set(items.map((item) => item.id));
      items = more ? items.concat(incoming.filter((item) => !known.has(item.id))) : incoming;
      cursor = data.nextCursor || null;
      state = "ready";
      setUnread(data.unreadCount);
    } catch (error) {
      if (current !== run) return;
      console.error("SuperVidPlayer could not load notifications", error);
      state = "failed";
    }
    render();
    // A tab with nothing in it yet keeps reading until it finds something or reaches the end
    if (state === "ready" && cursor && [...views].some(lacks)) void load(true);
  }

  /* --------------------------------------------------- actions */
  async function change(update, body) {
    const before = items;
    const count = unread;
    update();
    render();
    try {
      await patch(body);
      return true;
    } catch (error) {
      console.error("SuperVidPlayer could not update the notification", error);
      items = before;
      setUnread(count);
      render();
      ui.toast(t("svpNtfUpdateFailed"), { type: "error" });
      return false;
    }
  }
  const replace = (item, read) => {
    items = items.map((other) => (other.id === item.id ? { ...other, read } : other));
    setUnread(unread + (read ? -1 : 1));
  };
  const markRead = (item, read) => change(() => replace(item, read), { action: read ? "read" : "unread", notificationId: item.id });
  async function markAllRead() {
    if (await change(() => { items = items.map((item) => ({ ...item, read: true })); setUnread(0); }, { action: "read-all" })) ui.toast(t("svpNtfAllRead"), { icon: "check-check" });
  }
  async function remove(item) {
    if (await change(() => { items = items.filter((other) => other.id !== item.id); if (!item.read) setUnread(unread - 1); }, { action: "delete", notificationId: item.id })) ui.toast(t("svpNtfRemoved"), { type: "success" });
  }
  async function mute(item) {
    const { channelId } = item;
    if (!await change(() => { items = items.filter((other) => other.channelId !== channelId); }, { action: "mute", channelId })) return;
    ui.toast(t("svpNtfMuted", { name: item.channel?.name || nameOf(item) }), {
      icon: "bell-off",
      actions: [{ label: t("undo"), onClick: async () => {
        try {
          await patch({ action: "unmute", channelId });
          void load(false);
        } catch { ui.toast(t("svpNtfUpdateFailed"), { type: "error" }); }
      } }],
    });
  }

  /* --------------------------------------------------- menus inside the panel */
  // entries: [icon, label, action, danger]; without an action it doesn't do anything yet
  function openMenu(view, button, focus, entries) {
    const panel = el("div", "mx-menu svp-topbar-menu svp-ntf-menu");
    panel.setAttribute("role", "menu");
    panel.setAttribute("aria-label", button.getAttribute("aria-label"));
    const layer = openLayer({ anchor: () => button, panel, parent: view.own.layer, focus });
    panel.append(...entries.map(([icon, label, action, danger]) => {
      const item = el("button", `mx-menu-item${danger ? " is-danger" : ""}`, [ui.icon(icon), el("span", "svp-menu-text", label)]);
      item.type = "button";
      item.setAttribute("role", "menuitem");
      if (action) item.addEventListener("click", () => { closeLayer(layer, true); action(); });
      return item;
    }));
    layer.place(layer);
    if (focus) panel.querySelector("button").focus({ preventScroll: true });
    return layer;
  }
  const rowMenu = (item) => [
    item.read ? ["mail", t("svpNtfMarkUnread"), () => markRead(item, false)] : ["mail-open", t("svpMarkRead"), () => markRead(item, true)],
    ...(item.channelId ? [["bell-off", nameOf(item) ? t("svpNtfMuteChannelNamed", { name: item.channel?.name || nameOf(item) }) : t("svpNtfMuteChannel"), () => mute(item)]] : []),
    ["trash-2", t("remove"), () => remove(item), true],
  ];
  const panelMenu = () => [
    ...(unread ? [["check-check", t("svpNtfMarkAllRead"), markAllRead]] : []),
    ["refresh-cw", t("svpRefresh"), () => load(false)],
    ["settings", t("svpNtfSettings"), () => { closeAll(); window.SVPPages.go(window.SVPPages.settings({ section: "notifications" })); scrollTo({ top: 0, behavior: "instant" }); }],
  ];

  /* --------------------------------------------------- drawing */
  function row(view, item) {
    const text = describe(item);
    const title = el("span", "svp-ntf-title", text);
    title.dir = "auto";
    const meta = el("span", "svp-menu-sub svp-ntf-meta");
    if (nameOf(item)) meta.append(el("bdi", "", nameOf(item)));
    const time = el("time", "", timeAgo(item.createdAt));
    const date = new Date(item.createdAt);
    if (Number.isFinite(+date)) {
      time.dateTime = date.toISOString();
      time.title = new Intl.DateTimeFormat(ui.locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
    }
    meta.append(time);
    const link = el("a", "svp-ntf-link", [preview(item), el("span", "svp-menu-text", [title, meta])]);
    link.href = destination(item);
    link.addEventListener("click", (event) => {
      const to = link.getAttribute("href");
      if (!to.startsWith(window.SVPPages.base) || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault(); // it's a page of this site, so it doesn't load again
      if (INVITES[item.type]) return void openInvite(item, document.getElementById("notificationsBtn"), () => {
        items = items.filter((other) => other.id !== item.id);
        render();
        patch({ action: "delete", notificationId: item.id }).catch(() => {}).finally(() => load(false)); // some are gone already
      }).catch((error) => { console.error("SuperVidPlayer could not open the invitation", error); ui.toast(`${t("svpErrOpenInvite")} ${t("svpTryAgain")}`, { type: "error" }); });
      closeAll();
      window.SVPPages.go(to);
      scrollTo({ top: 0, behavior: "instant" });
    });
    if (!item.read) {
      const dot = el("span", "svp-unread-dot");
      dot.setAttribute("role", "img");
      dot.setAttribute("aria-label", t("svpNtfUnread"));
      link.append(dot);
      link.addEventListener("click", () => {
        patch({ action: "read", notificationId: item.id }).catch(() => {});
        replace(item, true); // for a click that opens a new tab
        queueMicrotask(render);
      });
    }
    const options = iconButton("ellipsis-vertical", t("svpNtfMoreFor", { name: text }));
    options.setAttribute("aria-haspopup", "menu");
    options.setAttribute("aria-expanded", "false");
    options.addEventListener("click", (event) => toggle(event, options, (focus) => openMenu(view, options, focus, rowMenu(item))));
    const node = el("li", `svp-ntf-row${item.read ? "" : " is-unread"}`, [link, options]);
    node.dataset.id = item.id;
    return node;
  }

  function stateNodes(shown, filter) {
    if (state === "loading") {
      const status = el("span", "mx-visually-hidden", t("loading"));
      status.setAttribute("role", "status");
      if (shown) return [status];
      return [status, ...[0, 1, 2, 3].map(() => {
        const bones = el("div", "svp-ntf-skeleton", [el("span", "mx-skeleton"), el("span", "", [el("span", "mx-skeleton"), el("span", "mx-skeleton")])]);
        bones.setAttribute("aria-hidden", "true");
        return bones;
      })];
    }
    const action = (icon, key, more) => {
      const button = el("button", "mx-btn svp-ntf-load", [ui.icon(icon), t(key)]);
      button.type = "button";
      button.addEventListener("click", () => void load(more));
      return button;
    };
    const empty = (icon, title, body, extra = []) => {
      const mark = el("span", "mx-shape mx-shape-cookie", ui.icon(icon));
      mark.setAttribute("aria-hidden", "true");
      return [el("div", "mx-empty", [mark, el("h3", "", title), ...(body ? [el("p", "svp-menu-sub", body)] : []), ...extra])];
    };
    if (state === "failed") return empty("circle-alert", t("svpNtfLoadFailed"), "", [action("refresh-cw", "retry", shown > 0)]);
    if (cursor) return [action("chevron-down", "svpNtfLoadMore", true)];
    if (shown) return [];
    return filter === "all" || filter === "unread" ? empty("bell", t("svpNtfEmptyTitle"), t("svpNtfEmptyBody")) : empty("inbox", t("svpNtfEmptyFilter"));
  }

  function render() {
    views.forEach(draw);
    closeOrphans();
  }

  function draw(view) {
    const { body, filter } = view;
    // Drawing again keeps the focus and the place in the list
    const focused = document.activeElement?.closest?.(".svp-ntf-row");
    const wasOptions = document.activeElement?.matches(".svp-ntf-row > button");
    const position = focused && [...body.querySelectorAll(".svp-ntf-row")].indexOf(focused);
    const hadFocus = body.contains(document.activeElement);
    const scroll = body.scrollTop;

    const shown = items.filter(FILTERS[filter][1]);
    const nodes = [];
    for (const group of ["today", "svpNtfThisWeek", "svpNtfEarlier"]) {
      const rows = shown.filter((item) => dayGroup(item.createdAt) === group);
      if (rows.length) nodes.push(el("h3", "svp-ntf-day", t(group)), el("ul", "svp-ntf-list", rows.map((item) => row(view, item))));
    }
    body.replaceChildren(...nodes, ...stateNodes(shown.length, filter));
    body.setAttribute("aria-busy", String(state === "loading"));
    body.scrollTop = scroll;
    if (hadFocus && !body.contains(document.activeElement)) {
      const rows = [...body.querySelectorAll(".svp-ntf-row")];
      const next = focused && (rows.find((node) => node.dataset.id === focused.dataset.id) || rows[Math.min(position, rows.length - 1)]);
      (next?.querySelector(wasOptions ? ":scope > button" : ".svp-ntf-link") || view.tabs.querySelector("[aria-selected=true]")).focus({ preventScroll: true });
    }
  }

  function choose(view, tab) {
    if (view.filter === tab.dataset.filter) return;
    view.filter = tab.dataset.filter;
    view.body.setAttribute("aria-labelledby", tab.id);
    view.body.scrollTop = 0;
    render();
    if (state === "ready" && cursor && lacks(view)) void load(true);
  }

  bindTopbarButton("notificationsBtn", (own) => {
    const view = { own, filter: "all" };
    const title = el("h2", "", t("notifications"));
    title.id = uniqueId("svpNtfTitle");
    const count = el("span", "svp-ntf-count");
    count.setAttribute("aria-hidden", "true");
    const readAll = iconButton("check-check", t("svpNtfMarkAllRead"));
    readAll.dataset.tooltip = t("svpNtfMarkAllRead");
    readAll.classList.add("svp-ntf-read-all");
    readAll.addEventListener("click", () => void markAllRead());
    const options = iconButton("ellipsis-vertical", t("more"));
    options.id = uniqueId("svpNtfMore");
    options.setAttribute("aria-haspopup", "menu");
    options.setAttribute("aria-expanded", "false");
    options.addEventListener("click", (event) => toggle(event, options, (focus) => openMenu(view, options, focus, panelMenu())));

    const tabs = el("div", "mx-tabs svp-ntf-tabs", Object.entries(FILTERS).map(([name, [key]]) => {
      const tab = el("button", "", t(key));
      tab.type = "button";
      tab.id = uniqueId(`svpNtfTab-${name}`);
      tab.dataset.filter = name;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(name === "all"));
      tab.tabIndex = name === "all" ? 0 : -1;
      if (name === "all") tab.dataset.autofocus = "";
      return tab;
    }));
    tabs.setAttribute("aria-label", t("svpNtfFilter"));
    const pick = (event) => {
      const tab = event.target.closest("[role=tab]");
      if (!tab) return;
      tab.scrollIntoView({ block: "nearest", inline: "nearest" });
      choose(view, tab);
    };
    tabs.addEventListener("click", pick);
    // The arrow keys select a tab, then move the focus to it
    tabs.addEventListener("focusin", (event) => { if (event.target.getAttribute("aria-selected") === "true") pick(event); });

    const body = el("div", "svp-ntf-body");
    body.setAttribute("role", "tabpanel");
    body.setAttribute("aria-labelledby", tabs.firstElementChild.id);
    const panel = el("div", "svp-popover svp-ntf-panel", [el("header", "svp-ntf-header", [title, count, el("span", "svp-ntf-actions", [readAll, options])]), tabs, body]);
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-labelledby", title.id);
    Object.assign(view, { count, readAll, tabs, body });
    views.add(view);
    setUnread(unread);
    render();
    return { panel, live: true, onOpen() { views.add(view); setUnread(unread); void load(false); }, onClose: () => views.delete(view) };
  });

  return {
    setSignedIn(value) {
      signedIn = value;
      run++;
      items = [];
      cursor = null;
      state = "ready";
      setUnread(0);
      if (views.size) void load(false);
      else if (value) void this.refresh();
    },
    async refresh() {
      if (!signedIn) return;
      const current = run;
      try {
        const data = await call("?count=1");
        if (current === run) setUnread(data.unreadCount);
      } catch { /* keeps the last count */ }
    },
  };
}
