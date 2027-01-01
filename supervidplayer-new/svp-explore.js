/*!
 * New SuperVidPlayer Explore (/explore). bootstrap.js loads it with components/explore.html.
 *
 *   /explore                              what's trending, every topic, and rows of videos, Shorts, channels and games
 *   /explore?topic=music                  a topic: music, gaming, live, podcasts, learning or news (and &sort=views)
 *   /explore?topic=trending               the rankings: &show=top, shorts or channels, and &category=
 *   /explore?topic=games                  every game (and &q=, or &tag= for the ones with a tag)
 *   /explore?topic=game&game=minecraft    a game's page, with its own tabs (svp-game.js)
 *
 * Each address keeps what it loaded, so Back shows it right away. Rows load when they're about to be seen, and one that
 * can't load doesn't take the others with it.
 */
import { gameAddress, gameArt } from "./svp-game-follow.js";
import { drawGame, GAME_TABS, gameFacts, tagName } from "./svp-game.js";
import { followControls, followHeaders, followState, guestFollowing, loadLevel } from "./svp-follow.js";
import { request, whatFailed } from "./svp-search.js";
import { avatar, badge, blocksReady, bone, channelAddress, channelLink, channelPicture, choiceChips, count, el, field, goes, iconButton, lines, moreButton, own, picture, rail, safeMedia, shown, swapIcon, textButton, verified, videoCard, watch, watchLink, wordsOf } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const pages = window.SVPPages;
const t = (key, vars) => ui.t(key, vars);
const number = (value) => new Intl.NumberFormat(ui.locale).format(value);
const calm = () => window.SVPSettings.calm();

/* ------------------------------------------------------------- topics */
// `ask` is what the server gets, `is` finds a topic's videos among the trending ones, and `top` is what it opens with
const TOPICS = {
  trending: { icon: "trending-up", label: "svpExTrending", about: "svpExTrendingAbout" },
  music: { icon: "music", label: "music", about: "svpExploreSubMusic", ask: { category: "music" }, is: (video) => video.category === "music", top: "featured" },
  gaming: { icon: "gamepad-2", label: "gaming", about: "svpExploreSubGaming", ask: { category: "gaming" }, is: (video) => video.category === "gaming", top: "featured" },
  live: { icon: "radio", label: "live", about: "svpExploreSubLive", ask: { tab: "live" }, is: (video) => video.kind === "live" || video.premiere === true, top: "live" },
  podcasts: { icon: "podcast", label: "podcasts", about: "svpExploreSubPodcasts", ask: { tab: "podcasts" }, is: (video) => video.kind === "podcast" || video.category === "podcasts" },
  learning: { icon: "graduation-cap", label: "learning", about: "svpExploreSubLearning", ask: { category: "education" }, is: (video) => video.category === "education" },
  news: { icon: "newspaper", label: "news", about: "svpExploreSubNews", ask: { category: "news" }, is: (video) => video.category === "news" },
  games: { icon: "joystick", label: "svpGames", about: "svpExGamesAbout" },
};
const SHOWS = { // the rankings
  now: { icon: "flame", label: "svpTrendNow", about: "svpTrendNowSub", tab: "top-100" },
  top: { icon: "eye", label: "svpMostViewed", about: "svpExTopAbout", tab: "top-100" },
  shorts: { icon: "zap", label: "shorts", about: "svpTrendShortsSub", tab: "top-shorts" },
  channels: { icon: "users", label: "svpTrendChannels", about: "svpTrendChannelsSub", tab: "top-channels" },
};
const CATEGORIES = [
  ["", "layout-grid"], ["music", "music"], ["gaming", "gamepad-2"], ["news", "newspaper"], ["education", "graduation-cap"], ["sports", "trophy"], ["entertainment", "clapperboard"],
  ["comedy", "laugh"], ["film", "film"], ["science", "flask-conical"], ["howto", "lightbulb"], ["podcasts", "podcast"], ["travel", "plane"], ["pets", "paw-print"], ["autos", "car"],
  ["people", "user-round"], ["nonprofits", "hand-heart"],
];

/* ------------------------------------------------------------- the address */
const isOpen = () => pages.page() === "explore";
function readAddress() {
  const params = new URLSearchParams(location.search);
  let topic = params.get("topic") || "";
  const game = params.get("game")?.trim() || "";
  if (topic === "game" ? !game : !Object.hasOwn(TOPICS, topic)) topic = "";
  const state = { topic };
  if (topic === "trending") {
    state.show = Object.hasOwn(SHOWS, params.get("show") || "") ? params.get("show") : "now";
    state.category = state.show !== "channels" && CATEGORIES.some(([id]) => id === params.get("category")) ? params.get("category") : "";
  } else if (topic === "games") Object.assign(state, { q: params.get("q")?.trim() || "", tag: params.get("tag")?.trim() || "" });
  else if (topic === "game") Object.assign(state, { game, show: Object.hasOwn(GAME_TABS, params.get("show") || "") ? params.get("show") : "videos" });
  else if (topic) state.sort = params.get("sort") === "views" ? "views" : "newest";
  return state;
}
const DEFAULTS = { show: ["now", "videos"], sort: ["newest"] };
/** An address, without what it would be anyway. */
const addressOf = (values) => pages.explore(Object.fromEntries(Object.entries(values).filter(([name, value]) => value && !DEFAULTS[name]?.includes(value))));
const topOf = () => scrollTo({ top: 0, behavior: "instant" });
/** Changes part of the address and stays where the page is scrolled. */
const change = (view, values) => pages.go(addressOf({ ...view.state, ...values }));

