/*!
 * New SuperVidPlayer Playlists (/playlists). bootstrap.js loads it with components/playlists.html.
 *
 *   /playlists              someone's own playlists, with Watch later first (also &q= for a search in them)
 *   /playlists?tab=saved    the ones they saved from other channels
 *   /playlists?list=id      one playlist: theirs can be edited, sorted, and put in order by dragging
 * Watch later has its own page: svp-later.js
 *
 * Signed out, playlists are in this browser. svp-lists.js reads and changes them.
 */
import { allowed, bones, link, note, retryButton, shape } from "./svp-explore.js";
import { copyList, createList, deleteList, keepList, LATER, listId, listPicture, listTitle, loadList, loadMine, loadSaved, orderOf, putBackInList, removeFromList, updateList } from "./svp-lists.js";
import { reorder } from "./svp-reorder.js";
import { openDialog, timeAgo, whatFailed } from "./svp-search.js";
import { badge, blocksReady, bone, card, channelLink, choiceChips, clock, confirm, count, el, field, goes, iconButton, listLink, menuButton, openDownloadList, openShare, own, picture, playAll, queueAll, rail, safeMedia, shown, swapIcon, takeAway, textButton, verified, videoCard, watch, wordsOf } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const pages = window.SVPPages;
const t = (key, vars) => ui.t(key, vars);

const ACCESS = { public: "globe", unlisted: "link", private: "lock", followers_only: "users" };
const ORDERS = ["manual", "newest", "popular", "title"]; // of the videos in a playlist
const SORTS = { updated: (a, b) => (Date.parse(b.updatedAt || b.createdAt) || 0) - (Date.parse(a.updatedAt || a.createdAt) || 0), title: (a, b) => listTitle(a).localeCompare(listTitle(b), ui.locale), count: (a, b) => b.videos.length - a.videos.length };
const SORT = "svp-playlists-sort";
let sort = "updated";
try { if (Object.hasOwn(SORTS, localStorage.getItem(SORT))) sort = localStorage.getItem(SORT); } catch { /* storage is blocked */ }

/* ------------------------------------------------------------- the address */
const isOpen = () => pages.page() === "playlists";
function readAddress() {
  const params = new URLSearchParams(location.search);
  return { list: params.get("list")?.trim() || "", tab: params.get("tab") === "saved" && settings.signedIn() ? "saved" : "mine", q: params.get("q")?.trim() || "" };
}
const addressOf = ({ list = "", tab = "mine", q = "" }) => pages.playlists({ ...(list && { list }), ...(!list && tab !== "mine" && { tab }), ...(!list && q && { q }) });

/* ------------------------------------------------------------- what both have */
export const videosOf = (list) => (list.videos || []).filter((video) => shown(video));
export const amount = (list) => count(videosOf(list).length, "svpChVideosOne", "svpChVideosOther");
const lengthOf = (list) => clock(videosOf(list).reduce((sum, video) => sum + (Number(video.durationSeconds) || 0), 0));
const access = (list) => (Object.hasOwn(ACCESS, list.visibility) ? list.visibility : "private");
const failedTo = (what, error, key = "svpErrSave") => { console.error(`SuperVidPlayer could not ${what}`, error); ui.toast(whatFailed(key, error), { type: "error" }); };
const blank = (icon) => el("span", "svp-result-blank", ui.icon(icon));

