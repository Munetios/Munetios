/*!
 * New SuperVidPlayer Followers (/followers): what the channels and games someone follows have. bootstrap.js loads it with
 * components/followers.html.
 *
 *   /followers                 their newest videos by day, with who's live, their Shorts and their posts
 *   /followers?show=videos     just videos, or shorts, live or posts
 *   /followers?show=channels   every followed channel, with Follow and the bell
 *   /followers?show=games      every followed game
 *   /followers?channel=id      just one channel (also with &show=)
 *   /followers?game=id         just one game (also with &show=videos or shorts)
 *
 * Signed out, it's the channels and games followed in this browser. Each address keeps what it loaded, so Back shows it right away.
 */
import { allowed, bones, channelTile, gameTile, isShort, link, note, retryButton, row, shape } from "./svp-explore.js";
import { askFollowed, followControls, followHeaders, followState, isNew, loadLevel } from "./svp-follow.js";
import { followedGames, gameAddress, gameArt, gameFollowButton } from "./svp-game-follow.js";
import { loadPosts, postCard } from "./svp-posts.js";
import { request } from "./svp-search.js";
import { avatar, badge, blocksReady, bone, channelAddress, channelLink, channelPicture, choiceChips, count, el, field, goes, iconButton, own, picture, playAll, rail, shown, textButton, verified, videoCard, watch, watchLink } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const pages = window.SVPPages;
const t = (key, vars) => ui.t(key, vars);

const SHOWS = { all: ["layout-grid", "svpAll"], videos: ["clapperboard", "svpVideos"], shorts: ["zap", "shorts"], live: ["radio", "live"], posts: ["message-square", "svpNtfPosts"], channels: ["users", "svpTrendChannels"], games: ["gamepad-2", "svpGames"] };
const GAME_SHOWS = ["all", "videos", "shorts"]; // what one game has
const STALE = 5 * 60 * 1000; // opening the page again after this long loads what's new

/* ------------------------------------------------------------- the address */
const isOpen = () => pages.page() === "followers";
function readAddress() {
  const params = new URLSearchParams(location.search);
  const show = params.get("show") || "";
  const state = { show: Object.hasOwn(SHOWS, show) ? show : "all", channel: params.get("channel") || "", game: params.get("game") || "" };
  if (["channels", "games"].includes(state.show)) state.channel = state.game = "";
  if (state.channel) state.game = "";
  if (state.game && !GAME_SHOWS.includes(state.show)) state.show = "all";
  return state;
}
const addressOf = ({ show, channel, game }) => pages.followers({ ...(show && show !== "all" && { show }), ...(channel && { channel }), ...(game && { game }) });

/* ------------------------------------------------------------- the channels and games */
let hub = null; // { at, life, ready } and, when it's here, { channels, games, posts }
let stale = false; // someone followed or unfollowed one, so the next visit loads it all again
function loadHub() {
  const mine = { at: Date.now(), life: new AbortController(), channels: null, games: [], posts: [] };
  const signal = () => AbortSignal.any([mine.life.signal, AbortSignal.timeout(60000)]);
  mine.ready = (async () => {
    await Promise.all([settings.ready, blocksReady()]);
    const [all, latest, games] = await Promise.all([
      askFollowed("/followers", {}, signal()),
      // Only for the order, and who's live, so the page works without it
      askFollowed("/followers/latest", { limit: "1000000" }, signal()).catch((error) => {
        if (!mine.life.signal.aborted) console.error("SuperVidPlayer could not load the latest uploads", error);
        return null;
      }),
      followedGames(signal()).catch((error) => { // the channels work without them
        if (!mine.life.signal.aborted) console.error("SuperVidPlayer could not load the followed games", error);
        return [];
      }),
    ]);
    mine.games = games;
    mine.followingGames = new Set(games.map((game) => String(game.id)));
    const about = new Map((latest?.channels || []).map((channel) => [String(channel.id), channel]));
    const uploads = new Map();
    for (const video of all.videos || []) if (!uploads.has(String(video.channelId))) uploads.set(String(video.channelId), video.publishedAt || video.createdAt);
    const time = (channel) => Date.parse(channel.lastUploadAt) || 0;
    mine.channels = (all.channels || []).filter((channel) => shown({ channelId: channel.id })).map((channel) => {
      const { live = false, liveVideoId = "", lastUploadAt } = about.get(String(channel.id)) || {};
      return { ...channel, following: true, live: Boolean(live && liveVideoId), liveVideoId, lastUploadAt: lastUploadAt || uploads.get(String(channel.id)) || "" };
    }).sort((a, b) => b.live - a.live || time(b) - time(a) || String(a.name).localeCompare(String(b.name), ui.locale));
    mine.lives = (all.videos || []).filter((video) => mine.channels.some((channel) => channel.live && String(channel.liveVideoId) === String(video.id)));
    mine.posts = (all.posts || []).filter((post) => shown(post));
    mine.following = new Set(mine.channels.map((channel) => String(channel.id)));
    return mine;
  })();
  mine.ready.catch(() => {}); // show() says what went wrong
  return mine;
}
async function ask(view, path, values) {
  const params = settings.apply(new URLSearchParams(values));
  return request(`${path}?${params}`, { headers: followHeaders(), signal: AbortSignal.any([view.life.signal, AbortSignal.timeout(60000)]) });
}
/**
 * Videos, Shorts or live videos, a page at a time: from the chosen channel or game, or from all of them, the newest first.
 * Every call loads the next page: { items, shorts, more }. After an error, the next call tries that page again.
 */