/* ------------------------------------------------------------- asking the server */
async function ask(view, path, values = {}) {
  await Promise.all([settings.ready, blocksReady()]);
  const params = settings.apply(new URLSearchParams(values));
  return request(`${path}?${params}`, { headers: followHeaders(), signal: AbortSignal.any([view.life.signal, AbortSignal.timeout(60000)]) });
}
export const allowed = (video) => shown(video, "home");
const unique = (items) => [...new Map(items.map((item) => [String(item.id), item])).values()];
// How fast something is watched for its age. The two extra hours keep a new video with a few views from being first.
function pace(video) {
  const at = Date.parse(video.publishedAt || video.createdAt);
  const hours = Number.isFinite(at) ? Math.max(0, (Date.now() - at) / 3600000) : 24 * 365;
  return (Number(video.viewCount) || 0) / (hours + 2) ** 1.5;
}
const byPace = (videos) => [...videos].sort((a, b) => pace(b) - pace(a));
const startsIn = (video) => (video.premiere === true ? Number(video.premiereStartsInMs) || 0 : 0);
export const isShort = (video) => video.kind === "short";

/* ------------------------------------------------------------- pieces */
export function note(icon, heading, text, action, name = "") {
  const mark = el("span", "mx-shape mx-shape-cookie", ui.icon(icon));
  mark.setAttribute("aria-hidden", "true");
  const box = el("div", `mx-empty ${name}`, [mark, el("h3", "", heading), text ? el("p", "", text) : null, action || null]);
  return icon === "cloud-off" && text ? window.SVPPages.offline(box) : box; // not each row of a page
}
export function link(className, icon, text, address) {
  return goes(el("a", className, [icon && ui.icon(icon), el("span", "", text)]), address);
}
export function retryButton(act) {
  const button = textButton("mx-btn mx-btn-filled", "refresh-cw", t("svpRetry"));
  button.dataset.svpRetry = ""; // svp-pages.js presses it when requests work again
  button.addEventListener("click", act);
  return button;
}
export const shape = (icon) => { const mark = el("span", "mx-shape mx-shape-cookie svp-ex-shape", ui.icon(icon)); mark.setAttribute("aria-hidden", "true"); return mark; };
const BONES = {
  video: () => el("li", "svp-result svp-home-card svp-home-bone liquid-glass", [bone("svp-result-thumb"), el("div", "svp-home-info", [bone("mx-avatar mx-avatar-sm"), lines("is-title", "is-short", "is-name")])]),
  short: () => el("li", "svp-result svp-result-short svp-home-bone", [bone("svp-result-thumb"), lines("is-title", "is-short")]),
  channel: () => el("li", "svp-ex-channel svp-home-bone liquid-glass", [bone("svp-ex-channel-art"), bone("mx-avatar mx-avatar-lg"), lines("is-title", "is-short")]),
  game: () => el("li", "svp-ex-game svp-home-bone liquid-glass", [bone("svp-ex-game-art"), lines("is-title")]),
};
const LISTS = {
  video: ["svp-home-resume", "svp-home-videos"], short: ["svp-results-shorts", "svp-results-shorts is-grid"],
  channel: ["svp-ex-channels", "svp-ex-channels is-grid"], game: ["svp-ex-games", "svp-ex-games is-grid"],
};
export function bones(kind, amount) {
  return Array.from({ length: amount }, () => { const item = BONES[kind](); item.setAttribute("aria-hidden", "true"); return item; });
}

const follows = new Map(); // channel id -> one state for all of its cards
export function channelTile(channel) {
  const id = String(channel.id);
  let state = follows.get(id);
  if (!state) {
    state = followState({ id: channel.id, name: channel.name, following: Boolean(channel.following) || guestFollowing(channel.id), followers: channel.followerCount, level: channel.following ? channel.notificationLevel : undefined });
    follows.set(id, state);
  }
  const followers = el("p", "svp-result-facts");
  const draw = () => { followers.textContent = Number.isFinite(Number(state.followers ?? NaN)) ? count(Number(state.followers), "svpChFollowersOne", "svpChFollowersOther") : `@${channel.username || ""}`; };
  state.draws.add(draw);
  draw();
  const open = goes(el("a", "svp-result-open", own(channel.name)), channelAddress(channel.id, channel.username));
  const art = el("div", "svp-ex-channel-art", picture([channel.banner, channel.bannerVideo?.video?.thumbnail].find((url) => /^data:image\/|^\/(?!\/)/.test(url || "")) || "", () => el("span")));
  const item = el("li", "svp-result svp-ex-channel liquid-glass", [
    art, avatar(channel.name, channel.profilePictureUrl || channel.avatar, "mx-avatar-lg"),
    el("h3", "", [open, channel.verified ? verified() : null]), followers,
    channel.isOwner ? null : el("div", "svp-follow", followControls(state)),
  ]);
  item.dataset.channel = id;
  void loadLevel(state, AbortSignal.timeout(30000));
  return item;
}
export function gameTile(game) {
  return el("li", "svp-result svp-ex-game liquid-glass", [
    el("div", "svp-ex-game-art", [picture(gameArt(game.banner), () => el("span")), el("span", "svp-ex-game-icon", picture(gameArt(game.icon), () => ui.icon("gamepad-2")))]),
    el("h3", "", goes(el("a", "svp-result-open", own(game.title)), gameAddress(game.id))),
    gameFacts(game) ? el("p", "svp-result-facts", own(gameFacts(game))) : null,
  ]);
}
const CARDS = { video: (video) => videoCard(video, isShort(video), "home"), short: (video) => videoCard(video, true, "home"), channel: channelTile, game: gameTile };

