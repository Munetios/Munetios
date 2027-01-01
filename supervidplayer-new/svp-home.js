/*!
 * New SuperVidPlayer Home. bootstrap.js loads it with components/home.html, so without bootstrap.js only the skeleton in index.html shows.
 *
 * The address says which feed to show: ?tab=music, or ?feed= and the id of a custom feed. Without either it's All.
 * Custom feeds and Home settings are kept in this browser; the custom feeds are the current SuperVidPlayer's too.
 * More videos load while scrolling.
 */
import { bindTopbarButton } from "./svp-popover.js";
import { openDialog, request, whatFailed } from "./svp-search.js";
import { blocksReady, bone, choiceChips, confirm, el, field, forgetHidden, iconButton, lines, own, rail, shown, textButton, videoCard } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const t = (key, vars) => ui.t(key, vars);
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };

/* ------------------------------------------------------------- tabs */
// [id, label, icon, what to ask the server for]
const TABS = [
  ["", "svpAll", "layout-grid", {}],
  ["videos", "svpVideos", "clapperboard", { tab: "videos" }],
  ["shorts", "shorts", "zap", { tab: "shorts" }],
  ["live", "live", "radio", { tab: "live" }],
  ["music", "music", "music", { category: "music" }],
  ["gaming", "gaming", "gamepad-2", { category: "gaming" }],
  ["podcasts", "podcasts", "podcast", { tab: "podcasts" }],
  ["news", "news", "newspaper", { category: "news" }],
  ["learning", "learning", "graduation-cap", { category: "education" }],
  ["mixes", "svpMixes", "list-music", { tab: "mixes" }],
  ["new", "svpNewToYou", "sparkles", { tab: "new" }],
  ["watched", "svpWatched", "history", { tab: "watched" }],
];
const ACCOUNT_TABS = ["new", "watched"]; // they come from an account's watch history
const tabs = () => TABS.filter(([id]) => id === state.tab || !(
  ACCOUNT_TABS.includes(id) && !settings.signedIn() || id === "shorts" && !options.shorts || id === "live" && !options.live));

/* ------------------------------------------------------------- custom feeds */
const FEEDS_KEY = "supervidplayer-custom-feeds";
const MOST_FEEDS = 120;
function feeds() {
  const saved = read(FEEDS_KEY);
  return Array.isArray(saved) ? saved.filter((feed) => feed && typeof feed.id === "string" && feed.id) : [];
}
const saveFeeds = (list) => localStorage.setItem(FEEDS_KEY, JSON.stringify(list));
const nameOf = (feed) => feed.name || feed.keywords || feed.channels || t("svpCustomFeed");

/* ------------------------------------------------------------- Home settings */
const OPTIONS_KEY = "svp-home-settings";
const DEFAULTS = { shorts: true, resume: true, live: true, big: true, details: true, followed: false, unwatched: false, sort: "newest", size: "medium" };
const SIZES = ["small", "medium", "large"];
function readOptions() {
  const saved = read(OPTIONS_KEY) || {};
  const values = { ...DEFAULTS };
  for (const name in DEFAULTS) if (typeof saved[name] === typeof DEFAULTS[name]) values[name] = saved[name];
  if (!SIZES.includes(values.size)) values.size = DEFAULTS.size;
  if (!["newest", "views"].includes(values.sort)) values.sort = DEFAULTS.sort;
  return values;
}
let options = readOptions();
function setOptions(changes) {
  options = { ...options, ...changes };
  try { localStorage.setItem(OPTIONS_KEY, JSON.stringify(options)); } catch { /* storage is full or blocked: kept until this page closes */ }
  applyOptions(changes);
}
function applyOptions(changes) {
  drawTabs();
  document.dispatchEvent(new Event("svp-home-state")); // open wrappers show the same choices
  if ("followed" in changes || "sort" in changes || "unwatched" in changes && settings.signedIn()) return reload();
  drawShape();
  if (["shorts", "resume", "live", "unwatched"].some((name) => name in changes)) redraw();
}
function guestWatched() {
  const saved = read("svp-guest-history-watch");
  return new Set(Array.isArray(saved) ? saved.map((item) => item?.id) : []);
}
/** What the server doesn't leave out itself. */
function wanted() {
  const watched = options.unwatched && !settings.signedIn() ? guestWatched() : null;
  return (video) => shown(video, "home") && !watched?.has(String(video.id))
    && (options.live || state.tab === "live" || video.kind !== "live" && !(video.premiere === true && video.premiereStartsInMs > 0));
}