const PAGE = 24;
const dateOf = (video) => Date.parse(video.publishedAt || video.createdAt) || 0;
function pager(view, kind) {
  const { channel, game: only } = view.state;
  const sources = [];
  const from = (load, name = "") => sources.push({ load, name, items: [], cursor: null, done: false });
  const more = (cursor) => ({ limit: String(PAGE), ...(cursor && { cursor }) });
  const unwatched = view.unwatched && { hideWatched: "1" };
  if (channel) from((cursor) => ask(view, "/channel", { key: channel, tab: kind === "all" ? "videos" : kind, ...more(cursor) }));
  else if (!only && hub.channels.length) from((cursor) => ask(view, "/home", { followed: "1", tab: kind, ...more(cursor), ...unwatched }));
  if (!channel && kind !== "live") {
    for (const game of hub.games) if (!only || String(game.id) === only) {
      from((cursor) => ask(view, `/games/${encodeURIComponent(game.id)}/videos`, { ...(kind === "shorts" && { tab: "shorts" }), ...more(cursor), ...unwatched }), only ? "" : game.title);
    }
  }
  const pick = (videos) => (videos || []).filter(channel ? (video) => shown(video) : allowed);
  let shorts = [];
  async function fill(source) {
    let data;
    try { data = await source.load(source.cursor); } catch (error) {
      if (!source.name || view.life.signal.aborted || !sources.some((other) => other !== source && !other.done)) throw error;
      console.error(`SuperVidPlayer could not load videos about ${source.name}`, error); // the rest still shows
      source.done = true;
      return;
    }
    const next = data.nextCursor && String(data.nextCursor) !== source.cursor ? String(data.nextCursor) : null;
    source.items.push(...pick(data.videos).map((video) => (source.name && !hub.following.has(String(video.channelId)) ? { ...video, followedGame: source.name } : video)));
    source.cursor = next;
    source.done = !next;
    if (data.shorts) shorts = pick(data.shorts);
  }
  return async () => {
    const items = [];
    for (;;) {
      // The newest of all can only be told when every one of them has something, so those that ran out load more
      const empty = sources.filter((source) => !source.items.length && !source.done);
      if (empty.length && sources.length === 1 && items.length) break;
      try {
        for (let at = 0; at < empty.length; at += 6) await Promise.all(empty.slice(at, at + 6).map(fill));
      } catch (error) {
        sources[0].items.unshift(...items); // for the next try
        throw error;
      }
      if (sources.length === 1) { items.push(...sources[0].items.splice(0)); break; }
      if (sources.some((source) => !source.items.length && !source.done)) continue; // that page had nothing to show
      const newest = sources.filter((source) => source.items.length).reduce((best, source) => (!best || dateOf(source.items[0]) > dateOf(best.items[0]) ? source : best), null);
      if (!newest || items.length >= PAGE) break;
      items.push(newest.items.shift());
    }
    return { items, shorts, more: sources.some((source) => source.items.length || !source.done) };
  };
}