/** Puts its place in the ranking on a card. */
function ranked(item, place) {
  const mark = el("span", "svp-ex-place");
  item.classList.add("is-ranked");
  (item.querySelector(".svp-result-thumb, .svp-ex-channel-art") || item).append(mark);
  setPlace(item, place);
  return item;
}
function setPlace(item, place) {
  const mark = item.querySelector(".svp-ex-place");
  mark.textContent = number(place);
  mark.classList.toggle("is-top", place <= 3);
}

/* ------------------------------------------------------------- rows that scroll sideways */
let sequence = 0;
/**
 * A heading, and a row of cards under it that loads when it's about to be seen.
 * `load` returns the items, and an empty row goes away. `more`, if there is one, returns the next ones near the row's end.
 */
export function row(view, { icon, heading, kind, address, load, more, places, card: cardOf = CARDS[kind] }) {
  const title = el("h2", "", [ui.icon(icon), el("span", "", heading)]);
  title.id = `svpExRow${++sequence}`;
  const [back, next] = [iconButton("svp-rail-btn", "chevron-left", t("previous")), iconButton("svp-rail-btn", "chevron-right", t("next"))];
  const all = address ? link("mx-btn svp-ex-all", null, t("svpExSeeAll"), address) : null;
  if (all) { all.setAttribute("aria-label", `${t("svpExSeeAll")}: ${heading}`); all.addEventListener("click", (event) => { if (event.defaultPrevented) topOf(); }); }
  const list = el("ul", LISTS[kind][0], bones(kind, 6));
  const node = el("section", "svp-ex-row", [el("div", "svp-home-row-head", [title, el("div", "svp-home-row-tools", [all, back, next])]), list]);
  node.setAttribute("aria-labelledby", title.id);
  rail(list, back, next);
  let busy = false;
  let onward = Boolean(more);
  const add = (items) => {
    const from = list.querySelectorAll(":scope > li:not(.svp-home-bone)").length;
    list.append(...items.map((item, index) => { const card = cardOf(item); return places ? ranked(card, from + index + 1) : card; }));
    ui.enhance(list);
  };
  async function start() {
    if (busy) return;
    busy = true;
    if (!list.isConnected || !list.querySelector(".svp-home-bone")) list.replaceChildren(...bones(kind, 6));
    list.hidden = false;
    node.querySelector(".svp-ex-row-error")?.remove();
    node.setAttribute("aria-busy", "true");
    try {
      const items = await load();
      list.replaceChildren();
      if (!items.length) return node.remove();
      add(items);
    } catch (error) {
      if (view.life.signal.aborted) return;
      console.error(`SuperVidPlayer could not load “${heading}”`, error);
      list.hidden = true;
      node.append(note("cloud-off", whatFailed(kind === "channel" ? "svpErrChannels" : "svpErrLoad", error, { name: heading }), "", retryButton(() => void start()), "svp-ex-row-error liquid-glass"));
    } finally {
      busy = false;
      node.removeAttribute("aria-busy");
    }
  }
  if (more) list.addEventListener("scroll", async () => {
    if (busy || !onward || list.scrollWidth - list.clientWidth - Math.abs(list.scrollLeft) > 900) return;
    busy = true;
    try {
      const items = await more();
      onward = items.length > 0;
      add(items);
    } catch (error) { if (!view.life.signal.aborted) console.error(`SuperVidPlayer could not load more of “${heading}”`, error); }
    busy = false;
  }, { passive: true });
  view.near(node, start);
  return node;
}

/* ------------------------------------------------------------- the spotlight */
const clocks = new Set(); // premieres that count down: { node, at }
function left(ms) {
  const total = Math.ceil(ms / 1000);
  const [days, hours, minutes, seconds] = [Math.floor(total / 86400), Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60];
  const pad = (value) => String(value).padStart(2, "0");
  return `${days ? `${t("svpPremiereDaysShort", { n: number(days) })} ` : ""}${days || hours ? `${pad(hours)}:` : ""}${pad(minutes)}:${pad(seconds)}`;
}
function tick() {
  if (document.hidden || !isOpen()) return;
  for (const one of clocks) {
    if (!one.node.isConnected && one.shown) { clocks.delete(one); continue; }
    one.shown ||= one.node.isConnected;
    const rest = one.at - Date.now();
    one.node.textContent = rest > 0 ? left(rest) : t("svpPremiereStarting");
  }
}
setInterval(tick, 1000);

