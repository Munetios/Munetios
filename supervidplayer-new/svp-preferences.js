/*!
 * New SuperVidPlayer Settings (/settings). bootstrap.js loads it with components/preferences.html.
 *
 *   /settings                    on phones the list of sections, and General beside it when there's room
 *   /settings?section=captions   one section (their names are in SECTIONS)
 *
 * Every choice counts right away; nothing has a Save button. svp-settings.js keeps them, in the account or in this browser.
 * The controls follow the settings, so a choice in the More menu, the player or another tab shows here, too.
 */
import "./svp-wellbeing.js";
import { choiceChips, bone, confirm, el, field, forgetHidden, guestHidden, iconButton, own, avatar, recommend, size, textButton } from "./svp-videos.js";
import { createChannel, useChannel } from "./svp-comments.js";
import { openChannelEditor } from "./svp-channel-editor.js";
import { settingGroups } from "./svp-downloads.js";
import { knowWatching, setSearching, setWatching } from "./svp-history.js";
import { removeGuestWatch } from "./svp-measure.js";
import { changeBlock, countryNames, loadBlocked, loadCountries, setLanguage } from "./svp-more.js";
import { Player, playerOptions, savePlayerOptions, wantsCaptions } from "./svp-player.js";
import { closeLayer, near, openLayer, toggle } from "./svp-popover.js";
import { ownChannels, openDialog, request, searchHistory, whatFailed } from "./svp-search.js";
import { micSounds } from "./svp-voice.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const pages = window.SVPPages;
const wellbeing = window.SVPWellbeing;
const t = (key, vars) => ui.t(key, vars);
const get = () => settings.get();
const plain = (text) => String(text || "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase(ui.locale);
const minutes = (value) => (!value ? t("svpSafeOff") : new Intl.NumberFormat(ui.locale, value % 60 || value < 120
  ? { style: "unit", unit: "minute", unitDisplay: "long" } : { style: "unit", unit: "hour", unitDisplay: "long" }).format(value % 60 || value < 120 ? value : value / 60));
const POLICIES = "https://munetios.com/policies/#";
const downloadsAllowed = () => window.MunetiosOrgPolicies?.allowed?.("supervidplayer", "downloads") !== false;

/** Saves something, and says so if it can't be. Resolves to whether it was. */
async function keep(saving, key = "svpSavePreferenceFailed") {
  try { await saving; return true; } catch (error) {
    console.error("SuperVidPlayer could not save the setting", error);
    ui.toast(t(key), { type: "error" });
    view?.sync();
    return false;
  }
}

/* ------------------------------------------------------------- the section on screen */
let parts;
let view = null; // { name, life, syncs, sync() }
/** `act` runs now and whenever a setting changes, while the section shows. */
function follow(act) {
  view.syncs.push(act);
  act();
}
/** Shows a node only while `test()` is true. */
const when = (test, node) => { follow(() => { node.hidden = !test(); }); return node; };

/* ------------------------------------------------------------- pieces */
const card = (key, ...content) => el("section", "svp-stg-card liquid-glass", [key ? el("h3", "", t(key)) : null, ...content]);
const say = (key, vars) => el("p", "svp-stg-note", t(key, vars));
const buttons = (...content) => el("div", "svp-stg-buttons", content);
function button(icon, key, act, className = "mx-btn") {
  const node = textButton(className, icon, t(key));
  node.addEventListener("click", () => act(node));
  return node;
}
function external(icon, key, address, blank = false) {
  const node = el("a", "mx-btn", [ui.icon(icon), el("span", "", t(key))]);
  node.href = address;
  if (blank) { node.target = "_blank"; node.rel = "noopener noreferrer"; }
  return node;
}
/** A setting: what it is, and what changes it. `key` is also how a search finds it. */
function row(icon, key, control, about = "", { tag = "div", below = false } = {}) {
  const node = el(tag, `svp-stg-row${below ? " is-tall" : ""}`, [
    el("span", "svp-stg-lead", ui.icon(icon)),
    el("span", "svp-stg-words", [el("span", "svp-stg-name", t(key)), about ? el("span", "svp-stg-about", about.nodeType ? about : t(about)) : null]),
    control,
  ]);
  node.dataset.setting = key;
  return node;
}
/** `read()` is whether it's on, and `write(on)` changes it. */
function flip(icon, key, read, write, about = "") {
  const input = el("input");
  input.type = "checkbox";
  input.setAttribute("role", "switch");
  input.addEventListener("change", async () => { await write(input.checked); view?.sync(); });
  const node = row(icon, key, el("span", "mx-switch", [input, el("span", "mx-switch-track", el("span", "mx-switch-thumb", ui.icon("check")))]), about, { tag: "label" });
  node.input = input;
  follow(() => { input.checked = read() === true; });
  return node;
}
const groupFlip = (icon, key, group, name, about) => flip(icon, key, () => get()[group][name], (on) => keep(settings.change(group, { [name]: on })), about);
/** Chips to choose one of `choices`: [value, text]. */
function chips(icon, key, choices, read, write, about = "") {
  const group = choiceChips(t(key), choices.map(([value, text]) => [String(value), text]), String(read()), (value) => {
    void write(choices.find(([one]) => String(one) === value)[0]);
  });
  follow(() => { for (const chip of group.children) if (chip.matches("button")) chip.setAttribute("aria-pressed", String(chip.value === String(read()))); });
  return row(icon, key, group, about, { below: true });
}
/** A button with the choice made, which opens a wrapper with all of them. */
function chooser(icon, key, choices, read, write, about = "") {
  const words = own("");
  const open = el("button", "mx-btn svp-stg-choose", [words, ui.icon("chevron-down")]);
  open.type = "button";
  open.setAttribute("aria-haspopup", "dialog");
  open.setAttribute("aria-expanded", "false");
  follow(() => {
    const found = choices().find(([value]) => value === read());
    words.textContent = found?.[1] || "";
    open.setAttribute("aria-label", `${t(key)}: ${words.textContent}`);
  });
  open.addEventListener("click", (event) => toggle(event, open, (focus) => {
    const all = choices();
    const close = iconButton("", "x", t("close"));
    const list = el("ul", "svp-stg-options");
    const none = el("p", "svp-stg-note", t("svpStgNothing"));
    const find = all.length > 12 ? field("input", t("search")) : null;
    find?.box.classList.add("svp-ch-find");
    find?.box.querySelector(".mx-field-box").prepend(ui.icon("search"));
    const draw = () => {
      const words = plain(find?.input.value.trim());
      const some = all.filter(([value, text]) => !words || plain(`${text} ${value}`).includes(words));
      list.replaceChildren(...some.map(([value, text]) => {
        const option = el("button", "svp-stg-option", [own(text), ui.icon("check")]);
        option.type = "button";
        option.value = value;
        option.setAttribute("aria-pressed", String(value === read()));
        option.addEventListener("click", async () => { await keep(write(value)); mark(); });
        return el("li", "", option);
      }));
      none.hidden = some.length > 0;
      ui.enhance(list);
    };
    const mark = () => { for (const option of list.querySelectorAll("button")) option.setAttribute("aria-pressed", String(option.value === read())); };
    find?.input.addEventListener("input", draw);
    const panel = el("div", "svp-popover svp-stg-picker", [el("div", "svp-filter-header", [el("h2", "svp-search-title", t(key)), close]), find?.box, none, list]);
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", t(key));
    draw();
    document.addEventListener("svp-settings-change", mark);
    const layer = openLayer({ anchor: () => open, panel, place: near, focus, onClose: () => document.removeEventListener("svp-settings-change", mark) });
    close.addEventListener("click", () => closeLayer(layer, true));
    list.querySelector("[aria-pressed=true]")?.scrollIntoView({ block: "center" });
    if (focus) (find?.input || list.querySelector("[aria-pressed=true]") || close).focus({ preventScroll: true });
  }));
  return row(icon, key, open, about);
}
/** A color, with the Munetios color picker. */
function color(icon, key, read, write) {
  const swatch = el("span", "svp-stg-swatch");
  const words = el("span");
  words.dir = "ltr";
  const open = el("button", "mx-btn svp-stg-choose", [swatch, words]);
  open.type = "button";
  open.setAttribute("aria-haspopup", "dialog");
  follow(() => {
    swatch.style.backgroundColor = read();
    words.textContent = read().toUpperCase();
    open.setAttribute("aria-label", `${t(key)}: ${words.textContent}`);
  });
  open.addEventListener("click", () => window.MunetiosUI.pickColor({
    anchor: open, value: read(), locale: ui.locale, allowReset: false, swatchNames: t("svpPickNames").split("|"),
    labels: { color: t(key), done: t("done"), hex: t("svpPickHex"), hue: t("svpPickHue"), area: t("svpPickArea"), eyedropper: t("svpPickScreen") },
    onPick: (picked) => { if (picked) void keep(write(picked.toUpperCase())); },
  }));
  return row(icon, key, open);
}
function time(icon, key, name) {
  const words = el("span");
  const open = el("button", "mx-btn svp-stg-choose", [words]);
  open.type = "button";
  open.setAttribute("aria-haspopup", "dialog");
  follow(() => {
    words.textContent = wellbeing.formatTime(get().wellbeing[name]);
    open.setAttribute("aria-label", `${t(key)}: ${words.textContent}`);
  });
  open.addEventListener("click", () => window.MunetiosUI.pickTime({
    anchor: open, value: get().wellbeing[name], locale: ui.locale,
    labels: { time: t(key), hour: t("svpWbHour"), minute: t("svpWbMinute"), now: t("svpWbNow"), done: t("svpWbDone") },
    onPick: (picked) => { if (picked && picked !== get().wellbeing[name]) void keep(settings.change("wellbeing", { [name]: picked })); },
  }));
  return row(icon, key, open);
}
/** What only an account has. Signed out it says to sign in, and it says so when the account can't be reached. */
function accountCard(guest, make) {
  if (settings.signedIn()) return make();
  if (!settings.remembered()) return signInCard(guest);
  return card("", later(() => settings.sure(), () => [])); // the section is drawn again when the account answers
}
/** Something that has to load first. `load(signal)` gets it and `draw(data, again)` returns what shows. */
function later(load, draw) {
  const box = el("div", "svp-stg-later");
  const { life } = view;
  async function start() {
    box.setAttribute("aria-busy", "true");
    box.replaceChildren(...Array.from({ length: 2 }, () => bone("svp-stg-bone")));
    try {
      const data = await load(AbortSignal.any([life.signal, AbortSignal.timeout(20000)]));
      if (life.signal.aborted) return;
      show(data);
    } catch (error) {
      if (life.signal.aborted) return;
      console.error("SuperVidPlayer could not load the settings", error);
      box.replaceChildren(el("p", "svp-stg-note", whatFailed("svpErrLoad", error, { name: t(SECTIONS[view.name].name) })), buttons(button("refresh-cw", "svpRetry", () => void start())));
    }
    box.removeAttribute("aria-busy");
    ui.enhance(box);
  }
  function show(data) {
    box.replaceChildren(...draw(data, (next = data) => show(next), start).filter(Boolean));
    ui.enhance(box);
  }
  void start();
  return box;
}
function signInCard(key) {
  return card("", el("div", "svp-stg-guest", [ui.icon("log-in"), el("p", "", t(key)), external("log-in", "signIn", pages.signin({ continue: location.pathname + location.search }))]));
}

/* ------------------------------------------------------------- appearance */
const THEMES = [["system", "system", "monitor"], ["light", "light", "sun"], ["dark", "dark", "moon"], ["custom", "svpSettingsCustom", "palette"]];
function themes() {
  const group = el("div", "svp-stg-themes", THEMES.map(([value, key, icon]) => {
    const look = el("span", `svp-stg-look is-${value}`, [el("span"), el("span"), el("span"), el("span")]);
    look.setAttribute("aria-hidden", "true");
    const choice = el("button", "svp-stg-theme", [look, el("span", "svp-stg-theme-name", [ui.icon(icon), el("span", "", t(key))])]);
    choice.type = "button";
    choice.value = value;
    choice.addEventListener("click", () => void keep(settings.save("theme", value)));
    return choice;
  }));
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", t("svpSettingsTheme"));
  group.dataset.setting = "svpSettingsTheme";
  follow(() => {
    const { theme, appearance } = get();
    for (const choice of group.children) choice.setAttribute("aria-pressed", String(choice.value === theme));
    group.style.setProperty("--custom-bg", appearance.background);
    group.style.setProperty("--custom-text", appearance.textColor);
  });
  return group;
}
const ACCENTS = ["", "#8B3DFF", "#3D6BFF", "#0AA5C9", "#12A66A", "#E0A100", "#F2701D", "#E5384F", "#E0408F"];
function accents() {
  const names = t("svpPickNames").split("|");
  const group = el("div", "svp-stg-accents", ACCENTS.map((value) => {
    const dot = el("button", `svp-stg-accent${value ? "" : " is-usual"}`, ui.icon("check"));
    dot.type = "button";
    dot.value = value;
    if (value) dot.style.backgroundColor = value;
    dot.setAttribute("aria-label", value || t("svpAccentReset"));
    dot.title = value || t("svpAccentReset");
    dot.addEventListener("click", () => void keep(settings.change("appearance", { accent: value })));
    return dot;
  }));
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", t("svpAccentColor"));
  const other = el("button", "svp-stg-accent is-other", ui.icon("pipette"));
  other.type = "button";
  other.title = t("svpStgOtherColor");
  other.setAttribute("aria-label", other.title);
  other.setAttribute("aria-haspopup", "dialog");
  other.addEventListener("click", () => window.MunetiosUI.pickColor({
    anchor: other, value: get().appearance.accent || "#A724C9", locale: ui.locale, allowReset: false, swatchNames: names,
    labels: { color: t("svpAccentColor"), done: t("done"), hex: t("svpPickHex"), hue: t("svpPickHue"), area: t("svpPickArea"), eyedropper: t("svpPickScreen") },
    onPick: (picked) => { if (picked) void keep(settings.change("appearance", { accent: picked.toUpperCase() })); },
  }));
  group.append(other);
  follow(() => {
    const now = get().appearance.accent.toUpperCase();
    for (const dot of group.children) dot.setAttribute("aria-pressed", String(dot === other ? !ACCENTS.includes(now) : dot.value === now));
    other.style.backgroundColor = ACCENTS.includes(now) ? "" : now;
  });
  return row("paintbrush", "svpAccentColor", group, "svpStgAccentAbout", { below: true });
}
const SIDE = {
  home: ["home", "house"], shorts: ["shorts", "zap"], trending: ["svpExplore", "compass"], followers: ["followers", "users"],
  channel: ["yourChannel", "square-user"], history: ["history", "history"], playlists: ["playlists", "list-video"], "watch-later": ["watchLater", "clock"],
  downloads: ["downloads", "download"], clips: ["clips", "scissors"], liked: ["likedDisliked", "thumbs-up"],
  music: ["music", "music"], gaming: ["gaming", "gamepad-2"], live: ["live", "radio"], podcasts: ["podcasts", "podcast"], learning: ["learning", "graduation-cap"], news: ["news", "newspaper"],
  "report-history": ["reportHistory", "flag"],
};
function sidebarEditor() {
  const box = el("div", "svp-stg-order");
  box.dataset.setting = "svpCustomizeSidebar";
  function draw(focus) {
    box.replaceChildren(...window.SVPAppearance.sidebarGroups().map((ids) => el("ul", "", ids.map((id, at) => {
      const [key, icon] = SIDE[id];
      const input = el("input");
      input.type = "checkbox";
      input.setAttribute("role", "switch");
      input.checked = !get().appearance.hiddenSidebar.includes(id);
      input.addEventListener("change", async () => {
        const hidden = get().appearance.hiddenSidebar.filter((one) => one !== id);
        await keep(settings.change("appearance", { hiddenSidebar: input.checked ? hidden : [...hidden, id] }));
      });
      const move = (by, way, name) => {
        const button = iconButton("", way, t(name, { name: t(key) }));
        button.dataset.move = `${id}${by}`;
        button.disabled = !ids[at + by];
        button.addEventListener("click", () => {
          const next = [...ids];
          [next[at], next[at + by]] = [next[at + by], id];
          const order = window.SVPAppearance.sidebarGroups().flatMap((group) => (group.includes(id) ? next : group));
          void keep(settings.change("appearance", { sidebarOrder: order }));
          draw(`${id}${by}`);
          parts.status.textContent = t("svpPlsPlace", { n: at + by + 1, total: ids.length });
        });
        return button;
      };
      return el("li", "", [
        el("label", "", [el("span", "svp-stg-lead", ui.icon(icon)), el("span", "svp-stg-name", t(key)), el("span", "mx-switch", [input, el("span", "mx-switch-track", el("span", "mx-switch-thumb", ui.icon("check")))])]),
        ids.length > 1 ? el("span", "svp-stg-moves", [move(-1, "arrow-up", "svpMoveUp"), move(1, "arrow-down", "svpMoveDown")]) : null,
      ]);
    }))));
    ui.enhance(box);
    if (!focus) return;
    const button = box.querySelector(`[data-move="${focus}"]`);
    (button.disabled ? button.parentElement.querySelector("button:not(:disabled)") : button).focus({ preventScroll: true });
  }
  let sign = "";
  follow(() => {
    const { sidebarOrder, hiddenSidebar } = get().appearance;
    const next = JSON.stringify([sidebarOrder, hiddenSidebar]);
    if (next === sign) return;
    const held = box.contains(document.activeElement) && sign;
    sign = next;
    if (!held) draw();
  });
  const back = button("undo-2", "svpStgSidebarReset", () => { void keep(settings.change("appearance", { sidebarOrder: [], hiddenSidebar: [] })); draw(); });
  follow(() => { const { sidebarOrder, hiddenSidebar } = get().appearance; back.disabled = !sidebarOrder.length && !hiddenSidebar.length; });
  return [box, buttons(back)];
}

/* ------------------------------------------------------------- captions */
let dresser = null; // a player that's never seen: the caption style pages are its settings
function captionPreview() {
  const stage = el("div", "svp-stg-stage");
  stage.inert = true;
  stage.setAttribute("aria-hidden", "true");
  document.body.append(stage);
  dresser = new Player(stage, { unseen: true });
  const player = dresser;
  const demo = player.buildDemo();
  demo.box.classList.add("svp-stg-demo");
  view.life.signal.addEventListener("abort", () => { demo.stop(); void player.saveCaptionStyle(); player.closePanels(); player.destroy(); stage.remove(); if (dresser === player) dresser = null; });
  const sized = new ResizeObserver(() => demo.paint());
  sized.observe(demo.box);
  view.life.signal.addEventListener("abort", () => sized.disconnect());
  follow(() => demo.paint());
  const change = player.setCaptionStyle.bind(player);
  player.setCaptionStyle = (...values) => { change(...values); demo.paint(); }; // while a slider moves, too
  return demo.box;
}

/* ------------------------------------------------------------- channels */
async function loadChannels(signal) {
  const [channels, saved] = await Promise.all([ownChannels({ signal }), request("/settings", { signal }).catch(() => null)]);
  return { channels, active: channels.find((one) => one.id === saved?.settings?.activeChannelId) || channels[0] || null };
}
function drawChannels(data, again, reload) {
  const { channels, active } = data;
  const rows = channels.map((channel) => {
    const pick = el("button", "svp-stg-channel", [
      avatar(channel.name, channel.profilePictureUrl || channel.avatar, "mx-avatar-md"),
      el("span", "svp-stg-words", [el("span", "svp-stg-name", own(channel.name)), el("span", "svp-stg-about", own(`@${channel.username || channel.handle || ""}`))]),
      ui.icon("check"),
    ]);
    pick.type = "button";
    pick.setAttribute("aria-pressed", String(channel === active));
    pick.addEventListener("click", async () => {
      if (channel === active) return;
      if (!await keep(request("/settings", { method: "PATCH", body: { settings: { activeChannelId: channel.id } } }))) return;
      useChannel(channel);
      ui.toast(t("svpYcSwitched", { name: channel.name }), { icon: "square-user" });
      again({ channels, active: channel });
    });
    const edit = iconButton("", "pencil", `${t("svpChCustomize")}: ${channel.name}`);
    edit.addEventListener("click", () => openChannelEditor(channel, { returnTo: edit, done: (next) => { Object.assign(channel, next); again(); } }));
    const gone = iconButton("", "trash-2", `${t("svpDeleteChannel")}: ${channel.name}`);
    gone.addEventListener("click", () => deleteChannel(channel, gone, reload));
    const manage = !channel.rights && channel.role !== "editor" && channel.role !== "moderator";
    return el("li", "", [pick, manage ? edit : null, manage ? gone : null]);
  });
  return [
    channels.length ? el("ul", "svp-stg-list", rows) : say("svpNoChannels"),
    buttons(button("user-round-plus", channels.length ? "svpYcAnother" : "svpChCreate", (node) => openChannelEditor(null, { returnTo: node, done: () => void reload() }), "mx-btn mx-btn-filled"), linkTo("square-user", "yourChannel", pages.yours())),
  ];
}
function linkTo(icon, key, address) {
  const node = external(icon, key, address);
  node.addEventListener("click", (event) => {
    if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    pages.go(address);
    scrollTo({ top: 0, behavior: "instant" });
  });
  return node;
}
/** A dialog for something that can't be undone: the button waits until `ready()` is true. */
function danger({ id, icon, title, body, fields, ready, action, act, returnTo }) {
  const error = el("p", "svp-dialog-error");
  error.setAttribute("role", "alert");
  const yes = textButton("mx-btn mx-btn-filled svp-stg-danger", icon, t(action));
  yes.disabled = true;
  const form = el("form", "svp-stg-form", [...body, ...fields.map(({ box }) => box), error]);
  form.id = `${id}Form`;
  yes.type = "submit";
  yes.setAttribute("form", form.id);
  form.addEventListener("input", () => { yes.disabled = !ready(); });
  const modal = openDialog(id, icon, t(title), [form], [yes], returnTo);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (yes.disabled || !ready()) return;
    yes.disabled = true;
    error.textContent = "";
    try { await act(); window.MunetiosUI.closeModal(modal); } catch (problem) {
      console.error("SuperVidPlayer could not delete it", problem);
      error.textContent = t(problem.key || "svpDeleteChannelFailed");
      yes.disabled = !ready();
    }
  });
}
function deleteChannel(channel, returnTo, reload) {
  const name = field("input", t("svpTypeChannelName"));
  name.input.autocomplete = "off";
  danger({
    id: "svpDeleteChannelModal", icon: "trash-2", title: "svpDeleteChannel", action: "svpDeleteChannel", returnTo, fields: [name],
    body: [el("p", "svp-search-explain", t("svpDeleteChannelDetails")), el("p", "svp-stg-typed", own(channel.name))],
    ready: () => name.input.value === channel.name,
    async act() {
      await request(`/channel?${new URLSearchParams({ id: channel.id })}`, { method: "DELETE", body: { confirmation: name.input.value } });
      ui.toast(t("svpDeleteChannelSuccess"), { icon: "trash-2" });
      const next = await loadChannels(AbortSignal.timeout(20000)).catch(() => null);
      if (next) useChannel(next.active);
      void reload();
    },
  });
}

