/*!
 * New SuperVidPlayer Help (/help). bootstrap.js loads it with components/help.html.
 *
 *   /help                              popular questions, the topics, the check, feedback, and the keyboard shortcuts
 *   /help?topic=captions               a topic's articles (their names are in TOPICS)
 *   /help?topic=captions&article=capon one of them, open
 *
 * The articles are in svp-help-i18n.js, so all of this works without a connection. It's drawn once and stays.
 */
import "./svp-help-i18n.js";
import { choiceChips, el, field, goes, iconButton, size, swapIcon, textButton, wordsOf } from "./svp-videos.js";
import { shortcutList } from "./svp-player.js";
import { request } from "./svp-search.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const pages = window.SVPPages;
const t = (key, vars) => ui.t(key, vars);
const plain = (text) => String(text || "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase(ui.locale);
const section = (name) => () => pages.settings({ section: name });

// Every article: its icon, and where its button goes: [icon, string, address]
const TOPICS = {
  watching: { icon: "circle-play", name: "svpHlpWatching", articles: {
    play: ["circle-alert", ["stethoscope", "svpHlpCheck", () => pages.help(), () => showPart("check")]],
    quality: ["gauge", ["circle-play", "svpPlPlayback", section("playback")]],
    mini: ["picture-in-picture-2"],
  } },
  captions: { icon: "captions", name: "settingsCaptions", articles: {
    capon: ["captions", ["captions", "settingsCaptions", section("captions")]],
    capstyle: ["palette", ["captions", "playerCaptionStyle", section("captions")]],
  } },
  downloads: { icon: "download", name: "downloads", policy: "downloads", articles: {
    download: ["download", ["download", "downloads", () => pages.downloads()]],
    space: ["hard-drive", ["download", "downloads", () => pages.downloads()]],
  } },
  search: { icon: "search", name: "svpHlpSearchAsk", articles: {
    voice: ["mic"],
    ask: ["sparkles"],
  } },
  library: { icon: "library", name: "svpHlpLibrary", articles: {
    history: ["history", ["lock", "svpSettingsPrivacy", section("privacy")]],
    playlist: ["list-video", ["list-video", "playlists", () => pages.playlists()]],
    clip: ["scissors", ["scissors", "clips", () => pages.clips()]],
  } },
  channels: { icon: "users", name: "svpHlpChannels", articles: {
    follow: ["user-plus", ["users", "followers", () => pages.followers()]],
    bell: ["bell", ["bell", "notifications", section("notifications")]],
    recs: ["eye-off", ["thumbs-up", "settingsRecommendations", section("recommendations")]],
  } },
  posts: { icon: "message-square", name: "svpHlpPosts", articles: {
    create: ["square-user", ["square-user", "yourChannel", () => pages.yours()]],
    post: ["message-square", ["square-user", "yourChannel", () => pages.yours()]],
  } },
  safety: { icon: "shield-check", name: "settingsSafety", articles: {
    safevideo: ["shield-check", ["shield-check", "settingsSafety", section("safety")]],
    block: ["shield-ban", ["shield-check", "svpBlockManage", section("safety")]],
    report: ["flag", ["flag", "reportHistory", () => pages.reports()]],
  } },
  account: { icon: "settings", name: "svpHlpAccount", articles: {
    guest: ["user", ["settings", "settings", () => pages.settings()]],
    look: ["paintbrush", ["palette", "svpSettingsAppearance", section("appearance")]],
  } },
};
const POPULAR = ["play", "capon", "download", "quality", "history", "guest"];
const allowed = (name) => !TOPICS[name].policy || window.MunetiosOrgPolicies?.allowed?.("supervidplayer", TOPICS[name].policy) !== false;
const names = () => Object.keys(TOPICS).filter(allowed);
const everyArticle = () => names().flatMap((topic) => Object.entries(TOPICS[topic].articles).map(([id, [icon, link]]) => ({ id, topic, icon, link })));
const question = (id) => t(`svpHlpQ_${id}`);

let parts;
const articles = new Map(); // id -> { node, open(on) }
const topics = new Map(); // name -> its articles' box
const isOpen = () => pages.page() === "help";
const asked = () => {
  const values = new URLSearchParams(location.search);
  const topic = names().includes(values.get("topic")) ? values.get("topic") : "";
  return { topic, article: topic && Object.hasOwn(TOPICS[topic].articles, values.get("article")) ? values.get("article") : "" };
};
const heading = (id, icon, text) => { const node = el("h2", "svp-hlp-heading", [ui.icon(icon), el("span", "", text)]); node.id = id; return node; };
function lead(icon) {
  const node = el("span", "svp-hlp-lead", ui.icon(icon));
  node.setAttribute("aria-hidden", "true");
  return node;
}
/** An answer. {names} are other strings, marked so they're easy to spot. */
const answer = (id) => el("p", "svp-hlp-answer", t(`svpHlpA_${id}`).split(/\{(\w+)\}/).map((piece, index) => (index % 2 ? el("span", "svp-hlp-name", t(piece)) : piece)));

/* ------------------------------------------------------------- the articles */
function linkTo({ id, topic, icon }) {
  const node = el("a", "svp-hlp-link", [lead(icon), el("span", "svp-hlp-words", [el("span", "", question(id)), el("span", "svp-hlp-about", t(TOPICS[topic].name))]), arrow()]);
  return goes(node, pages.help({ topic, article: id }));
}
function arrow() {
  const node = ui.icon("chevron-right");
  node.classList.add("mx-icon-flip", "svp-hlp-arrow");
  return node;
}
function drawArticle({ id, topic, icon, link }) {
  const chevron = ui.icon("chevron-down");
  chevron.classList.add("svp-hlp-chevron");
  const button = el("button", "svp-hlp-question", [lead(icon), el("span", "svp-hlp-words", question(id)), chevron]);
  button.type = "button";
  button.id = `svpHelp-${id}`;
  const copy = textButton("mx-btn", "link", t("svpChCopyLink"));
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(new URL(pages.help({ topic, article: id }), location.origin).href);
      ui.toast(t("linkCopied"), { icon: "link" });
    } catch { ui.toast(t("couldNotCopy"), { type: "error" }); }
  });
  let go = null;
  if (link) {
    const [linkIcon, key, address, act] = link;
    go = goes(el("a", "mx-btn mx-btn-filled", [ui.icon(linkIcon), el("span", "", t(key))]), address(), act);
  }
  const body = el("div", "svp-hlp-body", [answer(id), el("div", "svp-hlp-buttons", [go, copy])]);
  body.id = `${button.id}-answer`;
  body.setAttribute("role", "region");
  body.setAttribute("aria-labelledby", button.id);
  button.setAttribute("aria-controls", body.id);
  const node = el("article", "svp-hlp-article liquid-glass", [el("h3", "", button), body]);
  const open = (on) => { body.hidden = !on; button.setAttribute("aria-expanded", String(on)); };
  button.addEventListener("click", () => open(body.hidden));
  open(false);
  articles.set(id, { node, button, open });
  return node;
}

