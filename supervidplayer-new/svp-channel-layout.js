/*!
 * New SuperVidPlayer: what a channel's Home shows, and in what order. It's a tab of Your Channel (svp-yours.js).
 * GET and POST /channel/layout keep it. Nothing changes for visitors until it's published.
 *   layoutTab(channel, { host, signal, load: { videos(), playlists() }, published() })
 */
import { note } from "./svp-explore.js";
import { reorder } from "./svp-reorder.js";
import { openDialog, request, whatFailed } from "./svp-search.js";
import { avatar, el, field, iconButton, menuButton, own, picture, safeMedia, swapIcon, textButton } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const t = (key, vars) => ui.t(key, vars);

// kind of section: icon, name, and what's chosen for it ("one" or "many" videos, playlists or channels)
const TYPES = {
  featured: ["star", "svpLayout_featured", "videos", "one", "svpYcFeaturedHelp"], trailer: ["clapperboard", "svpLayout_trailer", "videos", "one", "svpYcTrailerHelp"],
  latest: ["sparkles", "svpChLatest"], popular: ["trending-up", "svpChPopular"], shorts: ["zap", "shorts"],
  playlist: ["list-video", "svpLayout_playlist", "playlists", "one"], playlists: ["library", "playlists", "playlists", "many", "svpYcListsHelp"], posts: ["message-square", "svpNtfPosts"],
  upcoming: ["clock", "svpLayout_upcoming"], pastLive: ["radio", "svpLayout_pastLive"], podcasts: ["podcast", "podcasts"],
  channels: ["users", "svpChFeatured", "channels", "many"], recommendations: ["wand-sparkles", "svpLayout_recommendations"],
};
const USUAL = ["latest", "shorts", "popular", "playlists", "posts"];
const drafts = new Map(); // channel id -> { sections, published, tabs, revision, saved }
let made = 0;
const fresh = (type, title = "", ids = []) => ({ id: `s${++made}`, type, title, ids });
const plainOf = (sections) => sections.map(({ type, title, ids }) => ({ type, title: title.trim(), ids }));
const changed = (state) => JSON.stringify(plainOf(state.sections)) !== JSON.stringify(state.published);
addEventListener("beforeunload", (event) => { if ([...drafts.values()].some(changed)) event.preventDefault(); });