/* ------------------------------------------------------------- the feed */
const DAY = 24 * 60 * 60 * 1000;
const GROUPS = { today: "today", yesterday: "svpHistYesterday", week: "svpNtfThisWeek", earlier: "svpNtfEarlier" };
function groupOf(video) {
  const at = Date.parse(video.publishedAt || video.createdAt);
  const midnight = new Date().setHours(0, 0, 0, 0);
  if (at >= midnight) return "today";
  if (at >= new Date(midnight).setDate(new Date(midnight).getDate() - 1)) return "yesterday";
  return at >= Date.now() - 7 * DAY ? "week" : "earlier";
}
function section(heading, icon, list, tools = []) {
  const title = el("h2", "", [icon && ui.icon(icon), el("span", "", heading)]);
  title.id = `svpFlw${crypto.randomUUID()}`;
  const node = el("section", "svp-ex-row svp-fl-group", [el("div", "svp-home-row-head", [title, tools.length ? el("div", "svp-home-row-tools", tools) : null]), list]);
  node.setAttribute("aria-labelledby", title.id);
  return node;
}
function shortsRow(view) {
  let next = null;
  let onward = true;
  const page = async () => {
    const data = await next();
    onward = data.more;
    return data.items;
  };
  return row(view, {
    icon: "zap", heading: t("shorts"), kind: "short", address: addressOf({ ...view.state, show: "shorts" }),
    load: () => { next = pager(view, "shorts"); return page(); }, more: async () => (onward ? page() : []),
  });
}
function postsRow(view, posts) {
  const list = el("ul", "svp-fl-posts", posts.slice(0, 12).map((post) => postCard(post, { signal: view.life.signal, preview: true })));
  const [back, next] = [iconButton("svp-rail-btn", "chevron-left", t("previous")), iconButton("svp-rail-btn", "chevron-right", t("next"))];
  const all = link("mx-btn svp-ex-all", null, t("svpExSeeAll"), addressOf({ ...view.state, show: "posts" }));
  all.setAttribute("aria-label", `${t("svpExSeeAll")}: ${t("svpNtfPosts")}`);
  rail(list, back, next);
  return section(t("svpNtfPosts"), "message-square", list, [all, back, next]);
}
const EMPTY = { all: ["clapperboard", "svpNoFollowedVideos"], videos: ["clapperboard", "svpNoFollowedVideos"], shorts: ["zap", "svpShNoFollowing"], live: ["radio", "svpFlwNoLive"] };
function nothing(view) {
  if (view.unwatched) {
    const button = textButton("mx-btn mx-btn-filled", "eye", t("svpFlwShowWatched"));
    button.addEventListener("click", () => setUnwatched(false));
    return note("party-popper", t("svpFlwCaughtUp"), t("svpFlwCaughtUpBody"), button);
  }
  const [icon, key] = EMPTY[view.state.show];
  const one = view.state.channel || view.state.game;
  return note(icon, t(one || !hub.channels.length ? "svpChNoVideos" : key), "", one ? null : link("mx-btn mx-btn-filled", "compass", t("svpExplore"), pages.explore()));
}
/** Videos by day, or a grid of Shorts, that keeps loading while someone scrolls. */
function drawFeed(view) {
  const { show, channel, game } = view.state;
  const short = show === "shorts";
  const flow = el("div", "svp-fl-flow");
  const wait = el("ul", short ? "svp-results-shorts is-grid" : "svp-home-videos");
  const end = el("div", "svp-results-end");
  view.node.replaceChildren(flow, wait, end);
  const groups = new Map(); // which day -> its list
  const known = new Set();
  const load = pager(view, show);
  let [onward, first, busy, stuck] = [true, true, false, false];
  const watcher = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting) && !stuck) void more(); }, { rootMargin: "800px" });
  view.life.signal.addEventListener("abort", () => watcher.disconnect());

  function add(video) {
    if (known.has(String(video.id))) return;
    known.add(String(video.id));
    view.videos.push(video);
    const name = short ? "" : groupOf(video);
    let list = groups.get(name);
    if (!list) {
      list = el("ul", short ? "svp-results-shorts is-grid" : "svp-home-videos");
      groups.set(name, list);
      flow.append(short ? list : section(t(GROUPS[name]), "", list));
    }
    list.append(videoCard(video, short || isShort(video), "home"));
  }
  function finish() {
    watcher.disconnect();
    end.replaceChildren();
    if (onward) return watcher.observe(end); // asks again whether the end is in view
    if (!flow.querySelector("li")) end.append(nothing(view));
    else if (show === "all" && !channel && !game) end.append(view.unwatched ? nothing(view) : note("check-check", t("svpFlwCaughtUp"), t("svpFlwCaughtUpBody"), null, "svp-fl-end"));
  }
  // Who's live is first. Shorts and posts are between the days.
  async function addRows(page) {
    let posts = game ? [] : hub.posts;
    if (channel) posts = await loadPosts(channel, view.life.signal).then((found) => found.filter((post) => shown(post))).catch((error) => {
      if (!view.life.signal.aborted) console.error("SuperVidPlayer could not load the channel’s posts", error);
      return [];
    });
    if (view.life.signal.aborted) return;
    const lives = hub.lives.filter((video) => (!channel && !game) || String(video.channelId) === channel);
    const days = [...flow.children];
    const place = (node, day) => (days[day] ? days[day].after(node) : flow.append(node));
    const between = [channel || game || hub.games.length || page.shorts.length ? shortsRow(view) : null, posts.length ? postsRow(view, posts) : null];
    if (between[1]) place(between[1], Math.min(1, days.length - 1));
    if (between[0]) place(between[0], 0);
    if (lives.length) flow.prepend(section(t("svpExploreLiveNow"), "radio", el("ul", "svp-home-videos svp-fl-live", lives.map((video) => videoCard(video, false, "home")))));
  }
  async function more() {
    if (busy) return;
    busy = true;
    stuck = false;
    end.replaceChildren();
    wait.replaceChildren(...bones(short ? "short" : "video", first ? 12 : 4));
    view.node.setAttribute("aria-busy", "true");
    if (first) parts.status.textContent = t("loading");
    let failed = null;
    try {
      const page = await load();
      onward = page.more;
      page.items.forEach(add);
      if (first && show === "all") await addRows(page);
      first = false;
      ui.enhance(flow);
    } catch (error) { failed = error; }
    busy = false;
    if (view.life.signal.aborted) return;
    view.node.removeAttribute("aria-busy");
    if (current === view) { parts.status.textContent = ""; drawPlay(); }
    if (failed && first) return view.fail(failed);
    wait.replaceChildren();
    if (!failed) return finish();
    console.error("SuperVidPlayer could not load more from what someone follows", failed);
    stuck = true;
    end.replaceChildren(note("cloud-off", t("errVideosLoad"), t("svpCheckConnection"), retryButton(() => void more())));
  }
  view.changed.push(() => { if (!busy && !stuck && !first) finish(); });
  void more();
}
async function drawPosts(view) {
  const list = el("ul", "svp-ch-posts", Array.from({ length: 3 }, () => el("li", "svp-post svp-home-bone liquid-glass", [el("div", "svp-post-head", [bone("mx-avatar mx-avatar-md"), bone("svp-bone is-name")]), bone("svp-bone"), bone("svp-bone is-short")])));
  view.node.replaceChildren(el("div", "svp-ch-column", list));
  const empty = () => { if (!list.querySelector(".svp-post")) list.replaceChildren(el("li", "", note("message-square", t("svpChNoPosts")))); };
  try {
    const posts = view.state.channel ? (await loadPosts(view.state.channel, AbortSignal.any([view.life.signal, AbortSignal.timeout(60000)]))).filter((post) => shown(post)) : hub.posts;
    if (view.life.signal.aborted) return;
    list.replaceChildren(...posts.map((post) => {
      const card = postCard(post, { signal: view.life.signal, changed(kind) { if (kind === "delete") { card.remove(); empty(); } } });
      return card;
    }));
    empty();
    ui.enhance(list);
    view.changed.push(empty);
  } catch (error) { view.fail(error); }
}