function slideOf(video, words) {
  const wait = startsIn(video);
  const live = !wait && (video.status === "live" || video.kind === "live" && !video.endedAt && !video.durationSeconds);
  const facts = [Number.isFinite(Number(video.viewCount ?? NaN)) && !wait ? count(Number(video.viewCount), "svpViewsOne", "viewsCount") : ""].filter(Boolean);
  const about = video.description?.trim() ? el("p", "svp-result-about", video.description.trim()) : null;
  if (about) about.dir = "auto";
  const mark = wait ? badge("clapperboard", t("svpPremiere")) : live ? badge("radio", t("svpExploreLiveNow")) : badge("trending-up", words);
  mark.classList.toggle("is-live", live);
  let countdown = null;
  if (wait) {
    const clock = el("span", "svp-ex-clock");
    clocks.add({ node: clock, at: Date.now() + wait });
    clock.textContent = left(wait);
    countdown = el("p", "svp-ex-when", [`${t("svpPremiereIn")} `, clock]);
  }
  const address = watchLink(video.id);
  const go = goes(el("a", "mx-btn mx-btn-filled svp-ex-watch", [ui.icon(wait ? "clapperboard" : "play"), el("span", "", t(wait ? "svpExploreWaitingRoom" : "svpExploreWatch"))]), address, () => watch(video.id));
  go.setAttribute("aria-label", `${wordsOf(go).textContent}: ${video.title}`);
  const slide = el("article", "svp-result svp-ex-slide", [
    el("div", "svp-ex-slide-art", picture(safeMedia(video.thumbnail), () => el("span"))),
    el("div", "svp-ex-slide-text", [
      mark,
      el("h2", "", goes(el("a", "svp-result-open", own(video.title)), address, () => watch(video.id))),
      el("div", "svp-result-channel", [channelPicture(video.channelId, video.channelName, video.channelHandle, video.channelAvatar, "mx-avatar-sm"), channelLink(video.channelId, video.channelName, video.channelHandle), video.channelVerified ? verified() : null]),
      facts.length ? el("p", "svp-result-facts", facts.join(" · ")) : null, countdown, about,
      el("div", "svp-ex-slide-end", [go, moreButton(video, "home")]),
    ]),
  ]);
  slide.dataset.video = video.id;
  slide.dataset.channel = video.channelId || "";
  return slide;
}
let resting = calm(); // paused by its button; the other spotlights stay paused, too
/** Big slides, one at a time. The pictures under them say what's next, and the one on screen fills up until the next slide. */
function spotlight(view, videos, heading, words, address) {
  if (!videos.length) return null;
  const glow = el("div", "svp-ex-glow");
  glow.setAttribute("aria-hidden", "true");
  const stage = el("div", "svp-ex-stage liquid-glass", videos.map((video, index) => slideOf(video, words(index + 1))));
  const picks = el("div", "svp-ex-picks", videos.map((video) => {
    const pick = el("button", "svp-ex-pick", [el("span", "svp-ex-pick-art", picture(safeMedia(video.thumbnail), () => ui.icon("play"))), own(video.title), el("span", "svp-ex-bar", el("span"))]);
    pick.type = "button";
    pick.dataset.video = video.id;
    pick.dataset.channel = video.channelId || "";
    pick.addEventListener("click", () => { go([...picks.children].indexOf(pick)); });
    return pick;
  }));
  picks.setAttribute("role", "group");
  picks.setAttribute("aria-label", heading);
  const pause = iconButton("svp-ex-pause", "pause", "");
  const [back, next] = [iconButton("svp-rail-btn", "chevron-left", t("previous")), iconButton("svp-rail-btn", "chevron-right", t("next"))];
  const all = address ? link("mx-btn svp-ex-all", null, t("svpExSeeAll"), address) : null;
  if (all) all.setAttribute("aria-label", `${t("svpExSeeAll")}: ${heading}`);
  const node = el("section", "svp-ex-spot", [
    glow, el("div", "svp-home-row-head", [el("h2", "", [ui.icon("sparkles"), el("span", "", heading)]), el("div", "svp-home-row-tools", [all, pause, back, next])]), stage, picks,
  ]);
  node.setAttribute("aria-roledescription", "carousel");
  node.setAttribute("aria-label", heading);

  const holds = new Set();
  let current = null;
  const drawHold = () => {
    const alone = stage.children.length < 2;
    for (const button of [pause, back, next, picks]) button.hidden = alone;
    node.classList.toggle("is-running", !resting && !holds.size && !alone);
    swapIcon(pause, resting ? "play" : "pause");
    pause.setAttribute("aria-label", t(resting ? "svpExplorePlay" : "svpExplorePause"));
    pause.title = pause.getAttribute("aria-label");
  };
  const hold = (why, on) => { holds[on ? "add" : "delete"](why); drawHold(); };
  function go(to) {
    const slides = [...stage.children];
    if (!slides.length) return node.remove();
    const at = (to + slides.length) % slides.length;
    current = slides[at];
    for (const [index, slide] of slides.entries()) {
      slide.classList.toggle("is-current", index === at);
      slide.inert = index !== at;
      slide.setAttribute("role", "group");
      slide.setAttribute("aria-roledescription", "slide");
      slide.setAttribute("aria-label", t("svpExploreSlide", { n: number(index + 1), total: number(slides.length) }));
      const pick = picks.children[index];
      pick.classList.toggle("is-current", index === at);
      if (index === at) pick.setAttribute("aria-current", "true"); else pick.removeAttribute("aria-current");
    }
    // The pictures scroll by themselves, without moving the page
    const [box, frame] = [picks.children[at].getBoundingClientRect(), picks.getBoundingClientRect()];
    if (box.left < frame.left || box.right > frame.right) picks.scrollBy({ left: box.left + box.width / 2 - frame.left - frame.width / 2, behavior: calm() ? "instant" : "smooth" });
    const art = current.querySelector(".svp-ex-slide-art img");
    glow.replaceChildren(...[...glow.children].slice(-1), ...(art ? [Object.assign(el("img"), { src: art.src, alt: "" })] : []));
    drawHold();
  }
  const step = (by) => go([...stage.children].indexOf(current) + by);
  back.addEventListener("click", () => step(-1));
  next.addEventListener("click", () => step(1));
  pause.addEventListener("click", () => { resting = !resting; for (const draw of view.spots) draw(); });
  view.spots.push(drawHold);
  // The bar that fills up is the timer, so it always agrees with what's on screen
  picks.addEventListener("animationend", (event) => { if (event.animationName === "svp-ex-fill" && !resting) step(1); });
  stage.addEventListener("pointerenter", (event) => { if (event.pointerType === "mouse") hold("pointer", true); });
  stage.addEventListener("pointerleave", () => hold("pointer", false));
  node.addEventListener("focusin", (event) => { if (event.target.matches(":focus-visible")) hold("focus", true); });
  node.addEventListener("focusout", (event) => { if (!node.contains(event.relatedTarget)) hold("focus", false); });
  let from = null;
  stage.addEventListener("touchstart", (event) => { from = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null; hold("touch", true); }, { passive: true });
  stage.addEventListener("touchend", (event) => {
    hold("touch", false);
    if (!from) return;
    const [x, y] = [event.changedTouches[0].clientX - from.x, event.changedTouches[0].clientY - from.y];
    from = null;
    if (Math.abs(x) < 50 || Math.abs(x) < Math.abs(y) * 1.4) return;
    event.preventDefault(); // it was a swipe, not a tap
    step(x < 0 === (getComputedStyle(stage).direction !== "rtl") ? 1 : -1);
  });
  stage.addEventListener("touchcancel", () => { from = null; hold("touch", false); });
  new IntersectionObserver(([entry]) => hold("away", !entry.isIntersecting), { threshold: 0.3 }).observe(stage);
  view.changed.push(() => { // Not interested, or a blocked channel
    if (!node.isConnected) return;
    if (!current?.isConnected || stage.children.length !== picks.querySelectorAll("[aria-current]").length) go(Math.max(0, [...stage.children].indexOf(current)));
  });
  go(0);
  return node;
}
const spotBone = () => { const box = el("div", "svp-ex-spot is-bone", bone("svp-ex-stage")); box.setAttribute("aria-hidden", "true"); return box; };

