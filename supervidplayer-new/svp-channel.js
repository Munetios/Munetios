/*!
 * New SuperVidPlayer channel page. bootstrap.js loads it with components/channel.html, or svp-pages.js does if bootstrap.js did not load.
 *
 * The address says what to show: /channel?c=@username (or a channel's id), and optionally
 *   tab=videos, shorts, live, podcasts, playlists or posts     Home without it, and only the tabs the channel has
 *   sort=views or oldest, and q=                                 in videos, Shorts, live and podcasts
 *   list=<playlist id>, post=<post id>, comments=1               one playlist, or one post (with its comments open)
 * Home follows the layout the channel's owner made, or shows the latest, popular, Shorts, playlists and posts.
 */
import { bannerOf } from "./svp-banner-video.js";
import { changeBlock } from "./svp-more.js";
import { fullDate, note, richText } from "./svp-comments.js";
import { followControls, followHeaders, followState, guestFollowing } from "./svp-follow.js";
import { hiddenComposer, loadPosts, postCard, postComposer } from "./svp-posts.js";
import { openDialog, request } from "./svp-search.js";
import { keptChannel, lost } from "./svp-session.js";
import { avatar, blocksReady, bone, channelAddress, choiceChips, clock, count, el, goes, iconButton, lines, openBlock, openReport, openShare, own, picture, playAll, rail, safeMedia, shown, textButton, verified, videoCard, card } from "./svp-videos.js";
import { menuButton } from "./svp-comments.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const pages = window.SVPPages;
const t = (key, vars) => ui.t(key, vars);

const TABS = [["home", "home", "house"], ["videos", "svpVideos", "clapperboard"], ["shorts", "shorts", "zap"], ["live", "live", "radio"], ["podcasts", "podcasts", "podcast"], ["playlists", "playlists", "list-video"], ["posts", "svpNtfPosts", "message-square"]];
const FEEDS = ["videos", "shorts", "live", "podcasts"];
const SORTS = [["newest", "svpNewest"], ["views", "svpMostViewed"], ["oldest", "commentsSort_oldest"]];
const pictureOf = (channel) => channel.profilePictureUrl || channel.avatar;

/* ------------------------------------------------------------- the address */
let parts;
let state = null; // what the address asks for
let page = null; // the open channel: { channel, data, follow, life }
let panel = null; // what's in the open tab: { key, life, sync }
let opening = null; // the AbortController of the channel being loaded
const known = new Map(); // "@username" and id -> page, so Back and tabs show right away
const lists = new Map(); // what a tab already loaded, for Back

function readAddress() {
  const params = new URLSearchParams(location.search);
  const one = (name, allowed, other) => (allowed.includes(params.get(name)) ? params.get(name) : other);
  const tab = one("tab", TABS.map(([id]) => id), "home");
  const feed = FEEDS.includes(tab);
  return {
    c: params.get("c")?.trim() || "", tab, sort: feed ? one("sort", SORTS.map(([id]) => id), "newest") : "newest", q: feed ? params.get("q")?.trim() || "" : "",
    list: tab === "playlists" ? params.get("list") || "" : "", post: tab === "posts" ? params.get("post") || "" : "", comments: params.get("comments") === "1", comment: params.get("lc") || "",
  };
}
function addressOf({ tab = "home", sort = "newest", q = "", list = "", post = "" } = {}) {
  const { id, username } = page.channel;
  return channelAddress(id, username, { ...(tab !== "home" && { tab }), ...(sort !== "newest" && { sort }), ...(q && { q }), ...(list && { list }), ...(post && { post }) });
}
/** Another tab or choice. The page stays where it is, unless its top is out of sight. */
function go(changes) {
  pages.go(addressOf(changes));
  toTabs();
}
function toTabs() {
  const top = parts.hero.getBoundingClientRect().bottom - stuckAt();
  if (top < 0) scrollBy({ top, behavior: "instant" });
}
const stuckAt = () => parseFloat(getComputedStyle(parts.bar).top) || 0;

