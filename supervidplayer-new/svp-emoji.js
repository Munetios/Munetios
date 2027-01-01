/*!
 * New SuperVidPlayer emojis: the button in the comment box, and the wrapper it opens (svp-popover.js).
 *   emojiButton(input)   a button that puts emojis where the cursor is in `input`
 *
 * The emojis, their names and search words are in assets/emoji/, made by scripts/build-svp-emoji.cjs without the middle finger and the
 * swearing face. They're loaded the first time it opens. One category shows at a time, so only its part of the font is downloaded.
 */
import { near, openLayer, toggle } from "./svp-popover.js";
import { el, textButton } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const t = (key, vars) => ui.t(key, vars);
const CATEGORIES = { smileys: "smile", people: "hand", nature: "leaf", food: "utensils", activities: "trophy", travel: "plane", objects: "lightbulb", symbols: "heart", flags: "flag" };
const TONES = ["", "🏻", "🏼", "🏽", "🏾", "🏿"];
const KEY = "svp-emoji-tone";
let tone = 0;
try { tone = Math.max(0, TONES.indexOf(localStorage.getItem(KEY) || "")); } catch { /* storage is blocked */ }
let category = "smileys"; // the last one they looked at

const files = new Map();
function file(name) {
  if (!files.has(name)) {
    const load = fetch(new URL(`assets/emoji/${name}.json`, import.meta.url)).then((response) => { if (!response.ok) throw new Error(`${name}.json returned ${response.status}`); return response.json(); });
    files.set(name, load);
    load.catch(() => files.delete(name));
  }
  return files.get(name);
}
/** { smileys: [{ emoji, toned, name, words }] } */
async function load() {
  const [list, names] = await Promise.all([file("list"), file(ui.locale).catch(() => file("en-US"))]);
  return Object.fromEntries(Object.entries(list).map(([key, all]) => [key, all.map(([emoji, toned], index) => ({ emoji, toned, name: names[key][index][0], words: names[key][index].join(" ") }))]));
}
const plain = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase(ui.locale);
const withTone = ({ emoji, toned }) => (tone && toned ? toned.replaceAll(TONES[1], TONES[tone]) : emoji);

function insert(input, text) {
  const { selectionStart: from, selectionEnd: to, value, maxLength } = input;
  if (maxLength > 0 && value.length - (to - from) + text.length > maxLength) return;
  input.setRangeText(text, from, to, "end");
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

export function emojiButton(input) {
  const button = el("button", "mx-icon-btn svp-emoji-open", ui.icon("smile-plus"));
  button.type = "button";
  button.title = t("svpEmojiAdd");
  button.dataset.svpOpens = "";
  button.setAttribute("aria-label", t("svpEmojiAdd"));
  button.setAttribute("aria-haspopup", "dialog");
  button.setAttribute("aria-expanded", "false");
  button.addEventListener("click", (event) => toggle(event, button, (focus) => openLayer({ anchor: () => button, panel: picker(input), place: near, focus })));
  return button;
}

function picker(input) {
  const panel = el("div", "svp-popover svp-emoji");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", t("svpEmojis"));
  const find = el("input");
  find.type = "search";
  find.placeholder = t("svpEmojiSearch");
  find.setAttribute("aria-label", t("svpEmojiSearch"));
  find.autocomplete = "off";
  const grid = el("div", "svp-emoji-grid");
  grid.setAttribute("role", "group");
  const status = el("p", "svp-emoji-status", t("loading"));
  status.setAttribute("role", "status");
  const body = el("div", "svp-emoji-body", [status, grid]);
  const tabs = el("div", "svp-emoji-tabs", Object.entries(CATEGORIES).map(([key, icon]) => {
    const tab = el("button", "mx-icon-btn", ui.icon(icon));
    tab.type = "button";
    tab.value = key;
    tab.title = t(`svpEmoji_${key}`);
    tab.setAttribute("aria-label", tab.title);
    tab.addEventListener("click", () => { category = key; find.value = ""; draw(); body.scrollTop = 0; });
    return tab;
  }));
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", t("svpEmojiCategories"));
  const tones = el("div", "svp-emoji-tones", TONES.map((one, index) => {
    const choice = el("button", "svp-emoji-one", `✋${one}`);
    choice.type = "button";
    choice.addEventListener("click", () => {
      tone = index;
      try { localStorage.setItem(KEY, TONES[index]); } catch { /* it still counts until the page closes */ }
      draw();
    });
    return choice;
  }));
  tones.setAttribute("role", "group");
  tones.setAttribute("aria-label", t("svpEmojiTone"));
  panel.append(el("label", "svp-emoji-find", [ui.icon("search"), find]), tabs, body, tones);

  let all = null;
  function draw() {
    const words = plain(find.value.trim()).split(/\s+/).filter(Boolean);
    for (const tab of tabs.children) tab.setAttribute("aria-pressed", String(!words.length && tab.value === category));
    [...tones.children].forEach((choice, index) => { choice.setAttribute("aria-pressed", String(index === tone)); choice.setAttribute("aria-label", `${t("svpEmojiTone")} ${index + 1}`); });
    if (!all) return;
    const shown = words.length ? Object.values(all).flat().filter((one) => { one.find ||= plain(one.words); return words.every((word) => one.find.includes(word)); }) : all[category];
    tones.hidden = !shown.some((one) => one.toned);
    grid.setAttribute("aria-label", words.length ? t("svpEmojiSearch") : t(`svpEmoji_${category}`));
    grid.replaceChildren(...shown.map((one, index) => {
      const choice = el("button", "svp-emoji-one", withTone(one));
      choice.type = "button";
      choice.title = one.name;
      choice.tabIndex = index ? -1 : 0;
      choice.setAttribute("aria-label", one.name);
      return choice;
    }));
    status.hidden = shown.length > 0;
    status.textContent = shown.length ? "" : t("svpEmojiNone");
  }
  async function start() {
    status.hidden = false;
    status.textContent = t("loading");
    try { all = await load(); draw(); } catch (error) {
      console.error("SuperVidPlayer could not load the emojis", error);
      const retry = textButton("mx-btn", "refresh-cw", t("svpRetry"));
      retry.addEventListener("click", () => void start());
      status.replaceChildren(el("span", "", t("svpEmojiFailed")), retry);
    }
  }
  grid.addEventListener("click", (event) => { const choice = event.target.closest("button"); if (choice) insert(input, choice.textContent); });
  // The arrow keys move around the emojis
  grid.addEventListener("keydown", (event) => {
    const now = event.target.closest("button"), choices = [...grid.children], at = choices.indexOf(now);
    if (at < 0) return;
    const across = choices.filter((one) => one.offsetTop === choices[0].offsetTop).length, ahead = getComputedStyle(grid).direction === "rtl" ? -1 : 1;
    const to = { ArrowRight: at + ahead, ArrowLeft: at - ahead, ArrowDown: at + across, ArrowUp: at - across, Home: 0, End: choices.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    if (!choices[to]) return;
    now.tabIndex = -1;
    choices[to].tabIndex = 0;
    choices[to].focus();
  });
  find.addEventListener("input", draw);
  find.addEventListener("keydown", (event) => { if (event.key === "ArrowDown" && grid.firstChild) { event.preventDefault(); grid.firstChild.focus(); } });
  draw();
  void start();
  return panel;
}
