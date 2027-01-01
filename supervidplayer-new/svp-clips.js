/*!
 * New SuperVidPlayer Clips (/clips): the clips someone made. bootstrap.js loads it with components/clips.html, and
 * svp-clip-editor.js reads, makes and changes them.
 *
 *   /clips                               all of them
 *   /clips?show=shorts                   just some: videos, shorts, active (in progress), or failed
 *   /clips?q=                            only what matches
 *   /clips?source=ID&start=63&end=95     opens a new clip of that video
 */
import { changeClip, clipsAllowed, deleteClips, exact, loadClips, momentOf, openClipEditor, remakeClip, VISIBILITIES } from "./svp-clip-editor.js";
import { link, note, shape } from "./svp-explore.js";
import { openDialog, whatFailed } from "./svp-search.js";
import { badge, bone, card, choiceChips, clock, closeMenus, confirm, count, el, field, goes, iconButton, menuButton, openDownload, openPlaylists, openShare, own, picture, rail, safeMedia, swapIcon, textButton, watchLink } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const pages = window.SVPPages;
const t = (key, vars) => ui.t(key, vars);
const number = (value) => new Intl.NumberFormat(ui.locale).format(value);
const some = (key, n) => t(`${key}${new Intl.PluralRules(ui.locale).select(n) === "one" ? "One" : "Other"}`, { n: number(n) });

