/*!
 * New SuperVidPlayer Recap: a year or a month of watching, with music.
 * Any [data-svp-recap-open] button opens it. It doesn't need bootstrap.js, so it also works from the fallback top bar.
 * Recaps are for accounts only: svp-recap.css hides the button for guests, or for who used this browser last until the account answers.
 * Clicking it still opens the dialog for a guest or after the session ended, and the dialog says that the Recap couldn't load.
 */
const ui = window.MunetiosExpressive;
// Neon Drive, made from scratch (scripts/build-svp-recap-songs.py)
const SONG = new URL("assets/recap-neon-drive.m4a", import.meta.url).href;
const WEEK = 7 * 86400000;
const PARTS = ["svpRecapEarly", "svpRecapMid", "svpRecapLate"];

function el(tag, className, children = []) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...[].concat(children));
  return node;
}
const t = (key) => ui.t(key);
const number = (value) => new Intl.NumberFormat(ui.locale).format(value);
const minutes = (seconds) => Math.round(seconds / 60);
const unit = (value, name) => new Intl.NumberFormat(ui.locale, { style: "unit", unit: name, unitDisplay: "long" }).format(value);
const button = (className, icon, label) => {
  const node = el("button", className, ui.icon(icon));
  node.type = "button";
  node.setAttribute("aria-label", label);
  return node;
};

/* ------------------------------------------------------------- periods */
// A period is a year or a month in the viewer's time zone, in three parts:
// January–April, May–August, September–December, or days 1–10, 11–20, 21–end
function periodOf(mode, date) {
  const year = date.getFullYear();
  const month = date.getMonth();
  const edges = mode === "year"
    ? [0, 4, 8, 12].map((index) => new Date(year, index, 1))
    : [new Date(year, month, 1), new Date(year, month, 11), new Date(year, month, 21), new Date(year, month + 1, 1)];
  const label = new Intl.DateTimeFormat(ui.locale, mode === "year" ? { year: "numeric" } : { year: "numeric", month: "long" }).format(edges[0]);
  const range = new Intl.DateTimeFormat(ui.locale, mode === "year" ? { month: "short" } : { month: "short", day: "numeric" });
  return {
    mode, label, edges, start: edges[0], end: edges[3],
    ranges: [0, 1, 2].map((index) => range.formatRange(edges[index], new Date(edges[index + 1] - 1))),
    // Channel days are whole UTC days, which can start just outside the period
    partOf: (at) => (at < edges[1] ? 0 : at < edges[2] ? 1 : 2),
    step: (by) => (mode === "year" ? new Date(year + by, 0, 1) : new Date(year, month + by, 1)),
  };
}

