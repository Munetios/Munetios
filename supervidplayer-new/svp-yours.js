/*!
 * New SuperVidPlayer Your Channel (/your-channel): someone's own channel, to look after. Visitors see /channel.
 * bootstrap.js loads it with components/yours.html.
 *
 *   ?channel=   one of their channels, or one they help with. Without it, the active one.
 *   ?show=      shorts, playlists, posts or layout. Videos without it.
 *
 * What shows depends on what they may do there (GET /studio/access). Uploads, drafts and details open in Studio.
 */
import { bannerOf } from "./svp-banner-video.js";
import { openChannelEditor, safeImage } from "./svp-channel-editor.js";
import { layoutTab } from "./svp-channel-layout.js";
import { useChannel } from "./svp-comments.js";
import { note } from "./svp-explore.js";
import { hiddenComposer, loadPosts, postCard, postComposer } from "./svp-posts.js";
import { ownChannels, request, whatFailed } from "./svp-search.js";
import { keepChannel, keptChannel, showSignedOut } from "./svp-session.js";
import { avatar, badge, bone, card, channelAddress, choiceChips, closeMenus, count, el, field, goes, iconButton, lines, menuButton, openShare, own, picture, textButton, verified, videoCard } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const pages = window.SVPPages;
const t = (key, vars) => ui.t(key, vars);
const number = (value, more) => new Intl.NumberFormat(ui.locale, more).format(value);
const compact = (value) => number(value, { notation: "compact", maximumFractionDigits: 1 });
const plain = (text) => String(text || "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase(ui.locale);

const TABS = [["videos", "svpVideos", "clapperboard"], ["shorts", "shorts", "zap"], ["playlists", "playlists", "list-video"], ["posts", "svpNtfPosts", "message-square"], ["layout", "svpYcLayout", "layout-grid"]];
const NEEDS = { videos: ["content", "upload"], shorts: ["content", "upload"], playlists: ["content"], posts: ["content"], layout: ["profile"] };
// how a video can be found, or what still has to happen
const STATES = {
  public: ["globe", "visibility_public"], unlisted: ["link", "visibility_unlisted"], followers_only: ["users", "visibility_followers_only"], private: ["lock", "visibility_private"], channels_i_followed: ["user-check", "svpYcFollowedChannels"],
  scheduled: ["calendar-clock", "svpYcScheduled"], draft: ["file-pen", "svpYcDraft"], processing: ["loader", "svpYcProcessing"], failed: ["triangle-alert", "svpYcFailed"],
};
const VISIBILITIES = ["public", "unlisted", "followers_only", "private"];
const dateOf = (video) => Date.parse(video.publishedAt || video.createdAt) || 0;
const SORTS = { newest: ["svpNewest", (a, b) => dateOf(b) - dateOf(a)], views: ["svpMostViewed", (a, b) => (b.viewCount || 0) - (a.viewCount || 0)], oldest: ["commentsSort_oldest", (a, b) => dateOf(a) - dateOf(b)] };
const PAGE = 48; // cards drawn at a time; more come while scrolling

/* ------------------------------------------------------------- the address */
const isOpen = () => pages.page() === "yours";
function readAddress() {
  const params = new URLSearchParams(location.search);
  const show = params.get("show");
  return { channel: params.get("channel") || "", tab: TABS.some(([id]) => id === show) ? show : "videos" };
}
const addressOf = (tab) => { const { channel } = readAddress(); return pages.yours({ ...(channel && { channel }), ...(tab !== "videos" && { show: tab }) }); };
const studio = (path = "", more = {}) => pages.studio(path.replace(/^\//, ""), { channel: current.id, ...more });
function studioLink(className, icon, text, path, more) {
  const link = el("a", className, [ui.icon(icon), el("span", "", text)]);
  link.href = studio(path, more);
  return link;
}

/* ------------------------------------------------------------- the page */
let parts;
let channels = null;
let current = null; // the channel that shows, with `rights`
let data = null; // what was loaded of it: { videos, playlists }
let life = new AbortController(); // ends with the channel
let tabLife = new AbortController(); // ends with the tab
let loading = null;
let drawn = ""; // the tab that shows
const picks = { q: "", state: "all", sort: "newest" };

const can = (...rights) => rights.some((right) => current.rights.includes(right));
const until = (signal, ms = 60000) => AbortSignal.any([signal, AbortSignal.timeout(ms)]);
const once = (key, ask) => (data[key] ||= ask().catch((error) => { delete data?.[key]; throw error; }));
const loadVideos = () => once("videos", async () => (await request(`/videos?${new URLSearchParams({ channelId: current.id })}`, { signal: until(life.signal) })).videos || []);
const loadPlaylists = () => once("playlists", async () => {
  const all = [];
  for (let cursor = ""; cursor !== null;) {
    const { playlists = [], nextCursor } = await request(`/studio/playlists?${new URLSearchParams({ channelId: current.id, ...(cursor && { cursor }) })}`, { signal: until(life.signal) });
    all.push(...playlists);
    cursor = nextCursor && nextCursor !== cursor ? nextCursor : null;
  }
  return all;
});
/** The channel's own page shows what's new the next time. */
const saved = () => document.dispatchEvent(new Event("svp-channel-saved"));
function failedTo(what, error, key = "svpErrSave") {
  console.error(`SuperVidPlayer could not ${what}`, error);
  ui.toast(whatFailed(key, error), { type: "error" });
}

/* ------------------------------------------------------------- the top */

const portrait = (channel, size) => avatar(channel.name, safeImage(channel.profilePictureUrl || channel.avatar), size);
function drawSwitch() {
  parts.switch.hidden = channels.length < 2;
  parts.switch.replaceChildren(...(channels.length < 2 ? [] : channels.map((channel) => {
    const button = el("button", "mx-chip", [portrait(channel, "mx-avatar-sm"), own(channel.name), channel.isOwner ? null : el("span", "svp-result-facts", t("svpYcHelping"))]);
    button.type = "button";
    button.value = channel.id;
    button.setAttribute("aria-pressed", String(channel.id === current.id));
    button.addEventListener("click", () => { if (channel.id !== current.id) void change(channel); });
    return button;
  })));
  parts.switch.dataset.select = "single";
  ui.enhance(parts.switch);
}
/** Uses another channel, here and for comments and posts. */
async function change(channel) {
  history.replaceState(history.state, "", pages.yours(readAddress().tab === "videos" ? {} : { show: readAddress().tab }));
  void open(channel);
  try {
    await request("/settings", { method: "PATCH", body: { settings: { activeChannelId: channel.id } } });
    useChannel(channel);
    ui.toast(t("svpYcSwitched", { name: channel.name }), { icon: "square-user" });
  } catch (error) { failedTo("switch channels", error, "svpErrSwitch"); }
}
function customize(returnTo, focus) {
  openChannelEditor(current, { returnTo, focus, done(next) {
    Object.assign(current, next, { rights: current.rights });
    Object.assign(channels.find((one) => one.id === current.id) || {}, next);
    useChannel(current);
    saved();
    drawSwitch();
    drawHero();
    drawTop();
  } });
}
function create(returnTo) {
  if (window.MunetiosOrgPolicies?.blocked?.("supervidplayer", "createChannels")) return;
  openChannelEditor(null, { returnTo, done(next) {
    (channels ||= []).push(next);
    parts.message.hidden = true;
    void change(next);
  } });
}

function drawHero() {
  const channel = current;
  const { art, cover } = bannerOf(channel);
  const hero = el("header", "svp-ch-hero");
  if (cover) {
    const glow = el("img", "svp-ch-glow");
    glow.alt = "";
    glow.src = cover;
    glow.setAttribute("aria-hidden", "true");
    hero.append(glow);
  }
  const over = (className, icon, key, focus) => {
    const button = iconButton(className, icon, t(key));
    button.title = t(key);
    button.addEventListener("click", () => customize(button, focus));
    return button;
  };
  const profile = can("profile");
  const title = el("h1", "", [own(channel.name), channel.verified ? verified() : null]);
  title.tabIndex = -1;
  const handle = el("bdi", "", `@${channel.username}`);
  handle.dir = "ltr";
  const facts = el("p", "svp-result-facts svp-ch-facts", [handle, " · ", el("span", "", count(Number(channel.followerCount) || 0, "svpChFollowersOne", "svpChFollowersOther"))]);
  const edit = profile ? textButton("mx-btn mx-btn-filled", "pencil", t("svpChCustomize")) : null;
  edit?.addEventListener("click", () => customize(edit));
  const view = goes(el("a", "mx-btn", [ui.icon("eye"), el("span", "", t("svpChViewChannel"))]), channelAddress(channel.id, channel.username));
  const share = iconButton("svp-ch-tool", "share-2", t("share"));
  share.title = t("share");
  share.addEventListener("click", () => openShare(null, share, 0, { link: new URL(channelAddress(channel.id, channel.username), location.origin).href, title: channel.name, by: `@${channel.username}`, art: portrait(channel, "mx-avatar-lg") }));
  const more = menuButton(t("playerMoreOptions"), () => [
    ["studio", "clapperboard", "svpYcOpenStudio", () => pages.go(studio())],
    window.MunetiosOrgPolicies?.allowed?.("supervidplayer", "createChannels") !== false && ["new", "user-plus", "svpYcAnother", (button) => create(button)],
  ].filter(Boolean));
  more.classList.remove("svp-card-more");
  const upload = can("upload") ? studioLink("mx-btn", "upload", t("svpYcUpload"), "", { upload: "1" }) : null;
  const words = channel.description?.trim() ? el("p", "svp-yc-words", own(channel.description.trim())) : null;
  hero.append(art, el("div", "svp-ch-head", [
    el("div", "svp-yc-face", [portrait(channel, "mx-avatar-xl svp-ch-face"), profile ? over("svp-yc-camera", "camera", "svpYcChangePicture", "picture") : null]),
    el("div", "svp-ch-text", [el("p", "svp-yc-eyebrow", [ui.icon("square-user"), el("span", "", t("yourChannel"))]), title, facts, el("div", "svp-ch-actions", [edit, upload, view, share, more]), words]),
  ]));
  if (profile) art.append(over("svp-yc-banner-edit", "image-plus", "svpYcChangeBanner", "banner"));
  parts.hero.replaceChildren(hero);
  ui.enhance(parts.hero);
}

/* ------------------------------------------------------------- what's next */
function drawTop() {
  const limited = current.status === "suspended" || Date.parse(current.restrictedUntil) > Date.now();
  const notice = limited || current.visibility === "hidden" ? el("div", "svp-yc-notice liquid-glass", [ui.icon(limited ? "triangle-alert" : "eye-off"), el("p", "", t(limited ? "svpYcRestricted" : "svpYcHidden")), studioLink("mx-btn", "clapperboard", t("svpYcOpenStudio"))]) : null;
  parts.steps = el("div");
  parts.top.replaceChildren(...[notice, parts.steps].filter(Boolean));
  void drawSteps();
}
async function drawSteps() {
  if (!can("profile")) return;
  const box = parts.steps;
  const mine = life;
  let videos;
  try { videos = await loadVideos(); } catch { return; } // the list below says so
  if (mine !== life || box !== parts.steps) return;
  const steps = [
    ["camera", "svpYcStepPicture", Boolean(current.profilePictureUrl), "picture"], ["image", "svpYcStepBanner", Boolean(current.banner || current.bannerVideo), "banner"],
    ["pencil", "svpYcStepAbout", Boolean(current.description?.trim()), "description"], ["link", "svpYcStepLinks", Boolean(current.links?.length), "links"],
    ["upload", "svpYcStepVideo", videos.some((video) => video.published), ""],
  ];
  const ready = steps.filter(([, , done]) => done).length;
  if (ready === steps.length) return box.replaceChildren();
  box.className = "svp-yc-steps liquid-glass";
  const bar = el("div", "svp-yc-progress", steps.map((_, index) => el("span", index < ready ? "is-done" : "")));
  bar.setAttribute("aria-hidden", "true");
  box.replaceChildren(el("div", "svp-yc-steps-head", [el("h2", "", t("svpYcSteps")), el("p", "svp-result-facts", t("svpYcStepsDone", { n: number(ready), total: number(steps.length) }))]), bar, el("ul", "", steps.map(([icon, key, done, focus]) => {
    if (done) return el("li", "svp-yc-step is-done", [ui.icon("circle-check"), el("span", "", t(key))]);
    const go = focus ? textButton("svp-yc-step", icon, t(key)) : studioLink("svp-yc-step", icon, t(key), "", { upload: "1" });
    if (focus) go.addEventListener("click", () => customize(go, focus));
    return el("li", "", go);
  })));
  ui.enhance(box);
}

/* ------------------------------------------------------------- videos and Shorts */
function stateOf(video) {
  if (video.status === "failed") return "failed";
  if (["uploading", "processing", "queued"].includes(video.status)) return "processing";
  if (video.visibility === "scheduled") return "scheduled";
  if (!video.published || video.visibility === "draft") return "draft";
  return Object.hasOwn(STATES, video.visibility) ? video.visibility : "private";
}
async function setVisibility(video, visibility, undoing = false) {
  const before = video.visibility;
  try {
    const { video: next } = await request("/videos", { method: "PATCH", body: { id: video.id, visibility }, signal: AbortSignal.timeout(60000) });
    video.visibility = next?.visibility || visibility;
    saved();
    redraw?.(video);
    if (!undoing) ui.toast(t("svpYcNowVisible", { name: t(STATES[visibility][1]) }), { icon: STATES[visibility][0], actions: [{ label: t("undo"), onClick: () => void setVisibility(video, before, true) }] });
  } catch (error) { failedTo("change who can watch the video", error, "svpYcVisibilityFailed"); }
}
let redraw = null; // draws a video's card again
function ownCard(video) {
  const state = stateOf(video);
  const [icon, key] = STATES[state];
  const edit = studio(`/video/${encodeURIComponent(video.id)}`);
  const node = videoCard({ ...video, channelId: current.id, channelName: current.name, visibility: undefined, isOwner: true, canManage: true }, false, "channel");
  node.classList.add("svp-yc-card");
  node.classList.toggle("is-short", video.kind === "short");
  if (["draft", "processing", "failed"].includes(state)) { // nothing to watch yet: it opens in Studio
    const open = node.querySelector(".svp-result-open");
    const link = el("a", open.className, own(video.title || t("svpYcUntitled")));
    link.href = edit;
    open.replaceWith(link);
    node.addEventListener("click", (event) => { if (event.target.closest(".svp-result-thumb") && !event.target.closest("a, button")) link.click(); });
    node.querySelector(".svp-card-more")?.remove();
  }
  let who;
  if (VISIBILITIES.includes(state) && can("publish", "upload")) {
    who = menuButton(`${t("visibility")}: ${t(key)}`, () => VISIBILITIES.filter((one) => can("publish") || ["private", "unlisted"].includes(one)).map((one) => [one, one === state ? "check" : STATES[one][0], STATES[one][1], () => { if (one !== state) void setVisibility(video, one); }]));
    who.className = "mx-btn svp-yc-who";
    who.title = `${t("visibility")}: ${t(key)}`;
    who.replaceChildren(ui.icon(icon), el("span", "", t(key)), ui.icon("chevron-down"));
  } else {
    who = badge(icon, state === "scheduled" && video.publishAt ? new Intl.DateTimeFormat(ui.locale, { dateStyle: "medium", timeStyle: "short", hour12: true }).format(new Date(video.publishAt)) : t(key));
    who.classList.toggle("is-wrong", state === "failed");
    who.title = t(key);
  }
  const pen = el("a", "mx-icon-btn", ui.icon("pencil"));
  pen.href = edit;
  pen.title = t("svpYcEditStudio");
  pen.setAttribute("aria-label", `${t("svpYcEditStudio")}: ${video.title || t("svpYcUntitled")}`);
  const fact = (name, value, label) => { const item = el("span", "", [ui.icon(name), el("span", "", compact(value))]); item.title = label; return item; };
  node.querySelector(".svp-result-text").append(el("p", "svp-yc-facts svp-result-facts", [fact("thumbs-up", Number(video.likeCount) || 0, t("svpYcLikes")), fact("message-square", Number(video.commentCount) || 0, t("watchComments"))]));
  node.append(el("div", "svp-yc-foot", [who, pen]));
  return node;
}
async function videosTab(shorts, signal) {
  const all = (await loadVideos()).filter((video) => (video.kind === "short") === shorts);
  if (signal.aborted) return;
  const upload = () => (can("upload") ? studioLink("mx-btn mx-btn-filled", "upload", t("svpYcUpload"), "", { upload: "1" }) : null);
  if (!all.length) return void parts.panel.replaceChildren(note(shorts ? "zap" : "clapperboard", t(shorts ? "svpYcNoShorts" : "svpChNoVideos"), t("svpYcNoVideosBody"), upload()));
  Object.assign(picks, { q: "", state: "all", sort: "newest" });
  const { box: find, input } = field("input", t("svpYcFind"));
  find.classList.add("svp-ch-find");
  find.querySelector(".mx-field-box").prepend(ui.icon("search"));
  input.enterKeyHint = "search";
  const states = el("div");
  const list = el("ul", "svp-ch-grid");
  const end = el("div", "svp-yc-end");
  const empty = el("div");
  const nodes = new Map();
  let to = PAGE;
  const drawStates = () => {
    const many = new Map();
    for (const video of all) many.set(stateOf(video), (many.get(stateOf(video)) || 0) + 1);
    if (picks.state !== "all" && !many.has(picks.state)) picks.state = "all";
    const chips = choiceChips(t("visibility"), [["all", `${t("svpAll")} ${number(all.length)}`], ...Object.keys(STATES).filter((state) => many.has(state)).map((state) => [state, `${t(STATES[state][1])} ${number(many.get(state))}`])], picks.state, (state) => { picks.state = state; to = PAGE; draw(); });
    states.replaceChildren(...(many.size > 1 ? [chips] : []));
    ui.enhance(states);
  };
  const draw = () => {
    const words = plain(picks.q);
    const found = all.filter((video) => (picks.state === "all" || stateOf(video) === picks.state) && (!words || plain(`${video.title} ${video.description || ""}`).includes(words))).sort(SORTS[picks.sort][1]);
    const wanted = found.slice(0, to).map((video) => { if (!nodes.has(video)) nodes.set(video, ownCard(video)); return nodes.get(video); });
    for (const node of [...list.children]) if (!wanted.includes(node)) { closeMenus(node); node.remove(); }
    wanted.forEach((node, index) => { if (list.children[index] !== node) list.insertBefore(node, list.children[index] || null); });
    ui.enhance(list);
    end.hidden = found.length <= to;
    empty.replaceChildren(...(found.length ? [] : [note("search-x", t("svpNoResults"), t("svpNoResultsHint"))]));
    parts.status.textContent = count(found.length, "svpChVideosOne", "svpChVideosOther");
  };
  redraw = (video) => {
    const before = nodes.get(video);
    if (!before) return;
    const held = before.contains(document.activeElement);
    closeMenus(before);
    nodes.delete(video);
    drawStates();
    draw();
    if (held) (nodes.get(video)?.isConnected ? nodes.get(video).querySelector(".svp-yc-who") : input)?.focus({ preventScroll: true });
  };
  input.addEventListener("input", () => { picks.q = input.value.trim(); to = PAGE; draw(); });
  const sorts = choiceChips(t("svpSortBy"), Object.entries(SORTS).map(([id, [key]]) => [id, t(key)]), "newest", (sort) => { picks.sort = sort; to = PAGE; draw(); });
  const watcher = new IntersectionObserver(([entry]) => { if (entry.isIntersecting && !end.hidden) { to += PAGE; draw(); } }, { rootMargin: "900px" });
  watcher.observe(end);
  signal.addEventListener("abort", () => { watcher.disconnect(); redraw = null; });
  drawStates();
  parts.panel.replaceChildren(el("div", "svp-yc-tools", [el("div", "svp-ch-tools", [sorts, find]), states]), list, empty, end);
  draw();
}

/* ------------------------------------------------------------- playlists and posts */
async function playlistsTab(signal) {
  const lists = await loadPlaylists();
  if (signal.aborted) return;
  const all = goes(el("a", "mx-btn mx-btn-filled", [ui.icon("list-video"), el("span", "", t("svpYcManageLists"))]), pages.playlists());
  if (!lists.length) return void parts.panel.replaceChildren(note("list-video", t("playlistsEmpty"), t("svpYcNoListsBody"), all));
  parts.panel.replaceChildren(el("div", "svp-ch-tools", all), el("ul", "svp-ch-grid", lists.map((list) => {
    const [icon, key] = STATES[list.visibility] || STATES.private;
    return card("svp-home-card svp-ch-list liquid-glass", list.title, (title) => [
      el("div", "svp-ch-stack", el("div", "svp-result-thumb", [picture(safeImage(list.thumbnail), () => el("span", "svp-result-blank", ui.icon("list-video"))), el("span", "svp-result-time", [ui.icon("list-video"), el("span", "", count(list.videoCount, "svpChVideosOne", "svpChVideosOther"))])])),
      el("div", "svp-home-info", el("div", "svp-result-text", [title, el("div", "svp-result-badges", badge(icon, t(key)))])),
    ], null, pages.playlists({ list: list.id }));
  })));
}
async function postsTab(signal) {
  const list = el("ul", "svp-ch-posts");
  const load = async () => {
    const posts = await loadPosts(current.id, until(signal));
    if (signal.aborted) return;
    const again = () => void load().then(saved).catch((error) => { if (!signal.aborted) failedTo("load the posts", error, "svpErrPosts"); });
    list.replaceChildren(...(posts.length ? posts.map((post) => postCard(post, { signal, changed: again })) : [el("li", "", note("message-square", t("svpChNoPosts"), t("svpChNoPostsOwner")))]));
    ui.enhance(list);
  };
  await load();
  if (signal.aborted) return;
  const writer = can("publish") ? postComposer(current, () => void load().then(saved).catch((error) => { if (!signal.aborted) failedTo("load the posts", error, "svpErrPosts"); })) : null;
  parts.panel.replaceChildren(el("div", "svp-ch-column", [writer, list]));
}

/* ------------------------------------------------------------- the tabs */
const allowedTabs = () => TABS.filter(([id]) => can(...NEEDS[id]));
function drawTabs() {
  const tabs = allowedTabs();
  parts.bar.hidden = !tabs.length;
  parts.tabs.replaceChildren(el("span", "mx-tabs-indicator"), ...tabs.map(([id, key, icon]) => {
    const tab = el("button", "", [ui.icon(icon), el("span", "", t(key))]);
    Object.assign(tab, { type: "button", value: id, id: `svpYcTab-${id}` });
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", "svpYoursPanel");
    tab.setAttribute("aria-selected", "false");
    tab.addEventListener("click", () => { if (id !== drawn) pages.go(addressOf(id)); });
    return tab;
  }));
  ui.enhance(parts.bar);
}
async function drawTab() {
  const tabs = allowedTabs().map(([id]) => id);
  const wanted = readAddress().tab;
  const tab = tabs.includes(wanted) ? wanted : tabs[0];
  if (!tab) return void parts.panel.replaceChildren(note("lock", t("svpYcNoAccess"), "", studioLink("mx-btn mx-btn-filled", "clapperboard", t("svpYcOpenStudio"))));
  const button = parts.tabs.querySelector(`[value="${tab}"]`);
  ui.selectTab(button);
  parts.panel.setAttribute("aria-labelledby", button.id);
  if (tab === drawn) return;
  drawn = tab;
  tabLife.abort();
  tabLife = new AbortController();
  const { signal } = tabLife;
  parts.panel.replaceChildren(el("ul", "svp-ch-grid", Array.from({ length: 6 }, () => {
    const item = el("li", "svp-result svp-home-card svp-home-bone liquid-glass", [bone("svp-result-thumb"), el("div", "svp-home-info", lines("is-title", "is-short"))]);
    item.setAttribute("aria-hidden", "true");
    return item;
  })));
  parts.status.textContent = t("loading");
  try {
    await (tab === "playlists" ? playlistsTab(signal) : tab === "posts" ? postsTab(signal)
      : tab === "layout" ? layoutTab(current, { host: parts.panel, signal, load: { videos: loadVideos, playlists: loadPlaylists }, published: saved }) : videosTab(tab === "shorts", signal));
    if (signal.aborted) return;
    if (!["videos", "shorts"].includes(tab)) parts.status.textContent = "";
    ui.enhance(parts.panel);
  } catch (error) {
    if (signal.aborted) return;
    console.error("SuperVidPlayer could not load this part of the channel", error);
    parts.status.textContent = "";
    pages.failed(parts.panel, () => { drawn = ""; void drawTab(); });
  }
}

/* ------------------------------------------------------------- loading */
function clear() {
  life.abort();
  tabLife.abort();
  life = new AbortController();
  data = {};
  drawn = "";
  parts.message.hidden = true;
  parts.message.replaceChildren();
}
function bones() {
  parts.bar.hidden = true;
  parts.top.replaceChildren();
  parts.panel.replaceChildren();
  parts.hero.replaceChildren(el("div", "svp-ch-hero is-loading", [bone("svp-ch-banner"), el("div", "svp-ch-head", [bone("mx-avatar mx-avatar-xl svp-ch-face"), lines("is-title", "is-short", "")])]));
  parts.hero.firstChild.setAttribute("aria-hidden", "true");
  parts.status.textContent = t("loading");
}
function failed() {
  parts.switch.hidden = !(channels?.length > 1);
  parts.bar.hidden = true;
  parts.status.textContent = "";
  for (const part of ["top", "panel"]) parts[part].replaceChildren();
  const title = el("h1", "", current ? own(current.name) : t("yourChannel"));
  title.tabIndex = -1;
  const mark = el("span", "mx-avatar mx-avatar-xl svp-ch-face", ui.icon("square-user"));
  mark.setAttribute("aria-hidden", "true");
  const go = (icon, key, address) => goes(el("a", "mx-btn", [ui.icon(icon), el("span", "", t(key))]), address);
  parts.hero.replaceChildren(el("header", "svp-ch-hero", [el("div", "svp-ch-banner is-plain"), el("div", "svp-ch-head", [
    current ? portrait(current, "mx-avatar-xl svp-ch-face") : mark,
    el("div", "svp-ch-text", [title, el("div", "svp-ch-actions", [go("circle-user", "profile", pages.profile()), go("settings", "svpSettingsChannels", pages.settings({ section: "channels" }))])]),
  ])]));
  ui.enhance(parts.hero);
  parts.message.hidden = false;
  pages.failed(parts.message, () => void load());
}
async function open(channel) {
  clear();
  const mine = life;
  current = { ...channel, rights: [] };
  drawSwitch();
  bones();
  try {
    const { rights, channel: more } = await request(`/studio/access?${new URLSearchParams({ channelId: channel.id })}`, { signal: until(mine.signal) });
    if (mine !== life) return;
    current = { ...more, ...channel, status: more?.status, restrictedUntil: more?.restrictedUntil, visibility: more?.visibility, rights: rights || [] };
    document.title = `${current.name} - SuperVidPlayer`;
    parts.status.textContent = "";
    if (current.isOwner) keepChannel(current);
    drawHero();
    drawTop();
    drawTabs();
    void drawTab();
  } catch (error) {
    if (mine !== life) return;
    if (await ended(error)) return void (mine === life && isOpen() && signedOut());
    console.error("SuperVidPlayer could not load the channel", error);
    failed();
  }
}
/** What shows without a channel: signed out, or before the first one is made. */
function welcome(signedIn) {
  clear();
  current = null;
  parts.switch.hidden = parts.bar.hidden = true;
  parts.status.textContent = "";
  for (const part of ["top", "panel"]) parts[part].replaceChildren();
  const title = el("h1", "", t("svpYcWelcome"));
  title.tabIndex = -1;
  let action;
  if (signedIn) {
    action = textButton("mx-btn mx-btn-filled", "user-plus", t("svpChCreate"));
    action.addEventListener("click", () => create(action));
  } else {
    action = el("a", "mx-btn mx-btn-filled", [ui.icon("log-in"), el("span", "", t("signIn"))]);
    action.href = pages.signin({ continue: location.pathname + location.search });
  }
  const can = [["clapperboard", "svpYcCanShare"], ["chart-column", "svpYcCanSee"], ["layout-grid", "svpYcCanArrange"]];
  const mark = el("span", "mx-avatar mx-avatar-xl svp-ch-face", ui.icon("square-user"));
  mark.setAttribute("aria-hidden", "true");
  parts.hero.replaceChildren(el("header", "svp-ch-hero svp-yc-welcome", [
    el("div", "svp-ch-banner is-plain"), el("div", "svp-ch-head", [mark, el("div", "svp-ch-text", [title, el("p", "", t(signedIn ? "svpChCreateBody" : "svpYcSignIn")), el("div", "svp-ch-actions", action)])]),
    el("ul", "svp-yc-can", can.map(([icon, key]) => el("li", "liquid-glass", [ui.icon(icon), el("span", "", t(key))]))),
  ]));
  ui.enhance(parts.hero);
}
/** Did the session end, like from another device? */
async function ended(error) {
  if (error.status === 401 && !settings.invalid()) await settings.refresh();
  return settings.invalid();
}
/** The session ended: their channel shows the way anyone else sees it, or the page for making one. */
function signedOut() {
  const channel = keptChannel();
  channels = [];
  welcome(true); // also what's under it the next time
  if (channel) {
    history.replaceState(history.state, "", channelAddress(channel.id, channel.username));
    document.dispatchEvent(new Event("svp-route-change"));
  }
  showSignedOut();
}
async function load() {
  loading?.abort();
  const mine = loading = new AbortController();
  clear();
  bones();
  try {
    await settings.ready;
    if (loading !== mine) return;
    if (settings.invalid()) return void (isOpen() && signedOut());
    if (!settings.signedIn()) {
      // Signed out, or just not reachable? Only the first one gets a Sign in button.
      try { await request("/settings", { signal: until(mine.signal) }); } catch (error) { if (error.status !== 401) throw error; }
      if (loading !== mine) return;
      channels = null;
      return welcome(false);
    }
    const [found, choices] = await Promise.all([ownChannels({ signal: until(mine.signal) }), request("/settings").catch(() => null)]);
    if (loading !== mine) return;
    channels = found;
    const { channel: asked } = readAddress();
    const channel = channels.find((one) => one.id === asked) || channels.find((one) => one.id === choices?.settings?.activeChannelId) || channels[0];
    if (!channel) { keepChannel(null); return welcome(true); }
    await open(channel);
  } catch (error) {
    if (loading !== mine) return;
    if (await ended(error)) return void (loading === mine && isOpen() && signedOut());
    if (loading !== mine) return;
    console.error("SuperVidPlayer could not load the channel", error);
    failed();
  } finally { if (loading === mine) loading = null; }
}

let here = false;
async function show() {
  if (!isOpen()) {
    here = false;
    return;
  }
  document.title = `${current?.name || t("yourChannel")} - SuperVidPlayer`;
  const came = !here;
  here = true;
  const { channel } = readAddress();
  if (loading) return;
  if (current && (!channel || channel === current.id) && !settings.invalid()) void drawTab(); // the chosen tab doesn't wait for the server
  if (!current || channel && channel !== current.id || came && settings.invalid()) return void load();
  if (came && await pages.reachable()) { // something may have changed since: it's asked for again, except a layout that isn't published yet
    await settings.refresh();
    if (!isOpen() || !current || loading) return;
    if (settings.invalid()) return void load();
    delete data.videos;
    delete data.playlists;
    if (drawn !== "layout") drawn = "";
    void drawSteps();
  }
  if (isOpen() && current && !loading) void drawTab();
}
function restart() {
  loading?.abort();
  loading = null;
  channels = current = null;
  here = false;
  show();
}

export default function setup(host) {
  parts = Object.fromEntries(Array.from(host.querySelectorAll("[data-part]"), (node) => [node.dataset.part, node]));
  parts.panel.after(hiddenComposer()); // outside the panel, so it's there whatever shows
  parts.tabs.addEventListener("keyup", (event) => { // the arrow keys move the shared tabs; the page follows
    const tab = event.target.closest?.('[role="tab"]');
    if (/^(Arrow|Home|End)/.test(event.key) && tab && tab.value !== drawn) tab.click();
  });
  document.addEventListener("svp-route-change", show);
  addEventListener("popstate", show);
  let account = settings.accountId();
  document.addEventListener("svp-settings-change", () => { // signed in or out
    if (settings.accountId() === account) return;
    account = settings.accountId();
    restart();
  });
  show();
}