/* ------------------------------------------------------------- lists that keep loading */
/** `next(cursor)` returns { items, next }. */
function endless(view, { kind, next, places, empty, className = "", card: cardOf = CARDS[kind] }) {
  const list = el("ul", `${LISTS[kind][1]} ${className}`);
  const end = el("div", "svp-results-end");
  const node = el("div", "", [list, end]);
  let cursor = null;
  let first = true;
  let busy = false;
  let stuck = false;
  const watcher = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting) && !stuck) void more(); }, { rootMargin: "800px" });
  const cards = () => [...list.children].filter((item) => !item.classList.contains("svp-home-bone"));
  function finish() {
    watcher.disconnect();
    if (places) cards().forEach((item, index) => setPlace(item, index + 1));
    end.replaceChildren();
    if (cursor) watcher.observe(end); // asks again whether the end is in view
    else if (!cards().length) end.append(empty());
  }
  async function more() {
    if (busy || view.life.signal.aborted) return;
    busy = true;
    stuck = false;
    end.replaceChildren();
    list.append(...bones(kind, first ? 12 : 4));
    node.setAttribute("aria-busy", "true");
    if (first) parts.status.textContent = t("loading");
    let failed = null;
    try {
      const page = await next(cursor);
      const from = cursor;
      cursor = page.next && String(page.next) !== from ? String(page.next) : null;
      for (const item of list.querySelectorAll(".svp-home-bone")) item.remove();
      const at = cards().length;
      list.append(...page.items.map((item, index) => { const card = cardOf(item); return places ? ranked(card, at + index + 1) : card; }));
      ui.enhance(list);
      first = false;
      parts.status.textContent = "";
    } catch (error) { failed = error; }
    busy = false;
    node.removeAttribute("aria-busy");
    if (view.life.signal.aborted) return;
    if (!failed) return finish();
    console.error(`SuperVidPlayer could not load ${first ? "" : "more of "}Explore`, failed);
    for (const item of list.querySelectorAll(".svp-home-bone")) item.remove();
    stuck = true;
    parts.status.textContent = "";
    if (first) return pages.failed(end, () => void more()); // the rest of the page stays
    end.replaceChildren(note("cloud-off", t("errVideosLoad"), t("svpCheckConnection"), retryButton(() => void more())));
  }
  view.changed.push(() => { if (!busy && !stuck && !first) finish(); });
  view.onShow.push(() => { if (stuck && first) void more(); }); // back on a page that couldn't load
  void more();
  return node;
}