/* ------------------------------------------------------------- loading the channel */
function message(icon, title, body, action) {
  parts.panel.replaceChildren(note(icon, title, body, action));
  parts.status.textContent = title;
}
function clear() {
  panel?.life.abort();
  panel = null;
  parts.panel.replaceChildren();
}
function skeleton() {
  parts.bar.hidden = true;
  parts.hero.replaceChildren(el("div", "svp-ch-hero is-loading", [
    bone("svp-ch-banner"),
    el("div", "svp-ch-head", [bone("mx-avatar mx-avatar-xl svp-ch-face"), lines("is-title", "is-short", "")]),
  ]));
  parts.hero.firstChild.setAttribute("aria-hidden", "true");
  parts.panel.replaceChildren(cardBones("videos"));
  parts.status.textContent = t("loading");
}
const videoBone = () => el("li", "svp-result svp-home-card svp-home-bone liquid-glass", [bone("svp-result-thumb"), el("div", "svp-home-info", lines("is-title", "is-short"))]);
function cardBones(kind) {
  const shorts = kind === "shorts";
  const list = el("ul", shorts ? "svp-results-shorts is-grid" : "svp-ch-grid", Array.from({ length: shorts ? 12 : 8 }, () => (shorts ? el("li", "svp-result svp-result-short svp-home-bone", [bone("svp-result-thumb"), lines("is-title", "is-short")]) : videoBone())));
  list.setAttribute("aria-hidden", "true");
  return list;
}
async function ask(more, signal) {
  await Promise.all([settings.ready, blocksReady()]);
  const params = new URLSearchParams({ key: state.c, ...more });
  settings.apply(params);
  return request(`/channel?${params}`, { headers: followHeaders(), signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]) });
}
const who = () => `${settings.accountId()} ${settings.invalid()}`; // what someone may do there can be different after their session ended
/** Their own channel, kept in this browser, when it can't load after the session ended. */
function drawKept() {
  const channel = lost() && keptChannel(state.c);
  if (!channel) return false;
  page = { channel, data: {}, at: "" };
  page.follow = followState({ id: channel.id, name: channel.name, following: false, followers: channel.followerCount }, (next) => { channel.followerCount = next.followers; page?.drawFacts?.(); });
  document.title = `${channel.name} - SuperVidPlayer`;
  drawHero();
  return true;
}
async function open() {
  opening?.abort();
  const mine = opening = new AbortController();
  clear();
  page = null;
  clearTimeout(typing);
  finding = false;
  parts.input.value = "";
  skeleton();
  document.title = "SuperVidPlayer";
  try {
    const data = await ask({ tab: "home" }, mine.signal);
    if (opening !== mine) return;
    opening = null;
    const { channel } = data;
    if (guestFollowing(channel.id)) channel.following = true;
    page = { channel, data, at: who() };
    page.follow = followState({ id: channel.id, name: channel.name, following: channel.following, followers: channel.followerCount, level: channel.following ? channel.notificationLevel : undefined }, (next) => {
      Object.assign(channel, { following: next.following, followerCount: next.followers });
      page?.drawFacts?.();
    });
    for (const key of [channel.id, `@${channel.username}`, state.c]) known.set(key.toLowerCase(), page);
    draw();
  } catch (error) {
    if (opening !== mine) return;
    opening = null;
    parts.hero.replaceChildren();
    if (!drawKept() && ![400, 403, 404, 410].includes(error.status)) drawUnknown();
    if ([400, 403, 404, 410].includes(error.status)) return message("eye-off", t("svpChNotFound"), t("svpChNotFoundBody"), goes(el("a", "mx-btn mx-btn-filled", [ui.icon("house"), el("span", "", t("home"))]), pages.home()));
    console.error("SuperVidPlayer could not load the channel", error);
    pages.failed(parts.panel, () => void open(), "svpErrChannel");
  }
}

