/*!
 * New SuperVidPlayer Community Guidelines (/guidelines). bootstrap.js loads it with components/guidelines.html.
 *
 *   /guidelines             all of them
 *   /guidelines?rule=hate   at one of them (the names are in RULES, and "enforcement", "drafts" and "reporting")
 *
 * The words are in svp-guidelines-i18n.js, so all of this works without a connection. It's drawn once and stays.
 * The checks that follow these rules are in supervidplayer-server/svp-guidelines.js (its policies have the same names).
 */
import "./svp-guidelines-i18n.js";
import { link, note } from "./svp-explore.js";
import { el, field, goes, iconButton, textButton } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const pages = window.SVPPages;
const settings = window.SVPSettings;
const t = (key, vars) => ui.t(key, vars);

const RULES = {
  harassment: "message-square-warning", hate: "heart-crack", violence: "swords", sexual: "eye-off", child_safety: "baby",
  dangerous: "triangle-alert", spam: "mail-warning", privacy: "user-lock", copyright: "copyright",
};
const PARTS = { ...RULES, enforcement: "scale", drafts: "file-pen", reporting: "flag" };
const nameOf = (id) => t(id === "enforcement" ? "svpGlEnforce" : id === "drafts" ? "svpGlDrafts" : id === "reporting" ? "svpGlReport" : `svpGlName_${id}`);

let parts;
const cards = new Map(); // id -> { node, title, link }
const isOpen = () => pages.page() === "guidelines";
function asked() {
  const id = (new URLSearchParams(location.search).get("rule") || "").replaceAll("-", "_"); // "child-safety" too
  return Object.hasOwn(PARTS, id) ? id : "";
}

/* ------------------------------------------------------------- what's on the page */
const mark = (name, icon) => { const node = el("span", name, ui.icon(icon)); node.setAttribute("aria-hidden", "true"); return node; };
function card(id, content) {
  const title = el("h2", "", nameOf(id));
  title.id = `svpGuideline-${id}`;
  title.tabIndex = -1;
  const copy = iconButton("mx-icon-btn", "link", `${t("svpChCopyLink")}: ${nameOf(id)}`);
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(new URL(pages.guidelines({ rule: id }), location.origin).href);
      ui.toast(t("linkCopied"), { icon: "link" });
    } catch { ui.toast(t("couldNotCopy"), { type: "error" }); }
  });
  const node = el("section", "svp-gl-card liquid-glass", [el("header", "svp-gl-head", [mark("mx-shape mx-shape-cookie", PARTS[id]), title, copy]), ...content]);
  node.setAttribute("aria-labelledby", title.id);
  node.dataset.rule = id;
  cards.set(id, { node, title });
  return node;
}
const rule = (id) => card(id, [
  el("p", "svp-gl-sum", t(`svpGlSum_${id}`)),
  el("div", "svp-gl-pair", [
    el("div", "svp-gl-no", [
      el("h3", "", t("svpGlNotAllowed")),
      el("ul", "", [1, 2, 3].map((number) => el("li", "", [mark("svp-gl-mark", "x"), el("span", "", t(`svpGlNo${number}_${id}`))]))),
    ]),
    el("div", "svp-gl-context", [el("h3", "", [ui.icon("lightbulb"), el("span", "", t("svpGlContext"))]), el("p", "", t(`svpGlCtx_${id}`))]),
  ]),
]);
function enforcement() {
  const results = [["good", "circle-check", "Fine"], ["limited", "eye-off", "Limited"], ["blocked", "octagon-x", "Blocked"]];
  const steps = [["scan-search", "Checks"], ["bot", "Auto"], ["gavel", "Outcomes"], ["copyright", "Copyright"]];
  return card("enforcement", [el("ol", "svp-gl-steps", steps.map(([icon, key]) => el("li", "", [
    mark("svp-gl-lead", icon),
    el("div", "", [
      el("h3", "", t(`svpGl${key}Title`)),
      el("p", "", t(`svpGl${key}`)),
      key === "Auto" ? el("ul", "svp-gl-results", results.map(([name, sign, words]) => el("li", `is-${name}`, [mark("svp-gl-mark", sign), el("span", "", [el("span", "svp-gl-result", t(`svpGl${words}`)), el("span", "svp-gl-about", t(`svpGl${words}Body`))])]))) : null,
    ]),
  ])))]);
}
const drafts = () => card("drafts", [el("h3", "", t("svpGlDraftsWhenTitle")), el("p", "", t("svpGlDraftsWhen")), el("p", "", t("svpGlDraftsAvoid"))]);
const reporting = () => card("reporting", [
  el("p", "", t("svpGlReview")),
  el("div", "svp-gl-buttons", [
    link("mx-btn mx-btn-filled", "flag", t("reportHistory"), pages.reports()),
    link("mx-btn", "circle-help", t("svpHelp"), pages.help({ topic: "safety", article: "report" })),
  ]),
]);