/* ------------------------------------------------------------- the address */
let parts = null;
let state = { tab: "", feed: null };
const searching = () => window.SVPPages.page() !== "home"; // on another page
function readAddress() {
  const params = new URLSearchParams(location.search);
  const feed = feeds().find(({ id }) => id === params.get("feed")) || null;
  return { feed, tab: !feed && TABS.some(([id]) => id === params.get("tab")) ? params.get("tab") : "" };
}
const keyOf = ({ tab, feed }) => (feed ? `feed=${feed.id}` : `tab=${tab}`);
function go(params) {
  const link = window.SVPPages.home(params);
  if (link !== location.pathname + location.search) window.SVPPages.go(link);
}

/* ------------------------------------------------------------- rows that scroll sideways */
let sequence = 0;
/** A section across the whole grid, with its own row of cards. */
function rowOf(name, icon, heading, list, cards, tools = []) {
  const title = el("h2", "", [ui.icon(icon), el("span", "", heading)]);
  title.id = `svpHomeRow${++sequence}`;
  const back = iconButton("svp-rail-btn", "chevron-left", t("previous"));
  const next = iconButton("svp-rail-btn", "chevron-right", t("next"));
  const row = el("ul", list, cards);
  const section = el("section", "", [el("div", "svp-home-row-head", [title, el("div", "svp-home-row-tools", [...tools, back, next])]), row]);
  section.setAttribute("aria-labelledby", title.id);
  rail(row, back, next);
  const item = el("li", `svp-home-row is-${name}`, section);
  return item;
}

/* ------------------------------------------------------------- drawing */
let pages = []; // what the server sent for the feed on screen
let resume = null; // unfinished videos: null until they've loaded
let loading = null; // the AbortController of the request under way
let cursor = null;
let stuck = false; // loading more failed, so only the button tries again
let drawnKey = null;
const seen = new Map(); // feed -> its pages, so going back to one shows it right away

const onlyShorts = () => state.tab === "shorts";
function drawShape() {
  parts.list.className = onlyShorts() ? "svp-results-shorts is-grid" : `svp-home-videos is-${options.size}${options.big ? " has-big" : ""}${options.details ? "" : " no-about"}`;
}

let updateTabs = () => {};
function drawTabs() {
  const chip = (id, icon, label, chosen, params) => {
    const button = textButton("mx-chip", icon, label);
    button.value = id;
    button.setAttribute("aria-pressed", String(chosen));
    button.addEventListener("click", () => go(params));
    return button;
  };
  const sign = JSON.stringify([ui.locale, tabs().map(([id]) => id), feeds().map((feed) => [feed.id, nameOf(feed)])]);
  if (parts.tabs.sign === sign) { // only the chosen one is another
    for (const button of parts.tabs.querySelectorAll(".mx-chip")) button.setAttribute("aria-pressed", String(state.feed ? button.value === state.feed.id : button.value === state.tab));
    return updateTabs();
  }
  parts.tabs.sign = sign;
  const focused = parts.tabs.contains(document.activeElement) ? document.activeElement.value : undefined;
  const at = parts.tabs.scrollLeft;
  parts.tabs.replaceChildren(
    ...tabs().map(([id, key, icon]) => chip(id, icon, t(key), !state.feed && id === state.tab, id ? { tab: id } : {})),
    ...feeds().map((feed) => {
      const button = chip(feed.id, "rss", "", state.feed?.id === feed.id, { feed: feed.id });
      button.lastChild.replaceWith(own(nameOf(feed)));
      const remove = iconButton("svp-feed-remove", "x", t("svpFeedRemoveNamed", { name: nameOf(feed) }));
      remove.addEventListener("click", () => askRemove(feed));
      return el("span", "svp-feed-tab", [button, remove]);
    }),
  );
  parts.tabs.scrollLeft = at;
  if (focused !== undefined) [...parts.tabs.querySelectorAll(".mx-chip")].find((item) => item.value === focused)?.focus({ preventScroll: true });
  updateTabs();
}
function showTab() {
  const chosen = parts.tabs.querySelector('[aria-pressed="true"]');
  if (!chosen) return;
  const box = (chosen.closest(".svp-feed-tab") || chosen).getBoundingClientRect();
  const row = parts.tabs.getBoundingClientRect();
  if (box.left < row.left || box.right > row.right) parts.tabs.scrollLeft += box.left - row.left - (row.width - box.width) / 2;
}
function drawFeed() {
  const { feed } = state;
  parts.feed.hidden = !feed;
  if (!feed) return parts.feed.replaceChildren();
  const edit = textButton("mx-btn", "pencil", t("svpEditFeed"));
  edit.addEventListener("click", () => openFeed(feed, edit));
  const remove = textButton("mx-btn svp-feed-delete", "trash-2", t("svpFeedRemove"));
  remove.addEventListener("click", () => askRemove(feed, remove));
  const about = [feed.description, feed.keywords, feed.channels].filter(Boolean).join(" · ");
  const note = about ? el("p", "svp-result-about", about) : null;
  if (note) note.dir = "auto";
  parts.feed.replaceChildren(el("div", "svp-result-text", [el("h2", "", own(nameOf(feed))), note]), el("div", "svp-home-row-tools", [edit, remove]));
}