/* ------------------------------------------------------------- the top of the page */
const regionOf = (code, type) => { try { return new Intl.DisplayNames([ui.locale, "en"], { type }).of(code) || code; } catch { return code; } };
const linksOf = (channel) => (Array.isArray(channel.links) ? channel.links : []).filter((link) => /^https?:\/\//i.test(link?.url || ""));
function outside(link, className) {
  const node = el("a", className, [ui.icon("link"), own(link.title || new URL(link.url).hostname)]);
  node.href = link.url;
  node.target = "_blank";
  node.rel = "noopener noreferrer nofollow";
  node.title = link.url;
  return node;
}

/** The top when the channel couldn't load: what the address says. */
function drawUnknown() {
  const handle = state.c.startsWith("@");
  const name = el("h1", "", handle ? own(state.c) : t("svpClipsChannel"));
  name.id = "svpChannelName";
  name.tabIndex = -1;
  const face = el("span", "mx-avatar mx-avatar-xl svp-ch-face", ui.icon("user-round"));
  face.setAttribute("aria-hidden", "true");
  const copy = textButton("mx-btn", "copy", t("svpChCopyLink"));
  copy.addEventListener("click", () => void copyText(channelUrl(), "link"));
  parts.hero.replaceChildren(el("header", "svp-ch-hero", [el("div", "svp-ch-banner is-plain"), el("div", "svp-ch-head", [face, el("div", "svp-ch-text", [name, el("div", "svp-ch-actions", [copy, goes(el("a", "mx-btn", [ui.icon("house"), el("span", "", t("home"))]), pages.home())])])])]));
  ui.enhance(parts.hero);
}
function drawHero() {
  const { channel, follow } = page;
  const { art, cover } = bannerOf(channel);
  const hero = el("header", "svp-ch-hero");
  if (cover) {
    const glow = el("img", "svp-ch-glow"); // its colors, spread behind the page
    glow.alt = "";
    glow.src = cover;
    glow.setAttribute("aria-hidden", "true");
    hero.append(glow);
  }
  const name = el("h1", "", [own(channel.name), channel.verified ? verified() : null]);
  name.id = "svpChannelName";
  name.tabIndex = -1;
  const facts = el("p", "svp-result-facts svp-ch-facts");
  page.drawFacts = () => {
    const handle = el("bdi", "", `@${channel.username}`);
    handle.dir = "ltr";
    const items = [handle, channel.followerCount === null || channel.followerCount === undefined ? null : el("span", "", count(channel.followerCount, "svpChFollowersOne", "svpChFollowersOther")), el("span", "", count(Number(channel.publicVideoCount) || 0, "svpChVideosOne", "svpChVideosOther"))].filter(Boolean);
    facts.replaceChildren(...items.flatMap((item, index) => (index ? [" · ", item] : [item])));
  };
  page.drawFacts();

  const about = textButton("mx-btn svp-ch-about", "info", t("svpChAbout"));
  const description = channel.description?.trim();
  const words = description ? el("button", "svp-ch-words", own(description)) : null;
  for (const button of [about, words].filter(Boolean)) {
    if (button === words) { button.type = "button"; button.title = t("watchShowMore"); }
    button.setAttribute("aria-haspopup", "dialog");
    button.addEventListener("click", () => openAbout(button));
  }
  const links = linksOf(channel);
  const chips = links.length ? el("div", "svp-ch-links", [outside(links[0], "svp-ch-link"), links.length > 1 ? moreLinks(links.length - 1) : null]) : null;

  const share = iconButton("svp-ch-tool", "share-2", t("share"));
  share.title = t("share");
  share.addEventListener("click", () => shareChannel(share));
  const mine = channel.isOwner || channel.studioRole;
  const more = menuButton(t("playerMoreOptions"), () => [
    ["info", t("svpChAbout"), (button) => openAbout(button)],
    mine && ["pencil", t("svpYcManage"), () => { pages.go(pages.yours({ channel: channel.id })); scrollTo({ top: 0, behavior: "instant" }); }],
    ["copy", t("svpChCopyLink"), () => void copyText(channelUrl(), "link")],
    !channel.isOwner && ["shield-ban", t("svpBlock"), (button) => openBlock({ channelId: channel.id, channelName: channel.name }, button)],
    !channel.isOwner && ["flag", t("svpChReport"), (button) => openReport(null, button, (reason, explanation) => request("/channel/report", { method: "POST", body: { channelId: channel.id, reason, explanation } }))],
  ]);
  const studio = mine ? el("a", "mx-btn mx-btn-filled", [ui.icon("clapperboard"), el("span", "", "Studio")]) : null;
  if (studio) studio.href = window.SVPPages.studio({ channel: channel.id });

  hero.append(art, el("div", "svp-ch-head", [
    avatar(channel.name, pictureOf(channel), "mx-avatar-xl svp-ch-face"),
    el("div", "svp-ch-text", [
      name, facts,
      el("div", "svp-ch-actions", [studio, channel.isOwner ? null : el("div", "svp-follow", followControls(follow)), about, share, more]),
      words, chips,
    ]),
  ]));
  parts.hero.replaceChildren(hero);
  // The same, small, for the tabs once this is out of sight
  const mini = el("button", "svp-ch-mini-name", [avatar(channel.name, pictureOf(channel), "mx-avatar-sm"), own(channel.name)]);
  mini.type = "button";
  mini.addEventListener("click", () => { scrollTo({ top: 0, behavior: window.SVPSettings.calm() ? "instant" : "smooth" }); name.focus({ preventScroll: true }); });
  parts.mini.replaceChildren(mini);
  parts.follow.replaceChildren(...(channel.isOwner ? [] : followControls(follow)));
  ui.enhance(parts.hero);
}
function moreLinks(amount) {
  const button = textButton("mx-btn mx-btn-text", "", t("svpChMoreLinks", { n: new Intl.NumberFormat(ui.locale).format(amount) }));
  button.setAttribute("aria-haspopup", "dialog");
  button.addEventListener("click", () => openAbout(button));
  return button;
}

const channelUrl = () => new URL(addressOf(), location.origin).href;
async function copyText(text, icon) {
  try {
    await navigator.clipboard.writeText(text);
    ui.toast(t(icon === "link" ? "linkCopied" : "svpChEmailCopied"), { icon });
  } catch { ui.toast(t("couldNotCopy"), { type: "error" }); }
}
function shareChannel(button) {
  const { channel } = page;
  openShare(null, button, 0, { link: channelUrl(), title: channel.name, by: `@${channel.username}`, art: avatar(channel.name, pictureOf(channel), "mx-avatar-lg") });
}
/** Everything about the channel, in a dialog. */
function openAbout(button) {
  const { channel } = page;
  const number = (value) => new Intl.NumberFormat(ui.locale).format(value);
  const { art } = bannerOf(channel, { still: true });
  const handle = own(`@${channel.username}`);
  handle.dir = "ltr";
  const tile = (icon, value, key) => el("li", "", [ui.icon(icon), el("div", "", [el("span", "svp-ch-tile-value", value), el("span", "svp-result-facts", t(key))])]);
  const tiles = el("ul", "svp-ch-tiles", [
    Number.isFinite(channel.followerCount) && tile("users", number(channel.followerCount), "followers"),
    tile("clapperboard", number(Number(channel.publicVideoCount) || 0), "svpVideos"),
    channel.joinedAt && tile("calendar", new Intl.DateTimeFormat(ui.locale, { dateStyle: "medium" }).format(new Date(channel.joinedAt)), "svpChJoinedOn"),
  ].filter(Boolean));

  const words = el("div", "svp-ch-about-text", richText(channel.description?.trim() || t("svpChNoDescription"), null, false));
  words.dir = "auto";
  words.classList.toggle("is-none", !channel.description?.trim());
  const section = (key, ...content) => el("section", "", [el("h3", "", t(key)), ...content]);
  const links = linksOf(channel).map((item) => {
    const { hostname, pathname } = new URL(item.url);
    const where = el("bdi", "svp-result-facts", hostname.replace(/^www\./, "") + pathname.replace(/\/$/, ""));
    where.dir = "ltr";
    const node = el("a", "svp-ch-about-row", [ui.icon("link"), el("span", "", [own(item.title || hostname), where]), ui.icon("arrow-up-right")]);
    node.href = item.url;
    node.target = "_blank";
    node.rel = "noopener noreferrer nofollow";
    return el("li", "", node);
  });
  const fact = (icon, key, value, copy) => el("li", "svp-ch-about-row", [ui.icon(icon), el("span", "", [el("span", "svp-result-facts", t(key)), value]), copy || null]);
  const copier = (label, text, icon) => {
    const copy = iconButton("", "copy", label);
    copy.title = label;
    copy.addEventListener("click", () => void copyText(text, icon));
    return copy;
  };
  const address = own(channelUrl());
  address.dir = "ltr";
  const mail = channel.contactEmail && el("a", "svp-text-link", channel.contactEmail);
  if (mail) mail.href = `mailto:${channel.contactEmail}`;
  const facts = [
    fact("globe", "svpChChannelUrl", address, copier(t("svpChCopyLink"), channelUrl(), "link")),
    mail && fact("mail", "svpChContact", mail, copier(t("svpChCopyEmail"), channel.contactEmail, "mail")),
    channel.country && fact("map-pin", "svpChCountry", el("span", "", regionOf(channel.country, "region"))),
    channel.language && fact("languages", "language", el("span", "", regionOf(channel.language, "language"))),
  ].filter(Boolean);

  const share = textButton("mx-btn mx-btn-filled", "share-2", t("share"));
  share.addEventListener("click", () => { window.MunetiosUI.closeModal(modal); shareChannel(button); });
  const modal = openDialog("svpChAboutModal", "info", channel.name, [el("div", "svp-ch-about-body", [
    tiles, section("svpChDescription", words),
    links.length ? section("svpChLinks", el("ul", "svp-ch-about-list", links)) : null,
    section("svpChDetails", el("ul", "svp-ch-about-list", facts)),
  ])], [share], button, { keep: true });
  if (!modal.contains(share)) return; // the one from before
  const dialog = modal.querySelector(".mu-dialog");
  dialog.classList.add("svp-ch-about-dialog");
  // The channel's own pictures take the place of the usual icon
  const hero = dialog.querySelector(".svp-search-hero");
  hero.querySelector(".mx-shape").replaceWith(art, avatar(channel.name, pictureOf(channel), "mx-avatar-xl svp-ch-face"));
  hero.querySelector("h2").replaceChildren(own(channel.name), channel.verified ? verified() : "");
  hero.append(el("p", "svp-result-facts", handle));
  dialog.querySelector(".svp-ch-about-body").prepend(hero); // it scrolls with the rest, over the buttons
  const close = dialog.querySelector(".mu-dialog-actions [data-mu-close]");
  close.textContent = t("close");
  ui.enhance(dialog);
  close.focus({ preventScroll: true }); // the first link would scroll the pictures away
  dialog.querySelector(".svp-ch-about-body").scrollTop = 0;
}

/* ------------------------------------------------------------- tabs */
function drawTabs() {
  const has = new Set(["home", ...(page.data.availableTabs || []), ...(page.channel.isOwner ? ["posts"] : []), state.tab]);
  parts.tabs.replaceChildren(el("span", "mx-tabs-indicator"), ...TABS.filter(([id]) => has.has(id)).map(([id, key, icon]) => {
    const tab = el("button", "", [ui.icon(icon), el("span", "", t(key))]);
    tab.type = "button";
    tab.value = id;
    tab.id = `svpChTab-${id}`;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", "svpChannelPanel");
    tab.setAttribute("aria-selected", String(id === state.tab));
    tab.addEventListener("click", () => { if (id !== state.tab || state.list || state.post) go({ tab: id }); else toTabs(); });
    return tab;
  }));
  ui.enhance(parts.bar);
  markTab();
}
function markTab() {
  const tab = parts.tabs.querySelector(`[value="${state.tab}"]`);
  if (!tab) return drawTabs();
  ui.selectTab(tab);
  parts.panel.setAttribute("aria-labelledby", tab.id);
  const [bar, box] = [parts.tabs.getBoundingClientRect(), tab.getBoundingClientRect()];
  if (box.left < bar.left || box.right > bar.right) parts.tabs.scrollBy({ left: box.left + box.width / 2 - bar.left - bar.width / 2, behavior: "instant" });
}

/* ------------------------------------------------------------- the search, at the end of the tabs */
let typing = 0;
let finding = false; // open on a small screen, where it takes the place of the tabs
function drawFind() {
  const { input, clear: clearer } = parts;
  if (!typing && input.value.trim() !== state.q) input.value = state.q; // unless more is being typed
  if (state.q) finding = true;
  parts.bar.classList.toggle("is-finding", finding);
  clearer.classList.toggle("is-empty", !input.value);
  parts.find.setAttribute("aria-expanded", String(finding));
}
/** Searches the open tab, or the videos from a tab without any. */
function seek() {
  clearTimeout(typing);
  typing = 0;
  const q = parts.input.value.trim();
  if (!page || pages.page() !== "channel" || q === state.q) return;
  if (!FEEDS.includes(state.tab)) return go({ tab: "videos", q });
  // Typing changes the address without a step for Back at every letter
  history.replaceState(history.state, "", addressOf({ tab: state.tab, sort: state.sort, q }));
  state = readAddress();
  toTabs();
  panel?.sync?.();
}
function setFinding(on) {
  finding = on;
  if (!on) { parts.input.value = ""; seek(); }
  drawFind();
  if (on) parts.input.focus({ preventScroll: true });
  else if (parts.find.offsetWidth) parts.find.focus({ preventScroll: true });
  else parts.input.focus({ preventScroll: true });
  if (!on) requestAnimationFrame(markTab); // the tabs are back
}
function setupFind() {
  const { input } = parts;
  parts.find.append(ui.icon("search"));
  parts.clear.append(ui.icon("x"));
  parts.find.addEventListener("click", () => setFinding(true));
  parts.clear.addEventListener("click", () => setFinding(false));
  input.addEventListener("input", () => {
    parts.clear.classList.toggle("is-empty", !input.value);
    clearTimeout(typing);
    typing = setTimeout(seek, 350);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") seek();
    else if (event.key === "Escape" && (input.value || finding)) { event.preventDefault(); setFinding(false); }
  });
}

/* ------------------------------------------------------------- lists of videos */
const isShort = (video) => video.kind === "short";
const cardOf = (video, short = isShort(video)) => videoCard({ ...video, ...(page.channel.isOwner && { canManage: true }) }, short, "channel");
async function fetchVideos({ tab, sort, q }, cursor, signal) {
  const get = (more) => ask({ tab, limit: "30", ...(q && { q }), ...(sort !== "newest" && { sort }), ...more }, signal);
  const data = await get(cursor ? { cursor } : {});
  let { videos = [], nextCursor: next = null } = data;
  if (sort !== "newest" && data.sort !== sort) { // a server that can't sort a channel yet: everything is loaded, and sorted here
    while (next) { const more = await get({ cursor: next, limit: "100" }); videos.push(...more.videos); next = more.nextCursor !== next ? more.nextCursor : null; }
    const date = (video) => Date.parse(video.publishedAt || video.createdAt) || 0;
    videos.sort(sort === "views" ? (a, b) => (b.viewCount || 0) - (a.viewCount || 0) : (a, b) => date(a) - date(b));
  }
  return { videos, next: next && next !== cursor ? String(next) : null };
}
function videosTab(life) {
  const { tab } = state;
  const sorts = choiceChips(t("svpSortBy"), SORTS.map(([id, key]) => [id, t(key)]), state.sort, (sort) => go({ tab, sort, q: state.q }));
  const list = el("ul", tab === "shorts" ? "svp-results-shorts is-grid" : "svp-ch-grid");
  const end = el("div", "svp-results-end");
  let loading = null;
  let loaded;
  const add = ({ videos }) => list.append(...videos.filter((video) => shown(video)).map((video) => cardOf(video, tab === "shorts")));
  const settle = () => {
    end.replaceChildren();
    watcher.disconnect();
    if (loaded.at(-1)?.next) watcher.observe(end);
    else if (!list.childElementCount) end.replaceChildren(state.q ? note("search-x", t("svpNoResults"), t("svpNoResultsHint")) : note("clapperboard", t("svpChNoVideos")));
    parts.status.textContent = list.childElementCount ? t(TABS.find(([id]) => id === tab)[1]) : end.textContent;
  };
  async function more() {
    if (loading || life.signal.aborted) return;
    const mine = loading = new AbortController();
    const into = loaded;
    end.replaceChildren(cardBones(tab));
    try {
      const found = await fetchVideos(state, into.at(-1)?.next, AbortSignal.any([mine.signal, life.signal]));
      if (loading !== mine || life.signal.aborted) return;
      into.push(found);
      loading = null;
      add(found);
      settle();
    } catch (error) {
      if (loading !== mine || life.signal.aborted) return;
      loading = null;
      console.error("SuperVidPlayer could not load the channel’s videos", error);
      const retry = textButton("mx-btn mx-btn-filled", "refresh-cw", t("svpRetry"));
      retry.addEventListener("click", () => void more());
      watcher.disconnect();
      end.replaceChildren(note("cloud-off", t("svpPageFailed"), t("svpCheckConnection"), retry));
    }
  }
  const watcher = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) void more(); }, { rootMargin: "800px" });
  life.signal.addEventListener("abort", () => watcher.disconnect());
  function start() {
    loading?.abort();
    loading = null;
    watcher.disconnect();
    list.replaceChildren();
    const key = [page.channel.id, tab, state.sort, state.q].join("|");
    if (!lists.has(key)) lists.set(key, []);
    loaded = lists.get(key);
    if (!loaded.length) return void more();
    loaded.forEach(add);
    settle();
  }
  parts.panel.replaceChildren(el("div", "svp-ch-tools", sorts), list, end);
  ui.enhance(parts.panel);
  start();
  return () => { // the address changed, and this tab still fits
    for (const chip of sorts.children) chip.setAttribute("aria-pressed", String(chip.value === state.sort));
    start();
  };
}