/** Chooses one or more things. Resolves with their ids, or null. */
function choose({ title, items, several, chosen, find, returnTo }) {
  return new Promise((resolve) => {
    const picked = new Set(chosen);
    const known = new Map(items.map((item) => [item.id, item]));
    const search = field("input", t("search"));
    const list = el("div", "svp-yc-picks");
    list.setAttribute("role", several ? "group" : "radiogroup");
    list.setAttribute("aria-label", title);
    const done = textButton("mx-btn mx-btn-filled", "check", t("done"));
    let result = null;
    const draw = (all) => {
      if (!all.length) return list.replaceChildren(el("p", "svp-result-facts", t(find && !search.input.value.trim() ? "svpYcFindChannels" : "svpYcNothingToPick")));
      list.replaceChildren(...all.map((item) => {
        const button = el("button", "svp-yc-pick", [ui.icon(picked.has(item.id) ? "circle-check" : "circle"), item.art(), own(item.title)]);
        button.type = "button";
        button.setAttribute("role", several ? "checkbox" : "radio");
        const mark = () => { const on = picked.has(item.id); button.setAttribute("aria-checked", String(on)); swapIcon(button, on ? "circle-check" : "circle"); };
        button.setAttribute("aria-checked", String(picked.has(item.id)));
        button.mark = mark;
        button.addEventListener("click", () => {
          if (several && picked.has(item.id)) picked.delete(item.id);
          else { if (!several) picked.clear(); picked.add(item.id); }
          for (const other of list.children) other.mark();
        });
        return button;
      }));
    };
    const matching = () => { const words = search.input.value.trim().toLocaleLowerCase(ui.locale); return [...known.values()].filter((item) => !words || item.title.toLocaleLowerCase(ui.locale).includes(words)); };
    let timer = 0;
    search.input.addEventListener("input", () => {
      draw(matching());
      if (!find) return;
      clearTimeout(timer);
      const words = search.input.value.trim();
      if (words) timer = setTimeout(async () => {
        try { for (const item of await find(words)) if (!known.has(item.id)) known.set(item.id, item); } catch (error) { console.error("SuperVidPlayer could not search channels", error); }
        if (search.input.value.trim() === words) draw(matching());
      }, 300);
    });
    const modal = openDialog("svpLayoutPick", several ? "list-checks" : "mouse-pointer-click", title, [search.box, list], [done], returnTo);
    modal.querySelector(".mu-dialog").classList.add("svp-yc-pick-dialog");
    done.addEventListener("click", () => { result = [...picked]; window.MunetiosUI.closeModal(modal); });
    new MutationObserver((_, watcher) => { if (!modal.isConnected || modal.hidden) { watcher.disconnect(); resolve(result); } }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
    draw([...known.values()]);
    ui.enhance(modal);
    search.input.focus({ preventScroll: true });
  });
}

export async function layoutTab(channel, { host, signal, load, published }) {
  let state = drafts.get(channel.id);
  async function read() {
    const data = await request(`/channel/layout?${new URLSearchParams({ channelId: channel.id })}`, { signal });
    const from = data.draft || data.published;
    state = {
      sections: from.sections.map(({ type, title, ids }) => fresh(type, title || "", ids || [])), published: plainOf(data.published.sections.map(({ type, title, ids }) => ({ type, title: title || "", ids: ids || [] }))),
      tabs: from.enabledTabs || [], revision: data.revision, saved: Boolean(data.draft),
    };
    drafts.set(channel.id, state);
  }
  if (!state || !changed(state)) await read();
  if (signal.aborted) return;

  const rows = el("ul", "svp-yc-sections");
  const status = el("p", "svp-results-status");
  status.setAttribute("role", "status");
  const add = menuButton(t("svpLayoutAdd"), () => Object.entries(TYPES).filter(([type]) => type === "playlist" || !state.sections.some((section) => section.type === type)).map(([type, [icon, key]]) => [type, icon, key, () => {
    state.sections.push(fresh(type));
    draw();
    rows.lastElementChild?.scrollIntoView({ block: "nearest" });
    rows.lastElementChild?.querySelector("input, button")?.focus({ preventScroll: true });
  }]));
  add.className = "mx-btn";
  add.replaceChildren(ui.icon("plus"), el("span", "", t("svpLayoutAdd")));
  add.removeAttribute("aria-label");
  const discard = textButton("mx-btn", "undo-2", t("svpLayoutDiscard"));
  const publish = textButton("mx-btn mx-btn-filled", "check", t("svpLayoutPublish"));
  const bar = el("div", "svp-ltr-bar liquid-glass", [el("p", "svp-ltr-count", t("svpYcUnpublished")), discard, publish]);
  const box = el("div", "svp-yc-layout", [el("div", "svp-ch-tools", [el("p", "svp-yc-lead", t("svpYcLayoutLead")), add]), rows, status, bar]);

  const names = new Map(); // id -> title, of what's chosen
  async function options(kind) {
    if (kind === "channels") return state.channels || [];
    const all = kind === "videos" ? (await load.videos()).filter((video) => video.published && ["public", "unlisted"].includes(video.visibility)) : (await load.playlists()).filter((list) => list.visibility === "public");
    return all.map((item) => ({ id: String(item.id), title: item.title || "", art: () => el("span", "svp-yc-pick-art", picture(safeMedia(item.thumbnail), () => ui.icon(kind === "videos" ? "play" : "list-video"))) }));
  }
  const find = async (q) => ((await request(`/search?${new URLSearchParams({ q })}`)).channels || []).filter((item) => String(item.id) !== String(channel.id)).map(({ id, name, avatar: face, profilePictureUrl }) => ({ id: String(id), title: name || "", art: () => avatar(name, face || profilePictureUrl, "mx-avatar-md") }));

  function row(section, sorter) {
    const [icon, key, kind, many, help] = TYPES[section.type];
    const title = field("input", t("svpYcSectionTitle"), section.title);
    title.input.placeholder = " ";
    title.input.maxLength = 160; // what the server takes
    title.input.addEventListener("input", () => { section.title = title.input.value; settle(); });
    const remove = iconButton("", "x", t("svpYcRemove", { name: t(key) }));
    remove.title = t("remove");
    remove.addEventListener("click", () => {
      const at = state.sections.indexOf(section);
      state.sections.splice(at, 1);
      draw();
      (rows.children[Math.min(at, rows.childElementCount - 1)]?.querySelector("button") || add).focus({ preventScroll: true });
    });
    let pick = null;
    if (kind) {
      const label = () => (section.ids.length ? section.ids.length === 1 && names.get(section.ids[0]) || t("svpLtrSelected", { n: new Intl.NumberFormat(ui.locale).format(section.ids.length) }) : t(section.type === "playlists" ? "svpYcAllLists" : "svpYcChoose"));
      pick = textButton("mx-btn svp-yc-choose", "mouse-pointer-click", label());
      pick.addEventListener("click", async () => {
        try {
          const items = await options(kind);
          const ids = await choose({ title: t(key), items, several: many === "many", chosen: section.ids, find: kind === "channels" && (async (q) => { const found = await find(q); state.channels = [...new Map([...(state.channels || []), ...found].map((item) => [item.id, item])).values()]; return found; }), returnTo: pick });
          if (ids) { section.ids = ids; await learn(); draw(); }
        } catch (error) { console.error("SuperVidPlayer could not load the choices", error); ui.toast(whatFailed("svpErrVideos", error), { type: "error" }); }
      });
    }
    const item = el("li", "svp-pls-row svp-yc-section liquid-glass");
    item.dataset.video = section.id;
    const mark = el("span", "svp-yc-section-icon", ui.icon(icon));
    mark.setAttribute("aria-hidden", "true");
    item.append(sorter.handle({ title: t(key) }, item), mark, el("div", "svp-yc-section-name", [el("h3", "", t(key)), help ? el("p", "svp-result-facts", t(help)) : null]), title.box, pick || "", remove);
    return item;
  }
  function settle() {
    bar.hidden = !changed(state);
    publish.disabled = !state.sections.length || state.sections.some(({ type, ids }) => TYPES[type][2] && type !== "playlists" && !ids.length);
  }
  function draw() {
    const list = { videos: state.sections };
    const sorter = reorder(list, rows, {
      moved: () => { state.sections = list.videos; settle(); }, save: async () => {}, failed: () => {}, status,
    });
    rows.replaceChildren(...state.sections.map((section) => row(section, sorter)));
    if (!state.sections.length) {
      const start = textButton("mx-btn mx-btn-filled", "sparkles", t("svpYcUsual"));
      start.addEventListener("click", () => { state.sections = USUAL.map((type) => fresh(type)); draw(); rows.querySelector("button")?.focus({ preventScroll: true }); });
      rows.append(el("li", "", note("layout-grid", t("svpYcAutomatic"), t("svpYcAutomaticBody"), start)));
    }
    ui.enhance(rows);
    settle();
  }
  /** The names of what's chosen, once they can be known. */
  async function learn() {
    const kinds = new Set(state.sections.filter(({ ids }) => ids.length).map(({ type }) => TYPES[type][2]).filter(Boolean));
    for (const kind of kinds) try { for (const { id, title } of await options(kind)) names.set(id, title); } catch (error) { console.error("SuperVidPlayer could not load the names", error); }
  }
  async function send(action) {
    const { revision } = await request("/channel/layout", { method: "POST", body: { action, channelId: channel.id, revision: state.revision, layout: { sections: plainOf(state.sections), enabledTabs: state.tabs } } });
    state.revision = revision;
  }
  async function failed(error) {
    console.error("SuperVidPlayer could not save the layout", error);
    if (error.status !== 409) return ui.toast(t("svpChSaveFailed"), { type: "error" });
    // Someone else changed it meanwhile: what was arranged here stays, on top of theirs
    const mine = state.sections;
    try { await read(); state.sections = mine; draw(); } catch { /* the next try asks again */ }
    ui.toast(t("svpYcLayoutChanged"), { type: "error" });
  }
  publish.addEventListener("click", async () => {
    publish.disabled = true;
    try {
      await send("publish");
      state.published = plainOf(state.sections);
      state.saved = false;
      ui.toast(t("svpYcPublished"), { icon: "check" });
      published();
      add.focus({ preventScroll: true });
    } catch (error) { await failed(error); }
    settle();
  });
  discard.addEventListener("click", async () => {
    try {
      if (state.saved) await send("discard");
      state.saved = false;
      state.sections = state.published.map(({ type, title, ids }) => fresh(type, title, ids));
      draw();
      add.focus({ preventScroll: true });
    } catch (error) { await failed(error); }
  });
  host.replaceChildren(box);
  draw();
  ui.enhance(box);
  if (state.sections.some(({ ids }) => ids.length)) void learn().then(() => { if (!signal.aborted && !rows.contains(document.activeElement)) draw(); });
}