const cards = () => parts.list.querySelectorAll(":scope > [data-video]").length;
function place(row, after) {
  const items = [...parts.list.children].filter((item) => item.dataset.video);
  if (items.length > after) items[after].before(row);
  else parts.list.append(row);
}
function drawPage(page) {
  const want = wanted();
  parts.list.append(...page.videos.filter(want).map((video) => videoCard(video, onlyShorts(), "home")));
  const shorts = options.shorts && !onlyShorts() ? page.shorts.filter(want) : [];
  if (shorts.length) {
    const hide = iconButton("", "eye-off", t("svpHideShorts"));
    hide.addEventListener("click", () => {
      setOptions({ shorts: false });
      ui.toast(t("svpShortsHidden"), { icon: "eye-off", actions: [{ label: t("undo"), onClick: () => setOptions({ shorts: true }) }] });
    });
    place(rowOf("shorts", "zap", t("shorts"), "svp-results-shorts", shorts.map((video) => videoCard(video, true, "home")), [hide]), 7);
  }
}
function drawResume() {
  parts.list.querySelector(":scope > .is-resume")?.remove();
  if (!options.resume || state.tab || state.feed || !cards()) return;
  const videos = (resume || []).filter(wanted());
  if (videos.length) place(rowOf("resume", "history", t("svpContinueWatching"), "svp-home-resume", videos.map((video) => videoCard(video, false, "home"))), 13);
}
async function loadResume() {
  if (resume || !settings.signedIn() || state.tab || state.feed) return;
  resume = [];
  try {
    const data = await request("/library/history?unfinished=1&size=20");
    resume = (data.videos || []).filter((video) => !video.unavailable);
    if (!searching()) drawResume();
  } catch (error) {
    resume = null;
    console.error("SuperVidPlayer could not load the unfinished videos", error);
  }
}

const SKELETONS = {
  video: () => el("li", "svp-result svp-home-card svp-home-bone liquid-glass", [bone("svp-result-thumb"), el("div", "svp-home-info", [bone("mx-avatar mx-avatar-sm"), lines("is-title", "is-short", "is-name")])]),
  short: () => el("li", "svp-result svp-result-short svp-home-bone", [bone("svp-result-thumb"), lines("is-title", "is-short")]),
};
function addSkeletons(amount) {
  const bones = Array.from({ length: amount }, SKELETONS[onlyShorts() ? "short" : "video"]);
  for (const item of bones) item.setAttribute("aria-hidden", "true");
  parts.list.append(...bones);
}
function message(icon, heading, text, action) {
  const mark = el("span", "mx-shape mx-shape-cookie", ui.icon(icon));
  mark.setAttribute("aria-hidden", "true");
  const box = el("div", "mx-empty", [mark, el("h3", "", heading), text ? el("p", "", text) : null, action || null]);
  if (icon === "cloud-off") window.SVPPages.offline(box);
  parts.message.replaceChildren(box);
  parts.message.hidden = false;
  parts.status.textContent = box.querySelector("h3").textContent;
}
function done() {
  loading = null;
  for (const item of parts.list.querySelectorAll(".svp-home-bone")) item.remove();
  parts.body.removeAttribute("aria-busy");
  parts.refresh.classList.remove("is-busy");
  parts.pull.classList.remove("is-busy");
}
function finish() {
  for (const row of parts.list.querySelectorAll(".svp-home-row")) row.hidden = !row.querySelector("li");
  const rows = parts.list.querySelectorAll(".svp-home-row:not([hidden])").length;
  parts.message.hidden = true;
  if (!cards() && !rows && !cursor) {
    if (options.followed && !state.feed) {
      const all = textButton("mx-btn mx-btn-filled", "users", t("svpShowAllChannels"));
      all.addEventListener("click", () => setOptions({ followed: false }));
      message("users", t("svpNoFollowedVideos"), t("svpNoFollowedVideosBody"), all);
    } else if (state.feed) {
      const edit = textButton("mx-btn mx-btn-filled", "pencil", t("svpEditFeed"));
      edit.addEventListener("click", () => openFeed(state.feed, edit));
      message("rss", t("svpNoMatchingVideos"), t("svpFeedEmptyBody"), edit);
    } else message("clapperboard", t("svpExploreEmpty"), t("svpExploreEmptyBody"));
  } else parts.status.textContent = "";
  // Asks again whether the end is in view, since what just loaded may not fill the screen
  watcher.disconnect();
  if (cursor) watcher.observe(parts.end);
}
const watcher = new IntersectionObserver((entries) => {
  if (entries.some((entry) => entry.isIntersecting) && cursor && !stuck) void more();
}, { rootMargin: "800px" });