const SHOWS = { all: ["layout-grid", "svpDlTabAll"], videos: ["clapperboard", "svpDlTabVideos"], shorts: ["zap", "svpDlTabShorts"], active: ["loader-circle", "svpDlTabActive"], failed: ["circle-alert", "svpDlTabFailed"] };
const ICONS = { public: "globe", unlisted: "link", followers_only: "users", private: "lock" };
const lengthOf = (clip) => Number(clip.durationSeconds) || clip.clip.end - clip.clip.start || 0;
const timeOf = (clip) => Date.parse(clip.createdAt || clip.publishedAt) || 0;
const viewsOf = (clip) => Number(clip.viewCount) || 0;
const SORTS = {
  newest: (a, b) => timeOf(b) - timeOf(a), oldest: (a, b) => timeOf(a) - timeOf(b), title: (a, b) => String(a.title).localeCompare(String(b.title), ui.locale),
  longest: (a, b) => lengthOf(b) - lengthOf(a), shortest: (a, b) => lengthOf(a) - lengthOf(b), views: (a, b) => viewsOf(b) - viewsOf(a),
};
const isFailed = (clip) => clip.status === "failed" || clip.processing?.state === "failed";
const isWorking = (clip) => !isFailed(clip) && !clip.guest && clip.status !== "ready";
const isReady = (clip) => !clip.guest && !isFailed(clip) && !isWorking(clip);
const inShow = (clip, show) => ({ all: true, videos: clip.kind !== "short", shorts: clip.kind === "short", active: isWorking(clip), failed: isFailed(clip) })[show];
const accessOf = (clip) => (Object.hasOwn(ICONS, clip.visibilityChoice) ? clip.visibilityChoice : Object.hasOwn(ICONS, clip.visibility) ? clip.visibility : "private");
/** A clip that isn't a video of its own plays in the original. */
const addressOfClip = (clip) => (isReady(clip) ? (clip.kind === "short" ? pages.shorts({ v: clip.id }) : watchLink(clip.id)) : momentOf(clip.clip));
const plain = (text) => String(text || "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase(ui.locale);

/* ------------------------------------------------------------- the address */
const isOpen = () => pages.page() === "clips";
function readAddress() {
  const params = new URLSearchParams(location.search);
  const show = params.get("show") || "";
  return { show: Object.hasOwn(SHOWS, show) ? show : "all", q: (params.get("q") || "").trim() };
}
const addressOf = ({ show = "all", q = "" }) => pages.clips({ ...(show !== "all" && { show }), ...(q && { q }) });

/* ------------------------------------------------------------- the page */
let parts;
let search;
let clips = null;
let sort = "newest";
let channel = "";
let picking = null; // the ids that are selected, or null
let loading = null;
let timer = 0;
let fit = () => {};
const cards = new Map(); // id -> { node, sign, update }

/** clip-made pictures of guests are kept with the clip */
const pictureOf = (clip) => (/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(clip.thumbnail || "") ? clip.thumbnail : safeMedia(clip.thumbnail));
function failedTo(what, error, key = "svpErrSave") {
  console.error(`SuperVidPlayer could not ${what}`, error);
  ui.toast(whatFailed(key, error), { type: "error" });
}
const percentOf = (clip) => Math.min(1, Math.max(0, Number(clip.processing?.progress) || 0));

/** A clip's card, also for Profile. */
export function clipCard(clip) {
  const { start, end, sourceId, sourceTitle } = clip.clip;
  const thumb = el("div", "svp-result-thumb", picture(pictureOf(clip), () => el("span", "svp-result-blank", ui.icon("scissors"))));
  const time = el("time", "svp-result-time", clock(lengthOf(clip)));
  time.dateTime = `PT${Math.round(lengthOf(clip))}S`;
  time.dir = "ltr";
  thumb.append(time);
  const percent = el("span", "svp-dnl-percent");
  const fill = el("span");
  const bar = el("div", "svp-dnl-bar", fill);
  bar.setAttribute("role", "progressbar");
  bar.setAttribute("aria-label", `${t("svpClipsProgress")}: ${clip.title}`);
  bar.setAttribute("aria-valuemin", "0");
  bar.setAttribute("aria-valuemax", "100");
  const working = isWorking(clip);
  const failed = isFailed(clip);
  if (working) thumb.append(percent);
  const source = goes(el("a", "svp-channel-link", own(sourceTitle || t("svpClipsUntitledSource"))), momentOf(clip.clip));
  source.title = t("svpClipsModeOriginal");
  const range = el("span", "", `${exact(start)} – ${exact(end)}`);
  range.dir = "ltr";
  const facts = [isReady(clip) && count(viewsOf(clip), "svpViewsOne", "viewsCount"), timeOf(clip) && new Intl.DateTimeFormat(ui.locale, { dateStyle: "medium" }).format(new Date(timeOf(clip)))].filter(Boolean);
  const again = failed ? textButton("mx-btn svp-clp-again", "refresh-cw", t("svpRetry")) : null;
  again?.addEventListener("click", async () => {
    again.disabled = true;
    try { await remakeClip(clip); } catch (error) { failedTo("make the clip again", error, "svpClipsErrCreate"); again.disabled = false; }
  });
  const node = card("svp-home-card svp-dnl-card svp-clp-card liquid-glass", clip.title, (title) => [
    thumb,
    el("div", "svp-home-info", [
      el("div", "svp-result-text", [
        title,
        el("p", "svp-result-facts svp-clp-from", [`${t("svpClipsFrom")} `, source]),
        el("p", "svp-result-facts", facts.join(" · ")),
        el("div", "svp-dnl-marks", [
          failed ? badge("circle-alert", t("svpClipsFailed")) : el("span", "svp-result-badge", [ui.icon("scissors"), range]),
          clip.guest || failed ? null : badge(ICONS[accessOf(clip)], t(`visibility_${accessOf(clip)}`)),
        ]),
        working ? bar : null, again,
      ]),
      menuButton(t("svpClipsMoreNamed", { title: clip.title }), () => choices(clip)),
    ]),
  ], null, addressOfClip(clip));
  node.classList.toggle("is-short", clip.kind === "short");
  node.dataset.clip = clip.id;
  const check = iconButton("svp-dnl-check", "circle", clip.title);
  check.setAttribute("role", "checkbox");
  check.setAttribute("aria-checked", "false");
  node.append(check);
  node.addEventListener("click", (event) => {
    if (!picking) return;
    event.preventDefault();
    event.stopPropagation();
    picking[picking.has(clip.id) ? "delete" : "add"](clip.id);
    drawPicked();
  }, true);
  function update(next) {
    const share = percentOf(next);
    percent.textContent = new Intl.NumberFormat(ui.locale, { style: "percent", maximumFractionDigits: 0 }).format(share);
    fill.style.width = `${share * 100}%`;
    bar.setAttribute("aria-valuenow", String(Math.round(share * 100)));
    bar.classList.toggle("is-preparing", !share);
  }
  return { node, update, sourceId };
}
function choices(clip) {
  const ready = isReady(clip);
  const org = window.MunetiosOrgPolicies?.allowed?.("supervidplayer", "downloads") !== false;
  const shared = { id: clip.id, title: clip.title, kind: clip.kind, thumbnail: clip.thumbnail, channelId: clip.channelId, channelName: clip.channelName, channelHandle: clip.channelHandle, durationSeconds: lengthOf(clip), visibility: clip.visibility, allowDownload: clip.allowDownload, isOwner: true };
  return [
    ["play", "play", "playerPlay", () => pages.go(addressOfClip(clip))],
    ready && ["original", "film", "svpClipsModeOriginal", () => pages.go(momentOf(clip.clip))],
    ["edit", "pencil", clip.guest ? "svpClipsRename" : "svpClpEdit", (button) => openEdit(clip, button)],
    ["again", "copy-plus", "svpClpAnother", (button) => openClipEditor({ id: clip.clip.sourceId }, clip.clip, button)],
    ready && ["playlist", "list-plus", "svpAddToPlaylist", (button) => openPlaylists(shared, button)],
    ready && org && ["download", "download", "svpDownload", (button) => openDownload(shared, button)],
    ready && accessOf(clip) !== "private" && ["share", "share-2", "share", (button) => openShare(shared, button)],
    ["moment", "link", "svpClipsCopyMoment", async () => {
      try { await navigator.clipboard.writeText(new URL(momentOf(clip.clip), location.origin).href); ui.toast(t("linkCopied"), { icon: "check" }); } catch (error) { failedTo("copy the link", error, "couldNotCopy"); }
    }],
    !clip.guest && ["studio", "sliders-horizontal", "svpClipsStudio", () => pages.go(pages.studio(`video/${encodeURIComponent(clip.id)}/details`))],
    ["delete", "trash-2", "svpClipsDelete", (button) => askDelete([clip], button)],
  ].filter(Boolean);
}
/** Its title, and who can watch it. */
function openEdit(clip, returnTo) {
  const title = field("input", t("svpClipsTitle"), clip.title);
  title.input.maxLength = 100; // the server's own limit
  const error = el("p", "svp-dialog-error");
  error.setAttribute("role", "alert");
  let access = accessOf(clip);
  const help = el("p", "svp-result-facts", t(`visibilityHelp_${access}`));
  const who = clip.guest ? null : el("section", "svp-dialog-group", [el("h3", "", t("svpClipsVisibility")), choiceChips(t("svpClipsVisibility"), VISIBILITIES.map((value) => [value, t(`visibility_${value}`)]), access, (value) => { access = value; help.textContent = t(`visibilityHelp_${value}`); }), help]);
  const save = textButton("mx-btn mx-btn-filled", "check", t("save"));
  const modal = openDialog("svpClipEdit", "pencil", t(clip.guest ? "svpClipsRenameTitle" : "svpClpEdit"), [title.box, who, error].filter(Boolean), [save], returnTo);
  const act = async () => {
    const name = title.input.value.trim();
    if (!name) { error.textContent = t("svpClipsTitleRequired"); return title.input.focus(); }
    const values = { ...(name !== clip.title && { title: name }), ...(!clip.guest && access !== accessOf(clip) && { visibility: access }) };
    save.disabled = true;
    try {
      if (Object.keys(values).length) { await changeClip(clip, values); ui.toast(t("svpClpUpdated"), { icon: "check" }); }
      window.MunetiosUI.closeModal(modal);
    } catch (problem) {
      console.error("SuperVidPlayer could not change the clip", problem);
      error.textContent = whatFailed("svpErrSave", problem);
      save.disabled = false;
    }
  };
  save.addEventListener("click", act);
  title.input.addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); void act(); } });
}
function askDelete(chosen, button) {
  const many = chosen.length > 1;
  const guest = chosen.some((clip) => clip.guest);
  confirm({
    id: "svpClipDelete", icon: "trash-2", title: t(many ? "svpClpDeleteMany" : "svpClipsDeleteTitle"), action: t("remove"), returnTo: button, fail: "svpErrDelClip",
    body: t(guest ? "svpClpDeleteGuest" : many ? "svpClpDeleteManyBody" : "svpClipsDeleteBody"),
    async act() {
      await deleteClips(chosen);
      ui.toast(many ? some("svpClpDeleted", chosen.length) : t("svpClipsDeleted"), { icon: "trash-2" });
      if (picking) stopPicking();
      if (isOpen()) parts.title.focus({ preventScroll: true });
    },
  });
}

