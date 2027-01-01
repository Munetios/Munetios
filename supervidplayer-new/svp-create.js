/*!
 * New SuperVidPlayer Create menu: everything someone can make, from the top bar on any page and from Studio's.
 * It's a wrapper like the other ones: it stays until someone clicks outside, and the same one comes back.
 *
 * Playlists, clips and custom feeds work signed out too, in this browser. The others ask to sign in, and then for a
 * channel if there isn't one. Uploads and scheduled posts open in Studio.
 */
import { createChannel, myChannel } from "./svp-comments.js";
import { bindGroup, bindTopbarButton, closeAll } from "./svp-popover.js";
import { whatFailed } from "./svp-search.js";
import { el } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const pages = window.SVPPages;
const t = (key, vars) => ui.t(key, vars);
const allowed = (field) => !field || window.MunetiosOrgPolicies?.allowed?.("supervidplayer", field) !== false;
const inStudio = () => pages.page() === "studio" && Boolean(window.Studio?.state.access);

function failed(what, error, key) {
  console.error(`SuperVidPlayer could not ${what}`, error);
  ui.toast(whatFailed(key, error), { type: "error" });
}
/** Runs `act(channel)` for someone who has a channel. */
async function withChannel(title, button, act) {
  try {
    await settings.ready;
    if (!settings.signedIn()) return void (await import("./svp-posts.js")).askSignIn(title, button);
    const channel = await myChannel();
    if (channel) await act(channel); else createChannel(button);
  } catch (error) { failed("open what was chosen in Create", error, "svpErrChannels"); }
}
const top = () => scrollTo({ top: 0, behavior: "instant" });
const studio = (action) => (button) => {
  if (inStudio() && action !== "post") return void window.Studio.upload.open(null, { kind: action === "short" ? "short" : "" });
  if (inStudio()) return void window.Studio.composer.open();
  return withChannel(t(action === "post" ? "svpPostSignIn" : "svpCreateSignIn"), button, () => { pages.go(pages.studio("", { create: action })); top(); });
};
const page = (address) => () => { pages.go(address()); top(); };
const post = (kind) => (button) => {
  if (inStudio() && !window.Studio.can("publish")) return void ui.toast(window.Studio.t("stErrForbidden"), { type: "error" });
  // svp-posts.js asks to sign in, or to make a channel. It opens anyway when the session ended.
  return import("./svp-posts.js").then((file) => file.openNewPost(kind, button)).catch((error) => failed("open the post", error, "svpErrMenu"));
};
const module = (file, act, key) => async (button) => { try { act(await import(file), button); } catch (error) { failed(`load ${file}`, error, key); } };

// id, icon, name, note, what it does, the organization's policy for it, and the Studio right it needs there
const POSTS = [["text", "type", "svpPostText"], ["image", "image", "svpPostImage"], ["poll", "chart-bar", "svpPostPoll"], ["quiz", "circle-help", "svpPostQuiz"], ["video", "clapperboard", "svpPostVideo"]];
const GROUPS = [
  ["svpVideos", [
    ["upload", "upload", "svpCreateUpload", "svpCreateUploadNote", studio("upload"), "uploads", "upload"],
    ["short", "zap", "svpCreateShort", "svpCreateShortNote", studio("short"), "uploads", "upload"],
    ["live", "radio-tower", "svpCreateLive", "svpCreateSoon", null, "liveStreaming"],
    ["clip", "scissors", "svpClipsCreate", "svpCreateClipNote", module("./svp-clip-editor.js", (file, button) => file.openClipEditor(null, {}, button), "svpErrOpenClip"), "clips"],
  ]],
  ["svpNtfPosts", [
    ["post", "square-pen", "svpCreatePost", "svpCreatePostNote", "group", "posts", "publish"],
    ["schedule", "calendar-clock", "svpCreateSchedule", "svpCreateScheduleNote", studio("post"), "posts", "publish"],
  ]],
  ["svpCreateMore", [
    ["playlist", "list-plus", "createPlaylist", "", module("./svp-playlists.js", (file, button) => file.create(button), "svpErrPlaylistNew"), "playlists"],
    ["feed", "rss", "svpCreateFeed", "", module("./svp-home.js", (file, button) => file.openFeed(null, button), "svpErrMenu")],
    ["captions", "captions", "svpCreateCaptions", "", (button) => withChannel(t("svpCreateSignIn"), button, page(() => pages.studio("subtitles"))), "", "captions"],
    ["music", "music", "svpCreateMusic", "", page(() => pages.studio("audio"))],
    ["channel", "user-round-plus", "svpChCreateTitle", "", async (button) => {
      await settings.ready;
      if (settings.signedIn()) createChannel(button); else (await import("./svp-posts.js")).askSignIn(t("svpCreateSignIn"), button);
    }, "createChannels"],
  ]],
];

function row(icon, name, note, tail) {
  const item = el("button", "mx-menu-item", [ui.icon(icon), el("span", "svp-menu-text", [el("span", "", t(name)), note ? el("span", "svp-menu-sub", t(note)) : null]), tail || null]);
  item.type = "button";
  item.setAttribute("role", "menuitem");
  return item;
}
/** Closes the menu, puts the focus back on the button, then does it. */
function choose(item, id, act) {
  item.addEventListener("click", () => {
    closeAll();
    const button = document.getElementById(id);
    button?.focus({ preventScroll: true });
    void act(button);
  });
}
function kinds(id) {
  const panel = el("div", "mx-menu svp-topbar-menu svp-more-group", POSTS.map(([kind, icon, name]) => {
    const item = row(icon, name);
    item.dataset.value = kind;
    choose(item, id, post(kind));
    return item;
  }));
  panel.setAttribute("role", "menu");
  panel.setAttribute("aria-label", t("svpPostKind"));
  return panel;
}
function build(id, own) {
  const panel = el("div", "mx-menu svp-topbar-menu svp-create-menu");
  panel.setAttribute("role", "menu");
  panel.setAttribute("aria-label", t("svpCreate"));
  for (const [title, options] of GROUPS) {
    const items = options.filter(([, , , , , policy, right]) => allowed(policy) && (!right || !inStudio() || window.Studio.can(right))).map(([key, icon, name, note, act]) => {
      const arrow = act === "group" && ui.icon("chevron-right");
      if (arrow) arrow.classList.add("svp-more-arrow", "mx-icon-flip");
      const item = row(icon, name, note, arrow);
      item.dataset.value = key;
      if (act === "group") bindGroup(item, () => own.layer, () => kinds(id));
      else if (act) choose(item, id, act);
      else item.setAttribute("aria-disabled", "true"); // live is coming
      return item;
    });
    if (!items.length) continue;
    const heading = el("h2", "svp-create-title", t(title));
    heading.id = `${id}-${title}-${Math.random().toString(36).slice(2)}`;
    const group = el("div", "svp-create-group", [heading, ...items]);
    group.setAttribute("role", "group");
    group.setAttribute("aria-labelledby", heading.id);
    panel.append(group);
  }
  return { panel };
}
for (const id of ["createBtn", "studioCreateBtn"]) bindTopbarButton(id, (own) => build(id, own));