/* ------------------------------------------------------------- /explore */
const nothing = (icon) => () => note(icon, t("svpExploreEmpty"), t("svpExploreEmptyBody"), goes(el("a", "mx-btn mx-btn-filled", [ui.icon("house"), el("span", "", t("home"))]), pages.home()));
async function drawHub(view) {
  const title = el("h1", "svp-results-status", t("svpExplore"));
  title.id = "svpExploreTitle";
  title.tabIndex = -1;
  const tiles = el("div", "svp-ex-topics");
  view.node.replaceChildren(title, spotBone(), tiles);
  const topics = Object.entries(TOPICS).filter(([id]) => id !== "games");
  const arts = topics.map(([id, topic]) => {
    const art = el("span", "svp-ex-topic-art");
    const tile = el("a", `svp-ex-topic liquid-glass is-${id}`, [art, shape(topic.icon), el("span", "svp-ex-topic-text", [el("strong", "", t(topic.label)), el("span", "", t(topic.about))])]);
    tiles.append(goes(tile, addressOf({ topic: id })));
    tile.setAttribute("data-mu-press", "");
    return art;
  });
  const failed = el("div");
  let stuck = false;
  view.onShow.push(() => { if (stuck) void fill(); }); // back on a page that couldn't load
  await fill();
  async function fill() {
    stuck = false;
    if (failed.isConnected) failed.replaceWith(spotBone());
    let trending;
    try {
      trending = ((await ask(view, "/trending", { tab: "top-100", limit: "100" })).items || []).filter(allowed);
    } catch (error) {
      if (view.life.signal.aborted) return;
      console.error("SuperVidPlayer could not load Explore", error);
      stuck = true;
      view.node.querySelector(".svp-ex-spot").replaceWith(failed); // the topics stay
      return pages.failed(failed, () => void fill());
    }
    drawRows(view, trending, topics, arts);
  }
}
function drawRows(view, trending, topics, arts) {
  const fast = byPace(trending.filter((video) => !isShort(video)));
  const spot = spotlight(view, fast.slice(0, 6), t("svpExTrending"), (place) => t("svpExPlace", { n: number(place) }), addressOf({ topic: "trending" }));
  if (spot) view.node.querySelector(".svp-ex-spot").replaceWith(spot); else view.node.querySelector(".svp-ex-spot").remove();
  const used = new Set();
  for (const [index, [, topic]] of topics.entries()) { // each topic has its most popular video's picture, and no two have the same one
    const video = fast.find((one) => (!topic.is || topic.is(one)) && !used.has(one.id) && safeMedia(one.thumbnail));
    if (!video) continue;
    used.add(video.id);
    arts[index].append(picture(safeMedia(video.thumbnail), () => el("span")));
  }

  const videosOf = (values) => async () => ((await ask(view, "/home", { limit: "20", ...values })).videos || []).filter(allowed);
  let games = null;
  const moreGames = async () => {
    if (games === "") return [];
    const data = await ask(view, "/games", games ? { cursor: games } : {});
    games = data.nextCursor || "";
    return data.games || [];
  };
  view.node.append(
    row(view, { icon: "radio", heading: t("svpExploreLiveAndPremieres"), kind: "video", address: addressOf({ topic: "live" }), load: () => liveNow(view) }),
    row(view, { icon: "eye", heading: t("svpMostViewed"), kind: "video", places: true, address: addressOf({ topic: "trending", show: "top" }), load: async () => trending.filter((video) => !isShort(video)).slice(0, 20) }),
    row(view, { icon: "zap", heading: t("svpExShorts"), kind: "short", address: addressOf({ topic: "trending", show: "shorts" }), load: async () => ((await ask(view, "/trending", { tab: "top-shorts" })).items || []).filter(allowed) }),
    row(view, { icon: "users", heading: t("svpExChannels"), kind: "channel", address: addressOf({ topic: "trending", show: "channels" }), load: () => topChannels(view) }),
    row(view, { icon: "music", heading: t("music"), kind: "video", address: addressOf({ topic: "music" }), load: videosOf(TOPICS.music.ask) }),
    row(view, { icon: "gamepad-2", heading: t("gaming"), kind: "video", address: addressOf({ topic: "gaming" }), load: videosOf(TOPICS.gaming.ask) }),
    row(view, { icon: "joystick", heading: t("svpGames"), kind: "game", address: addressOf({ topic: "games" }), load: () => { games = null; return moreGames(); }, more: moreGames }),
    ...["learning", "podcasts", "news"].map((id) => row(view, { icon: TOPICS[id].icon, heading: t(TOPICS[id].label), kind: "video", address: addressOf({ topic: id }), load: videosOf(TOPICS[id].ask) })),
  );
}
const topChannels = async (view) => ((await ask(view, "/trending", { tab: "top-channels" })).items || []).filter((channel) => shown({ channelId: channel.id }, "home"));
/** Premieres, soonest first, and then what's live. */
async function liveNow(view) {
  const [premieres, feed] = await Promise.all([ask(view, "/premieres"), ask(view, "/home", TOPICS.live.ask)]);
  return unique([...premieres.videos || [], ...feed.videos || []]).filter(allowed);
}

/* ------------------------------------------------------------- a topic */
function header(icon, label, about, end) {
  const title = el("h1", "", label);
  title.id = "svpExploreTitle";
  title.tabIndex = -1;
  return el("header", "svp-ex-head", [shape(icon), el("div", "svp-result-text", [title, about ? el("p", "svp-result-facts", about) : null]), end || null]);
}
const chooser = (label, choices, value, act) => { const group = choiceChips(label, choices, value, act); group.classList.add("svp-ex-choices"); return group; };
/** The choices beside a list's heading. */
const listHead = (icon, heading, ...tools) => el("div", "svp-home-row-head svp-ex-list-head", [el("h2", "", [ui.icon(icon), el("span", "", heading)]), ...tools]);

