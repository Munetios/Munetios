/*!
 * New SuperVidPlayer sidebar: the followed channels that uploaded most recently, then the followed games, under Followers. bootstrap.js loads it
 * after the sidebar, which works without it.
 * Channels that are live come first and open their live video. A dot marks one with a video from the last 24 hours, and
 * Followers has a dot while there's something new since someone last opened that page.
 * A channel or game that's still the same keeps its element, so what someone changed in the browser's tools stays.
 */
import { askFollowed, isNew } from "./svp-follow.js";
import { followedGames, gameAddress, gameArt } from "./svp-game-follow.js";
import { avatar, bone, channelAddress, el, own, picture, textButton, watchLink } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const pages = window.SVPPages;
const t = (key) => ui.t(key);
const SHOWN = 5; // the newest ones; Show all has everyone
const STALE = 5 * 60 * 1000;
const SEEN = "svp-followers-seen"; // when someone last opened Followers

export default function setup(sidebar) {
  const box = sidebar.querySelector("#svpSideFollowers .svp-side-panel-inner");
  const main = sidebar.querySelector('[data-svp-page-link="followers"]');
  let loading = null;
  let loadedAt = 0;
  let newest = 0; // when the newest video came out

  function mark() {
    if (pages.page() === "followers") try { localStorage.setItem(SEEN, String(Date.now())); } catch { /* storage is blocked */ }
    let seen = 0;
    try { seen = Number(localStorage.getItem(SEEN)) || 0; } catch { /* storage is blocked */ }
    main.querySelector(".svp-side-dot")?.remove();
    if (newest > seen && pages.page() !== "followers") main.append(dot());
  }
  function dot() {
    const node = el("span", "svp-side-dot");
    node.setAttribute("role", "img");
    node.setAttribute("aria-label", t("svpSideNewVideo"));
    return node;
  }
  function item(href, children) {
    const link = el("a", "mx-sidebar-item svp-side-follow", children);
    link.href = href;
    link.dataset.svpSideLink = "";
    link.setAttribute("data-mu-press", "");
    return link;
  }
  function channelItem(channel) {
    const live = Boolean(channel.live && channel.liveVideoId);
    const name = own(channel.name);
    const link = item(live ? watchLink(channel.liveVideoId) : channelAddress(channel.id, channel.username), [
      avatar(channel.name, channel.profilePictureUrl, "mx-avatar-sm"), el("span", "mx-sidebar-text", name),
      live ? el("span", "svp-side-live", t("live")) : isNew(channel) ? dot() : null,
    ]);
    link.dataset.channel = channel.id;
    return link;
  }
  function gameItem(game) {
    const link = item(gameAddress(game.id), [el("span", "svp-ex-game-icon", picture(gameArt(game.icon), () => ui.icon("gamepad-2"))), el("span", "mx-sidebar-text", own(game.title))]);
    link.dataset.game = game.id;
    return link;
  }
  /** The same element for what hasn't changed; only new or different ones are made. */
  const kept = new Map();
  function reuse(key, data, make) {
    const sign = JSON.stringify([ui.locale, data]), before = kept.get(key);
    if (before?.sign === sign) return before.node;
    const node = make();
    kept.set(key, { sign, node });
    return node;
  }
  function place(nodes) {
    if (nodes.length === box.children.length && nodes.every((node, index) => node === box.children[index])) return;
    box.replaceChildren(...nodes);
  }
  const words = (...keys) => el("p", "svp-side-empty", keys.map((key) => t(key)).join(" "));

  async function refresh() {
    loading?.abort();
    const mine = loading = new AbortController();
    const signal = () => AbortSignal.any([mine.signal, AbortSignal.timeout(60000)]);
    await settings.ready;
    if (mine.signal.aborted) return;
    if (!box.querySelector(".svp-side-follow")) box.replaceChildren(...Array.from({ length: 3 }, () => el("span", "svp-side-bone", [bone("mx-avatar mx-avatar-sm"), bone("svp-bone")])));
    try {
      const asked = followedGames(signal()).catch((error) => {
        if (!mine.signal.aborted) console.error("SuperVidPlayer could not load the followed games", error);
        return [];
      });
      let { channels = [] } = await askFollowed("/followers/latest", { limit: String(SHOWN) }, signal());
      if (!channels.length) ({ channels = [] } = await askFollowed("/followers", {}, signal())); // they haven't uploaded anything yet
      const games = await asked;
      if (mine.signal.aborted) return;
      loadedAt = Date.now();
      newest = Math.max(0, ...channels.map((channel) => Date.parse(channel.lastUploadAt) || 0));
      const all = channels.length ? "channels" : "games";
      place(channels.length || games.length
        ? [...channels.slice(0, SHOWN).map((channel) => reuse(`c${channel.id}`, [channel.name, channel.username, channel.profilePictureUrl, channel.live && channel.liveVideoId, isNew(channel)], () => channelItem(channel))),
          ...games.slice(0, SHOWN).map((game) => reuse(`g${game.id}`, [game.title, game.icon], () => gameItem(game))),
          reuse("all", all, () => item(pages.followers({ show: all }), [ui.icon("list"), el("span", "mx-sidebar-text", t("svpSideShowAll"))]))]
        : [words("svpNoFollowedChannels")]);
      ui.enhance(box);
      mark();
    } catch (error) {
      if (mine.signal.aborted) return;
      console.error("SuperVidPlayer could not load the followed channels", error);
      if (box.querySelector(".svp-side-follow")) return; // the ones from before stay
      const retry = textButton("mx-sidebar-item", "refresh-cw", t("svpRetry"));
      retry.addEventListener("click", () => void refresh());
      box.replaceChildren(words("svpErrChannels", "svpTryAgain"), retry);
      ui.enhance(box);
    }
  }

  document.addEventListener("svp-follow-change", () => void refresh());
  document.addEventListener("svp-game-follow-change", () => void refresh());
  document.addEventListener("svp-blocked-change", () => void refresh());
  document.addEventListener("svp-route-change", mark);
  addEventListener("popstate", mark);
  addEventListener("munetios-test-error-change", () => { if (!box.querySelector(".svp-side-follow")) void refresh(); }); // the ones that are here stay
  document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - loadedAt > STALE) void refresh(); });
  let account = null;
  void settings.ready.then(() => {
    account = settings.accountId();
    document.addEventListener("svp-settings-change", () => {
      if (settings.accountId() === account) return;
      account = settings.accountId();
      box.replaceChildren();
      kept.clear();
      newest = 0;
      void refresh();
    });
  });
  void refresh();
}
