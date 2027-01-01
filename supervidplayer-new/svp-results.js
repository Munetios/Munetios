/*!
 * New SuperVidPlayer search results. bootstrap.js loads it with components/results.html, or svp-pages.js does if
 * bootstrap.js didn't load.
 *
 * The address says what to show: /search?q= and optionally type, uploaded, duration, captions, sort, or inside=1 (searches
 * what's said in videos). With ask=1, signed in, an AI overview and the moments in videos that answer it show above the results. Changing a filter changes the address, so Back and shared links work. More results load
 * while scrolling.
 */
import { bindTopbarButton } from "./svp-popover.js";
import { request, whatFailed } from "./svp-search.js";
import { avatar, badge, blocksReady, bone, card, channelAddress, clock, count, el, goes, lines, own, picture, safeMedia, shown, textButton, verified, videoCard, watchLink, wordsOf } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const t = (key, vars) => ui.t(key, vars);

const TYPES = [["", "svpAll", "layout-grid"], ["videos", "svpVideos", "clapperboard"], ["shorts", "shorts", "zap"], ["live", "live", "radio"], ["channels", "svpSearchChannels", "users"], ["inside", "svpInsideVideos", "scroll-text"]];
const FILTERS = {
  uploaded: ["svpUploadDate", [["", "svpAnyTime"], ["week", "svpPastWeek"], ["month", "svpPastMonth"]]],
  duration: ["svpDuration", [["", "svpAnyDuration"], ["short", "svpShortDuration"], ["medium", "svpMediumDuration"], ["long", "svpLongDuration"]]],
};
const SORTS = [["relevance", "svpRelevance", "sparkles"], ["newest", "svpNewest", "clock"], ["views", "svpMostViewed", "trending-up"]];

/* ------------------------------------------------------------- the address */
function readAddress() {
  const params = new URLSearchParams(location.search);
  const one = (name, allowed) => (allowed.includes(params.get(name)) ? params.get(name) : "");
  const inside = params.get("inside") === "1";
  const state = { q: window.SVPPages.page() === "search" ? params.get("q").trim() : "", type: inside ? "inside" : one("type", TYPES.map(([type]) => type).filter((type) => type !== "inside")) };
  // Filters and sorting only count where the server uses them
  const filters = !["inside", "channels"].includes(state.type);
  for (const name in FILTERS) state[name] = filters ? one(name, FILTERS[name][1].map(([value]) => value)) : "";
  state.captions = filters && params.get("captions") === "1" ? "1" : "";
  state.sort = one("sort", SORTS.map(([sort]) => sort)) || "relevance";
  if (inside && state.sort === "relevance") state.sort = "newest";
  state.ask = params.get("ask") === "1";
  return state;
}
function change(changes) {
  const next = { ...state, ...changes };
  const params = new URLSearchParams({ q: next.q });
  if (next.type === "inside") params.set("inside", "1");
  else if (next.type) params.set("type", next.type);
  for (const name of [...Object.keys(FILTERS), "captions"]) if (next[name]) params.set(name, next[name]);
  if (next.sort !== (next.type === "inside" ? "newest" : "relevance")) params.set("sort", next.sort);
  if (next.ask) params.set("ask", "1");
  const link = window.SVPPages.search(params);
  if (link !== location.pathname + location.search) window.SVPPages.go(link);
}
const NO_FILTERS = { uploaded: "", duration: "", captions: "" };
const activeFilters = () => [
  ...Object.keys(FILTERS).filter((name) => state[name]).map((name) => [name, FILTERS[name][1].find(([value]) => value === state[name])[1]]),
  ...(state.captions ? [["captions", "svpWithCaptions"]] : []),
];

/* ------------------------------------------------------------- cards */
function channelCard(channel) {
  const handle = el("bdi", "", `@${channel.username}`);
  handle.dir = "ltr";
  const about = channel.description?.trim() ? el("p", "svp-result-about", channel.description.trim()) : null;
  if (about) about.dir = "auto";
  return card("svp-result-person liquid-glass", channel.name, (title) => {
    if (channel.verified) title.append(verified());
    return [avatar(channel.name, channel.profilePictureUrl || channel.avatar, "mx-avatar-lg"), el("div", "svp-result-text", [
      title,
      el("p", "svp-result-facts", [handle, ...(channel.followerCount === undefined || channel.followerCount === null ? [] : [" · ", count(channel.followerCount, "svpChFollowersOne", "svpChFollowersOther")])]),
      about,
      channel.following ? el("div", "svp-result-badges", badge("check", t("svpChFollowing"))) : null,
    ])];
  }, null, channelAddress(channel.id, channel.username));
}