/* ------------------------------------------------------------- loading */
async function fetchPage(from, signal) {
  await Promise.all([settings.ready, blocksReady()]);
  const { feed, tab } = state;
  const params = new URLSearchParams(feed
    ? { tab: "custom", keywords: feed.keywords || "", excludedKeywords: feed.excludedKeywords || "", channels: feed.channels || "", sort: feed.sort || "newest" }
    : { ...TABS.find(([id]) => id === tab)[3], sort: options.sort });
  if (options.followed && !feed) params.set("followed", "1");
  if ((options.unwatched || feed?.hideWatched) && tab !== "watched") params.set("hideWatched", "1");
  if (from) params.set("cursor", from);
  settings.apply(params);
  let guest = null; // finds the channels a guest follows
  if (!settings.signedIn()) try { guest = localStorage.getItem("svp-guest-id"); } catch { /* storage is blocked */ }
  const response = await fetch(`/api/supervidplayer/home?${params}`, {
    cache: "no-store",
    headers: guest ? { "X-SVP-Guest-Id": guest } : {},
    signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
  });
  if (!response.ok) throw new Error(`/home returned ${response.status}`);
  const data = await response.json();
  return { videos: data.videos || [], shorts: !from && !feed && data.shorts || [], next: data.nextCursor || null };
}
async function more() {
  if (loading) return;
  const first = !pages.length;
  const mine = loading = new AbortController();
  stuck = false;
  parts.message.hidden = true;
  addSkeletons(first ? 9 : 4);
  parts.body.setAttribute("aria-busy", "true");
  if (first) parts.status.textContent = t("loading");
  const from = cursor;
  try {
    const page = await fetchPage(from, mine.signal);
    if (loading !== mine) return;
    cursor = page.next && page.next !== from ? String(page.next) : null;
    pages.push({ ...page, next: cursor });
    done();
    drawPage(page);
    if (first) { drawResume(); void loadResume(); }
    finish();
  } catch (error) {
    if (loading !== mine) return;
    console.error("SuperVidPlayer could not load Home", error);
    done();
    stuck = true;
    const retry = textButton("mx-btn mx-btn-filled", "refresh-cw", t("svpRetry"));
    retry.dataset.svpRetry = "";
    retry.addEventListener("click", () => { document.getElementById("svpHomeTitle").focus({ preventScroll: true }); void more(); });
    message("cloud-off", t(first ? "svpPageFailed" : "errVideosLoad"), t("svpCheckConnection"), retry);
  }
}
/** Draws what's loaded already again, for example after a choice in Home settings. */
function redraw() {
  if (searching()) { drawnKey = null; return; }
  if (!pages.length) return; // the first ones are still loading, or couldn't load
  const busy = Boolean(loading);
  parts.list.replaceChildren();
  pages.forEach(drawPage);
  drawResume();
  if (busy) addSkeletons(4);
  else finish();
}
/** Refresh, or pulling the page down. `button` turns until it's done. */
function again(button) {
  button.classList.add("is-busy");
  void window.SVPPages.refresh(() => { reload(); button.classList.add("is-busy"); }, pages.length > 0).finally(() => { if (!loading) button.classList.remove("is-busy"); });
}
function reload() {
  seen.clear();
  resume = null;
  drawnKey = null;
  show();
}

