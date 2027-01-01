/*!
 * New SuperVidPlayer: an internal testing mode, not a bug and not something people see.
 *
 * With testError() on, someone who opens Studio and goes back gets a mixed SuperVidPlayer, to check that nothing depends on a tidy page:
 *   - the top bar has only what the fallback in index.html has, plus Create, which opens the menu the previous SuperVidPlayer had
 *   - the sidebar mixes Studio's items with SuperVidPlayer's, in another order each time (ORDERS)
 *   - Munetios Account goes to the sign-in form, with the page from before still under it
 *   - the search box says "No searches yet", then suggests general words, and results stay a skeleton (svp-search.js and svp-results.js)
 * Pages that are loaded, Downloads and downloaded videos work as always. testError(false) puts everything back: every element is
 * the same one, only moved or hidden. Real connection problems never do any of this.
 */
import { closeAll, bindTopbarButton } from "./svp-popover.js";
import { el } from "./svp-videos.js";
import { showAsk, whatFailed } from "./svp-search.js";

const ui = window.MunetiosExpressive;
const pages = window.SVPPages;
const root = document.documentElement;
const t = (key, vars) => ui.t(key, vars);
const MIX = "data-svp-test-mix";
const OLD = "data-svp-test-old"; // the page from before, under the sign-in form
const testing = () => window.testError?.mode === "true" || window.simulateErrors?.mode === "true";
const mixed = () => root.hasAttribute(MIX);

// "-" is a line. Each time someone goes back, the next one shows. What isn't named goes at the end.
const ORDERS = [
  "switch home shorts explore followers profile history studio playlists later downloads clips liked - help settings reports - yours back guidelines account",
  "switch home followers history shorts studio explore downloads profile playlists - back yours settings later clips liked - account help guidelines reports",
  "back home explore switch shorts downloads history followers later - studio yours playlists profile account - settings liked clips help reports guidelines",
].map((order) => order.split(" "));
// Studio is a page of its own, so where someone was, and how many times, is kept for this tab
const note = (key, value) => { try { if (value === undefined) return sessionStorage.getItem(key); if (value === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, value); } catch { /* storage is blocked */ } return null; };
const [FROM, TIMES] = ["svp-mix-from-studio", "svp-mix-times"];
let times = Number(note(TIMES)) || 0;

/* ------------------------------------------------------------- the sidebar */
let kept = null; // its elements in their own order
const added = {};
function item(tag, icon, key, act) {
  const node = el(tag, "mx-sidebar-item", [ui.icon(icon), el("span", "mx-sidebar-text", t(key))]);
  node.setAttribute("data-mu-press", "");
  if (tag === "button") node.type = "button";
  if (act) node.addEventListener("click", act);
  return node;
}
function own() {
  if (added.switch) return;
  added.switch = item("button", "chevrons-up-down", "svpYcSwitch");
  added.switch.id = "svpMixChannelBtn";
  added.back = item("a", "arrow-left", "svpBackToSvp");
  added.back.href = pages.base;
  added.back.querySelector("icon").classList.add("mx-icon-flip");
  added.account = item("a", "circle-user", "svpMunetiosAccount", (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.button) return;
    event.preventDefault();
    event.stopImmediatePropagation(); // bootstrap.js would go there without the page from before
    const before = document.querySelector("[data-svp-route]:not([hidden])");
    pages.go(added.account.href.replace(location.origin, ""));
    if (before && before.dataset.svpRoute !== "signin") setTimeout(() => { before.hidden = false; before.setAttribute(OLD, ""); });
    scrollTo({ top: 0, behavior: "instant" });
  });
  added.account.href = pages.signin();
  added.account.dataset.svpOwnLink = ""; // svp-pages.js leaves it alone
}
function arrange(sidebar) {
  own();
  kept ??= [...sidebar.children];
  const left = new Set(kept), lines = kept.filter((node) => node.matches("hr"));
  const named = (name) => kept.find((node) => { const link = node.matches("a") ? node : node.querySelector(".svp-side-row a"); return link?.dataset.svpPageLink === name; });
  const order = times++;
  note(TIMES, String(times));
  const nodes = ORDERS[order % ORDERS.length].map((name) => (name === "-" ? lines.shift() : added[name] || named(name))).filter(Boolean);
  nodes.forEach((node) => left.delete(node));
  sidebar.replaceChildren(...nodes, ...left);
  ui.enhance(sidebar);
}
bindTopbarButton("svpMixChannelBtn", () => {
  const panel = el("div", "mx-menu svp-topbar-menu", el("p", "svp-side-empty", whatFailed("svpErrChannels", new TypeError("offline"))));
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", t("svpYcSwitch"));
  return { panel };
}, { keep: false });