/* ------------------------------------------------------------- skeletons, the same shape as what's coming */
const SKELETONS = {
  videos: () => ["svp-results-videos", 5, () => el("div", "svp-result svp-result-video liquid-glass", [bone("svp-result-thumb"), el("div", "svp-result-text", [
    bone("svp-bone is-title"), bone("svp-bone is-short"), el("div", "svp-result-channel", [bone("mx-avatar mx-avatar-sm"), bone("svp-bone is-name")]), bone("svp-bone"),
  ])])],
  shorts: () => ["svp-results-shorts is-grid", 10, () => el("div", "svp-result svp-result-short", [bone("svp-result-thumb"), lines("is-title", "is-short")])],
  channels: () => ["svp-results-channels", 6, () => el("div", "svp-result svp-result-person liquid-glass", [bone("mx-avatar mx-avatar-lg"), lines("is-title", "is-short", "")])],
};
function skeleton(type) {
  const [className, amount, make] = (SKELETONS[type] || SKELETONS.videos)();
  return el("div", className, Array.from({ length: amount }, make));
}

/* ------------------------------------------------------------- the page */
let parts = null;
let state = null;
let loading = null; // the AbortController of the request under way
let cursor = null;
let stuck = false; // loading more failed, so only the button tries again
let drawn = { channels: 0, videos: 0 };
let pages = null; // what the server sent for the address on screen
let left = ""; // the address on screen when someone went to another page
let drawnFor = "";
const seen = new Map(); // address -> its pages, so Back shows them right away

function drawBar() {
  parts.title.textContent = t("svpResultsFor", { q: state.q });
  document.title = `${state.q} - SuperVidPlayer`;
  for (const chip of parts.types.children) chip.setAttribute("aria-pressed", String(chip.value === state.type));
  const filters = activeFilters();
  document.getElementById("svpFilterBtn").hidden = ["inside", "channels"].includes(state.type);
  document.getElementById("svpSortBtn").hidden = state.type === "channels";
  parts.sort.textContent = t(SORTS.find(([sort]) => sort === state.sort)[1]);
  parts.count.hidden = !filters.length;
  parts.count.textContent = new Intl.NumberFormat(ui.locale).format(filters.length);
  parts.active.hidden = !filters.length;
  parts.active.replaceChildren(...filters.map(([name, key]) => {
    const chip = el("button", "mx-chip", [el("span", "", t(key)), ui.icon("x")]);
    chip.type = "button";
    chip.setAttribute("aria-label", `${t("remove")}: ${t(key)}`);
    chip.addEventListener("click", () => { change({ [name]: "" }); (parts.active.querySelector("button") || document.getElementById("svpFilterBtn")).focus({ preventScroll: true }); });
    return chip;
  }), ...(filters.length ? [clearButton()] : []));
  document.dispatchEvent(new Event("svp-results-state")); // open wrappers show the same choices
}
function clearButton() {
  const button = textButton("mx-btn", "filter-x", t("svpClearFilters"));
  button.addEventListener("click", () => { change(NO_FILTERS); document.getElementById("svpFilterBtn").focus({ preventScroll: true }); });
  return button;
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

function drawPage(page) {
  const channels = page.channels.filter((channel) => shown({ channelId: channel.id }));
  const videos = page.videos.filter((video) => shown(video));
  const shorts = state.type === "inside" ? [] : videos.filter((video) => video.kind === "short");
  const rest = videos.filter((video) => !shorts.includes(video));
  parts.channels.append(...channels.map(channelCard));
  parts.shorts.append(...shorts.map((video) => videoCard(video, true)));
  parts.videos.append(...rest.map((video) => videoCard(video, false)));
  parts.shorts.classList.toggle("is-grid", state.type === "shorts");
  const kinds = ["channels", "shorts", "videos"].filter((name) => parts[name].childElementCount);
  for (const name of ["channels", "shorts", "videos"]) {
    parts[`${name}Box`].hidden = !kinds.includes(name);
    parts[`${name}Box`].classList.toggle("is-only", kinds.length === 1 && Boolean(state.type)); // the chosen type already says what they are
  }
  drawn.channels += channels.length;
  drawn.videos += videos.length;
}

async function fetchPage(from, signal) {
  await Promise.all([settings.ready, blocksReady()]);
  const params = new URLSearchParams({ q: state.q, sort: state.sort });
  if (state.type === "inside") params.set("inside", "1");
  else if (state.type) params.set("type", state.type);
  for (const name of [...Object.keys(FILTERS), "captions"]) if (state[name]) params.set(name, state[name]);
  if (from) params.set("cursor", from);
  settings.apply(params);
  const response = await fetch(`/api/supervidplayer/search?${params}`, { cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]) });
  if (!response.ok) throw new Error(`/search returned ${response.status}`);
  const data = await response.json();
  // Channels don't have a date, a length or captions, so filters leave them out
  const channels = state.type === "channels" || !state.type && !activeFilters().length ? data.channels || [] : [];
  return { channels, videos: data.videos || [], next: data.nextCursor || null };
}