/* ------------------------------------------------------------- playlists */
const lengthOf = (videos) => clock(videos.reduce((sum, video) => sum + (Number(video.durationSeconds) || 0), 0));
function playlistCard(playlist) {
  const { videos = [] } = playlist;
  const total = playlist.videoCount ?? videos.length;
  const cover = safeMedia(playlist.thumbnail) || safeMedia(videos[0]?.thumbnail);
  return card("svp-home-card svp-ch-list liquid-glass", playlist.title || playlist.name, (title) => [
    el("div", "svp-ch-stack", el("div", "svp-result-thumb", [
      picture(cover, () => el("span", "svp-result-blank", ui.icon("list-video"))),
      playlist.videos ? el("span", "svp-result-time", [ui.icon("list-video"), el("span", "", count(total, "svpChVideosOne", "svpChVideosOther"))]) : null,
    ])),
    el("div", "svp-home-info", el("div", "svp-result-text", [title, playlist.description?.trim() ? el("p", "svp-result-about", own(playlist.description.trim())) : null])),
  ], null, addressOf({ tab: "playlists", list: playlist.id }));
}
async function playlistsTab(life) {
  parts.panel.replaceChildren(cardBones("videos"));
  try {
    page.playlists ||= (await request(`/playlists?${new URLSearchParams({ channel: page.channel.id })}`, { signal: AbortSignal.any([life.signal, AbortSignal.timeout(60000)]) })).playlists || [];
    if (life.signal.aborted) return; // another tab is open by now
    if (!state.list) {
      if (!page.playlists.length) return message("list-video", t("playlistsEmpty"));
      parts.status.textContent = t("playlists");
      return parts.panel.replaceChildren(el("ul", "svp-ch-grid", page.playlists.map(playlistCard)));
    }
    const playlist = page.playlists.find((item) => String(item.id) === state.list) || (await request(`/playlists?${new URLSearchParams({ id: state.list })}`, { signal: life.signal })).playlist;
    if (life.signal.aborted) return;
    drawPlaylist(playlist);
  } catch (error) {
    if (life.signal.aborted) return;
    if (error.status === 404 || error.status === 403) return message("eye-off", t("svpChListGone"), "", backToLists());
    console.error("SuperVidPlayer could not load the playlists", error);
    pages.failed(parts.panel, () => show());
  }
}
const backToLists = () => goes(el("a", "mx-btn", [ui.icon("arrow-left"), el("span", "", t("playlists"))]), addressOf({ tab: "playlists" }), () => go({ tab: "playlists" }));
function drawPlaylist(playlist) {
  const videos = (playlist.videos || []).filter((video) => shown(video));
  const title = el("h2", "", own(playlist.title || playlist.name));
  title.tabIndex = -1;
  const play = textButton("mx-btn mx-btn-filled", "play", t("svpChPlayAll"));
  play.disabled = !videos.length;
  play.addEventListener("click", () => playAll(videos));
  const share = iconButton("svp-ch-tool", "share-2", t("share"));
  share.addEventListener("click", () => openShare(null, share, 0, { link: location.href, title: playlist.title || playlist.name, by: page.channel.name, art: el("div", "svp-result-thumb", picture(safeMedia(videos[0]?.thumbnail), () => el("span", "svp-result-blank", ui.icon("list-video")))) }));
  parts.panel.replaceChildren(backToLists(), el("header", "svp-ch-list-head liquid-glass", [
    el("div", "svp-ch-stack", el("div", "svp-result-thumb", picture(safeMedia(videos[0]?.thumbnail), () => el("span", "svp-result-blank", ui.icon("list-video"))))),
    el("div", "svp-result-text", [
      title, el("p", "svp-result-facts", [count(videos.length, "svpChVideosOne", "svpChVideosOther"), videos.length ? ` · ${lengthOf(videos)}` : ""].join("")),
      playlist.description?.trim() ? el("p", "", own(playlist.description.trim())) : null,
      el("div", "svp-ch-actions", [play, share]),
    ]),
  ]), videos.length ? el("ul", "svp-ch-grid", videos.map((video) => videoCard(video, false, video.channelId === page.channel.id ? "channel" : "results"))) : note("clapperboard", t("svpChNoVideos")));
  parts.status.textContent = playlist.title || playlist.name;
}