/** A playlist's cover: its own picture, or its first videos. */
export function cover(list) {
  const own = listPicture(list);
  const thumbs = videosOf(list).map((video) => safeMedia(video.thumbnail)).filter(Boolean);
  const icon = list.watchLater ? "clock" : "list-video";
  if (own || thumbs.length < 4) return el("div", "svp-result-thumb", picture(own || thumbs[0], () => blank(icon)));
  return el("div", "svp-result-thumb svp-pls-mosaic", thumbs.slice(0, 4).map((url) => picture(url, () => blank("play"))));
}
function stack(list) {
  const thumb = cover(list);
  thumb.append(el("span", "svp-result-time", [ui.icon("list-video"), el("span", "", amount(list))]));
  return el("div", "svp-ch-stack", thumb);
}
const play = (list) => watch(videosOf(list)[0].id, listId(list));
export function shuffle(list) {
  const videos = videosOf(list);
  for (let at = videos.length - 1; at > 0; at--) {
    const other = Math.floor(Math.random() * (at + 1));
    [videos[at], videos[other]] = [videos[other], videos[at]];
  }
  playAll(videos);
}
const share = (list, button) => openShare(null, button, 0, { link: new URL(addressOf({ list: listId(list) }), location.origin).href, title: listTitle(list), by: list.owner?.name || t("playlists"), art: cover(list) });
/** What the More menu of a playlist has. `done(kind, list)` runs after a change. */
export function choices(list, done) {
  const some = videosOf(list).length > 0;
  const mine = list.isOwner && !list.watchLater;
  return [
    some && ["play", "play", "svpChPlayAll", () => play(list)],
    some && ["shuffle", "shuffle", "playlistShuffle", () => shuffle(list)],
    some && ["queue", "list-end", "menuAddQueue", () => queueAll(videosOf(list))],
    some && window.MunetiosOrgPolicies?.allowed?.("supervidplayer", "downloads") !== false && ["offline", "download", "playlistDownload", (button) => openDownloadList({ id: listId(list), title: listTitle(list) }, videosOf(list), button)],
    ["public", "unlisted"].includes(list.visibility) && ["share", "share-2", "share", (button) => share(list, button)],
    mine && ["edit", "pencil", "playlistEdit", (button) => openEditor(list, button, (next) => done("edit", next))],
    !list.isOwner && list.visibility === "public" && settings.signedIn() && ["keep", list.saved ? "bookmark-minus" : "bookmark-plus", list.saved ? "playlistUnsave" : "playlistSavePublic", () => keep(list, !list.saved, done)],
    some && ["copy", "copy", "playlistDuplicate", async () => {
      try {
        const copy = await quietly(() => copyList(list, t("playlistCopyName", { name: listTitle(list) })));
        ui.toast(t("svpPlsCopied"), { icon: "copy", actions: [{ label: t("svpPlsOpen"), onClick: () => { pages.go(addressOf({ list: listId(copy) })); topOf(); } }] });
        done("copy", copy);
      } catch (error) { failedTo("copy the playlist", error, "svpErrPlaylistNew"); }
    }],
    mine && ["delete", "trash-2", "delete", (button) => confirm({
      id: "svpPlaylistDelete", icon: "trash-2", title: t("playlistDeleteTitle"), body: t("playlistDeleteBody"), action: t("delete"), returnTo: button, fail: "svpErrDelPlaylist",
      async act() {
        await quietly(() => deleteList(list));
        ui.toast(t("playlistDeleted"), { icon: "trash-2" });
        done("delete", list);
      },
    })],
  ].filter(Boolean);
}
async function keep(list, on, done) {
  try {
    const saved = await quietly(() => keepList(list, on));
    ui.toast(t(saved ? "svpPlsKept" : "svpPlsUnkept"), { icon: saved ? "bookmark-check" : "bookmark-minus" });
    done("keep", { ...list, saved });
  } catch (error) { failedTo("save the playlist", error, "svpErrPlaylist"); }
}
let working = 0; // changes made here draw themselves, so the page doesn't load everything again for them
async function quietly(act) {
  working++;
  try { return await act(); } finally { working--; library = null; }
}