/* ------------------------------------------------------------- selecting several */
const shownCards = () => [...parts.view.querySelectorAll("[data-clip]")];
function drawPicked() {
  parts.view.classList.toggle("is-picking", Boolean(picking));
  parts.select.setAttribute("aria-pressed", String(Boolean(picking)));
  parts.bar.hidden = !picking;
  const ids = new Set();
  for (const node of shownCards()) {
    const on = Boolean(picking?.has(node.dataset.clip));
    if (on) ids.add(node.dataset.clip);
    node.classList.toggle("is-picked", on);
    const check = node.querySelector(".svp-dnl-check");
    if (check.getAttribute("aria-checked") === String(on)) continue;
    check.setAttribute("aria-checked", String(on));
    swapIcon(check, on ? "circle-check" : "circle");
  }
  if (!picking) return;
  picking = ids;
  const said = some("svpDlSelected", ids.size);
  if (parts.bar.count.textContent !== said) parts.bar.count.textContent = said;
  parts.bar.gone.disabled = !ids.size;
}
function stopPicking(focus) {
  picking = null;
  drawPicked();
  if (focus) parts.select.focus({ preventScroll: true });
}
function setupBar() {
  const said = parts.bar.count = el("p", "svp-ltr-count");
  said.setAttribute("aria-live", "polite");
  const close = iconButton("", "x", t("svpDlSelectDone"));
  close.title = t("svpDlSelectDone");
  close.addEventListener("click", () => stopPicking(true));
  const all = textButton("mx-btn", "check-check", t("svpDlSelectAll"));
  all.addEventListener("click", () => { const ids = shownCards().map((node) => node.dataset.clip); picking = new Set(picking.size === ids.length ? [] : ids); drawPicked(); });
  const gone = parts.bar.gone = textButton("mx-btn mx-btn-filled", "trash-2", t("remove"));
  gone.addEventListener("click", () => askDelete(clips.filter((clip) => picking.has(clip.id)), gone));
  parts.bar.append(close, said, all, gone);
}