/* ------------------------------------------------------------- posts */
async function postsTab(life) {
  const { channel } = page;
  const list = el("ul", "svp-ch-posts");
  const writer = channel.isOwner ? postComposer(channel, () => void load()) : null;
  const place = el("div", "svp-ch-column", [writer, list]);
  parts.panel.replaceChildren(place);
  ui.enhance(place);
  async function load() {
    if (!list.childElementCount) list.replaceChildren(...Array.from({ length: 3 }, () => el("li", "svp-post svp-home-bone liquid-glass", [el("div", "svp-post-head", [bone("mx-avatar mx-avatar-md"), lines("is-name", "is-short")]), lines("", "", "is-short")])));
    try {
      const posts = (await loadPosts(channel.id, AbortSignal.any([life.signal, AbortSignal.timeout(60000)]))).filter((post) => shown(post));
      if (life.signal.aborted) return;
      if (!posts.length) return list.replaceChildren(el("li", "", note("message-square", t("svpChNoPosts"), t(channel.isOwner ? "svpChNoPostsOwner" : "svpChNoPostsVisitor"))));
      list.replaceChildren(...posts.map((post) => postCard(post, { signal: life.signal, changed: () => void load() })));
      ui.enhance(list);
      parts.status.textContent = t("svpNtfPosts");
      reach();
    } catch (error) {
      if (life.signal.aborted) return;
      console.error("SuperVidPlayer could not load the posts", error);
      const retry = textButton("mx-btn mx-btn-filled", "refresh-cw", t("svpRetry"));
      retry.addEventListener("click", () => { list.replaceChildren(); void load(); });
      list.replaceChildren(el("li", "", note("cloud-off", t("svpPageFailed"), t("svpCheckConnection"), retry)));
    }
  }
  // A link to one post goes to it
  function reach() {
    const item = state.post && list.querySelector(`[data-post="${CSS.escape(state.post)}"]`);
    if (!item) return;
    if (state.comments) item.openComments(true, state.comment);
    item.scrollIntoView({ block: "start", behavior: "instant" });
    item.classList.remove("is-found");
    void item.offsetWidth;
    item.classList.add("is-found");
  }
  void load();
  return reach;
}