function show() {
  if (searching()) { // another page
    if (loading) { loading.abort(); done(); }
    watcher.disconnect();
    panel.close();
    return;
  }
  state = readAddress();
  drawTabs();
  showTab();
  drawFeed();
  document.title = "SuperVidPlayer";
  const key = keyOf(state);
  if (key === drawnKey && pages.length) { // back from another page
    void loadResume(); // only if the history changed
    return void finish();
  }
  loading?.abort();
  watcher.disconnect();
  done();
  drawnKey = key;
  drawShape();
  parts.list.replaceChildren();
  parts.message.hidden = true;
  stuck = false;
  pages = seen.get(key) || [];
  seen.set(key, pages);
  cursor = pages.at(-1)?.next || null;
  if (!pages.length) return void more();
  pages.forEach(drawPage);
  drawResume();
  finish();
}

/* ------------------------------------------------------------- adding, changing and removing custom feeds */
export function openFeed(feed, returnTo) {
  if (!feed && feeds().length >= MOST_FEEDS) {
    return ui.toast(t("svpFeedLimit", { n: new Intl.NumberFormat(ui.locale).format(MOST_FEEDS) }), { type: "error" });
  }
  const from = feed || {};
  const inputs = {
    name: field("input", t("svpFeedName"), from.name),
    keywords: field("input", t("svpFeedKeywords"), from.keywords, t("svpFeedKeywordsHelp")),
    channels: field("input", t("svpFeedChannels"), from.channels, t("svpFeedChannelsHelp")),
    excludedKeywords: field("input", t("svpFeedExcluded"), from.excludedKeywords, t("svpFeedKeywordsHelp")),
    description: field("textarea", t("svpFeedDescribe"), from.description),
  };
  const sort = choiceChips(t("svpSortBy"), [["newest", t("svpNewest")], ["views", t("svpMostViewed")]], from.sort === "views" ? "views" : "newest");
  const watched = el("input");
  watched.type = "checkbox";
  watched.checked = Boolean(from.hideWatched);
  const error = el("p", "svp-dialog-error");
  error.setAttribute("role", "alert");
  const save = textButton("mx-btn mx-btn-filled", "check", t("svpSave"));
  const modal = openDialog("svpFeedModal", "rss", t(feed ? "svpEditFeed" : "svpAddCustomFeed"), [
    ...Object.values(inputs).map(({ box }) => box),
    el("section", "svp-dialog-group", [el("h3", "", t("svpSortBy")), sort]),
    settings.signedIn() ? el("label", "mx-check", [watched, el("span", "", t("svpFeedHideWatched"))]) : null,
    error,
  ].filter(Boolean), [save], returnTo || parts?.add);
  const problem = (key, name) => { error.textContent = t(key); inputs[name].input.focus(); };
  function submit() {
    const values = Object.fromEntries(Object.entries(inputs).map(([name, { input }]) => [name, input.value.trim()]));
    if (!values.name) return problem("svpNeedName", "name");
    if (!values.keywords && !values.channels) return problem("svpFeedNeedFilter", "keywords");
    const next = { ...from, ...values, id: from.id || crypto.randomUUID(), hideWatched: watched.checked, sort: sort.querySelector('[aria-pressed="true"]')?.value || "newest" };
    const list = feeds();
    const at = list.findIndex(({ id }) => id === next.id);
    if (at < 0) list.push(next);
    else list[at] = next;
    try { saveFeeds(list); } catch (cause) {
      console.error("SuperVidPlayer could not save the feed", cause);
      error.textContent = whatFailed("svpErrSave", cause);
      return;
    }
    window.MunetiosUI.closeModal(modal);
    ui.toast(t("svpFeedSaved", { name: next.name }), { icon: "check" });
    seen.delete(keyOf({ feed: next }));
    if (state.feed?.id === next.id) { drawnKey = null; show(); }
    else go({ feed: next.id });
  }
  save.addEventListener("click", submit);
  modal.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing || event.target.tagName !== "INPUT" || event.target.type !== "text") return;
    event.preventDefault();
    submit();
  });
}
function askRemove(feed, returnTo) {
  confirm({
    id: "svpFeedRemoveModal", icon: "trash-2", title: t("svpFeedRemoveTitle"), body: t("svpFeedRemoveBody", { name: nameOf(feed) }), action: t("remove"), fail: "svpErrDelFeed",
    returnTo: returnTo || document.activeElement,
    act() {
      const list = feeds();
      const at = list.findIndex(({ id }) => id === feed.id);
      saveFeeds(list.filter(({ id }) => id !== feed.id));
      if (state.feed?.id === feed.id) go({});
      else drawTabs();
      ui.toast(t("svpFeedRemoved", { name: nameOf(feed) }), { icon: "trash-2", actions: [{ label: t("undo"), onClick: () => {
        const now = feeds();
        if (now.some(({ id }) => id === feed.id)) return;
        now.splice(at < 0 ? now.length : at, 0, feed);
        try { saveFeeds(now); drawTabs(); } catch (error) { console.error("SuperVidPlayer could not save the feed", error); ui.toast(whatFailed("svpErrUndo", error), { type: "error" }); }
      } }] });
      setTimeout(() => { if (document.activeElement === document.body) parts.add.focus({ preventScroll: true }); }, 350); // the removed feed's button is gone
    },
  });
}