async function more() {
  if (loading) return;
  const first = !pages.length;
  const mine = loading = new AbortController();
  stuck = false;
  parts.message.hidden = true;
  parts.loading.replaceChildren(skeleton(first ? state.type : state.type === "shorts" ? "shorts" : "videos"));
  parts.loading.hidden = false;
  parts.body.setAttribute("aria-busy", "true");
  parts.status.textContent = first ? t("loading") : "";
  const from = cursor;
  if (document.documentElement.hasAttribute("data-svp-test-mix")) return; // an internal test: it stays like this (svp-test-mix.js)
  try {
    const page = await fetchPage(from, mine.signal);
    if (loading !== mine) return;
    cursor = page.next && page.next !== from ? String(page.next) : null;
    pages.push({ ...page, next: cursor });
    done();
    drawPage(page);
    finish();
  } catch (error) {
    if (loading !== mine) return;
    console.error("SuperVidPlayer could not load the search results", error);
    done();
    stuck = true;
    const retry = textButton("mx-btn mx-btn-filled", "refresh-cw", t("svpRetry"));
    retry.dataset.svpRetry = "";
    retry.addEventListener("click", () => { document.getElementById("svpResultsTitle").focus({ preventScroll: true }); void more(); });
    message("cloud-off", t(first ? "svpPageFailed" : "svpResultsFailed"), t("svpCheckConnection"), retry);
  }
}
function done() {
  loading = null;
  parts.loading.hidden = true;
  parts.loading.replaceChildren();
  parts.body.removeAttribute("aria-busy");
}
function finish() {
  if (!drawn.channels && !drawn.videos) {
    const filtered = activeFilters().length > 0;
    message("search-x", t("svpNoResults"), t(state.type === "inside" ? "svpNoSpokenMatches" : filtered ? "svpNoResultsFiltered" : "svpNoResultsHint"), filtered ? clearButton() : null);
  } else parts.status.textContent = parts.title.textContent;
  // Asks again whether the end is in view, since what just loaded may not fill the screen
  watcher.disconnect();
  if (cursor) watcher.observe(parts.end);
}
const watcher = new IntersectionObserver((entries) => {
  if (entries.some((entry) => entry.isIntersecting) && cursor && !stuck) void more();
}, { rootMargin: "800px" });

/* ------------------------------------------------------------- answers: moments in videos */
const FIRST = 3; // the rest show with a button
// The server's words have no accents and are lowercase, so the ones here are compared the same way
const plain = (text) => text.normalize("NFKC").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
function marked(quote, terms) {
  const words = terms.filter((term) => !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(term));
  return quote.split(/([\p{L}\p{N}]+)/u).filter(Boolean).map((part) => {
    const word = plain(part);
    return words.some((term) => word.startsWith(term) && word.length - term.length <= 4) ? el("mark", "", part) : part;
  });
}
function momentCard(moment, terms) {
  const quote = el("q", "", marked(String(moment.quote || ""), terms));
  quote.dir = "auto";
  if (moment.language) quote.lang = moment.language;
  const time = el("span", "svp-result-time", clock(moment.start));
  time.dir = "ltr";
  return goes(el("a", "svp-ask-moment", [
    el("span", "svp-result-thumb", [picture(safeMedia(moment.thumbnail), () => el("span", "svp-result-blank", ui.icon("play"))), time]),
    el("span", "svp-result-text", [el("span", "svp-ask-name", own(moment.title)), el("span", "svp-result-facts", own(moment.channelName)), quote]),
  ]), watchLink(moment.id, moment.start));
}
/* The AI overview: Munetios AI (GPT-OSS, /api/ai/assist) answers from the videos found here and numbers each one it used.
 * Only the reply that passed the final safety check is shown. */