/* ------------------------------------------------------------- making and editing one */
/** Makes a picture small enough to keep: 16:9, cut around its middle. */
async function shrink(file) {
  const image = await createImageBitmap(file);
  const width = settings.signedIn() ? 1280 : 480; // a browser has little room
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [width, width * 9 / 16];
  const scale = Math.max(canvas.width / image.width, canvas.height / image.height);
  const [w, h] = [image.width * scale, image.height * scale];
  canvas.getContext("2d").drawImage(image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
  image.close();
  const url = canvas.toDataURL("image/webp", 0.85);
  return url.startsWith("data:image/webp") ? url : canvas.toDataURL("image/jpeg", 0.85);
}
function openEditor(list, returnTo, done) {
  const title = field("input", t("playlistTitle"), list ? listTitle(list) : "");
  const about = field("textarea", t("playlistDescription"), list?.description || "");
  title.input.autocomplete = "off";
  const kinds = ["private", "unlisted", "public", ...(list?.visibility === "followers_only" ? ["followers_only"] : [])];
  const who = settings.signedIn() ? choiceChips(t("visibility"), kinds.map((kind) => [kind, t(`visibility_${kind}`)]), list ? access(list) : "private", (kind) => { whoHelp.textContent = t(`visibilityHelp_${kind}`); }) : null;
  const whoHelp = el("p", "svp-result-facts", who ? t(`visibilityHelp_${list ? access(list) : "private"}`) : t("svpPlsGuestPrivate"));
  whoHelp.setAttribute("aria-live", "polite");
  const order = choiceChips(t("playlistDefaultOrder"), ORDERS.map((kind) => [kind, t(`playlistSort_${kind}`)]), list?.sort || "manual");

  let art; // undefined: as it was, null: removed, or a new one
  const file = el("input");
  file.type = "file";
  file.accept = "image/png,image/jpeg,image/webp,image/gif";
  file.hidden = true;
  const preview = el("div", "svp-result-thumb");
  const choose = textButton("mx-btn", "image-plus", t("svpPlsChoosePicture"));
  const remove = textButton("mx-btn mx-btn-text", "trash-2", t("remove"));
  const drawArt = () => {
    const now = art === undefined ? list && listPicture(list) : art;
    remove.hidden = !now;
    preview.replaceChildren(...cover({ videos: list?.videos || [], thumbnail: now }).childNodes);
    preview.classList.toggle("svp-pls-mosaic", preview.childElementCount === 4);
  };
  drawArt();
  choose.addEventListener("click", () => file.click());
  remove.addEventListener("click", () => { art = null; drawArt(); choose.focus(); });
  file.addEventListener("change", async () => {
    const [picked] = file.files;
    file.value = "";
    if (!picked) return;
    error.textContent = "";
    try { art = await shrink(picked); drawArt(); } catch (problem) {
      console.error("SuperVidPlayer could not read the picture", problem);
      error.textContent = t("svpPlsPictureFailed");
    }
  });

  const error = el("p", "svp-dialog-error");
  error.setAttribute("role", "alert");
  const save = textButton("mx-btn mx-btn-filled", list ? "check" : "plus", t(list ? "svpSave" : "createPlaylist"));
  const group = (key, ...content) => el("section", "svp-dialog-group", [el("h3", "", t(key)), ...content]);
  const modal = openDialog("svpPlaylistEditor", list ? "pencil" : "list-plus", t(list ? "playlistEdit" : "playlistCreateNew"), [
    title.box, about.box, group("visibility", who, whoHelp), group("playlistDefaultOrder", order),
    group("playlistThumbnail", el("div", "svp-pls-art", [preview, el("div", "svp-fl-actions", [choose, remove]), file])), error,
  ], [save], returnTo);
  const dialog = modal.querySelector(".mu-dialog");
  dialog.classList.add("svp-pls-editor");
  dialog.prepend(el("div", "svp-pls-editor-body", [...dialog.children].filter((node) => !node.matches(".mu-dialog-actions")))); // it scrolls over the buttons
  title.input.focus({ preventScroll: true });
  const chosen = (chips) => chips?.querySelector('[aria-pressed="true"]')?.value;
  async function submit() {
    const name = title.input.value.trim();
    error.textContent = "";
    if (!name) { error.textContent = t("svpNeedName"); return title.input.focus(); }
    const values = { title: name, description: about.input.value.trim(), sort: chosen(order) || "manual", ...(who && { visibility: chosen(who) || "private" }), ...(art !== undefined && { thumbnail: art }) };
    save.disabled = true;
    try {
      const next = await quietly(() => (list ? updateList(list, values) : createList(values)));
      window.MunetiosUI.closeModal(modal);
      ui.toast(t(list ? "svpPlsSaved" : "svpPlsCreated"), { icon: "check" });
      done(next);
    } catch (problem) {
      console.error("SuperVidPlayer could not save the playlist", problem);
      error.textContent = whatFailed(problem.name === "QuotaExceededError" ? "svpPlsNoRoom" : list ? "svpErrPlaylist" : "svpErrPlaylistNew", problem);
      save.disabled = false;
    }
  }
  save.addEventListener("click", () => void submit());
  title.input.addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); if (!save.disabled) void submit(); } });
}