/* ------------------------------------------------------------- drawing */
function draw() {
  if (!clips) return;
  const { show, q } = readAddress();
  const words = plain(q);
  const channels = new Map(clips.filter((clip) => clip.channelId).map((clip) => [String(clip.channelId), clip.channelName || clip.channelHandle]));
  if (!channels.has(channel)) channel = "";
  const shown = clips.filter((clip) => inShow(clip, show) && (!channel || String(clip.channelId) === channel) && (!words || plain(`${clip.title} ${clip.clip.sourceTitle} ${clip.clip.sourceChannelName} ${clip.channelName}`).includes(words))).sort(SORTS[sort]);
  const active = document.activeElement?.closest?.("[data-clip]");
  const place = active && [...active.querySelectorAll("a, button")].indexOf(document.activeElement);
  const nodes = shown.map((clip) => {
    const sign = JSON.stringify([ui.locale, clip.title, clip.status, clip.processing?.state, clip.thumbnail?.length > 300 ? clip.thumbnail.length : clip.thumbnail, clip.visibility, clip.visibilityChoice, clip.viewCount, clip.kind, clip.durationSeconds]);
    let known = cards.get(clip.id);
    if (known?.sign !== sign) {
      if (known) closeMenus(known.node);
      known = { ...clipCard(clip), sign };
      ui.enhance(known.node);
      cards.set(clip.id, known);
    }
    known.update(clip);
    return known.node;
  });
  const ids = new Set(clips.map((clip) => clip.id));
  for (const [id, { node }] of cards) if (!ids.has(id)) { closeMenus(node); cards.delete(id); }
  let list = parts.view.querySelector(":scope > .svp-clp-grid");
  const empty = nodes.length ? "" : JSON.stringify([ui.locale, show, q, channel, clips.length > 0]);
  if (!nodes.length) { if (parts.view.empty !== empty || !parts.view.querySelector(":scope > .mx-empty")) parts.view.replaceChildren(emptyNote(show, q)); }
  else {
    if (!list) { list = el("ul", "svp-home-videos svp-dnl-grid svp-clp-grid"); parts.view.replaceChildren(list); }
    for (const node of [...list.children]) if (!nodes.includes(node)) node.remove();
    nodes.forEach((node, index) => { if (list.children[index] !== node) list.insertBefore(node, list.children[index] || null); });
  }
  parts.view.empty = empty;
  drawTop(show, q, channels);
  drawPicked();
  if (active && !active.isConnected) { // its card was made again, or it's gone
    const node = parts.view.querySelector(`[data-clip="${CSS.escape(active.dataset.clip)}"]`);
    const all = node ? [...node.querySelectorAll("a, button")].filter((one) => one.checkVisibility()) : [];
    (all[Math.min(place, all.length - 1)] || parts.title).focus({ preventScroll: true });
  }
}
function drawTop(show, q, channels) {
  parts.count.hidden = !clips.length;
  parts.count.textContent = [some("svpClipsCount", clips.length), clips.some(isReady) && count(clips.reduce((sum, clip) => sum + viewsOf(clip), 0), "svpViewsOne", "viewsCount")].filter(Boolean).join(" · ");
  parts.select.hidden = parts.tools.hidden = !clips.length;
  parts.guest.hidden = settings.remembered();
  const amounts = Object.fromEntries(Object.keys(SHOWS).map((id) => [id, clips.filter((clip) => inShow(clip, id)).length]));
  for (const chip of parts.tabs.children) {
    chip.hidden = chip.value !== "all" && chip.value !== show && (!amounts[chip.value] || amounts[chip.value] === clips.length);
    chip.querySelector(".svp-ltr-many").textContent = number(amounts[chip.value]);
    chip.setAttribute("aria-pressed", String(chip.value === show));
  }
  parts.tabs.hidden = [...parts.tabs.children].filter((chip) => !chip.hidden).length < 2;
  fit();
  parts.choices.hidden = clips.length < 2;
  parts.sorts.querySelector('[value="views"]').hidden = !clips.some(isReady);
  const sign = JSON.stringify([...channels]);
  parts.channels.hidden = channels.size < 2;
  if (parts.channels.dataset.sign !== sign) {
    parts.channels.dataset.sign = sign;
    parts.channels.lastChild.replaceWith(choiceChips(t("svpClipsChannel"), [["", t("svpClipsAllChannels")], ...channels], channel, (id) => { channel = id; draw(); }));
    ui.enhance(parts.channels);
  }
  if (search.input.value.trim() !== q) search.input.value = q;
}
function emptyNote(show, q) {
  let node;
  if (clips.length) node = q || channel ? note("search-x", t("svpClipsNoMatch"), t("svpClipsNoMatchBody")) : note(SHOWS[show][0], t("svpClipsNoMatch"), "", link("mx-btn", "layout-grid", t("svpDlTabAll"), addressOf({})));
  else {
    const make = textButton("mx-btn mx-btn-filled", "scissors", t("svpClipsNew"));
    make.addEventListener("click", () => openClipEditor(null, {}, make));
    node = note("scissors", t("svpClipsEmpty"), t("svpClipsEmptyBody"), el("div", "svp-fl-actions svp-clp-start", [make, link("mx-btn", "house", t("svpClipsBrowse"), pages.home())]));
  }
  ui.enhance(node);
  return node;
}
function drawBones() {
  parts.view.replaceChildren(el("ul", "svp-home-videos svp-dnl-grid", Array.from({ length: 8 }, () => {
    const item = el("li", "svp-result svp-home-card svp-home-bone liquid-glass", [bone("svp-result-thumb"), el("div", "svp-result-text", [bone("svp-bone is-title"), bone("svp-bone is-short")])]);
    item.setAttribute("aria-hidden", "true");
    return item;
  })));
  parts.status.textContent = t("loading");
}