/* ------------------------------------------------------------- the account */
// The password never leaves this device: this makes the same proof of it that the Munetios sign-in page sends
async function proofOf(password, email) {
  const text = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", text.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: text.encode(`munetios-auth-v1:${email.trim().toLowerCase()}`), iterations: 310000 }, key, 256);
  return [...new Uint8Array(bits)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function eraseAccount(password) {
  const send = async (url, method, body) => {
    const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (response.ok) return;
    const { error } = await response.json().catch(() => ({}));
    throw Object.assign(new Error(`${url} returned ${response.status}`), { key: error === "invalidCredentials" ? "svpDeleteWrong" : "svpDeleteFailed" });
  };
  let account;
  try { ({ account } = await (await fetch("/api/auth/session", { cache: "no-store" })).json()); } catch (error) { throw Object.assign(error, { key: "svpDeleteFailed" }); }
  if (!account?.email) throw Object.assign(new Error("There's no account"), { key: "svpDeleteFailed" });
  const body = { password: await proofOf(password, account.email), confirmation: "DELETE" };
  // What's in SuperVidPlayer goes first, since that needs the account. Trying again after a failure is safe.
  await send("/api/supervidplayer/account", "DELETE", body);
  await send("/api/auth/delete", "POST", body);
  for (const key of ["svp-account-identity", "munetios-account-cache"]) try { localStorage.removeItem(key); } catch { /* storage is blocked */ }
}
function deleteAccount(returnTo) {
  const password = field("input", t("svpDeletePassword"));
  Object.assign(password.input, { type: "password", autocomplete: "current-password" });
  const typed = field("input", t("svpDeleteType"));
  Object.assign(typed.input, { autocomplete: "off", autocapitalize: "characters", spellcheck: false });
  danger({
    id: "svpDeleteAccountModal", icon: "trash-2", title: "svpDeleteAccount", action: "svpDeleteAccount", returnTo, fields: [password, typed],
    body: [el("p", "svp-search-explain", t("svpDeleteBody"))],
    ready: () => Boolean(password.input.value) && typed.input.value.trim().toUpperCase() === "DELETE",
    async act() {
      await eraseAccount(password.input.value);
      ui.toast(t("svpDeleteDone"), { icon: "check" });
      setTimeout(() => location.replace(pages.base), 1200);
    },
  });
}

/* ------------------------------------------------------------- history */
let watching = null;
function historyCard() {
  const watch = flip("history", "svpHisSaveWatch", () => watching, async (on) => { await setWatching(on); watching = await knowWatching(); }, "svpHisSaveWatchNote");
  const searches = flip("search", "svpHisSaveSearch", () => searchHistory.enabled(), setSearching);
  watch.input.disabled = searches.input.disabled = true;
  const { life } = view;
  void Promise.all([knowWatching(), searchHistory.load()]).then(([known]) => {
    if (life.signal.aborted) return;
    watching = known;
    watch.input.disabled = known === null;
    searches.input.disabled = Boolean(searchHistory.failed());
    view.sync();
  });
  document.addEventListener("svp-history-state", async () => { watching = await knowWatching(); view?.sync(); }, { signal: life.signal });
  const clear = (icon, key, title, body, done, act) => {
    const node = button(icon, key, () => confirm({
      id: "svpClearModal", icon: "trash-2", title: t(title), body: t(body), action: t("svpHistClear"), returnTo: node, fail: key === "svpHistClearSearch" ? "svpSearchHistoryFailed" : "svpHistSaveFailed",
      async act() { await act(); ui.toast(t(done), { icon: "trash-2" }); },
    }));
    node.dataset.setting = key;
    return node;
  };
  return card("history", watch, searches, buttons(
    clear("trash-2", "svpHistClearWatch", "svpHistClearWatchTitle", "svpHistClearWatchBody", "svpHistCleared", async () => {
      await settings.sure();
      if (settings.signedIn()) await request("/history", { method: "DELETE" });
      else removeGuestWatch();
      document.dispatchEvent(new Event("svp-history-change"));
    }),
    clear("trash-2", "svpHistClearSearch", "svpHistClearSearchTitle", "svpHistClearSearchBody", "svpHistSearchCleared", () => searchHistory.clear()),
  ));
}

/* ------------------------------------------------------------- safety */
const guestSafety = () => {
  const strict = get().safeVideo === "strict";
  const managed = settings.managed().safeComments;
  return { preference: settings.guestSafeComments(), effective: strict || managed || settings.guestSafeComments(), locked: strict || managed, reasons: strict ? ["safevideo_strict"] : managed ? ["managed_account"] : [] };
};
function safetyCard() {
  const LEVELS = ["strict", "moderate", "off"];
  const video = chips("shield-check", "svpSafeVideo", LEVELS.map((level) => [level, t({ strict: "svpSafeStrict", moderate: "svpSafeModerate", off: "svpSafeOff" }[level])]), () => get().safeVideo, async (level) => {
    if (await keep(settings.save("safeVideo", level))) void ask();
  });
  const help = el("p", "svp-stg-note");
  follow(() => {
    help.textContent = t(`safeVideoHelp_${get().safeVideo}`);
    for (const chip of video.querySelectorAll("button")) chip.disabled = !settings.allows(chip.value);
  });
  const managed = when(() => !settings.allows("off"), say("svpManagedSetting"));
  let safe = null;
  const about = el("span");
  const comments = flip("message-square-lock", "safeComments", () => safe?.effective, async (on) => {
    const saving = settings.signedIn() ? request("/account/safety", { method: "PATCH", body: { safeComments: on } }).then((data) => { safe = data.safeComments; })
      : (async () => { settings.setGuestSafeComments(on); safe = guestSafety(); })();
    await keep(saving);
  }, about);
  follow(() => {
    if (!settings.remembered()) safe = guestSafety();
    comments.input.disabled = !safe || safe.locked;
    about.textContent = t(!safe?.locked ? "safeCommentsHelp" : safe.reasons.includes("safevideo_strict") ? "safeCommentsRequired" : "safeCommentsManaged");
  });
  const { life } = view;
  async function ask() {
    if (!settings.signedIn()) return view?.sync();
    try { safe = (await request("/account/safety", { signal: AbortSignal.any([life.signal, AbortSignal.timeout(15000)]) })).safeComments; } catch (error) {
      if (life.signal.aborted) return;
      console.error("SuperVidPlayer could not load Safe Comments", error);
      ui.toast(whatFailed("svpErrLoad", error, { name: t("safeComments") }), { type: "error" });
    }
    if (!life.signal.aborted) view.sync();
  }
  void ask();
  return card("", video, help, managed, comments);
}
function person(name, action, about = "") {
  return el("li", "", [avatar(name, "", "mx-avatar-md"), el("span", "svp-stg-words", [el("span", "svp-stg-name", own(name)), about ? el("span", "svp-stg-about", own(about)) : null]), action]);
}
function drawBlocked({ items, guest }, again) {
  if (!items.length) return [say("svpBlockNone")];
  return [el("ul", "svp-stg-list", items.map((account) => {
    const name = account.name || account.id;
    const undo = button("user-check", "svpUnblock", async () => {
      undo.disabled = true;
      if (!await keep(changeBlock(guest, account, "unblock"), "svpUnblockRequestFailed")) { undo.disabled = false; return; }
      ui.toast(t("svpBlockUndone", { name }), { icon: "user-check" });
      again({ guest, items: items.filter((item) => item !== account) });
      parts.title.focus({ preventScroll: true });
    });
    undo.setAttribute("aria-label", `${t("svpUnblock")}: ${name}`);
    return person(name, undo);
  }))];
}

/* ------------------------------------------------------------- recommendations */
async function loadFeedback(signal) {
  if (settings.signedIn()) return request("/recommendations/feedback", { signal });
  const saved = guestHidden();
  const titles = await Promise.all(saved.videos.map((id) => request(`/watch?${new URLSearchParams({ video: id })}`, { signal }).then(({ video }) => ({ id, title: video.title, channelName: video.channelName }), () => ({ id }))));
  return { videos: titles, channels: saved.channels.map((id) => ({ id })) };
}
function drawFeedback(data, again) {
  const list = (kind, key, empty, unknown) => {
    const items = data[kind] || [];
    return [el("h4", "", t(key)), items.length ? el("ul", "svp-stg-list", items.map((item) => {
      const name = item.title || item.name || t(unknown);
      const undo = button("undo-2", "recommendationsRestore", async () => {
        undo.disabled = true;
        if (!await keep(recommend(kind === "videos" ? "restore-video" : "restore-channel", item.id))) { undo.disabled = false; return; }
        document.dispatchEvent(new Event("svp-preferences-change"));
        again({ ...data, [kind]: items.filter((one) => one !== item) });
        parts.title.focus({ preventScroll: true });
      });
      undo.setAttribute("aria-label", `${t("recommendationsRestore")}: ${name}`);
      return person(name, undo, item.channelName);
    })) : say(empty)];
  };
  const clear = button("trash-2", "recommendationsClear", () => confirm({
    id: "svpClearModal", icon: "trash-2", title: t("recommendationsClearTitle"), body: t("recommendationsClearBody"), action: t("recommendationsClear"), returnTo: clear, fail: "svpErrRecommend",
    async act() { await forgetHidden(); document.dispatchEvent(new Event("svp-preferences-change")); again({ videos: [], channels: [] }); },
  }));
  return [
    ...list("videos", "recommendationsVideos", "recommendationsNoVideos", "recommendationsUnknownVideo"),
    ...list("channels", "recommendationsChannels", "recommendationsNoChannels", "recommendationsUnknownChannel"),
    data.videos?.length || data.channels?.length ? buttons(clear) : null,
  ];
}

/* ------------------------------------------------------------- wellbeing */
function watchTime() {
  const box = el("div", "svp-stg-time");
  const draw = () => {
    if (box.contains(document.activeElement)) return;
    const days = wellbeing.watchTime(7);
    const limit = get().wellbeing.dailyLimit * 60;
    const most = Math.max(3600, limit, ...days.map((day) => day.seconds));
    const stat = (key, seconds) => el("div", "", [el("span", "svp-stg-about", t(key)), el("span", "svp-stg-big", wellbeing.formatDuration(seconds))]);
    const [short, long] = [new Intl.DateTimeFormat(ui.locale, { weekday: "short" }), new Intl.DateTimeFormat(ui.locale, { weekday: "long", month: "long", day: "numeric" })];
    const bars = el("ol", "svp-stg-bars", days.map((day) => {
      const fill = el("span", "svp-stg-bar");
      fill.style.height = `${day.seconds / most * 100}%`;
      const item = el("li", day.date === wellbeing.dayKey() ? "is-today" : "", [el("span", "svp-stg-track", fill), el("span", "", short.format(day.day))]);
      item.lastChild.setAttribute("aria-hidden", "true");
      const words = `${long.format(day.day)}: ${wellbeing.formatDuration(day.seconds)}`;
      item.setAttribute("aria-label", words);
      item.dataset.tooltip = words;
      item.tabIndex = 0;
      return item;
    }));
    bars.setAttribute("aria-label", t("svpWbChartLabel"));
    if (limit) { const line = el("li", "svp-stg-limit"); line.setAttribute("aria-hidden", "true"); line.style.setProperty("--at", limit / most); bars.append(line); }
    box.replaceChildren(el("div", "svp-stg-stats", [stat("svpWbToday", days.at(-1).seconds), stat("svpWbThisWeek", days.reduce((sum, day) => sum + day.seconds, 0))]), bars);
  };
  addEventListener("svp-wellbeing-change", draw, { signal: view.life.signal });
  follow(draw);
  return box;
}
function sleepTimer() {
  const status = el("p", "svp-stg-timer");
  status.setAttribute("role", "timer");
  const start = button("moon", "svpWbStartTimerFor", () => wellbeing.startSleepTimer(get().wellbeing.sleepTimer || 30), "mx-btn mx-btn-filled");
  const stop = button("x", "svpWbCancelTimer", () => wellbeing.cancelSleepTimer());
  const draw = () => {
    const now = wellbeing.sleepStatus();
    status.textContent = !now ? t("svpWbTimerOff") : now.endOfVideo || now.remaining === null ? t("svpWbUntilEndOfVideo") : t("svpWbTimerRemaining", { time: wellbeing.formatClock(now.remaining) });
    stop.hidden = !now;
    start.querySelector(":scope > span:not([class])").textContent = t("svpWbStartTimerFor", { name: wellbeing.formatDuration((get().wellbeing.sleepTimer || 30) * 60) });
  };
  follow(draw);
  addEventListener("svp-wellbeing-change", draw, { signal: view.life.signal });
  const tick = setInterval(draw, 1000);
  view.life.signal.addEventListener("abort", () => clearInterval(tick));
  return [status, buttons(start, button("square-play", "svpWbStopAfterVideo", () => wellbeing.sleepAfterVideo()), stop)];
}
const everyFew = (icon, key, name, values, about) => chips(icon, key, values.map((value) => [value, minutes(value)]), () => get().wellbeing[name], (value) => keep(settings.change("wellbeing", { [name]: value })), about);
const FEW = [0, 15, 30, 45, 60, 90];
const times = (test, from, until) => when(test, el("div", "svp-stg-inside", [time("sunset", "svpWbFrom", from), time("sunrise", "svpWbUntil", until)]));
const quietHours = () => card("svpWbQuietHours", groupFlip("bell-off", "svpWbQuietHoursSwitch", "wellbeing", "quietHours", "svpWbQuietHelp"), times(() => get().wellbeing.quietHours, "quietStart", "quietEnd"));

/* ------------------------------------------------------------- microphone sounds */
function micSound(cue) {
  const name = { success: "done" }[cue] || cue;
  const about = el("span", "", t("svpMicDefault"));
  const input = el("input");
  input.type = "file";
  input.accept = "audio/*,video/*";
  input.hidden = true;
  const back = iconButton("", "undo-2", `${t("svpMicReset")}: ${t(`svpMicCue_${name}`)}`);
  back.hidden = true;
  const draw = async () => {
    const mine = await micSounds.info(cue);
    back.hidden = !mine;
    about.replaceChildren(mine ? own(`${mine.name} · ${size(mine.size)}`) : t("svpMicDefault"));
  };
  void draw();
  input.addEventListener("change", async () => {
    const [file] = input.files;
    input.value = "";
    if (!file) return;
    try { await micSounds.set(cue, file); ui.toast(t("svpMicSaved"), { icon: "check" }); } catch (error) {
      console.error("SuperVidPlayer could not use the sound", error);
      ui.toast(t(error.name === "EncodingError" ? "svpStgMicCantPlay" : "svpMicSaveFailed"), { type: "error" });
    }
    void draw();
  });
  back.addEventListener("click", async () => { await keep(micSounds.clear(cue), "svpMicSaveFailed"); await draw(); choose.focus({ preventScroll: true }); });
  const hear = iconButton("", "play", `${t("svpMicPreview")}: ${t(`svpMicCue_${name}`)}`);
  hear.addEventListener("click", () => void micSounds.preview(cue));
  const choose = iconButton("", "folder-open", t(`svpMicChooseFor_${name}`));
  choose.addEventListener("click", () => input.click());
  const node = row("audio-lines", `svpMicCue_${name}`, el("span", "svp-stg-moves", [input, hear, choose, back]), about);
  return node;
}

/* ------------------------------------------------------------- the sections */
// icon, name, and what a search finds there besides the name. `draw()` returns the cards.
const QUALITIES = ["auto", 2160, 1440, 1080, 720, 480, 360, 240];
const player = (changes) => { savePlayerOptions(changes); view?.sync(); };
const SECTIONS = {
  general: { icon: "settings", name: "svpSettingsGeneral", find: ["language", "svpCountry", "svpHomePreviews", "svpReactionPercent"], draw: () => [
    card("svpStgRegion",
      chooser("languages", "language", window.SVPLanguages.list, window.SVPLanguages.chosen, setLanguage, "svpReloadNeeded"),
      chooser("globe", "svpCountry", () => [["auto", t("svpCountryAuto")], ...countryNames()], () => get().country, (value) => settings.save("country", value))),
    card("svpStgBrowsing",
      flip("gallery-vertical-end", "svpHomePreviews", () => get().videoPreviews, (on) => keep(settings.save("videoPreviews", on)), "svpStgPreviewsAbout"),
      flip("percent", "svpReactionPercent", () => get().reactionPercent, (on) => keep(settings.save("reactionPercent", on)))),
  ] },
  appearance: { icon: "palette", name: "svpSettingsAppearance", find: ["svpSettingsTheme", "svpAccentColor", "svpReduceTransparency", "svpReduceMotion", "svpSidebarPosition", "svpCustomizeSidebar"], draw: () => [
    card("svpSettingsTheme", themes(), when(() => get().theme === "custom", el("div", "svp-stg-inside", [
      color("paint-bucket", "svpBackgroundColor", () => get().appearance.background, (background) => settings.change("appearance", { background })),
      color("type", "svpTextColor", () => get().appearance.textColor, (textColor) => settings.change("appearance", { textColor })),
    ])), accents()),
    card("svpStgComfort", groupFlip("blend", "svpReduceTransparency", "appearance", "reduceTransparency"), groupFlip("wind", "svpReduceMotion", "appearance", "reduceMotion")),
    card("svpCustomizeSidebar",
      chips("panel-left", "svpSidebarPosition", [["start", t("svpSidebarStart")], ["end", t("svpSidebarEnd")]], () => get().appearance.sidebarPosition, (sidebarPosition) => keep(settings.change("appearance", { sidebarPosition }))),
      ...sidebarEditor()),
  ] },
  playback: { icon: "circle-play", name: "svpPlPlayback", find: ["playerAutoplay", "playerLoop", "playerQuality", "svpPlSkip", "svpPxAmbient"], draw: () => [
    card("",
      flip("list-video", "playerAutoplay", () => playerOptions.autoplay, (autoplay) => player({ autoplay })),
      flip("repeat", "playerLoop", () => playerOptions.loop, (loop) => player({ loop })),
      flip("sparkles", "svpPxAmbient", () => playerOptions.glow, (glow) => player({ glow }))),
    card("",
      chips("sliders-horizontal", "playerQuality", QUALITIES.map((value) => [value, value === "auto" ? t("svpStgAuto") : `${value}p`]), () => playerOptions.quality, (quality) => player({ quality }), "svpStgQualityAbout"),
      chips("fast-forward", "svpPlSkip", [5, 10, 15, 30, 60].map((value) => [value, new Intl.NumberFormat(ui.locale, { style: "unit", unit: "second", unitDisplay: "short" }).format(value)]), () => playerOptions.skip, (skip) => player({ skip }))),
  ] },
  captions: { icon: "captions", name: "settingsCaptions", find: ["svpAlwaysCaptions", "playerCaptionStyle", "captionReset"], draw: () => {
    const preview = captionPreview();
    const style = button("palette", "playerCaptionStyle", () => {}, "mx-btn mx-btn-filled");
    style.setAttribute("aria-haspopup", "dialog");
    style.addEventListener("click", (event) => dresser.openSettings(event, style, "cap-style"));
    const back = button("undo-2", "captionReset", () => void keep(settings.save("captions", settings.captionStyle({}))));
    follow(() => { back.disabled = JSON.stringify(settings.captionStyle(get().captions)) === JSON.stringify(settings.captionStyle({})); });
    return [
      card("", flip("captions", "svpAlwaysCaptions", wantsCaptions, (captions) => player({ captions }))),
      card("playerCaptionStyle", preview, say("svpStgCaptionsAbout"), buttons(style, back)),
    ];
  } },
  notifications: { icon: "bell", name: "notifications", find: ["svpNotifyMentions", "svpNotifyUploads", "svpNotifyComments", "svpNotifyReplies", "svpNotifyPosts", "svpWbQuietHoursSwitch"], draw: () => [
    accountCard("svpStgNotifySignIn", () => card("svpStgNotifyAbout", ...[["at-sign", "mentions", "svpNotifyMentions"], ["video", "uploads", "svpNotifyUploads"], ["message-circle", "comments", "svpNotifyComments"], ["reply", "replies", "svpNotifyReplies"], ["message-square", "posts", "svpNotifyPosts"]]
      .map(([icon, name, key]) => groupFlip(icon, key, "notifications", name)))),
    quietHours(),
  ] },
  channels: { icon: "square-user", name: "svpSettingsChannels", find: ["svpChCreate", "svpChCustomize", "svpDeleteChannel"], draw: () => [
    accountCard("svpStgChannelsSignIn", () => card("", later(loadChannels, drawChannels))),
  ] },
  privacy: { icon: "lock", name: "svpSettingsPrivacy", find: ["svpHisSaveWatch", "svpHisSaveSearch", "svpHistClearWatch", "svpHistClearSearch", "svpAllowMentions", "svpPrivateFollowers", "svpHideTrending", "svpPolicyTitle", "svpDeleteAccount"], draw: () => {
    const policies = card("svpPolicyTitle", buttons(external("shield-check", "svpPolicyPrivacy", `${POLICIES}privacy`, true), external("file-text", "svpPolicyTerms", `${POLICIES}terms`, true), external("mail", "svpPolicyContact", `${POLICIES}contact`, true)));
    policies.dataset.setting = "svpPolicyTitle";
    const erase = settings.signedIn() ? card("svpDeleteAccount", say("svpStgDeleteAbout"), buttons(button("trash-2", "svpDeleteAccount", deleteAccount, "mx-btn svp-stg-danger"))) : null;
    if (erase) erase.dataset.setting = "svpDeleteAccount";
    return [
      historyCard(),
      settings.signedIn() ? card("svpSettingsPrivacy", groupFlip("at-sign", "svpAllowMentions", "privacy", "allowMentions"), groupFlip("users", "svpPrivateFollowers", "privacy", "privateFollowers"), groupFlip("trending-up", "svpHideTrending", "privacy", "hideTrending")) : null,
      policies, erase,
    ];
  } },
  safety: { icon: "shield-check", name: "settingsSafety", find: ["svpSafeVideo", "safeComments", "svpBlockManage"], draw: () => {
    const blocked = card("svpBlockManage", later(async (signal) => { await settings.sure(); return loadBlocked(signal); }, drawBlocked));
    blocked.dataset.setting = "svpBlockManage";
    return [safetyCard(), blocked];
  } },
  recommendations: { icon: "thumbs-up", name: "settingsRecommendations", find: ["recommendationsVideos", "recommendationsChannels"], draw: () => [card("", say("recommendationsHelp"), later(async (signal) => { await settings.sure(); return loadFeedback(signal); }, drawFeedback))] },
  wellbeing: { icon: "heart", name: "svpSettingsWellbeing", find: ["svpWbTrackWatchTime", "svpWbDailyLimit", "svpSleepTimer", "svpBreakReminders", "svpWbBedtime", "svpWbGrayscale", "svpWbReduceStimulation"], draw: () => {
    const clear = button("trash-2", "svpWbClearWatchTime", () => confirm({
      id: "svpClearModal", icon: "trash-2", title: t("svpWbClearTitle"), body: t("svpWbClearBody"), action: t("svpWbClearWatchTime"), returnTo: clear, fail: "svpErrWatchTime",
      async act() { wellbeing.clearWatchTime(); ui.toast(t("svpWbCleared"), { icon: "check" }); },
    }));
    const counting = () => get().wellbeing.trackWatchTime;
    return [
      card("svpWbWatchTime", when(counting, watchTime()), groupFlip("chart-column", "svpWbTrackWatchTime", "wellbeing", "trackWatchTime", "svpWbWatchPrivacy"),
        when(counting, everyFew("hourglass", "svpWbDailyLimit", "dailyLimit", [0, 15, 30, 45, 60, 90, 120, 180, 240, 300])), buttons(clear)),
      card("svpWbSleepTimer", ...sleepTimer(), everyFew("moon", "svpSleepTimer", "sleepTimer", FEW, "svpWbDefaultTimerHelp"), groupFlip("square-play", "svpWbWaitForEnd", "wellbeing", "sleepEndOfVideo")),
      card("svpWbReminders", everyFew("coffee", "svpBreakReminders", "breakReminder", FEW), groupFlip("bed", "svpWbBedtime", "wellbeing", "bedtime"), times(() => get().wellbeing.bedtime, "bedtimeStart", "bedtimeEnd")),
      quietHours(),
      card("svpWbCalm", groupFlip("contrast", "svpWbGrayscale", "wellbeing", "grayscale"), groupFlip("leaf", "svpWbReduceStimulation", "wellbeing", "reduceStimulation")),
    ];
  } },
  downloads: { icon: "download", name: "downloads", allowed: downloadsAllowed, find: ["downloadDefaultQuality", "downloadConcurrent", "downloadWifiOnly", "downloadAutoResume", "downloadRemoveWatched", "svpDlStorageWarn", "downloadCaptions"], draw: () => {
    const open = linkTo("download", "svpSetOpenDownloads", pages.downloads());
    return [...settingGroups(() => open).map((group) => { group.className += " svp-stg-card liquid-glass"; return group; }), buttons(open)];
  } },
  advanced: { icon: "sliders-horizontal", name: "svpSettingsAdvanced", find: ["svpDebugVideo", "svpSyncDuration", "svpClassic", "svpMicSounds"], draw: () => {
    const sounds = card("svpMicSounds", say("svpStgMicAbout"), ...micSounds.cues.map(micSound));
    sounds.dataset.setting = "svpMicSounds";
    // supervidplayer.net remembers it (developer-beta/video-worker.mjs), and Classic's Settings have the way back
    const classic = card("svpClassic", say("svpClassicAbout"), buttons(external("undo-2", "svpClassicBack", "/classic")));
    classic.dataset.setting = "svpClassic";
    return [card("", groupFlip("bug", "svpDebugVideo", "advanced", "debugVideo", "svpStgDebugAbout"), groupFlip("refresh-cw", "svpSyncDuration", "advanced", "syncDuration", "svpStgSyncAbout")), classic, sounds];
  } },
};
const names = () => Object.keys(SECTIONS).filter((name) => SECTIONS[name].allowed?.() !== false);

/* ------------------------------------------------------------- the page */
const isOpen = () => pages.page() === "settings";
const asked = () => { const name = new URLSearchParams(location.search).get("section"); return names().includes(name) ? name : ""; };
function leave() {
  view?.life.abort();
  view = null;
  parts.cards.replaceChildren();
}
function draw(name) {
  leave();
  const section = SECTIONS[name];
  view = { name, life: new AbortController(), syncs: [], sync() { for (const act of this.syncs) act(); } };
  parts.mark.replaceChildren(ui.icon(section.icon));
  parts.title.textContent = t(section.name);
  parts.about.textContent = t(`svpStgAbout_${name}`);
  parts.cards.replaceChildren(...section.draw().filter(Boolean));
  ui.enhance(parts.section);
}
// The account has these. The rest is in this browser, so it shows right away and never waits for a request.
const ACCOUNT = ["notifications", "channels", "privacy", "safety", "recommendations"];
function show(again = false) {
  if (!isOpen()) { leave(); return; }
  const chosen = asked();
  document.title = `${chosen ? `${t(SECTIONS[chosen].name)} - ` : ""}${t("settings")} - SuperVidPlayer`;
  parts.host.toggleAttribute("data-open", Boolean(chosen)); // on phones: a section instead of the list
  for (const link of parts.nav.children) {
    link.hidden = !names().includes(link.dataset.section);
    if (link.dataset.section === (chosen || "general")) link.setAttribute("aria-current", chosen ? "page" : "true");
    else link.removeAttribute("aria-current");
  }
  const name = chosen || "general";
  if (view?.name === name && !again) return;
  draw(name);
  if (name === "general") void loadCountries().then(() => { if (view?.name === "general") view.sync(); }); // the browser's own list until then
}
/** Goes to a section, and to one of its settings. */
async function open(name, setting) {
  pages.go(pages.settings({ section: name }));
  scrollTo({ top: 0, behavior: "instant" });
  if (ACCOUNT.includes(name)) await Promise.race([settings.ready, new Promise((done) => setTimeout(done, 1500))]);
  await new Promise((done) => setTimeout(done, 60));
  const node = setting && [...parts.cards.querySelectorAll("[data-setting]")].find((one) => one.dataset.setting === setting);
  if (!node) return parts.title.focus({ preventScroll: true });
  node.scrollIntoView({ block: "center", behavior: settings.calm() ? "instant" : "smooth" });
  node.classList.add("is-found");
  setTimeout(() => node.classList.remove("is-found"), 2400);
  (node.matches("button, input") ? node : node.querySelector("button:not(:disabled), input:not(:disabled), a") || parts.title).focus({ preventScroll: true });
}

function drawFound(query) {
  const words = plain(query.trim());
  parts.nav.hidden = Boolean(words);
  parts.found.hidden = !words;
  if (!words) return parts.found.replaceChildren();
  const found = names().flatMap((name) => {
    const { icon, name: title, find } = SECTIONS[name];
    return [[title, null], ...find.map((key) => [key, key])].filter(([key]) => plain(t(key)).includes(words)).map(([key, setting]) => {
      const go = el("button", "svp-stg-link", [el("span", "svp-stg-lead", ui.icon(icon)), el("span", "svp-stg-words", [el("span", "svp-stg-name", t(key)), setting ? el("span", "svp-stg-about", t(title)) : null])]);
      go.type = "button";
      go.addEventListener("click", () => void open(name, setting));
      return go;
    });
  });
  parts.found.replaceChildren(...(found.length ? found : [say("svpStgNothing")]));
  parts.status.textContent = found.length ? "" : t("svpStgNothing");
  ui.enhance(parts.found);
}

export default function setup(host) {
  parts = Object.fromEntries(Array.from(host.querySelectorAll("[data-part]"), (node) => [node.dataset.part, node]));
  parts.host = host.querySelector(".svp-stg");
  for (const [name, { icon, name: key }] of Object.entries(SECTIONS)) {
    const link = linkTo(icon, key, pages.settings({ section: name }));
    link.className = "svp-stg-link";
    link.firstChild.replaceWith(el("span", "svp-stg-lead", ui.icon(icon)));
    const arrow = ui.icon("chevron-right");
    arrow.classList.add("mx-icon-flip", "svp-stg-arrow");
    link.append(arrow);
    link.dataset.section = name;
    parts.nav.append(link);
  }
  const search = field("input", t("svpStgSearch"));
  search.box.classList.add("svp-ch-find");
  search.box.setAttribute("role", "search");
  search.input.autocomplete = "off";
  search.input.enterKeyHint = "search";
  search.box.querySelector(".mx-field-box").prepend(ui.icon("search"));
  search.input.addEventListener("input", () => drawFound(search.input.value));
  search.input.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); parts.found.querySelector("button")?.click(); } });
  parts.find.append(search.box);
  parts.back.addEventListener("click", () => { pages.go(pages.settings()); scrollTo({ top: 0, behavior: "instant" }); });
  ui.enhance(host);
  document.addEventListener("svp-route-change", () => void show());
  addEventListener("popstate", () => void show());
  const who = () => `${settings.remembered()} ${settings.accountId()}`;
  let account = who();
  document.addEventListener("svp-settings-change", () => {
    if (who() !== account) { // signed in or out, or it's known now
      account = who();
      watching = null;
      if (isOpen() && ACCOUNT.includes(view?.name)) return show(true);
    }
    view?.sync();
  });
  document.addEventListener("svp-blocked-change", () => { if (view?.name === "safety" && !parts.cards.contains(document.activeElement)) void show(true); });
  void show();
}