/* ------------------------------------------------------------- the library */
let parts;
let library = null; // { life, later, mine, saved }: saved is null until its tab opens
let search = null;
const topOf = () => scrollTo({ top: 0, behavior: "instant" });
const plain = (text) => String(text || "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase(ui.locale);

/** A playlist's card, also for Profile. */
export function listCard(list) {
  const title = listTitle(list);
  const facts = el("p", "svp-result-facts", list.isOwner
    ? [ui.icon(ACCESS[access(list)]), el("span", "", [t(`visibility_${access(list)}`), timeAgo(list.updatedAt || list.createdAt)].filter(Boolean).join(" · "))]
    : [channelLink(list.owner?.id, list.owner?.name, list.owner?.username), list.owner?.verified ? verified() : null]);
  facts.classList.add("svp-pls-facts");
  const go = iconButton("svp-pls-play", "play", `${t("svpChPlayAll")}: ${title}`);
  go.hidden = !videosOf(list).length;
  go.addEventListener("click", () => play(list));
  const node = card("svp-home-card svp-pls-card liquid-glass", title, (heading) => [
    el("div", "svp-pls-cover", [stack(list), go]),
    el("div", "svp-home-info", [
      el("div", "svp-result-text", [heading, facts, list.description?.trim() ? el("p", "svp-result-about", own(list.description.trim())) : null]),
      menuButton(t("videoOptions", { name: title }), () => choices(list, changed)),
    ]),
  ], null, addressOf({ list: listId(list) }));
  node.dataset.list = listId(list);
  return node;
}
function changed(kind) {
  if (kind === "delete" || kind === "keep") setTimeout(() => { if (isOpen() && document.activeElement === document.body) parts.title.focus({ preventScroll: true }); }, 350);
  void refreshLibrary();
}
function laterCard(list) {
  const videos = videosOf(list);
  const title = goes(el("a", "svp-result-open", own(t("watchLater"))), addressOf({ list: LATER }));
  const tools = el("div", "svp-fl-actions svp-pls-over");
  if (videos.length) {
    const [all, mixed] = [textButton("mx-btn mx-btn-filled", "play", t("svpChPlayAll")), textButton("mx-btn", "shuffle", t("playlistShuffle"))];
    all.addEventListener("click", () => play(list));
    mixed.addEventListener("click", () => shuffle(list));
    tools.append(all, mixed);
  }
  const node = el("section", "svp-result svp-pls-later liquid-glass", [
    stack(list),
    el("div", "svp-result-text", [el("h2", "", [ui.icon("clock"), title]), el("p", "svp-result-facts", videos.length ? `${amount(list)} · ${lengthOf(list)}` : t("svpPlsLaterEmpty")), tools]),
  ]);
  node.dataset.list = LATER;
  return node;
}
function drawGuest() {
  parts.guest.hidden = settings.remembered();
  if (parts.guest.hidden || parts.guest.childElementCount) return;
  const signIn = el("a", "mx-btn", [ui.icon("log-in"), el("span", "", t("signIn"))]);
  signIn.href = pages.signin({ continue: location.pathname });
  parts.guest.append(ui.icon("info"), el("p", "", t(window.SVPStorage.say("svpPlsGuestNote"))), signIn);
  ui.enhance(parts.guest);
}
let drawn = {}; // what the cards are for
function drawLibrary(state) {
  if (parts.cards.childElementCount && !parts.cards.querySelector(".svp-home-bone") && drawn.library === library && drawn.sign === JSON.stringify([state.tab, state.q, sort])) return; // back on the page
  drawn = { library, sign: JSON.stringify([state.tab, state.q, sort]) };
  const lists = state.tab === "saved" ? library.saved : library.mine;
  const total = lists.length;
  parts.count.hidden = !total;
  parts.count.textContent = total ? count(total, "svpPlsCountOne", "svpPlsCountOther") : "";
  parts.sorts.hidden = total < 2;
  parts.find.hidden = !total;
  const words = plain(state.q);
  const found = lists.filter((list) => !words || [listTitle(list), list.description, list.owner?.name].some((text) => plain(text).includes(words))).sort(SORTS[sort]);
  const content = [];
  if (state.tab === "mine" && !words) content.push(laterCard(library.later));
  if (found.length) content.push(el("ul", "svp-home-videos svp-pls-grid", found.map(listCard)));
  else if (words) content.push(note("search-x", t("svpNoResults"), t("svpNoResultsHint")));
  else if (state.tab === "saved") content.push(note("bookmark", t("playlistsSavedEmpty"), t("playlistsSavedEmptyBody"), link("mx-btn mx-btn-filled", "compass", t("svpExplore"), pages.explore())));
  else {
    const make = textButton("mx-btn mx-btn-filled", "plus", t("createPlaylist"));
    make.addEventListener("click", () => create(make));
    content.push(note("list-video", t("playlistsEmpty"), t("playlistsEmptyBody"), make));
  }
  parts.cards.replaceChildren(...content);
  ui.enhance(parts.cards);
}
/** Also for the Create menu. */
export const create = (button) => openEditor(null, button, (list) => { pages.go(addressOf({ list: listId(list) })); topOf(); });
async function fetchLibrary(state, signal) {
  await Promise.all([settings.ready, blocksReady()]);
  const got = library && { ...library };
  const [mine, saved] = await Promise.all([got?.mine ? got : loadMine(signal), got?.saved || (state.tab === "saved" ? loadSaved(signal) : null)]);
  return { later: mine.later, mine: mine.mine, saved };
}
let loading = null;
/** Shows the library, and loads what isn't here yet. `silent` keeps what's on screen until then. */
async function showLibrary(state, silent = false) {
  for (const chip of parts.tabs.children) chip.setAttribute("aria-pressed", String(chip.value === state.tab));
  parts.tabs.hidden = !settings.remembered();
  drawGuest();
  if (search.input.value.trim() !== state.q) search.input.value = state.q;
  const ready = library && (state.tab !== "saved" || library.saved);
  if (ready) return drawLibrary(state);
  loading?.abort();
  const mine = loading = new AbortController();
  if (!silent) {
    parts.cards.replaceChildren(el("ul", "svp-home-videos svp-pls-grid", bones("video", 8)));
    parts.count.hidden = parts.sorts.hidden = parts.find.hidden = true;
    parts.status.textContent = t("loading");
  }
  try {
    const got = await fetchLibrary(state, mine.signal);
    if (loading !== mine) return;
    library = got;
    parts.status.textContent = "";
    if (isOpen() && !readAddress().list) drawLibrary(readAddress());
  } catch (error) {
    if (loading !== mine) return;
    if (silent) return failedTo("load the playlists", error, "svpPlsLoadFailed");
    fail(error, () => void show());
  }
}
async function refreshLibrary() {
  library = null;
  const state = readAddress();
  if (isOpen() && !state.list) await showLibrary(state, true);
}

/* ------------------------------------------------------------- one playlist */
let open = null; // { id, life, list }
const opened = new Map(); // id -> the playlist as it was, for when it can't be asked for again
function fail(error, retry) {
  console.error("SuperVidPlayer could not load the playlists", error);
  // The top of the page stays: the tabs and Create playlist, or the way back to Playlists
  const inList = Boolean(readAddress().list);
  parts.library.hidden = inList;
  parts.detail.hidden = !inList;
  if (inList) { parts.detail.replaceChildren(back()); ui.enhance(parts.detail); }
  else {
    parts.cards.replaceChildren();
    parts.count.hidden = parts.sorts.hidden = parts.find.hidden = true;
  }
  parts.message.hidden = false;
  parts.status.textContent = "";
  pages.failed(parts.message, retry);
}
const back = () => link("mx-btn mx-btn-text svp-pls-back", "arrow-left", t("playlists"), addressOf({}));
function drawBones() {
  parts.detail.replaceChildren(back(), el("div", "svp-pls-layout", [
    el("div", "svp-pls-side svp-home-bone liquid-glass", [bone("svp-result-thumb"), el("div", "svp-result-text", [bone("svp-bone is-title"), bone("svp-bone is-short"), bone("svp-bone")])]),
    el("ul", "svp-pls-list", Array.from({ length: 7 }, () => el("li", "svp-result svp-result-video svp-pls-row svp-home-bone liquid-glass", [bone("svp-result-thumb"), el("div", "svp-result-text", [bone("svp-bone is-title"), bone("svp-bone is-short"), bone("svp-bone is-name")])]))),
  ]));
  parts.status.textContent = t("loading");
}
async function showList(id, silent = false) {
  if (open?.id === id && open.list && !silent) return void (document.title = `${listTitle(open.list)} - SuperVidPlayer`);
  open?.life.abort();
  const mine = open = { id, life: new AbortController(), list: silent ? open?.list : null };
  if (!silent) drawBones();
  try {
    await blocksReady();
    const list = await loadList(id, mine.life.signal);
    if (open !== mine) return;
    mine.list = list;
    opened.set(id, list);
    parts.status.textContent = "";
    drawList();
  } catch (error) {
    if (open !== mine) return;
    if ([400, 403, 404, 410].includes(error.status)) {
      open = null;
      opened.delete(id);
      parts.status.textContent = t("playlistUnavailable");
      return parts.detail.replaceChildren(note("eye-off", t("playlistUnavailable"), t("playlistUnavailableBody"), link("mx-btn mx-btn-filled", "list-video", t("playlists"), addressOf({}))));
    }
    if (silent) return failedTo("load the playlist", error, "svpPlsLoadFailed");
    if (opened.has(id)) {
      console.error("SuperVidPlayer could not load the playlist again", error);
      mine.list = opened.get(id);
      parts.status.textContent = "";
      return drawList();
    }
    open = null;
    fail(error, () => void show());
  }
}
/** After a change to the open playlist, from its menu or its editor. */
function changedList(kind, next) {
  if (kind === "delete") return pages.go(addressOf({}));
  if (kind === "copy" || !open?.list || listId(next) !== open.id) return;
  open.list = next;
  opened.set(open.id, next);
  drawList();
}
function drawList() {
  const { list } = open;
  const title = listTitle(list);
  document.title = `${title} - SuperVidPlayer`;
  const heading = el("h1", "", own(title));
  heading.id = "svpPlaylistTitle";
  heading.tabIndex = -1;
  const facts = el("p", "svp-result-facts");
  const coverBox = el("div", "svp-pls-art-now");
  const [all, mixed] = [textButton("mx-btn mx-btn-filled", "play", t("svpChPlayAll")), textButton("mx-btn", "shuffle", t("playlistShuffle"))];
  all.addEventListener("click", () => play(open.list));
  mixed.addEventListener("click", () => shuffle(open.list));
  const extra = [];
  if (["public", "unlisted"].includes(list.visibility)) {
    const button = iconButton("svp-ch-tool", "share-2", t("share"));
    button.title = t("share");
    button.addEventListener("click", () => share(open.list, button));
    extra.push(button);
  }
  if (list.isOwner) {
    const button = iconButton("svp-ch-tool", "pencil", t("playlistEdit"));
    button.title = t("playlistEdit");
    button.addEventListener("click", () => openEditor(open.list, button, (next) => changedList("edit", next)));
    extra.push(button);
  } else if (!list.isOwner && list.visibility === "public" && settings.signedIn()) {
    const button = textButton("mx-btn", list.saved ? "bookmark-check" : "bookmark-plus", t(list.saved ? "svpPlsInLibrary" : "playlistSavePublic"));
    button.setAttribute("aria-pressed", String(Boolean(list.saved)));
    button.addEventListener("click", async () => {
      button.disabled = true;
      await keep(open.list, !open.list.saved, (_, next) => {
        open.list.saved = next.saved;
        swapIcon(button, next.saved ? "bookmark-check" : "bookmark-plus");
        wordsOf(button).textContent = t(next.saved ? "svpPlsInLibrary" : "playlistSavePublic");
        button.setAttribute("aria-pressed", String(next.saved));
      });
      button.disabled = false;
    });
    extra.push(button);
  }
  const more = menuButton(t("videoOptions", { name: title }), () => choices(open.list, changedList));
  const who = list.isOwner ? badge(ACCESS[access(list)], t(`visibility_${access(list)}`)) : list.owner ? el("div", "svp-result-channel", [channelLink(list.owner.id, list.owner.name, list.owner.username), list.owner.verified ? verified() : null]) : null;
  const time = Date.parse(list.updatedAt || list.createdAt);
  const when = Number.isFinite(time) && new Intl.DateTimeFormat(ui.locale, { dateStyle: "medium" }).format(time);
  const side = el("header", "svp-pls-side liquid-glass", [
    coverBox,
    el("div", "svp-result-text", [
      heading, who, facts,
      when ? el("p", "svp-result-facts", t("playlistUpdated", { date: when })) : null,
      list.description?.trim() ? el("p", "svp-pls-about", own(list.description.trim())) : null,
      list.unavailableCount ? el("p", "svp-result-facts svp-pls-facts", [ui.icon("eye-off"), el("span", "", t("svpPlsHidden", { n: new Intl.NumberFormat(ui.locale).format(list.unavailableCount) }))]) : null,
    ]),
    el("div", "svp-pls-main", [all, mixed]),
    el("div", "svp-fl-actions", [...extra, more]),
  ]);

  const rows = el("ol", "svp-pls-list");
  const none = el("div");
  const tools = el("div", "svp-ch-tools");
  const drawFacts = () => {
    const videos = videosOf(list);
    facts.textContent = [amount(list), videos.length && lengthOf(list)].filter(Boolean).join(" · ");
    coverBox.replaceChildren(cover(list));
    all.disabled = mixed.disabled = !videos.length;
    tools.hidden = videos.length < 2;
    if (!videos.length) none.replaceChildren(note("list-video", t("playlistNoVideos"), t("playlistNoVideosBody"), link("mx-btn mx-btn-filled", "compass", t("svpExplore"), pages.explore())));
  };
  const find = field("input", t("svpPlsFind"));
  find.box.classList.add("svp-ch-find");
  find.box.setAttribute("role", "search");
  find.input.autocomplete = "off";
  find.input.enterKeyHint = "search";
  find.box.querySelector(".mx-field-box").prepend(ui.icon("search"));
  const order = list.isOwner ? choiceChips(t("playlistDefaultOrder"), ORDERS.map((kind) => [kind, t(`playlistSort_${kind}`)]), list.sort || "manual", async (kind) => {
    if (kind === (open.list.sort || "manual")) return;
    try { changedList("edit", await quietly(() => updateList(open.list, { sort: kind }))); } catch (error) {
      failedTo("change the order", error, "svpErrOrder");
      for (const chip of order.children) chip.setAttribute("aria-pressed", String(chip.value === (open.list.sort || "manual")));
    }
  }) : null;
  tools.append(...[order, find.box].filter(Boolean));

  const sorted = list.isOwner && (list.sort || "manual") === "manual";
  const mover = sorted ? reorder(list, rows, {
    moved: () => { drawFacts(); number(); },
    save: (videoIds) => quietly(() => updateList(list, { videoIds })),
    failed(error) { failedTo("save the order", error, "svpErrOrder"); if (open?.list === list) void showList(open.id, true); },
    status: parts.status,
  }) : null;
  const number = () => { [...rows.children].forEach((row, index) => { row.querySelector(".svp-pls-place").textContent = new Intl.NumberFormat(ui.locale).format(index + 1); }); };
  const made = videosOf(list).map((video) => {
    const row = videoCard({ ...video, list: open.id }, false, "results");
    row.classList.add("svp-pls-row");
    row.classList.toggle("is-short", video.kind === "short");
    const place = el("span", "svp-pls-place");
    place.setAttribute("aria-hidden", "true");
    row.prepend(el("div", "svp-pls-lead", [place, mover?.handle(video, row)]));
    if (list.isOwner) {
      const gone = iconButton("svp-hs-remove", "x", `${t("playlistRemoveVideo")}: ${video.title || ""}`);
      gone.title = t("playlistRemoveVideo");
      gone.addEventListener("click", () => void removeVideo(list, video, gone, mover));
      row.append(gone);
    }
    return [row, plain(`${video.title} ${video.channelName}`)];
  });
  find.input.addEventListener("input", () => {
    const words = plain(find.input.value.trim());
    let left = 0;
    for (const [row, text] of made) if ((row.hidden = !text.includes(words)) === false && row.isConnected) left++;
    rows.classList.toggle("is-found", Boolean(words)); // part of a list can't be put in order
    none.replaceChildren(...(left ? [] : [note("search-x", t("svpNoResults"), t("svpNoResultsHint"))]));
  });
  rows.append(...made.map(([row]) => row));
  number();
  drawFacts();
  open.removed = () => { drawFacts(); number(); };
  parts.detail.replaceChildren(back(), el("div", "svp-pls-layout", [side, el("div", "svp-pls-videos", [tools, rows, none])]));
  ui.enhance(parts.detail);
}
async function removeVideo(list, video, button, mover) {
  const mine = open;
  const id = String(video.id);
  await mover?.saved();
  const order = orderOf(list);
  const before = list.videos;
  const others = [...parts.detail.querySelectorAll(".svp-pls-row:not([hidden], .is-leaving) .svp-hs-remove")];
  const at = others.indexOf(button);
  (others[at + 1] || others[at - 1] || parts.detail.querySelector("h1")).focus({ preventScroll: true });
  const putBack = takeAway(`.svp-pls-list > [data-video="${CSS.escape(id)}"]`);
  try { await quietly(() => removeFromList(list, [id])); } catch (error) {
    putBack();
    return failedTo("remove the video from the playlist", error, "svpErrRemoveVideo");
  }
  list.videos = before.filter((item) => String(item.id) !== id);
  if (list.allVideoIds) list.allVideoIds = order.filter((item) => item !== id);
  setTimeout(() => { if (open === mine) mine.removed(); }, 260); // after its card is gone
  ui.toast(t("playlistVideoRemoved"), { icon: "trash-2", actions: [{ label: t("undo"), onClick: async () => {
    try {
      await quietly(() => putBackInList(list, [video], order));
      if (open?.id === mine.id) await showList(mine.id, true);
    } catch (error) { failedTo("put the video back", error, "svpErrUndo"); }
  } }] });
}

/* ------------------------------------------------------------- showing them */
async function show() {
  if (!isOpen()) return;
  await settings.ready;
  if (!isOpen()) return;
  const state = readAddress();
  parts.message.hidden = true;
  parts.message.replaceChildren();
  parts.library.hidden = Boolean(state.list);
  parts.detail.hidden = !state.list;
  parts.section.setAttribute("aria-labelledby", state.list ? "svpPlaylistTitle" : "svpPlaylistsTitle");
  if (state.list) return showList(state.list);
  document.title = `${t("playlists")} - SuperVidPlayer`;
  await showLibrary(state);
}
function restart() {
  open?.life.abort();
  loading?.abort();
  open = library = loading = null;
  opened.clear();
  parts.guest.replaceChildren();
  parts.detail.replaceChildren();
  parts.cards.replaceChildren();
  void show();
}

export default function setup(host) {
  parts = Object.fromEntries(Array.from(host.querySelectorAll("[data-part]"), (node) => [node.dataset.part, node]));
  parts.section = host.querySelector(".svp-pls");
  parts.title = host.querySelector("h1");
  parts.head.prepend(shape("list-video"));
  for (const [id, icon, key] of [["mine", "list-video", "playlistsMine"], ["saved", "bookmark", "playlistsSaved"]]) {
    const chip = textButton("mx-chip", icon, t(key));
    chip.value = id;
    chip.addEventListener("click", () => pages.go(addressOf({ tab: id })));
    parts.tabs.append(chip);
  }
  const sorts = choiceChips(t("svpSortBy"), Object.keys(SORTS).map((id) => [id, t(`playlistsSort_${id}`)]), sort, (id) => {
    sort = id;
    try { localStorage.setItem(SORT, id); } catch { /* storage is blocked */ }
    if (library) drawLibrary(readAddress());
  });
  parts.sorts.append(sorts);
  search = field("input", t("playlistSearch"));
  search.box.classList.add("svp-ch-find");
  search.box.setAttribute("role", "search");
  search.input.autocomplete = "off";
  search.input.enterKeyHint = "search";
  search.box.querySelector(".mx-field-box").prepend(ui.icon("search"));
  search.input.addEventListener("input", () => { // without a step for Back at every letter
    const state = { ...readAddress(), q: search.input.value.trim() };
    history.replaceState(history.state, "", addressOf(state));
    if (library) drawLibrary(state);
  });
  parts.find.append(search.box);
  parts.create.addEventListener("click", () => create(parts.create));
  parts.refresh.addEventListener("click", () => void pages.refresh(restart, Boolean(library)));
  ui.enhance(host);

  document.addEventListener("svp-route-change", () => void show());
  addEventListener("popstate", () => void show());
  document.addEventListener("svp-preferences-change", restart);
  let again = 0;
  document.addEventListener("svp-playlists-change", () => { // from a video's menu, or the watch page
    if (working) return;
    library = null;
    clearTimeout(again);
    again = setTimeout(() => {
      if (!isOpen()) { open?.life.abort(); open = null; return; }
      const { list } = readAddress();
      if (list) void showList(list, true);
      else void refreshLibrary();
    }, 250);
  });
  document.addEventListener("svp-blocked-change", restart);
  let account = settings.accountId();
  document.addEventListener("svp-settings-change", () => { // signed in or out
    if (settings.accountId() === account) return;
    account = settings.accountId();
    restart();
  });
  void show();
}