/* ------------------------------------------------------------- reading them */
/** Clips that are being made are looked at again until they're done. */
function follow() {
  clearTimeout(timer);
  if (isOpen() && clips?.some(isWorking)) timer = setTimeout(async () => {
    if (document.visibilityState !== "hidden" && !loading) await load(true);
    else follow();
  }, 3000);
}
async function load(quiet = false) {
  loading?.abort();
  const mine = loading = new AbortController();
  try {
    const next = (await loadClips(mine.signal)).filter((clip) => clip?.clip?.sourceId).map((clip) => ({ ...clip, id: String(clip.id) }));
    if (mine.signal.aborted) return;
    clips = next;
    parts.status.textContent = "";
    if (isOpen()) draw();
  } catch (error) {
    if (mine.signal.aborted) return;
    console.error("SuperVidPlayer could not load the clips", error);
    if (!quiet) {
      clips = null;
      cards.clear();
      parts.status.textContent = "";
      parts.count.hidden = parts.select.hidden = true;
      parts.view.replaceChildren();
      drawUnknown();
      parts.message.hidden = false;
      pages.failed(parts.message, () => void show());
    }
  } finally { if (loading === mine) loading = null; }
  follow();
}
/** The tabs, the search and the orders, without any clips. */
function drawUnknown() {
  const { show, q } = readAddress();
  parts.tools.hidden = parts.tabs.hidden = parts.choices.hidden = false;
  parts.channels.hidden = true;
  for (const chip of parts.tabs.children) {
    chip.hidden = false;
    chip.querySelector(".svp-ltr-many").textContent = "";
    chip.setAttribute("aria-pressed", String(chip.value === show));
  }
  if (search.input.value.trim() !== q) search.input.value = q;
  fit();
}
async function show(again = true) {
  clearTimeout(timer);
  if (!isOpen()) {
    if (picking) stopPicking();
    return;
  }
  document.title = `${t("clips")} - SuperVidPlayer`;
  parts.message.hidden = true;
  parts.message.replaceChildren();
  parts.body.hidden = false;
  const allowed = clipsAllowed();
  parts.new.hidden = !allowed;
  if (!allowed) { // someone's organization turned clips off
    loading?.abort();
    clips = null;
    parts.count.hidden = parts.select.hidden = parts.tools.hidden = parts.guest.hidden = true;
    return parts.view.replaceChildren(note("ban", t("clips"), window.MunetiosOrgPolicies.message?.("off") || ""));
  }
  const params = new URLSearchParams(location.search);
  if (params.get("source")) {
    history.replaceState(history.state, "", addressOf({}));
    openClipEditor({ id: params.get("source") }, { start: Number(params.get("start")) || 0, end: Number(params.get("end")) || 0 }, parts.new);
  }
  if (clips) draw(); else drawBones();
  if (again || !clips) await load(Boolean(clips)); // what's here stays if it can't be asked for again
}
let account; // whose clips these are