/* ------------------------------------------------------------- the Create menu the previous SuperVidPlayer had */
const CREATE = "svpOldCreateBtn";
const chosen = (act) => async () => {
  const button = document.getElementById(CREATE);
  closeAll();
  button?.focus({ preventScroll: true });
  try { await act(button); } catch (error) { console.error("SuperVidPlayer could not open it", error); }
};
const ITEMS = [
  ["cloud-upload", "svpYcUpload", chosen(() => pages.go(pages.studio("", { upload: "1" })))],
  ["clapperboard", "svpPostYourVideos", chosen(() => pages.go(pages.yours()))],
  ["message-square-plus", "svpPostCreate", chosen(async (button) => (await import("./svp-posts.js")).openNewPost("text", button))],
  null,
  ["radio-tower", "svpCreateLive", null],
];
bindTopbarButton(CREATE, () => {
  const panel = el("div", "mx-menu svp-topbar-menu", ITEMS.map((one) => {
    if (!one) return el("hr", "mx-menu-sep");
    const [icon, key, act] = one;
    const node = el("button", "mx-menu-item", [ui.icon(icon), el("span", "", t(key)), act ? null : el("span", "mu-badge", t("svpCreateSoon"))]);
    node.type = "button";
    node.setAttribute("role", "menuitem");
    if (act) node.addEventListener("click", act); else node.setAttribute("aria-disabled", "true");
    return node;
  }));
  panel.setAttribute("role", "menu");
  panel.setAttribute("aria-label", t("svpCreate"));
  return { panel };
});

/* ------------------------------------------------------------- on and off */
function mix() {
  const sidebar = document.getElementById("svpNewSidebar");
  if (!sidebar) return;
  closeAll();
  root.setAttribute(MIX, "");
  arrange(sidebar);
  const create = document.getElementById("createBtn");
  if (create) create.id = CREATE; // its own menu isn't touched
  showAsk();
}
function restore() {
  if (!mixed()) return;
  closeAll();
  root.removeAttribute(MIX);
  document.getElementById("svpNewSidebar")?.replaceChildren(...kept);
  kept = null;
  times = 0;
  note(TIMES, null);
  const create = document.getElementById(CREATE);
  if (create) create.id = "createBtn";
  leaveOld();
  showAsk();
  document.dispatchEvent(new Event("svp-test-mix-end"));
}
function leaveOld() {
  for (const host of document.querySelectorAll(`[${OLD}]`)) { host.removeAttribute(OLD); host.hidden = host.dataset.svpRoute !== pages.page(); }
}
function moved() { if (pages.page() !== "signin") leaveOld(); }
/** This page shows: the first time, or again with Back. */
async function arrived() {
  if (pages.page() === "studio") return void note(FROM, "1");
  const from = note(FROM);
  note(FROM, null);
  if (!from || !testing()) return;
  await window.SuperVidPlayer?.ready; // the top bar and the sidebar
  mix();
}
void arrived();
addEventListener("pageshow", (event) => { if (event.persisted) void arrived(); });
document.addEventListener("svp-route-change", moved);
addEventListener("popstate", moved);
addEventListener("munetios-test-error-change", () => { if (!testing()) restore(); });