/* ------------------------------------------------------------- data */
async function get(path) {
  const response = await fetch(`/api/supervidplayer/${path}`, { cache: "no-store", signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw Object.assign(new Error(`${path} returned ${response.status}`), { status: response.status });
  return response.json();
}

const loadRecap = (period) => get(`recap?${new URLSearchParams({ start: period.start.toISOString(), end: period.end.toISOString() })}`);

const KNOWN_TOPICS = ["music", "gaming", "live", "podcasts", "learning", "news"];
function topicsOf(video) {
  const topics = (Array.isArray(video?.topics) ? video.topics : []).map((topic) => String(topic).trim()).filter(Boolean);
  if (!topics.length && KNOWN_TOPICS.includes(video?.category)) topics.push(video.category);
  if (!topics.length) return [["", t("svpRecapOther")]];
  return [...new Map(topics.map((topic) => {
    const key = topic.toLowerCase();
    return [key, KNOWN_TOPICS.includes(key) ? t(key) : topic];
  }))];
}

function summarize(data, period) {
  const parts = PARTS.map(() => ({ seconds: 0, topics: new Map(), uploads: 0, views: 0, watchSeconds: 0 }));
  const videos = new Map();
  const channels = new Map();
  const days = new Set();
  let seconds = 0;
  const add = (map, key, label, amount, extra) => {
    const entry = map.get(key) || { label, seconds: 0, count: 0, ...extra };
    entry.seconds += amount;
    entry.count += 1;
    map.set(key, entry);
  };
  for (const watch of data.watches) {
    const at = new Date(watch.at);
    const video = data.videos[watch.videoId];
    const part = parts[period.partOf(at)];
    seconds += watch.seconds;
    part.seconds += watch.seconds;
    days.add(Math.round(Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) / 86400000));
    for (const [key, label] of topicsOf(video)) add(part.topics, key, label, watch.seconds);
    add(videos, watch.videoId, video?.title || t("svpRecapGone"), watch.seconds, { sub: video?.channelName || "", thumbnail: video?.thumbnail });
    if (video?.channelId) add(channels, video.channelId, video.channelName || "", watch.seconds);
  }
  let streak = 0;
  let run = 0;
  let previous = null;
  for (const day of [...days].sort((a, b) => a - b)) {
    run = day - 1 === previous ? run + 1 : 1;
    streak = Math.max(streak, run);
    previous = day;
  }
  for (const at of data.channel?.uploads || []) parts[period.partOf(new Date(at))].uploads += 1;
  for (const day of data.channel?.daily || []) {
    const part = parts[period.partOf(new Date(`${day.day}T00:00:00Z`))];
    part.views += day.views;
    part.watchSeconds += day.watchSeconds;
  }
  const ranked = (map) => [...map.values()].sort((a, b) => b.seconds - a.seconds || b.count - a.count);
  return { seconds, parts: parts.map((part) => ({ ...part, topics: ranked(part.topics) })), videos: ranked(videos), channels: ranked(channels), days: days.size, streak };
}

/* ------------------------------------------------------------- pieces */
// Starts short; "Show more" keeps going until everything is there
function longList(tag, className, items, size, render) {
  const list = el(tag, className);
  const wrapper = el("div", "svp-recap-list", list);
  const more = el("button", "mx-btn", t("svpRecapMore"));
  more.type = "button";
  let shown = 0;
  const grow = () => {
    const next = items.slice(shown, shown + size);
    const nodes = next.map((item, index) => render(item, shown + index));
    list.append(...nodes);
    shown += next.length;
    if (shown >= items.length) more.remove();
    return nodes[0];
  };
  if (items.length > size) wrapper.append(more);
  grow();
  more.addEventListener("click", () => {
    const first = grow();
    if (!more.isConnected && first) { first.tabIndex = -1; first.focus({ preventScroll: true }); }
  });
  return wrapper;
}

function heading(text) { return el("h3", "svp-recap-heading", text); }

function stat(icon, label, value) {
  const mark = ui.icon(icon);
  mark.setAttribute("aria-hidden", "true");
  return el("div", "svp-recap-stat", [el("dt", "", [mark, label]), el("dd", "", value)]);
}

function topicBar(total) {
  return (topic) => {
    const share = total ? topic.seconds / total : 0;
    const bar = el("span", "svp-recap-bar", el("span"));
    bar.setAttribute("aria-hidden", "true");
    bar.firstChild.style.inlineSize = `${Math.min(100, share * 100)}%`;
    const name = el("bdi", "", topic.label);
    return el("li", "", [el("span", "svp-recap-row", [name, el("span", "svp-recap-muted", unit(minutes(topic.seconds), "minute"))]), bar]);
  };
}

function rankedRow(item, index) {
  const text = el("span", "svp-recap-text", el("bdi", "", item.label));
  if (item.sub) text.append(el("bdi", "svp-recap-muted", item.sub));
  const row = el("li", "svp-recap-ranked", [el("span", "svp-recap-rank", number(index + 1))]);
  if (/^(https:|\/(?!\/))/.test(item.thumbnail || "")) {
    const image = el("img");
    image.alt = "";
    image.loading = "lazy";
    image.addEventListener("error", () => image.remove());
    image.src = item.thumbnail;
    row.append(image);
  }
  row.append(text, el("span", "svp-recap-muted", unit(minutes(item.seconds), "minute")));
  return row;
}

function channelTable(name, summary, period) {
  const rows = [
    ["svpRecapUploads", (part) => part.uploads, number],
    ["svpRecapViews", (part) => part.views, number],
    ["svpRecapWatchTime", (part) => part.watchSeconds, (seconds) => unit(minutes(seconds), "minute")],
  ];
  const cell = (tag, scope, content) => { const node = el(tag, "", content); if (scope) node.scope = scope; return node; };
  const head = el("tr", "", [cell("td"), ...PARTS.map((key, index) => cell("th", "col", [t(key), el("span", "svp-recap-muted", period.ranges[index])])), cell("th", "col", t("svpRecapTotal"))]);
  const body = rows.map(([key, value, format]) => el("tr", "", [
    cell("th", "row", t(key)),
    ...summary.parts.map((part) => cell("td", "", format(value(part)))),
    cell("td", "", format(summary.parts.reduce((total, part) => total + value(part), 0))),
  ]));
  const table = el("table", "svp-recap-table", [el("thead", "", head), el("tbody", "", body)]);
  const scroller = el("div", "svp-recap-table-scroll", table);
  scroller.tabIndex = 0;
  scroller.setAttribute("role", "region");
  scroller.setAttribute("aria-label", t("yourChannel"));
  return el("section", "", [heading(t("yourChannel")), el("p", "svp-recap-muted", el("bdi", "", name)), scroller]);
}

function recapView(data, period) {
  const summary = summarize(data, period);
  const nodes = [];
  if (data.watches.length) {
    nodes.push(
      el("section", "svp-recap-hero", [el("p", "", t("svpRecapMinutes")), el("p", "svp-recap-total", number(minutes(summary.seconds)))]),
      el("dl", "svp-recap-stats", [
        stat("circle-play", t("svpRecapVideos"), number(summary.videos.length)),
        stat("users", t("svpRecapChannels"), number(summary.channels.length)),
        stat("calendar-days", t("svpRecapActiveDays"), number(summary.days)),
        stat("flame", t("svpRecapStreak"), unit(summary.streak, "day")),
      ]),
      el("section", "", [
        heading(t("svpRecapTopics")),
        el("div", "svp-recap-parts", summary.parts.map((part, index) => el("div", "svp-recap-part", [
          el("h4", "", [t(PARTS[index]), el("span", "svp-recap-muted", period.ranges[index])]),
          part.topics.length
            ? longList("ul", "svp-recap-topics", part.topics, 4, topicBar(part.seconds))
            : el("p", "svp-recap-muted", t("svpRecapNothing")),
        ]))),
      ]),
      el("div", "svp-recap-tops", [
        el("section", "", [heading(t("svpRecapTopVideos")), longList("ol", "", summary.videos, 5, rankedRow)]),
        ...(summary.channels.length ? [el("section", "", [heading(t("svpRecapTopChannels")), longList("ol", "", summary.channels, 5, rankedRow)])] : []),
      ]),
    );
  } else nodes.push(el("p", "svp-recap-nothing", t("svpRecapNothing")));
  if (data.channel) nodes.push(channelTable(data.channel.name, summary, period));
  return nodes;
}

/* ------------------------------------------------------------- the dialog */
let current = null;

function openRecap(opener) {
  if (current?.isConnected && !current.hidden) return;

  // The song starts from the click that opened this
  const audio = new Audio(SONG);
  audio.loop = true;
  audio.volume = 0.6;
  const music = button("mx-icon-btn", "volume-x", t("svpRecapPlay"));
  const paintMusic = () => {
    music.replaceChildren(ui.icon(audio.paused ? "volume-x" : "volume-2"));
    music.setAttribute("aria-label", t(audio.paused ? "svpRecapPlay" : "svpRecapPause"));
  };
  const play = () => audio.play().catch(paintMusic); // blocked or missing: the button still says Play music
  audio.addEventListener("play", paintMusic);
  audio.addEventListener("pause", paintMusic);
  audio.addEventListener("error", () => audio.pause());
  music.addEventListener("click", () => (audio.paused ? play() : audio.pause()));

  const title = el("h2", "", t("svpRecap"));
  title.id = "svpRecapTitle";
  const close = button("mx-icon-btn", "x", t("close"));
  close.setAttribute("data-mu-close", "");

  const modes = el("div", "mx-segmented", ["year", "month"].map((mode) => {
    const node = el("button", "", t(mode === "year" ? "svpRecapYear" : "svpRecapMonth"));
    node.type = "button";
    node.value = mode;
    node.setAttribute("aria-pressed", String(mode === "year"));
    return node;
  }));
  modes.setAttribute("role", "group");
  modes.setAttribute("aria-label", t("svpRecap"));
  const before = button("mx-icon-btn", "chevron-left", t("previous"));
  const after = button("mx-icon-btn", "chevron-right", t("next"));
  for (const node of [before, after]) node.firstChild.classList.add("mx-icon-flip");
  const label = el("span", "svp-recap-period");
  label.setAttribute("aria-live", "polite");
  const controls = el("div", "svp-recap-controls", [modes, el("div", "svp-recap-stepper", [before, label, after])]);
  controls.hidden = true;
  const body = el("div", "svp-recap-body");

  const dialog = el("div", "mu-dialog liquid-glass svp-recap-dialog", [
    el("div", "mu-dialog-header", [title, el("div", "svp-recap-actions", [music, close])]), controls, body,
  ]);
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-labelledby", title.id);
  const modal = el("div", "mu-modal", dialog);
  modal.id = "svpRecapModal";
  modal.hidden = true;
  current = modal;

  let period = periodOf("year", new Date());
  let first = null;
  let run = 0;

  function message(icon, heading, text, extra = []) {
    const mark = el("span", "mx-shape mx-shape-cookie", ui.icon(icon));
    mark.setAttribute("aria-hidden", "true");
    const closeButton = el("button", "mx-btn mx-btn-filled", t("close"));
    closeButton.type = "button";
    closeButton.setAttribute("data-mu-close", "");
    body.replaceChildren(el("div", "mx-empty svp-recap-message", [
      mark, el("h3", "", heading), ...(text ? [el("p", "svp-recap-muted", text)] : []), el("div", "svp-recap-message-actions", [...extra, closeButton]),
    ]));
  }

  async function show() {
    const id = ++run;
    label.textContent = period.label;
    before.disabled = !first || period.start <= first;
    after.disabled = period.end > new Date();
    body.setAttribute("aria-busy", "true");
    const loading = el("p", "svp-recap-loading", t("loading"));
    loading.setAttribute("role", "status");
    body.replaceChildren(loading, ...["mx-skeleton svp-recap-skeleton", "mx-skeleton svp-recap-skeleton"].map((name) => el("span", name)));
    try {
      const data = await loadRecap(period);
      if (id !== run) return;
      const isNew = !data.firstWatchedAt || Date.now() - Date.parse(data.firstWatchedAt) < WEEK;
      controls.hidden = !data.enabled || isNew;
      if (!data.enabled) message("history", t("svpRecapUnavailable"), t("svpRecapOff"));
      else if (isNew) message("history", t("svpRecapUnavailable"), t("svpRecapNew"));
      else {
        first = new Date(data.firstWatchedAt);
        before.disabled = period.start <= first;
        body.replaceChildren(...recapView(data, period));
        body.scrollTop = 0;
      }
    } catch (error) {
      if (id !== run) return;
      controls.hidden = true;
      if (error.status === 401 && window.SVPSettings.remembered() && !window.SVPSettings.invalid()) void window.SVPSettings.refresh(); // signed out meanwhile
      console.error("SuperVidPlayer could not load the Recap", error);
      const retry = el("button", "mx-btn", t("retry"));
      retry.type = "button";
      retry.addEventListener("click", show);
      message("circle-alert", t("svpRecapFailed"), "", [retry]);
    } finally {
      if (id === run) body.removeAttribute("aria-busy");
    }
  }

  function go(next) { period = next; void show(); }
  before.addEventListener("click", () => go(periodOf(period.mode, period.step(-1))));
  after.addEventListener("click", () => go(periodOf(period.mode, period.step(1))));
  modes.addEventListener("click", (event) => {
    const mode = event.target.closest("button")?.value;
    if (!mode || mode === period.mode) return;
    // A past year opens on its last month; this year opens on this month
    const last = new Date(Math.min(period.end - 1, Date.now()));
    go(periodOf(mode, last));
  });

  void play();
  window.MunetiosUI.openModal(modal);
  void show();

  // Closing it any way (its buttons or Escape) stops the music
  const watcher = new MutationObserver(() => {
    if (modal.isConnected && !modal.hidden) return;
    watcher.disconnect();
    run++;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    current = null;
    // The top bar may have loaded meanwhile, replacing the button that opened this
    if (!opener.isConnected) document.querySelector("[data-svp-recap-open]")?.focus();
  });
  watcher.observe(document.body, { childList: true });
  watcher.observe(modal, { attributes: true, attributeFilter: ["hidden"] });
}

document.addEventListener("click", (event) => {
  const opener = event.target.closest?.("[data-svp-recap-open]");
  if (opener) openRecap(opener);
});