/* ------------------------------------------------------------- the menu beside it */
/** Marks the rule that's being read. */
function read(id) {
  for (const [name, { link: item }] of cards) {
    if (name !== id) { item.removeAttribute("aria-current"); continue; }
    if (item.hasAttribute("aria-current")) continue;
    item.setAttribute("aria-current", "true");
    // Only the menu moves, never the page
    const box = parts.nav.getBoundingClientRect();
    const place = item.getBoundingClientRect();
    parts.nav.scrollBy({ left: place.left + place.width / 2 - box.left - box.width / 2, top: place.top + place.height / 2 - box.top - box.height / 2, behavior: settings.calm() ? "instant" : "smooth" });
  }
}
let waiting = 0;
function follow() {
  if (waiting) return;
  waiting = requestAnimationFrame(() => {
    waiting = 0;
    if (!isOpen()) return;
    const some = [...cards].filter(([, { node }]) => !node.hidden);
    const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 4;
    const line = innerHeight * 0.4;
    const current = atEnd && scrollY > 0 ? some.at(-1) : some.findLast(([, { node }]) => node.getBoundingClientRect().top <= line) || some[0];
    if (current) read(current[0]);
  });
}
function jump(id, smooth) {
  const { node, title } = cards.get(id);
  node.scrollIntoView({ block: "start", behavior: smooth && !settings.calm() ? "smooth" : "instant" });
  title.focus({ preventScroll: true });
}

/* ------------------------------------------------------------- search */
/** The text without accents or capitals, and where each of its letters was. */
function plain(text) {
  let words = "";
  const places = [];
  let place = 0;
  for (const letter of text) {
    const simple = letter.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase(ui.locale);
    for (let index = 0; index < simple.length; index += 1) places.push([place, place + letter.length]);
    words += simple;
    place += letter.length;
  }
  return { words, places };
}
function textsOf(node) {
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const texts = [];
  while (walker.nextNode()) if (!walker.currentNode.parentElement.closest("button")) texts.push(walker.currentNode);
  return texts;
}
function search() {
  const asking = plain(parts.search.value.trim()).words.split(/\s+/).filter(Boolean);
  const ranges = [];
  let many = 0;
  for (const { node, link: item } of cards.values()) {
    const texts = textsOf(node).map((text) => ({ text, ...plain(text.data) }));
    const whole = texts.map(({ words }) => words).join(" ");
    const fits = asking.every((word) => whole.includes(word));
    node.hidden = item.hidden = !fits;
    if (!fits) continue;
    many += 1;
    for (const { text, words, places } of texts) for (const word of asking) {
      for (let at = words.indexOf(word); at >= 0; at = words.indexOf(word, at + word.length)) {
        const range = new Range();
        range.setStart(text, places[at][0]);
        range.setEnd(text, places[at + word.length - 1][1]);
        ranges.push(range);
      }
    }
  }
  // Marked without changing the page's elements
  if (window.Highlight && CSS.highlights) {
    if (ranges.length) CSS.highlights.set("svp-guidelines", new Highlight(...ranges));
    else CSS.highlights.delete("svp-guidelines");
  }
  parts.none.hidden = many > 0;
  parts.nav.hidden = !many;
  parts.status.textContent = !asking.length ? "" : many ? [...cards].filter(([, { node }]) => !node.hidden).map(([id]) => nameOf(id)).join(", ") : t("svpGlNone");
  follow();
}
function clear() {
  parts.search.value = "";
  parts.search.dispatchEvent(new Event("input", { bubbles: true }));
}

/* ------------------------------------------------------------- what shows */
let shown = null;
function show() {
  if (!isOpen()) return;
  const id = asked();
  document.title = `${id ? `${nameOf(id)} - ` : ""}${t("svpCommunityGuidelines")} - SuperVidPlayer`;
  const address = location.pathname + location.search;
  if (id && shown !== address) {
    if (cards.get(id).node.hidden) clear();
    jump(id, shown !== null && parts.here); // from the menu it glides there
  }
  shown = address;
  parts.here = true;
  follow();
}

export default function setup(host) {
  parts = Object.fromEntries(Array.from(host.querySelectorAll("[data-part]"), (node) => [node.dataset.part, node]));
  parts.intro.textContent = t("svpGlIntro");
  const box = field("input", t("svpGlSearch"));
  box.box.classList.add("svp-ch-find");
  box.box.setAttribute("role", "search");
  box.input.autocomplete = "off";
  box.input.enterKeyHint = "search";
  box.box.querySelector(".mx-field-box").prepend(ui.icon("search"));
  box.input.addEventListener("input", search);
  box.input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    const first = [...cards].find(([, { node }]) => !node.hidden);
    if (first && box.input.value.trim()) jump(first[0], true);
  });
  parts.search = box.input;
  parts.find.append(box.box);

  const all = textButton("mx-btn mx-btn-filled", "x", t("svpClearSearch"));
  all.addEventListener("click", () => { clear(); parts.search.focus(); });
  parts.none = note("search-x", t("svpGlNone"), "", all, "liquid-glass");
  parts.none.hidden = true;
  parts.main.append(...Object.keys(RULES).map(rule), enforcement(), drafts(), reporting(), parts.none);
  parts.nav.setAttribute("aria-label", t("svpGlOnPage"));
  for (const [id, entry] of cards) {
    const address = pages.guidelines({ rule: id });
    entry.link = goes(el("a", "svp-gl-link", [mark("svp-gl-lead", PARTS[id]), el("span", "", nameOf(id))]), address, () => {
      if (location.pathname + location.search === address) jump(id, true);
      else pages.go(address);
    });
    parts.nav.append(entry.link);
  }
  ui.enhance(host);
  addEventListener("scroll", follow, { passive: true });
  addEventListener("resize", follow, { passive: true });
  const changed = () => { if (isOpen()) show(); else parts.here = false; };
  document.addEventListener("svp-route-change", changed);
  addEventListener("popstate", changed);
  changed();
}