function drawTopic(view) {
  const { topic: id, sort } = view.state;
  const topic = TOPICS[id];
  const top = el("div", "svp-ex-top");
  if (topic.top) top.append(spotBone());
  const beside = el("div", "svp-ex-beside");
  const sorts = chooser(t("svpSortBy"), [["newest", t("svpNewest")], ["views", t("svpMostViewed")]], sort, (next) => change(view, { sort: next }));
  view.node.replaceChildren(header(topic.icon, t(topic.label), t(topic.about)), top, beside, listHead(topic.icon, t(id === "live" ? "svpExploreLiveAll" : "svpVideos"), sorts));
  if (topic.top === "live") {
    liveNow(view).then((videos) => {
      const now = videos.filter((video) => startsIn(video) || !video.durationSeconds || video.status === "live");
      top.replaceChildren(...[spotlight(view, now, t("svpExploreLiveAndPremieres"), () => t("live"))].filter(Boolean));
    }, (error) => { top.replaceChildren(); if (!view.life.signal.aborted) console.error("SuperVidPlayer could not load the premieres", error); });
  }
  if (id === "gaming") {
    let cursor = null;
    const games = async () => {
      if (cursor === "") return [];
      const data = await ask(view, "/games", cursor ? { cursor } : {});
      cursor = data.nextCursor || "";
      return data.games || [];
    };
    beside.append(row(view, { icon: "joystick", heading: t("svpGames"), kind: "game", address: addressOf({ topic: "games" }), load: () => { cursor = null; return games(); }, more: games }));
  }
  view.node.append(endless(view, { kind: "video", empty: nothing(topic.icon), async next(cursor) {
    const data = await ask(view, "/home", { ...topic.ask, sort, ...(cursor && { cursor }) }).catch((error) => {
      if (topic.top === "featured" && !cursor) top.replaceChildren();
      throw error;
    });
    if (!cursor) {
      if (topic.top === "featured") top.replaceChildren(...[spotlight(view, byPace((data.featured || []).filter(allowed)), t("svpExploreFeatured"), () => t("svpChPopular"))].filter(Boolean));
      const shorts = (data.shorts || []).filter(allowed);
      if (shorts.length) beside.append(row(view, { icon: "zap", heading: t("shorts"), kind: "short", load: async () => shorts }));
    }
    return { items: (data.videos || []).filter(allowed), next: data.nextCursor };
  } }));
}

/* ------------------------------------------------------------- the rankings */
function drawTrending(view) {
  const { show, category } = view.state;
  const { tab, about } = SHOWS[show];
  const kind = { shorts: "short", channels: "channel" }[show] || "video";
  const shows = chooser(t("svpTrendTabs"), Object.entries(SHOWS).map(([id, item]) => [id, t(item.label)]), show, (next) => change(view, { show: next, ...(next === "channels" && { category: "" }) }));
  const nodes = [header("trending-up", t("svpExTrending"), t(about)), shows];
  if (show !== "channels") {
    const chips = el("div", "svp-home-tabs", CATEGORIES.map(([id, icon]) => {
      const chip = textButton("mx-chip", icon, t(id ? `category_${id}` : "svpAll"));
      chip.value = id;
      chip.setAttribute("aria-pressed", String(id === category));
      chip.addEventListener("click", () => change(view, { category: id }));
      return chip;
    }));
    chips.setAttribute("role", "group");
    chips.setAttribute("aria-label", t("svpTrendCategories"));
    const [back, next] = [iconButton("svp-rail-btn", "chevron-left", t("previous")), iconButton("svp-rail-btn", "chevron-right", t("next"))];
    rail(chips, back, next);
    view.onShow.push(() => showChosen(chips));
    nodes.push(el("div", "svp-home-bar", [back, chips, next]));
  }
  view.node.replaceChildren(...nodes, endless(view, { kind, places: true, className: kind === "video" ? "has-top" : "", empty: nothing("trending-up"), async next(cursor) {
    if (show === "channels") return { items: await topChannels(view), next: null };
    const items = (await ask(view, "/trending", { tab, limit: "100", ...(category && { category }), ...(cursor && { cursor }) })).items || [];
    const wanted = items.filter((video) => allowed(video) && (show === "shorts" || !isShort(video)));
    // Now is the most viewed ones by how fast that's going, so there's one page of it
    return show === "now" ? { items: byPace(wanted), next: null } : { items: wanted, next: items.length === 100 ? items.at(-1).id : null };
  } }));
}

/* ------------------------------------------------------------- games */
function drawGames(view) {
  const { q, tag } = view.state;
  const find = field("input", t("svpGamesSearch"), q);
  find.box.classList.add("svp-ch-find");
  find.box.setAttribute("role", "search");
  find.input.enterKeyHint = "search";
  find.input.autocomplete = "off";
  find.box.querySelector(".mx-field-box").prepend(ui.icon("search"));
  const list = el("div");
  const top = header("joystick", t("svpGames"), t("svpExGamesAbout"), find.box);
  view.node.replaceChildren(top, list);
  if (tag) {
    const all = link("mx-btn svp-ex-all", "x", t("svpGmAllGames"), addressOf({ topic: "games" }));
    top.after(all);
  }
  function named(name) { // the games with a tag
    const words = t("svpGmTagged", { tag: name });
    top.querySelector("h1").textContent = words;
    view.title = words;
    if (current === view) nameTab(view);
  }
  let part = null; // the list on screen, so a new search stops the one before
  const search = (words) => {
    part?.life.abort();
    part = { ...view, life: new AbortController(), changed: [] };
    view.life.signal.addEventListener("abort", () => part.life.abort(), { once: true });
    list.replaceChildren(endless(part, { kind: "game", empty: () => note("search-x", t("svpGamesEmpty")), async next(cursor) {
      const data = await ask(part, "/games", { limit: "60", ...(words && { q: words }), ...(tag && { tag }), ...(cursor && { cursor }) });
      if (data.tag) named(tagName(data.tag));
      return { items: data.games || [], next: data.nextCursor };
    } }));
  };
  let timer = 0;
  let last = q;
  find.input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const words = find.input.value.trim();
      if (words === last) return;
      last = words;
      const key = view.key;
      view.state.q = words;
      view.key = keyOf(view.state);
      if (views.get(key) === view) views.delete(key);
      views.get(view.key)?.drop();
      views.set(view.key, view);
      if (current === view) history.replaceState(history.state, "", addressOf(view.state)); // typing isn't a new page
      search(words);
    }, 250);
  });
  search(q);
}
/** What a game's page shares with Explore. */
const KIT = { ask, endless, row, note, allowed, change, named(view, title) { view.title = title; if (current === view) nameTab(view); } };