/* ------------------------------------------------------------- the Home settings wrapper */
const SWITCHES = [
  ["svpHomeShow", [
    ["shorts", "zap", "shorts"],
    ["resume", "history", "svpContinueWatching"],
    ["live", "radio", "svpExploreLiveAll"],
    ["big", "maximize-2", "svpHomeBig"],
    ["details", "file-text", "svpHomeAbout"],
  ]],
  ["svpHomeOnly", [
    ["followed", "users", "svpHomeFollowed"],
    ["unwatched", "eye-off", "svpFeedHideWatched"],
  ]],
];
const panel = bindTopbarButton("svpHomeSettingsBtn", (wrapper) => {
  const heading = el("h2", "svp-search-title", t("svpHomeSettings"));
  const close = iconButton("", "x", t("close"));
  close.addEventListener("click", () => wrapper.close(true));
  const inputs = {};
  const groups = SWITCHES.map(([key, items]) => el("section", "", [el("h3", "", t(key)), el("ul", "mx-list", items
    .filter(([name]) => name !== "resume" || settings.signedIn())
    .map(([name, icon, label]) => {
      const input = inputs[name] = el("input");
      input.type = "checkbox";
      input.name = name;
      input.setAttribute("role", "switch");
      input.addEventListener("change", () => setOptions({ [name]: input.checked }));
      return el("li", "", el("label", "mx-list-item", [
        el("span", "mx-list-lead", ui.icon(icon)),
        el("span", "mx-list-text", el("span", "mx-list-title", t(label))),
        el("span", "mx-switch", [input, el("span", "mx-switch-track", el("span", "mx-switch-thumb", ui.icon("check")))]),
      ]));
    }))]));
  const picks = {
    sort: choiceChips(t("svpSortBy"), [["newest", t("svpNewest")], ["views", t("svpMostViewed")]], options.sort, (sort) => setOptions({ sort })),
    size: choiceChips(t("svpHomeSize"), SIZES.map((size) => [size, t(`svpSize_${size}`)]), options.size, (size) => setOptions({ size })),
  };
  const forget = textButton("mx-btn", "rotate-ccw", t("svpHomeForget"));
  forget.addEventListener("click", () => confirm({
    id: "svpForgetModal", icon: "rotate-ccw", title: t("svpHomeForgetTitle"), body: t("svpHomeForgetBody"), action: t("svpHomeForgetAction"), fail: "svpErrRecommend",
    returnTo: document.getElementById("svpHomeSettingsBtn"),
    async act() { await forgetHidden(); reload(); ui.toast(t("svpHomeForgotten"), { icon: "check" }); },
  }));
  const defaults = textButton("mx-btn", "undo-2", t("svpHomeDefaults"));
  defaults.addEventListener("click", () => { setOptions(DEFAULTS); close.focus({ preventScroll: true }); });
  const box = el("div", "svp-popover svp-filter-panel svp-home-panel", [
    el("div", "svp-filter-header", [heading, close]),
    ...groups,
    el("section", "", [el("h3", "", t("svpSortBy")), picks.sort]),
    el("section", "", [el("h3", "", t("svpHomeSize")), picks.size]),
    el("div", "svp-home-panel-end", [forget, defaults]),
  ]);
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", t("svpHomeSettings"));
  let life;
  const sync = () => {
    for (const name in inputs) inputs[name].checked = options[name];
    for (const name in picks) for (const chip of picks[name].children) chip.setAttribute("aria-pressed", String(chip.value === options[name]));
    defaults.disabled = Object.keys(DEFAULTS).every((name) => options[name] === DEFAULTS[name]);
  };
  sync();
  return {
    panel: box,
    onOpen() {
      life = new AbortController();
      document.addEventListener("svp-home-state", sync, { signal: life.signal });
      sync();
    },
    onClose: () => life.abort(),
  };
});