/* ------------------------------------------------------------- Home */
const HOME = {
  latest: ["sparkles", "svpChLatest", { tab: "videos" }], popular: ["trending-up", "svpChPopular", { tab: "videos", sort: "views" }], shorts: ["zap", "shorts", { tab: "shorts" }],
  playlist: ["list-video", "playlists", { tab: "playlists" }], playlists: ["list-video", "playlists", { tab: "playlists" }], posts: ["message-square", "svpNtfPosts", { tab: "posts" }],
  upcoming: ["clock", "svpChUpcoming", { tab: "live" }], pastLive: ["radio", "live", { tab: "live" }], podcasts: ["podcast", "podcasts", { tab: "podcasts" }],
  channels: ["users", "svpChFeatured", null], recommendations: ["wand-sparkles", "svpChRecommended", null],
};
function section([icon, key, to], title, list, scrolls) {
  const heading = el("h2", "", [ui.icon(icon), title ? own(title) : el("span", "", t(key))]);
  heading.id = `svpChRow${++section.count}`;
  const tools = el("div", "svp-home-row-tools");
  if (to) tools.append(goes(el("a", "mx-btn mx-btn-text", t("svpChSeeAll")), addressOf(to), () => go(to)));
  if (scrolls) {
    const [back, next] = [iconButton("svp-rail-btn", "chevron-left", t("previous")), iconButton("svp-rail-btn", "chevron-right", t("next"))];
    tools.append(back, next);
    rail(list, back, next);
  }
  const node = el("section", "svp-ch-section", [el("div", "svp-home-row-head", [heading, tools]), list]);
  node.setAttribute("aria-labelledby", heading.id);
  return node;
}
section.count = 0;
function homeTab(life) {
  const { channel, data } = page;
  const all = [...new Map([...(data.home?.videos || []), ...(data.home?.shorts || []), ...(data.videos || [])].map((video) => [String(video.id), video])).values()].filter((video) => shown(video));
  const full = (item) => all.find((video) => String(video.id) === String(item.id)) || item;
  const long = all.filter((video) => !isShort(video));
  const row = (videos) => el("ul", "svp-ch-rail", videos.map((video) => cardOf(video)));
  const shortRow = (videos) => el("ul", "svp-results-shorts", videos.map((video) => cardOf(video, true)));
  const postRow = (posts) => el("ul", "svp-ch-post-row", posts.map((post) => postCard(post, { signal: life.signal, preview: true })));
  const listRow = (items) => el("ul", "svp-ch-rail", items.map(playlistCard));
  const big = (video) => { const item = cardOf(video, false); item.classList.add("is-spotlight"); return el("ul", "svp-ch-spotlight", item); };
  const posts = (data.posts || []).filter((post) => shown(post));
  let nodes;
  if (Array.isArray(channel.renderedSections)) { // the owner's own layout
    nodes = channel.renderedSections.filter(({ items }) => items?.length).map(({ type, title, items }) => {
      if (type === "featured" || type === "trailer") return big(full(items[0]));
      const kind = HOME[type] || HOME.latest;
      if (type === "posts") return section(kind, title, postRow(items.map((item) => posts.find((post) => post.id === item.id)).filter(Boolean)), false);
      if (type.startsWith("playlist")) return section(kind, title, listRow(items.map((item) => (data.playlists || []).find((list) => list.id === item.id) || item)), true);
      if (type === "channels") return section(kind, title, el("ul", "svp-results-channels", items.map((item) => card("svp-result-person liquid-glass", item.title, (name) => [avatar(item.title, "", "mx-avatar-lg"), name], null, channelAddress(item.id)))), false);
      if (type === "shorts") return section(kind, title, shortRow(items.map(full)), true);
      return section(kind, title, row(items.map(full)), true);
    });
  } else {
    const shorts = all.filter(isShort);
    const popular = [...long].filter((video) => video.viewCount > 0).sort((a, b) => b.viewCount - a.viewCount);
    const [first, ...rest] = long;
    nodes = [
      first && big(first),
      rest.length && section(HOME.latest, "", row(rest), true),
      shorts.length && section(HOME.shorts, "", shortRow(shorts), true),
      popular.length > 3 && !data.nextCursor && section(HOME.popular, "", row(popular), true),
      data.playlists?.length && section(HOME.playlists, "", listRow(data.playlists), true),
      posts.length && section(HOME.posts, "", postRow(posts.slice(0, 3)), false),
    ].filter(Boolean);
    // More videos than came with the page: the popular ones are asked for
    if (data.nextCursor) {
      void (async () => {
        try {
          const { videos } = await fetchVideos({ tab: "videos", sort: "views", q: "" }, null, life.signal);
          const found = videos.filter((video) => shown(video) && video.viewCount > 0).slice(0, 30);
          if (life.signal.aborted || found.length < 4) return;
          const node = section(HOME.popular, "", row(found), true);
          parts.panel.querySelector(".svp-ch-section")?.after(node);
          ui.enhance(node);
        } catch (error) { if (!life.signal.aborted) console.error("SuperVidPlayer could not load the popular videos", error); }
      })();
    }
  }
  if (!nodes.length) return message("clapperboard", t("svpChNothing"), t(channel.isOwner ? "svpChNothingOwner" : "svpChNothingVisitor"));
  parts.panel.replaceChildren(...nodes);
  parts.status.textContent = channel.name;
  ui.enhance(parts.panel);
}