/* ------------------------------------------------------------- every channel, and every game */
const SORTS = {
  recent: ["svpFlwSortRecent", null], // the order they're already in
  name: ["svpFlwSortName", (a, b) => String(a.name).localeCompare(String(b.name), ui.locale)],
  followers: ["svpFlwSortFollowers", (a, b) => (Number(b.followerCount) || 0) - (Number(a.followerCount) || 0)],
};
const plain = (text) => String(text || "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase(ui.locale);
/** Cards with a search and an order. `texts(item)` is what the search looks in. */
function drawAll(view, { all, cards, sorts: orders, label, kind, texts, counts }) {
  const find = field("input", label);
  find.box.classList.add("svp-ch-find");
  find.box.setAttribute("role", "search");
  find.input.enterKeyHint = "search";
  find.input.autocomplete = "off";
  find.box.querySelector(".mx-field-box").prepend(ui.icon("search"));
  let sort = "recent";
  const sorts = choiceChips(t("svpSortBy"), Object.entries(orders).map(([id, [key]]) => [id, t(key)]), sort, (next) => {
    sort = next;
    for (const chip of sorts.children) chip.setAttribute("aria-pressed", String(chip.value === sort));
    draw();
  });
  const list = el("ul", `svp-ex-${kind} is-grid`);
  const none = el("div");
  function draw() {
    const words = plain(find.input.value.trim().replace(/^@/, ""));
    const found = all.filter((item) => texts(item).some((text) => plain(text).includes(words)));
    if (orders[sort][1]) found.sort(orders[sort][1]);
    list.replaceChildren(...found.map((item) => cards.get(item)));
    none.replaceChildren(...(found.length ? [] : [note("search-x", t("svpNoResults"), t("svpNoResultsHint"))]));
  }
  find.input.addEventListener("input", () => {
    draw();
    parts.status.textContent = list.childElementCount ? count(list.childElementCount, ...counts) : t("svpNoResults");
  });
  view.node.replaceChildren(el("div", "svp-ch-tools", [sorts, find.box]), list, none);
  draw();
}
function drawGames(view) {
  if (!hub.games.length) return view.node.replaceChildren(note("gamepad-2", t("svpFlwNoGames"), t("svpFlwNoGamesBody"), link("mx-btn mx-btn-filled", "compass", t("svpFlwFindGames"), pages.explore({ topic: "games" }))));
  drawAll(view, {
    all: hub.games, label: t("svpGamesSearch"), kind: "games", texts: (game) => [game.title], counts: GAME_COUNT,
    sorts: { recent: ["svpFlwSortFollowed", null], name: ["svpFlwSortName", (a, b) => String(a.title).localeCompare(String(b.title), ui.locale)] },
    cards: new Map(hub.games.map((game) => {
      const card = gameTile(game);
      card.dataset.game = game.id;
      card.append(el("div", "svp-follow", gameFollowButton(game, true)));
      return [game, card];
    })),
  });
}
function drawChannels(view) {
  if (!hub.channels.length) return view.node.replaceChildren(note("users", t("svpNoFollowedChannels"), t("svpFlwNoneBody"), link("mx-btn mx-btn-filled", "compass", t("svpExplore"), pages.explore({ topic: "trending", show: "channels" }))));
  const cards = new Map(hub.channels.map((channel) => {
    const card = channelTile(channel);
    if (channel.live || isNew(channel)) {
      const mark = channel.live ? badge("radio", t("live")) : badge("sparkles", t("svpSideNewVideo"));
      mark.classList.add("svp-fl-mark");
      mark.classList.toggle("is-live", channel.live);
      card.append(mark);
    }
    return [channel, card];
  }));
  drawAll(view, { all: hub.channels, cards, sorts: SORTS, label: t("svpFlwFind"), kind: "channels", texts: (channel) => [channel.name, channel.username], counts: CHANNEL_COUNT });
}

/* ------------------------------------------------------------- around them */
const UNWATCHED = "svp-followers-unwatched";
let unwatched = false;
try { unwatched = localStorage.getItem(UNWATCHED) === "1"; } catch { /* storage is blocked */ }
function setUnwatched(on) {
  unwatched = on;
  try { localStorage.setItem(UNWATCHED, on ? "1" : "0"); } catch { /* storage is blocked */ }
  void show();
}
const CHANNEL_COUNT = ["svpFlwCountOne", "svpFlwCountOther"];
const GAME_COUNT = ["svpFlwGamesOne", "svpFlwGamesOther"];
const hides = (state) => unwatched && settings.signedIn() && !state.channel && !state.game && ["all", "videos", "live"].includes(state.show);
function drawPlay() {
  parts.play.hidden = !(current?.videos.length > 1);
}
function drawHead(state) {
  const [channels, games] = [hub?.following?.size || 0, hub?.followingGames?.size || 0];
  const following = channels + games;
  parts.count.hidden = !following;
  parts.count.textContent = [channels && count(channels, ...CHANNEL_COUNT), games && count(games, ...GAME_COUNT)].filter(Boolean).join(" · ");
  parts.unwatched.hidden = !following || !settings.signedIn() || Boolean(state.channel || state.game) || !["all", "videos", "live"].includes(state.show);
  parts.unwatched.setAttribute("aria-pressed", String(unwatched));
}
/** Every channel and game as its picture: a ring means a new video, and choosing one shows just that one. */
const gameIcon = (game) => el("span", "svp-ex-game-icon", picture(gameArt(game.icon), () => ui.icon("gamepad-2")));
const GAME = "game:"; // before a game's id in the strip, where a channel is just its id
function drawStrip() {
  const face = (id, image, name, extra = null) => {
    const button = el("button", "svp-fl-face", [el("span", "svp-fl-ring", image), extra, name]);
    button.type = "button";
    button.value = id;
    button.setAttribute("data-mu-press", "");
    button.addEventListener("click", () => {
      const now = readAddress();
      const game = id.startsWith(GAME) ? id.slice(GAME.length) : "";
      if (game) pages.go(addressOf({ show: GAME_SHOWS.includes(now.show) ? now.show : "all", game: now.game === game ? "" : game }));
      else pages.go(addressOf({ show: now.show, channel: now.channel === id ? "" : id }));
    });
    return button;
  };
  const everyone = el("span", "svp-fl-all", ui.icon("layout-grid"));
  parts.strip.replaceChildren(el("li", "", face("", everyone, el("span", "svp-fl-name", t("svpAll")))), ...hub.channels.map((channel) => {
    const name = own(channel.name);
    name.className = "svp-fl-name";
    const button = face(String(channel.id), avatar(channel.name, channel.profilePictureUrl || channel.avatar, "mx-avatar-lg"), name, channel.live ? el("span", "svp-side-live", t("live")) : null);
    button.title = channel.name;
    const fresh = !channel.live && isNew(channel);
    button.classList.toggle("is-live", channel.live);
    button.classList.toggle("is-new", fresh);
    if (fresh) button.append(el("span", "svp-results-status", t("svpSideNewVideo")));
    const item = el("li", "", button);
    item.dataset.channel = channel.id;
    return item;
  }), ...hub.games.map((game) => {
    const name = own(game.title);
    name.className = "svp-fl-name";
    const button = face(GAME + game.id, gameIcon(game), name, el("span", "svp-results-status", t("svpGame")));
    button.title = game.title;
    button.classList.add("is-game");
    const item = el("li", "", button);
    item.dataset.game = game.id;
    return item;
  }));
  ui.enhance(parts.strip);
}
function choose(state) {
  parts.stripBox.hidden = ["channels", "games"].includes(state.show);
  for (const button of parts.strip.querySelectorAll("button")) {
    const chosen = button.value === (state.game ? GAME + state.game : state.channel);
    button.setAttribute("aria-pressed", String(chosen));
    if (chosen) bring(parts.strip, button);
  }
  for (const chip of parts.tabs.children) {
    chip.setAttribute("aria-pressed", String(chip.value === state.show));
    if (chip.value === state.show) bring(parts.tabs, chip);
    chip.hidden = state.game ? !GAME_SHOWS.includes(chip.value) : Boolean(state.channel) && ["channels", "games"].includes(chip.value);
  }
  updateTabs();
  updateStrip();
  requestAnimationFrame(() => { // the arrows may have taken some of the room
    for (const box of [parts.strip, parts.tabs]) { const chosen = box.querySelector('[aria-pressed="true"]'); if (chosen) bring(box, chosen); }
  });
}
/** Scrolls a row sideways until something in it shows. */
function bring(box, node) {
  const [item, frame] = [node.getBoundingClientRect(), box.getBoundingClientRect()];
  if (item.left < frame.left || item.right > frame.right) box.scrollLeft += item.left - frame.left - (frame.width - item.width) / 2;
}
let picked = ""; // the channel or game in the card
function drawPicked(state) {
  const chosen = state.game ? GAME + state.game : state.channel;
  parts.picked.hidden = !chosen;
  if (picked === chosen) return;
  picked = chosen;
  if (state.game) {
    const game = hub.games.find((item) => String(item.id) === state.game);
    parts.picked.replaceChildren(
      gameIcon(game),
      el("div", "svp-result-text", [el("h2", "", goes(el("a", "svp-channel-link", own(game.title)), gameAddress(game.id))), el("p", "svp-result-facts", t("svpGame"))]),
      el("div", "svp-fl-actions", [link("mx-btn svp-fl-visit", "gamepad-2", t("svpFlwViewGame"), gameAddress(game.id)), el("div", "svp-follow", gameFollowButton(game, hub.followingGames.has(state.game)))]),
    );
    return ui.enhance(parts.picked);
  }
  const channel = hub.channels.find((item) => String(item.id) === picked);
  if (!channel) return parts.picked.replaceChildren();
  const follow = followState({ id: channel.id, name: channel.name, following: hub.following.has(picked), followers: channel.followerCount, level: channel.notificationLevel });
  const handle = el("bdi", "", `@${channel.username || ""}`);
  handle.dir = "ltr";
  const facts = el("p", "svp-result-facts");
  const draw = () => facts.replaceChildren(handle, ...(Number.isFinite(Number(follow.followers ?? NaN)) ? [` · ${count(Number(follow.followers), "svpChFollowersOne", "svpChFollowersOther")}`] : []));
  follow.draws.add(draw);
  draw();
  const live = channel.live ? goes(el("a", "mx-btn mx-btn-filled", [ui.icon("radio"), el("span", "", t("svpFlwWatchLive"))]), watchLink(channel.liveVideoId), () => watch(channel.liveVideoId)) : null;
  parts.picked.replaceChildren(
    channelPicture(channel.id, channel.name, channel.username, channel.profilePictureUrl || channel.avatar, "mx-avatar-lg"),
    el("div", "svp-result-text", [el("h2", "", [channelLink(channel.id, channel.name, channel.username), channel.verified ? verified() : null]), facts]),
    el("div", "svp-fl-actions", [live, link("mx-btn svp-fl-visit", "user-round", t("svpChViewChannel"), channelAddress(channel.id, channel.username)), channel.isOwner ? null : el("div", "svp-follow", followControls(follow))]),
  );
  ui.enhance(parts.picked);
  void loadLevel(follow, AbortSignal.timeout(30000));
}
const NOTE = "svp-followers-note"; // "1" after someone closes it
function drawGuestNote() {
  let closed = false;
  try { closed = localStorage.getItem(NOTE) === "1"; } catch { /* storage is blocked */ }
  parts.guest.hidden = closed || settings.remembered() || !(hub?.channels?.length || hub?.games.length);
  if (parts.guest.hidden || parts.guest.childElementCount) return;
  const signIn = el("a", "mx-btn", [ui.icon("log-in"), el("span", "", t("signIn"))]);
  signIn.href = pages.signin({ continue: location.pathname });
  const close = iconButton("", "x", t("close"));
  close.addEventListener("click", () => {
    parts.guest.hidden = true;
    try { localStorage.setItem(NOTE, "1"); } catch { /* storage is blocked */ }
  });
  parts.guest.append(ui.icon("info"), el("p", "", t(window.SVPStorage.say("svpFlwGuestKept"))), signIn, close);
  ui.enhance(parts.guest);
}

/* ------------------------------------------------------------- nobody followed yet */
function drawNobody(view) {
  const ready = textButton("mx-btn mx-btn-filled", "sparkles", t("svpFlwShow"));
  ready.hidden = true;
  ready.addEventListener("click", () => { restart(); topOf(); });
  view.onFollow = () => { ready.hidden = false; };
  const box = note("user-plus", t("svpFlwNone"), t("svpFlwNoneBody"), el("div", "svp-fl-actions", [ready, link("mx-btn", "compass", t("svpExplore"), pages.explore())]));
  view.node.replaceChildren(box, row(view, {
    icon: "users", heading: t("svpExChannels"), kind: "channel", address: pages.explore({ topic: "trending", show: "channels" }),
    load: async () => ((await ask(view, "/trending", { tab: "top-channels" })).items || []).filter((channel) => !channel.isOwner && shown({ channelId: channel.id }, "home")),
  }), row(view, { icon: "gamepad-2", heading: t("svpGames"), kind: "game", address: pages.explore({ topic: "games" }), load: async () => (await ask(view, "/games")).games || [] }));
  parts.status.textContent = t("svpFlwNone");
}

/* ------------------------------------------------------------- showing them */
const views = new Map(); // address -> what it shows
let current = null;
let parts = null;
let updateTabs = () => {};
let updateStrip = () => {};
const topOf = () => scrollTo({ top: 0, behavior: "instant" });
function build(state, key) {
  const watchers = new Map();
  const seen = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) if (isIntersecting) { seen.unobserve(target); void watchers.get(target)(); }
  }, { rootMargin: "500px" });
  const view = {
    state, unwatched: hides(state), life: new AbortController(), node: el("div", "svp-ex-view"), changed: [], videos: [],
    near(node, act) { watchers.set(node, act); seen.observe(node); },
    fail(error) {
      if (view.life.signal.aborted) return;
      view.drop();
      if (current === view) { current = null; failed(error); }
      else console.error("SuperVidPlayer could not load Followers", error);
    },
    drop() {
      view.life.abort();
      seen.disconnect();
      view.node.remove();
      if (views.get(key) === view) views.delete(key);
    },
  };
  return view;
}
function failed(error) {
  console.error("SuperVidPlayer could not load Followers", error);
  parts.loading.hidden = true;
  parts.message.hidden = false;
  parts.status.textContent = "";
  parts.bar.hidden = false; // the tabs don't need the server
  choose(readAddress());
  parts.stripBox.hidden ||= !hub?.channels;
  drawPlay();
  pages.failed(parts.message, () => (hub ? void show() : restart()));
}
function clear() {
  for (const view of [...views.values()]) view.drop();
  hub?.life.abort();
  hub = null;
  stale = false;
  current = null;
  picked = "";
  parts.picked.replaceChildren();
}
let renewing = false;
/** Gets something newer, if there's a way to. Until then, what's here stays. */
async function renew() {
  if (renewing) return;
  renewing = true;
  const up = await pages.reachable();
  renewing = false;
  if (up && stale && isOpen()) restart();
}
async function show() {
  if (!isOpen()) return;
  document.title = `${t("followers")} - SuperVidPlayer`;
  if (stale && current) void renew(); // the chosen tab doesn't wait for the server
  else if (stale) clear();
  const fresh = !hub;
  hub ||= loadHub();
  const mine = hub;
  const state = readAddress();
  parts.message.hidden = true;
  parts.message.replaceChildren();
  if (fresh) {
    for (const part of ["stripBox", "bar", "picked", "guest"]) parts[part].hidden = true;
    parts.loading.hidden = false;
    parts.status.textContent = t("loading");
    drawHead(state);
    drawPlay();
  }
  if (!mine.channels) {
    try { await mine.ready; } catch (error) {
      if (hub !== mine) return;
      hub = null;
      return failed(error);
    }
    if (hub !== mine || !isOpen()) return;
    parts.status.textContent = "";
    if ((mine.channels.length || mine.games.length) && !mine.drawn) { mine.drawn = true; drawStrip(); }
    return void show(); // the address may have changed while it loaded
  }
  parts.loading.hidden = true;
  const nobody = !mine.channels.length && !mine.games.length;
  if (state.channel && !mine.channels.some((channel) => String(channel.id) === state.channel)) state.channel = ""; // not followed any more
  if (state.game && !mine.games.some((game) => String(game.id) === state.game)) state.game = "";
  drawHead(state);
  parts.bar.hidden = parts.stripBox.hidden = nobody;
  parts.picked.hidden = nobody;
  drawGuestNote();
  if (!nobody) { choose(state); drawPicked(state); }
  const key = nobody ? "nobody" : `${addressOf(state)} ${hides(state)}`;
  let view = views.get(key);
  const first = !view;
  if (first) {
    view = build(state, key);
    views.set(key, view);
    parts.views.append(view.node);
  }
  current = view;
  for (const other of views.values()) other.node.hidden = other !== view;
  if (first) {
    (nobody ? drawNobody : { posts: drawPosts, channels: drawChannels, games: drawGames }[state.show] || drawFeed)(view);
    ui.enhance(view.node);
  }
  drawPlay();
}
function restart() {
  clear();
  void show();
}