/* ------------------------------------------------------------- showing them */
const DRAW = { "": drawHub, trending: drawTrending, games: drawGames, game: (view) => drawGame(view, KIT) };
const views = new Map(); // address -> what it shows
let current = null;
let parts = null;
let updateTabs = () => {};
const keyOf = (state) => addressOf(state.topic === "game" ? { ...state, show: "" } : state); // a game's tabs are one page
const nameTab = ({ title, state }) => { document.title = `${title || t(TOPICS[state.topic]?.label || "svpExplore")} - SuperVidPlayer`; };
function build(state) {
  const watchers = new Map();
  const seen = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) if (isIntersecting) { seen.unobserve(target); void watchers.get(target)(); }
  }, { rootMargin: "500px" });
  const view = {
    state, key: keyOf(state), life: new AbortController(), node: el("div", "svp-ex-view"), changed: [], onShow: [], chosen: [], spots: [], title: "",
    near(node, act) { watchers.set(node, act); seen.observe(node); },
    drop() {
      view.life.abort();
      seen.disconnect();
      view.node.remove();
      if (views.get(view.key) === view) views.delete(view.key);
    },
  };
  return view;
}
function showChosen(box) {
  const chosen = box.querySelector('[aria-pressed="true"]');
  if (!chosen) return;
  const [chip, frame] = [chosen.getBoundingClientRect(), box.getBoundingClientRect()];
  if (chip.left < frame.left || chip.right > frame.right) box.scrollLeft += chip.left - frame.left - (frame.width - chip.width) / 2;
}
function drawTabs(topic) {
  parts.bar.hidden = !topic || topic === "game"; // /explore has bigger ones, and a game's page has its own
  if (parts.bar.hidden) return;
  if (!parts.tabs.childElementCount) {
    parts.tabs.append(...[["", "compass", "svpExplore"], ...Object.entries(TOPICS).map(([id, { icon, label }]) => [id, icon, label])].map(([id, icon, label]) => {
      const chip = textButton("mx-chip", icon, t(label));
      chip.value = id;
      chip.addEventListener("click", () => { pages.go(addressOf({ topic: id })); topOf(); });
      return chip;
    }));
    ui.enhance(parts.tabs);
  }
  for (const chip of parts.tabs.children) chip.setAttribute("aria-pressed", String(chip.value === topic));
  updateTabs();
  showChosen(parts.tabs);
  requestAnimationFrame(() => showChosen(parts.tabs)); // the arrows may have taken some of its room
}
function show() {
  if (!isOpen()) return;
  const state = readAddress();
  const key = keyOf(state);
  drawTabs(state.topic);
  parts.message.hidden = true;
  parts.message.replaceChildren();
  let view = views.get(key);
  const fresh = !view;
  if (!fresh && state.topic === "game") view.state = state; // another tab of it
  if (fresh) {
    view = build(state);
    views.set(key, view);
    parts.views.append(view.node);
  }
  const moved = current !== view;
  // A choice inside a page keeps the keyboard's place: the same choice in what shows now
  const focused = moved && current?.node.contains(document.activeElement) && document.activeElement.matches(".mx-chip") ? document.activeElement.value : undefined;
  current = view;
  for (const other of views.values()) other.node.hidden = other !== view;
  nameTab(view);
  if (fresh) {
    (DRAW[state.topic] || drawTopic)(view);
    if (current === view) ui.enhance(view.node);
    view.chosen = Array.from(view.node.querySelectorAll(".mx-chip[aria-pressed]"), (chip) => [chip, chip.getAttribute("aria-pressed")]);
  }
  // Choosing another one marked it here, too, before the page changed
  for (const [chip, pressed] of view.chosen) chip.setAttribute("aria-pressed", pressed);
  for (const act of view.onShow) act();
  for (const draw of view.spots) draw();
  if (focused !== undefined) [...view.node.querySelectorAll('.mx-chip[aria-pressed="true"]')].find((chip) => chip.value === focused)?.focus({ preventScroll: true });
}
function restart() {
  for (const view of [...views.values()]) view.drop();
  follows.clear();
  clocks.clear();
  current = null;
  show();
}

export default function setup(host) {
  parts = Object.fromEntries(Array.from(host.querySelectorAll("[data-part]"), (node) => [node.dataset.part, node]));
  updateTabs = rail(parts.tabs, parts.back, parts.next);
  document.addEventListener("svp-route-change", show);
  addEventListener("popstate", show);
  document.addEventListener("svp-preferences-change", restart);
  const changed = () => {
    for (const view of views.values()) {
      for (const act of view.changed) act();
      for (const section of view.node.querySelectorAll(".svp-ex-row")) section.hidden = !section.querySelector("li, .svp-ex-row-error"); // nothing left in it
    }
  };
  document.addEventListener("svp-cards-change", changed);
  document.addEventListener("svp-blocked-change", () => setTimeout(changed, 350)); // after the cards are gone
  let account = settings.accountId();
  document.addEventListener("svp-settings-change", () => { // signed in or out
    if (settings.accountId() === account) return;
    const known = account !== null && account !== undefined;
    account = settings.accountId();
    if (known) restart();
  });
  show();
}