// Words become text, never HTML, and [2] becomes a link to the second video at that moment
function overviewLine(line, videos, used) {
  return line.replace(/\*\*|__/g, "").split(/([[【]\s*\d+(?:\s*[,，、]\s*\d+)*\s*[\]】])/).flatMap((part, index) => {
    if (index % 2 === 0) return part ? [part] : [];
    return part.match(/\d+/g).filter((number) => videos[number - 1]).map((number) => {
      const video = videos[number - 1];
      used.add(Number(number));
      const link = el("a", "svp-ask-cite", new Intl.NumberFormat(ui.locale).format(number));
      link.setAttribute("aria-label", t("svpAskSource", { n: new Intl.NumberFormat(ui.locale).format(number), title: video.title }));
      return goes(link, watchLink(video.id, video.start));
    });
  });
}
function overviewText(text, videos, used) {
  const nodes = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim().replace(/^#+\s*/, "");
    if (!line) continue;
    const item = line.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (!item) nodes.push(el("p", "", overviewLine(line, videos, used)));
    else {
      if (nodes.at(-1)?.tagName !== "UL") nodes.push(el("ul"));
      nodes.at(-1).append(el("li", "", overviewLine(item[1], videos, used)));
    }
  }
  return nodes;
}
function sourceLink(video, number) {
  const time = video.start >= 1 ? el("span", "svp-ask-source-time", clock(video.start)) : null;
  if (time) time.dir = "ltr";
  return goes(el("a", "svp-ask-source", [el("span", "svp-ask-cite", new Intl.NumberFormat(ui.locale).format(number)), own(video.title), time]), watchLink(video.id, video.start));
}
function clearOverview() {
  parts.overviewBox.hidden = parts.overviewRetry.hidden = parts.sourcesBox.hidden = true;
  parts.overview.replaceChildren();
  parts.sources.replaceChildren();
  parts.overviewStatus.textContent = "";
  parts.overviewBox.removeAttribute("aria-busy");
}
let overviewAgain = null;
async function drawOverview(question, videos, signal) {
  clearOverview();
  overviewAgain = () => drawOverview(question, videos, signal);
  if (!videos.length) return;
  parts.overviewBox.hidden = false;
  parts.overviewBox.setAttribute("aria-busy", "true");
  parts.overview.replaceChildren(lines("", "", "is-short"));
  parts.overviewStatus.textContent = t("svpAskChecking");
  try {
    if (!window.MunetiosAIAssist) await import("/shared/munetios-ai-assist.js");
    const text = await window.MunetiosAIAssist.stream({
      app: "supervidplayer", task: "videos", prompt: question, locale: ui.locale,
      context: { videos: videos.map((video) => ({ title: video.title, channel: video.channelName, published: String(video.publishedAt || video.createdAt || "").slice(0, 10), start: video.start, said: video.said || video.quote, about: video.description })) },
    }, { signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]) });
    if (signal.aborted) return;
    if (/^I can['’]t help with that\.?$/i.test(text.trim())) throw Object.assign(new Error("declined"), { code: "blocked" });
    const used = new Set();
    parts.overview.replaceChildren(...overviewText(text, videos, used));
    parts.sources.replaceChildren(...[...used].sort((a, b) => a - b).map((number) => el("li", "", sourceLink(videos[number - 1], number))));
    parts.sourcesBox.hidden = !used.size;
    parts.overviewStatus.textContent = "";
  } catch (error) {
    if (signal.aborted) return;
    parts.overview.replaceChildren();
    const declined = error.code === "blocked";
    if (!declined) console.error("SuperVidPlayer could not get the AI overview", error);
    parts.overviewStatus.textContent = declined ? t("svpAskBlocked") : whatFailed("svpErrAskOverview", error.code === "aiBusy" ? { status: 429 } : null);
    parts.overviewRetry.hidden = declined;
  }
  parts.overviewBox.removeAttribute("aria-busy");
}
let answered = ""; // what the answers on screen are for
let answering = null;
async function drawAsk() {
  const wanted = state.ask && state.q && settings.remembered() ? state.q : "";
  if (wanted && wanted === answered) return;
  answering?.abort();
  answered = wanted;
  parts.askBox.hidden = !wanted;
  parts.ask.replaceChildren();
  clearOverview();
  parts.askMore.hidden = parts.askRetry.hidden = true;
  if (!wanted) return;
  const { signal } = answering = new AbortController();
  parts.askStatus.textContent = t("svpAskLoading");
  parts.askBox.setAttribute("aria-busy", "true");
  try {
    await blocksReady();
    const { moments: found = [], related = [], terms = [] } = await request(`/ask?${settings.apply(new URLSearchParams({ q: wanted }))}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]) });
    if (signal.aborted) return;
    const moments = found.filter((moment) => shown(moment));
    void drawOverview(wanted, [...moments, ...related.filter((video) => shown(video))], signal);
    parts.ask.append(...moments.map((moment, index) => { const item = el("li", "", momentCard(moment, terms)); item.hidden = index >= FIRST; return item; }));
    parts.askStatus.textContent = moments.length ? "" : t("svpAskEmpty");
    parts.askMore.hidden = moments.length <= FIRST;
    wordsOf(parts.askMore).textContent = t("svpAskMore", { n: new Intl.NumberFormat(ui.locale).format(moments.length - FIRST) });
    ui.enhance(parts.ask);
  } catch (error) {
    if (signal.aborted) return;
    answered = "";
    if (error.status === 401) { parts.askBox.hidden = true; return; } // only for accounts
    console.error("SuperVidPlayer could not find answers", error);
    parts.askStatus.textContent = whatFailed("svpErrLoad", error, { name: t("svpAskTitle") });
    parts.askRetry.hidden = false;
  }
  parts.askBox.removeAttribute("aria-busy");
}

function show(fromHistory) {
  loading?.abort();
  loading = null;
  watcher.disconnect();
  state = readAddress();
  if (!state.q) { // another page
    document.title = "SuperVidPlayer";
    if (pages?.length && !stuck) left = drawnFor;
    return;
  }
  const back = left === location.search;
  left = "";
  drawnFor = location.search;
  void settings.ready.then(drawAsk);
  done();
  drawBar();
  if (back) return void finish(); // everything is still there
  parts.message.hidden = true;
  drawn = { channels: 0, videos: 0 };
  for (const name of ["channels", "shorts", "videos"]) {
    parts[name].replaceChildren();
    parts[`${name}Box`].hidden = true;
  }
  const known = fromHistory && seen.get(location.search);
  pages = known || [];
  cursor = pages.at(-1)?.next || null;
  seen.set(location.search, pages);
  if (pages.length) {
    pages.forEach(drawPage);
    finish();
    return;
  }
  scrollTo({ top: 0, behavior: "instant" });
  void more();
}

export default function setup(host) {
  parts = Object.fromEntries(Array.from(host.querySelectorAll("[data-part]"), (node) => [node.dataset.part, node]));
  parts.title.tabIndex = -1;
  parts.types.append(...TYPES.map(([type, key, icon]) => {
    const chip = textButton("mx-chip", icon, t(key));
    chip.value = type;
    chip.addEventListener("click", () => change({ ...(["inside", "channels"].includes(type) ? NO_FILTERS : {}), type, ...(type === "inside" ? { sort: "newest" } : state.type === "inside" ? { sort: "relevance" } : {}) }));
    return chip;
  }));
  parts.askMore.addEventListener("click", () => {
    const next = parts.ask.querySelector("li[hidden]");
    for (const item of parts.ask.children) item.hidden = false;
    parts.askMore.hidden = true;
    next?.querySelector("a").focus({ preventScroll: true });
  });
  parts.askRetry.addEventListener("click", () => void drawAsk());
  parts.overviewRetry.addEventListener("click", () => { parts.title.focus({ preventScroll: true }); void overviewAgain(); });
  document.addEventListener("svp-route-change", () => show(false));
  addEventListener("popstate", () => show(true));
  const again = () => { seen.clear(); answered = left = ""; if (readAddress().q) show(false); };
  document.addEventListener("svp-preferences-change", again);
  document.addEventListener("svp-test-mix-end", () => { if (loading) { done(); void more(); } });
  show(false);
}

/* ------------------------------------------------------------- Filter by and Sort by */
// Keeps a wrapper's choices the same as the page's
function follow(sync) {
  const life = new AbortController();
  sync();
  document.addEventListener("svp-results-state", sync, { signal: life.signal });
  return () => life.abort();
}

let sequence = 0;
const filters = bindTopbarButton("svpFilterBtn", (wrapper) => {
  const heading = el("h2", "svp-search-title", t("svpFilterBy"));
  const close = el("button", "mx-icon-btn", ui.icon("x"));
  close.type = "button";
  close.setAttribute("aria-label", t("close"));
  close.addEventListener("click", () => wrapper.close(true));
  const groups = Object.entries(FILTERS).map(([name, [key, choices]]) => {
    const title = el("h3", "", t(key));
    title.id = `svpFilter${++sequence}`;
    const chips = el("div", "svp-filter-chips", choices.map(([value, label]) => {
      const check = ui.icon("check");
      check.classList.add("mx-chip-check");
      const chip = el("button", "mx-chip", [check, el("span", "", t(label))]);
      chip.type = "button";
      chip.value = value;
      chip.setAttribute("aria-pressed", "false");
      chip.addEventListener("click", () => change({ [name]: value }));
      return chip;
    }));
    chips.dataset.filter = name;
    chips.dataset.select = "single";
    chips.setAttribute("role", "group");
    chips.setAttribute("aria-labelledby", title.id);
    return el("section", "", [title, chips]);
  });
  const captions = el("input");
  captions.type = "checkbox";
  captions.addEventListener("change", () => change({ captions: captions.checked ? "1" : "" }));
  const clear = textButton("mx-btn", "filter-x", t("svpClearFilters"));
  clear.addEventListener("click", () => { change(NO_FILTERS); panel.querySelector(".mx-chip").focus({ preventScroll: true }); });
  const panel = el("div", "svp-popover svp-filter-panel", [el("div", "svp-filter-header", [heading, close]), ...groups, el("label", "mx-check", [captions, el("span", "", t("svpWithCaptions"))]), clear]);
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", t("svpFilterBy"));
  let stop;
  return {
    panel,
    onOpen() {
      stop = follow(() => {
        for (const chip of panel.querySelectorAll("[data-filter] > button")) chip.setAttribute("aria-pressed", String(chip.value === state[chip.parentElement.dataset.filter]));
        captions.checked = Boolean(state.captions);
        clear.disabled = !activeFilters().length;
      });
    },
    onClose: () => stop?.(),
  };
});
const sorting = bindTopbarButton("svpSortBtn", (wrapper) => {
  const items = SORTS.filter(([sort]) => state.type !== "inside" || sort !== "relevance").map(([sort, key, icon]) => {
    const item = textButton("mx-menu-item", icon, t(key));
    item.value = sort;
    item.setAttribute("role", "menuitemradio");
    item.setAttribute("aria-checked", "false");
    item.append(ui.icon("check"));
    item.lastChild.classList.add("svp-sort-check");
    item.addEventListener("click", () => { wrapper.close(true); change({ sort }); });
    return item;
  });
  const title = el("h2", "svp-menu-title", t("svpSortBy"));
  const panel = el("div", "mx-menu svp-topbar-menu svp-sort-menu", [title, ...items]);
  panel.setAttribute("role", "menu");
  panel.setAttribute("aria-label", t("svpSortBy"));
  panel.addEventListener("keydown", (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    items[(items.indexOf(document.activeElement) + step + items.length) % items.length].focus();
  });
  let stop;
  return {
    panel,
    onOpen() { stop = follow(() => { for (const item of items) item.setAttribute("aria-checked", String(item.value === state.sort)); }); },
    onClose: () => stop?.(),
  };
});
// Neither belongs to another page, or to a kind of result that has no filters
document.addEventListener("svp-results-state", () => {
  if (document.getElementById("svpFilterBtn").hidden) filters.close();
  if (document.getElementById("svpSortBtn").hidden) sorting.close();
});
addEventListener("popstate", () => { if (!readAddress().q) { filters.close(); sorting.close(); } });