/* ------------------------------------------------------------- drawing */
function drawBlocked() {
  const { channel } = page;
  const undo = textButton("mx-btn mx-btn-filled", "shield-check", t("svpUnblock"));
  undo.addEventListener("click", async () => {
    undo.disabled = true;
    try { await changeBlock(!settings.signedIn(), { id: String(channel.id), name: channel.name }, "unblock"); ui.toast(t("svpBlockUndone", { name: channel.name }), { icon: "shield-check" }); }
    catch (error) { console.error("SuperVidPlayer could not unblock the channel", error); ui.toast(t("svpUnblockRequestFailed"), { type: "error" }); undo.disabled = false; }
  });
  parts.bar.hidden = true;
  message("shield-ban", t("svpBlockDone", { name: channel.name }), t("svpBlockBody"), undo);
}
/** All of it, for a channel that wasn't on screen. */
function draw() {
  const { channel } = page;
  clear();
  parts.article.dataset.channelId = channel.id;
  drawHero();
  watchHero();
  // One address for each channel, with its username
  if (channel.username && state.c !== `@${channel.username}`) {
    const params = new URLSearchParams(location.search);
    params.delete("c");
    history.replaceState(history.state, "", channelAddress(channel.id, channel.username, Object.fromEntries(params)));
    state = readAddress();
  }
  parts.bar.hidden = false;
  drawTabs();
  drawTab();
}
function drawTab() {
  const { channel } = page;
  document.title = `${channel.name} - SuperVidPlayer`;
  if (!shown({ channelId: channel.id })) { clear(); return drawBlocked(); }
  parts.bar.hidden = false;
  drawFind();
  markTab();
  const key = [channel.id, state.tab, state.list].join("|");
  if (panel?.key === key) return void panel.sync?.();
  clear();
  const life = new AbortController();
  const mine = panel = { key, life };
  const result = (FEEDS.includes(state.tab) ? videosTab : { home: homeTab, playlists: playlistsTab, posts: postsTab }[state.tab])(life);
  void Promise.resolve(result).then((sync) => { if (typeof sync === "function") mine.sync = sync; });
}