/* ------------------------------------------------------------- pulling the page down to refresh, on touch screens */
const PULL = 80; // how far, in pixels
function setUpPull(page) {
  const mark = parts.pull;
  let start = null; // where the finger went down
  let far = 0;
  let pulling = false;
  function end(refresh) {
    if (pulling) {
      mark.classList.remove("is-pulling");
      mark.style.cssText = "";
      mark.firstChild.style.rotate = "";
      if (refresh && far >= PULL) again(mark);
    }
    start = null;
    pulling = false;
    far = 0;
  }
  page.addEventListener("touchstart", (event) => {
    end(false);
    if (event.touches.length !== 1 || scrollY > 0 || searching() || loading) return;
    start = { x: event.touches[0].clientX, y: event.touches[0].clientY };
  }, { passive: true });
  page.addEventListener("touchmove", (event) => {
    if (!start) return;
    if (event.touches.length !== 1) return end(false);
    const down = event.touches[0].clientY - start.y;
    const across = Math.abs(event.touches[0].clientX - start.x);
    if (!pulling) {
      if (across > 10 && across >= down || down < -5 || scrollY > 0) { start = null; return; } // swiping a row, or scrolling
      if (down < 10) return;
      pulling = true;
      mark.classList.add("is-pulling");
    }
    if (event.cancelable) event.preventDefault();
    far = Math.max(0, down);
    const part = Math.min(1, far / PULL);
    mark.style.opacity = part;
    mark.style.translate = `0 ${part * 44 - 30 + Math.max(0, Math.min(60, far - PULL)) * 0.3}px`;
    mark.firstChild.style.rotate = `${part * 270}deg`;
  }, { passive: false });
  page.addEventListener("touchend", () => end(true));
  page.addEventListener("touchcancel", () => end(false));
}

/* ------------------------------------------------------------- setup */
export default function setup(host) {
  parts = Object.fromEntries(Array.from(host.querySelectorAll("[data-part]"), (node) => [node.dataset.part, node]));
  parts.pull = el("div", "svp-pull", ui.icon("refresh-cw"));
  parts.pull.setAttribute("aria-hidden", "true");
  document.body.append(parts.pull);
  setUpPull(document.getElementById("svpContent"));
  updateTabs = rail(parts.tabs, parts.tabsBack, parts.tabsNext);
  parts.add.addEventListener("click", () => openFeed(null, parts.add));
  parts.refresh.addEventListener("click", () => again(parts.refresh));
  document.addEventListener("svp-route-change", show);
  addEventListener("popstate", show);
  document.addEventListener("svp-preferences-change", reload);
  document.addEventListener("svp-cards-change", () => { if (!searching() && !loading && !stuck) finish(); });
  document.addEventListener("svp-blocked-change", ({ detail }) => { if (!detail.blocked) redraw(); });
  document.addEventListener("svp-history-change", () => { resume = null; parts.list.querySelector(":scope > .is-resume")?.remove(); }); // something was removed from it
  let account = settings.accountId();
  document.addEventListener("svp-settings-change", () => {
    if (searching()) return;
    if (settings.accountId() !== account) { // signed in or out
      const known = account !== null;
      account = settings.accountId();
      if (known || !loading) reload();
      else drawTabs(); // the first request waits for the account anyway
    }
  });
  addEventListener("storage", (event) => { // changed in another tab
    if (event.key === FEEDS_KEY && !searching()) drawTabs();
    if (event.key === OPTIONS_KEY) { const before = options; options = readOptions(); applyOptions(Object.fromEntries(Object.entries(options).filter(([name, value]) => before[name] !== value))); }
  });
  show();
}