export default function setup(host) {
  parts = Object.fromEntries(Array.from(host.querySelectorAll("[data-part]"), (node) => [node.dataset.part, node]));
  parts.head.prepend(shape("users"));
  parts.tabs.append(...Object.entries(SHOWS).map(([id, [icon, key]]) => {
    const chip = textButton("mx-chip", icon, t(key));
    chip.value = id;
    chip.addEventListener("click", () => { const { channel, game } = readAddress(); pages.go(addressOf({ show: id, channel, game })); });
    return chip;
  }));
  ui.enhance(parts.tabs);
  updateTabs = rail(parts.tabs, parts.back, parts.next);
  updateStrip = rail(parts.strip, parts.stripBack, parts.stripNext);
  parts.loading.append(
    el("div", "svp-fl-strip", Array.from({ length: 9 }, () => el("span", "svp-fl-face", [bone("svp-fl-ring"), bone("svp-bone")]))),
    el("ul", "svp-home-videos", bones("video", 8)),
  );
  parts.play.addEventListener("click", () => playAll(current.videos.filter((video) => allowed(video))));
  parts.unwatched.addEventListener("click", () => setTimeout(() => setUnwatched(!unwatched))); // after the shared chips mark it themselves
  parts.refresh.addEventListener("click", () => void pages.refresh(restart, Boolean(current)));

  document.addEventListener("svp-route-change", () => {
    if (hub && isOpen() && Date.now() - hub.at > STALE) stale = true; // Back and Forward keep what was there
    void show();
  });
  addEventListener("popstate", () => void show());
  document.addEventListener("svp-preferences-change", restart);
  document.addEventListener("svp-follow-change", ({ detail: { id, following } }) => {
    stale = true;
    if (hub?.following) hub.following[following ? "add" : "delete"](String(id));
    current?.onFollow?.();
    if (isOpen() && hub?.channels) drawHead(readAddress());
  });
  document.addEventListener("svp-game-follow-change", ({ detail: { id, following } }) => {
    stale = true;
    hub?.followingGames?.[following ? "add" : "delete"](String(id));
    current?.onFollow?.();
    if (isOpen() && hub?.channels) drawHead(readAddress());
  });
  const changed = () => {
    for (const view of views.values()) {
      for (const act of view.changed) act();
      for (const node of view.node.querySelectorAll(".svp-ex-row")) node.hidden = !node.querySelector("li, .svp-ex-row-error"); // nothing left in it
    }
  };
  document.addEventListener("svp-cards-change", changed);
  document.addEventListener("svp-blocked-change", () => { stale = true; setTimeout(changed, 350); }); // after the cards are gone
  let account = settings.accountId();
  document.addEventListener("svp-settings-change", () => { // signed in or out
    if (settings.accountId() === account) return;
    const known = account !== null;
    account = settings.accountId();
    if (known || hub?.channels) restart();
  });
  void show();
}