/* ------------------------------------------------------------- one topic */
function drawTopics() {
  const back = iconButton("svp-hlp-back", "arrow-left", t("svpHlpAll"));
  back.querySelector("icon").classList.add("mx-icon-flip");
  back.addEventListener("click", () => { pages.go(pages.help()); scrollTo({ top: 0, behavior: "instant" }); parts.title.focus({ preventScroll: true }); });
  const mark = el("span", "mx-shape mx-shape-cookie");
  mark.setAttribute("aria-hidden", "true");
  const title = el("h2", "svp-hlp-title");
  title.tabIndex = -1;
  const nav = el("nav", "svp-filter-chips svp-hlp-nav", names().map((name) => {
    const link = goes(el("a", "mx-chip", [ui.icon(TOPICS[name].icon), el("span", "", t(TOPICS[name].name))]), pages.help({ topic: name }));
    link.dataset.topic = name;
    return link;
  }));
  nav.setAttribute("aria-label", t("svpHlpTopics"));
  const boxes = names().map((name) => {
    const box = el("div", "svp-hlp-list", everyArticle().filter((item) => item.topic === name).map(drawArticle));
    topics.set(name, box);
    return box;
  });
  Object.assign(parts, { mark, topicTitle: title, nav });
  parts.topic.replaceChildren(el("header", "svp-hlp-head", [back, mark, title]), nav, ...boxes);
}
function drawHome() {
  const all = everyArticle();
  parts.popular.replaceChildren(heading("svpHelpPopular", "star", t("svpHlpPopular")), el("ul", "svp-hlp-popular", POPULAR.map((id) => all.find((item) => item.id === id)).filter(Boolean).map((item) => {
    const link = linkTo(item);
    link.classList.add("liquid-glass");
    return el("li", "", link);
  })));
  parts.popular.setAttribute("aria-labelledby", "svpHelpPopular");
  parts.topics.replaceChildren(heading("svpHelpTopics", "layout-grid", t("svpHlpTopics")), el("ul", "svp-hlp-topics", names().map((name) => {
    const mark = el("span", "mx-shape mx-shape-cookie", ui.icon(TOPICS[name].icon));
    mark.setAttribute("aria-hidden", "true");
    const some = all.filter((item) => item.topic === name).map((item) => question(item.id));
    return el("li", "", goes(el("a", "svp-hlp-tile liquid-glass", [mark, el("span", "svp-hlp-tile-name", t(TOPICS[name].name)), el("span", "svp-hlp-about", some.join(" · "))]), pages.help({ topic: name })));
  })));
  parts.topics.setAttribute("aria-labelledby", "svpHelpTopics");
  parts.keys.replaceChildren(heading("svpHelpKeys", "keyboard", t("svpPlShortcuts")), shortcutList());
  parts.keys.setAttribute("aria-labelledby", "svpHelpKeys");
  const center = el("a", "mx-btn", [ui.icon("circle-help"), el("span", "", t("svpHlpCenter")), ui.icon("external-link")]);
  center.href = "https://help.munetios.com/help/"; // SuperVidPlayer has its own domain
  center.target = "_blank";
  center.rel = "noopener";
  parts.center.replaceChildren(center);
}
/** Shows a part of the first page, such as the check. */
function showPart(name) {
  pages.go(pages.help());
  parts[name].scrollIntoView({ block: "center", behavior: settings.calm() ? "instant" : "smooth" });
  parts[name].querySelector("button")?.focus({ preventScroll: true });
}