export default function setup(host) {
  parts = Object.fromEntries(Array.from(host.querySelectorAll("[data-part]"), (node) => [node.dataset.part, node]));
  parts.title = host.querySelector("h1");
  parts.head.prepend(shape("scissors"));
  for (const [id, [icon, key]] of Object.entries(SHOWS)) {
    const chip = textButton("mx-chip", icon, t(key));
    chip.append(el("span", "svp-ltr-many"));
    chip.value = id;
    chip.addEventListener("click", () => pages.go(addressOf({ show: id, q: readAddress().q })));
    parts.tabs.append(chip);
  }
  fit = rail(parts.tabs, parts.back, parts.forward);
  search = field("input", t("svpClipsSearch"));
  search.box.classList.add("svp-ch-find");
  search.box.setAttribute("role", "search");
  search.input.autocomplete = "off";
  search.input.enterKeyHint = "search";
  search.box.querySelector(".mx-field-box").prepend(ui.icon("search"));
  search.input.addEventListener("input", () => { // without a step for Back at every letter
    history.replaceState(history.state, "", addressOf({ ...readAddress(), q: search.input.value.trim() }));
    draw();
  });
  parts.find.append(search.box);
  const choice = (icon, chips) => { const mark = ui.icon(icon); mark.setAttribute("aria-hidden", "true"); return el("div", "svp-ltr-choice", [mark, chips]); };
  parts.sorts = choiceChips(t("svpSortBy"), Object.keys(SORTS).map((id) => [id, t(`svpClipsSort_${id}`)]), sort, (id) => { sort = id; draw(); });
  parts.channels = choice("user-round", el("div"));
  parts.channels.hidden = true;
  parts.choices.append(choice("arrow-up-down", parts.sorts), parts.channels);
  const signIn = el("a", "mx-btn", t("signIn"));
  signIn.href = pages.signin({ continue: pages.clips() });
  parts.guest.append(el("div", "svp-fl-guest liquid-glass", [ui.icon("info"), el("p", "", t(window.SVPStorage.say("svpClpGuest"))), signIn]));
  parts.new.addEventListener("click", () => openClipEditor(null, {}, parts.new));
  parts.select.addEventListener("click", () => { if (picking) return stopPicking(); picking = new Set(); drawPicked(); });
  setupBar();
  ui.enhance(host);
  addEventListener("keydown", (event) => { // a menu or a dialog closes first
    if (event.key === "Escape" && picking && isOpen() && !event.defaultPrevented && !document.querySelector(".svp-card-menu:not([hidden]), .mu-modal:not([hidden]), .svp-popover:not([hidden])")) stopPicking(true);
  });

  let was = isOpen();
  const moved = () => { const before = was; was = isOpen(); void show(!before); };
  document.addEventListener("svp-route-change", moved);
  addEventListener("popstate", moved);
  document.addEventListener("svp-clips-change", () => { if (isOpen()) void load(true); else clips = null; });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") follow(); });
  addEventListener("munetios-org-policies", () => void show());
  void settings.ready.then(() => { account = settings.accountId(); });
  document.addEventListener("svp-settings-change", () => { // signed in or out
    if (account === undefined || settings.accountId() === account) return;
    account = settings.accountId();
    clips = null;
    void show();
  });
  void show();
}