let heroWatch;
function watchHero() {
  heroWatch?.disconnect();
  heroWatch = new IntersectionObserver((entries) => {
    const entry = entries.at(-1); // the newest, when several came at once
    const stuck = !entry.isIntersecting && entry.boundingClientRect.top < innerHeight / 2;
    parts.bar.classList.toggle("is-stuck", stuck);
    for (const name of ["mini", "follow"]) parts[name].inert = !stuck;
  }, { rootMargin: `-${Math.round(stuckAt()) + 30}px 0px 0px` });
  heroWatch.observe(parts.hero.querySelector(".svp-ch-head"));
}

function show() {
  const before = state;
  state = readAddress();
  if (pages.page() !== "channel") { // another page
    opening?.abort();
    opening = null;
    clearTimeout(typing);
    for (const media of parts.panel.querySelectorAll("video, audio")) media.pause(); // it stays as it is for when someone comes back
    return;
  }
  const found = known.get(state.c.toLowerCase());
  if (found && found.at === who()) {
    opening?.abort();
    opening = null;
    if (page === found && parts.hero.querySelector(".svp-ch-hero:not(.is-loading)")) return drawTab();
    page = found;
    return draw();
  }
  if (opening && before?.c === state.c) return;
  void open();
}

export default function setup(host) {
  parts = Object.fromEntries(Array.from(host.querySelectorAll("[data-part]"), (node) => [node.dataset.part, node]));
  parts.panel.after(hiddenComposer()); // outside the panel, so it's there whatever shows
  parts.article = host.querySelector(".svp-ch");
  setupFind();
  // The arrow keys move the shared tabs; the page follows
  parts.tabs.addEventListener("keyup", (event) => {
    const tab = event.target.closest?.('[role="tab"]');
    if (/^(Arrow|Home|End)/.test(event.key) && tab && tab.value !== state.tab) tab.click();
  });
  document.addEventListener("svp-route-change", show);
  addEventListener("popstate", show);
  const again = () => { known.clear(); lists.clear(); if (pages.page() === "channel") { state = readAddress(); void open(); } };
  document.addEventListener("svp-preferences-change", again);
  document.addEventListener("svp-channel-saved", again); // from Your Channel
  document.addEventListener("svp-blocked-change", ({ detail }) => {
    if (page && detail.id === String(page.channel.id) && pages.page() === "channel") { clear(); setTimeout(() => { if (page && pages.page() === "channel") drawTab(); }); }
  });
  show();
}