/* ------------------------------------------------------------- the check */
const TESTS = [
  ["wifi", "svpHlpInternet", async () => (navigator.onLine === false ? [false, "svpHlpOffline"] : [true, "svpHlpOnline"])],
  ["server", "svpHlpServer", async () => ((await pages.reachable()) ? [true, "svpHlpServerOk"] : [false, "svpHlpServerBad"])],
  ["user", "svpHlpAccountRow", async () => {
    try { await settings.sure(); } catch { return [false, "svpHlpAccountBad"]; }
    return [true, settings.signedIn() ? "svpHlpSignedIn" : "svpHlpAccountOut"];
  }],
  ["hard-drive", "svpHlpStorage", async () => {
    try {
      localStorage.setItem("svp-help-check", "1");
      localStorage.removeItem("svp-help-check");
    } catch { return [false, "svpHlpStorageBad"]; }
    const { usage } = await navigator.storage?.estimate?.().catch(() => ({})) || {};
    return usage ? [true, "svpHlpStorageUsed", { used: size(usage) }] : [true, "svpHlpStorageOk"];
  }],
  ["clapperboard", "svpHlpVideo", async () => (el("video").canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"') ? [true, "svpHlpVideoOk"] : [false, "svpHlpVideoBad"])],
];
function drawCheck() {
  const run = textButton("mx-btn mx-btn-filled", "stethoscope", t("svpHlpRun"));
  const result = el("p", "svp-hlp-result");
  result.setAttribute("role", "status");
  const rows = TESTS.map(([icon, key, test]) => {
    const words = el("span", "svp-hlp-about");
    const state = el("span", "svp-hlp-state", ui.icon("circle-dashed"));
    state.setAttribute("aria-hidden", "true");
    const node = el("li", "", [lead(icon), el("span", "svp-hlp-words", [el("span", "", t(key)), words]), state]);
    return { node, words, state, test };
  });
  const list = el("ul", "svp-hlp-checks", rows.map(({ node }) => node));
  run.addEventListener("click", async () => {
    run.disabled = true;
    result.textContent = "";
    for (const row of rows) {
      row.node.dataset.state = "waiting";
      row.words.textContent = t("loading");
      swapIcon(row.state, "loader-circle");
    }
    const good = await Promise.all(rows.map(async (row) => {
      const [ok, key, vars] = await row.test().catch((error) => { console.error("SuperVidPlayer could not finish a check", error); return [false, "svpTryAgain"]; });
      row.node.dataset.state = ok ? "good" : "bad";
      row.words.textContent = t(key, vars);
      swapIcon(row.state, ok ? "circle-check" : "triangle-alert");
      return ok;
    }));
    result.textContent = t(good.every(Boolean) ? "svpHlpGood" : "svpHlpBad");
    wordsOf(run).textContent = t("svpHlpAgain");
    run.disabled = false;
  });
  parts.check.replaceChildren(heading("svpHelpCheck", "stethoscope", t("svpHlpCheck")), el("p", "svp-hlp-about", t("svpHlpCheckBody")), list, result, el("div", "svp-hlp-buttons", run));
  parts.check.setAttribute("aria-labelledby", "svpHelpCheck");
}

/* ------------------------------------------------------------- feedback */
function drawFeedback() {
  let type = "problem";
  const kinds = choiceChips(t("svpHlpFeedback"), [["problem", t("svpHlpProblem")], ["idea", t("svpHlpIdea")], ["other", t("svpHlpOther")]], type, (value) => { type = value; });
  const words = field("textarea", t("svpHlpWhat"), "", t("svpHlpPrivate"));
  words.input.rows = 4;
  const error = el("p", "svp-dialog-error");
  error.setAttribute("role", "alert");
  const send = textButton("mx-btn mx-btn-filled", "send", t("svpHlpFeedback"));
  words.input.addEventListener("input", () => { error.textContent = ""; });
  send.addEventListener("click", async () => {
    const explanation = words.input.value.trim();
    if (!explanation) { error.textContent = t("svpHlpNeed"); return words.input.focus(); }
    send.disabled = true;
    error.textContent = "";
    try {
      await request("/feedback", { method: "POST", body: { feedbackType: type, explanation, pageUrl: pages.help() } });
      words.input.value = "";
      words.input.dispatchEvent(new Event("input", { bubbles: true }));
      ui.toast(t("svpSuggestFeedbackThanks"), { icon: "check" });
    } catch (problem) { // what they wrote stays
      console.error("SuperVidPlayer could not send the feedback", problem);
      error.textContent = t("svpSuggestFeedbackFailed");
    }
    send.disabled = false;
  });
  parts.feedback.replaceChildren(heading("svpHelpFeedback", "message-square", t("svpHlpFeedback")), el("p", "svp-hlp-about", t("svpHlpFeedbackBody")), kinds, words.box, error, el("div", "svp-hlp-buttons", send));
  parts.feedback.setAttribute("aria-labelledby", "svpHelpFeedback");
}

/* ------------------------------------------------------------- search, and what shows */
let found = null; // what's in the search box, without its results drawn again for the same words
function drawFound() {
  const words = plain(parts.search.value.trim());
  const { topic } = asked();
  parts.found.hidden = !words;
  parts.home.hidden = Boolean(words || topic);
  parts.topic.hidden = Boolean(words) || !topic;
  if (words === found) return;
  found = words;
  if (!words) { parts.status.textContent = ""; return; }
  const all = words.split(/\s+/);
  const text = ({ id, topic: name }) => plain(`${question(id)} ${answer(id).textContent} ${t(TOPICS[name].name)}`);
  const rank = (item) => (all.every((word) => plain(question(item.id)).includes(word)) ? 0 : 1);
  const some = everyArticle().filter((item) => { const whole = text(item); return all.every((word) => whole.includes(word)); }).sort((a, b) => rank(a) - rank(b));
  parts.found.replaceChildren(...(some.length ? some.map(linkTo) : [el("p", "svp-hlp-none", t("svpHlpNone"))]));
  parts.status.textContent = some.length ? "" : t("svpHlpNone");
  ui.enhance(parts.found);
}
let shown = null;
function show() {
  if (!isOpen()) return;
  const { topic, article } = asked();
  document.title = `${article ? `${question(article)} - ` : topic ? `${t(TOPICS[topic].name)} - ` : ""}${t("svpHelp")} - SuperVidPlayer`;
  const address = location.pathname + location.search;
  if (shown !== null && shown !== address && parts.search.value) { // a result was chosen
    parts.search.value = "";
    parts.search.dispatchEvent(new Event("input", { bubbles: true }));
  }
  parts.host.toggleAttribute("data-open", Boolean(topic));
  drawFound();
  if (topic) {
    if (parts.topic.dataset.topic !== topic) {
      parts.topic.dataset.topic = topic;
      parts.mark.replaceChildren(ui.icon(TOPICS[topic].icon));
      parts.topicTitle.textContent = t(TOPICS[topic].name);
      for (const [name, box] of topics) box.hidden = name !== topic;
      for (const link of parts.nav.children) if (link.dataset.topic === topic) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
    }
    if (article && shown !== address) {
      const { node, button, open } = articles.get(article);
      open(true);
      node.scrollIntoView({ block: "center", behavior: "instant" });
      button.focus({ preventScroll: true });
    }
  }
  shown = address;
}

export default function setup(host) {
  parts = Object.fromEntries(Array.from(host.querySelectorAll("[data-part]"), (node) => [node.dataset.part, node]));
  parts.host = host.querySelector(".svp-hlp");
  parts.title = host.querySelector("h1");
  parts.title.textContent = t("svpHlpTitle");
  const search = field("input", t("svpHlpSearch"));
  search.box.classList.add("svp-ch-find");
  search.box.setAttribute("role", "search");
  search.input.autocomplete = "off";
  search.input.enterKeyHint = "search";
  search.box.querySelector(".mx-field-box").prepend(ui.icon("search"));
  search.input.addEventListener("input", drawFound);
  search.input.addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); parts.found.querySelector("a")?.click(); } });
  parts.search = search.input;
  parts.find.append(search.box);
  drawHome();
  drawCheck();
  drawFeedback();
  drawTopics();
  ui.enhance(host);
  document.addEventListener("svp-route-change", show);
  addEventListener("popstate", show);
  show();
}
