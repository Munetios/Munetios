/*!
 * New SuperVidPlayer: Follow, and which of a channel's notifications someone gets. Signed in it's on the account, and
 * signed out it's in this browser, in the same format as the current SuperVidPlayer.
 *
 *   const state = followState({ id, name, following, followers, level }, onChange);
 *   box.append(...followControls(state));   // more than one place can show the same state
 *
 * Following or unfollowing changes every state for that channel, on every page, and sends "svp-follow-change" on document.
 */
import { closeLayer, near, openLayer, toggle } from "./svp-popover.js";
import { voter } from "./svp-comments.js";
import { request, whatFailed } from "./svp-search.js";
import { confirm, el, swapIcon, textButton, wordsOf } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const t = (key, vars) => ui.t(key, vars);

const FOLLOWS = "svp-guest-follows"; // signed out: [{ id, followedAt }]
const guestFollows = () => {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(FOLLOWS)); } catch { /* storage is blocked */ }
  return Array.isArray(saved) ? saved.filter((item) => item?.id) : [];
};
export const guestFollowing = (id) => !settings.signedIn() && guestFollows().some((item) => item.id === id);
function guestId() {
  let id = null;
  try { id = localStorage.getItem("svp-guest-id"); } catch { /* storage is blocked */ }
  if (/^guest:[a-z0-9-]{8,80}$/i.test(id || "")) return id;
  id = `guest:${crypto.randomUUID()}`;
  localStorage.setItem("svp-guest-id", id);
  return id;
}
/** Says who follows, when that isn't an account. Someone signed out who follows nobody stays unknown. */
/** Signed out, votes on posts use the same lasting id, so a browser votes once in a poll and sees its vote again later.
 *  `make`: someone is voting, so this browser gets one if it has none. */
export function postVoter(make = false) {
  if (settings.signedIn()) return {};
  try { if (make || localStorage.getItem("svp-guest-id")) return { "X-SVP-Guest-Id": guestId() }; } catch { /* storage is blocked: the vote counts for this visit */ }
  return voter();
}
export const followHeaders = (always = false) => (settings.signedIn() || !always && !guestFollows().length ? {} : { "X-SVP-Guest-Id": guestId() });

/* Signed out, the server keeps counting a browser's follows while it renews them, so they're renewed every 6 hours */
const RENEWED = "svp-guest-follows-renewed";
let renewing = null;
function renew(force) {
  let last = 0;
  try { last = Number(localStorage.getItem(RENEWED)) || 0; } catch { /* storage is blocked */ }
  if (!force && Date.now() - last < 6 * 3600 * 1000) return null;
  return (renewing ||= (async () => {
    const data = await request("/guest/follows", { method: "POST", headers: followHeaders(true), body: { channelIds: guestFollows().map((item) => item.id) } });
    if (data.signedIn || !Array.isArray(data.following)) return;
    // Channels that are gone leave the list. One followed while this was on its way stays.
    localStorage.setItem(FOLLOWS, JSON.stringify(guestFollows().filter((item) => data.following.includes(item.id) || Date.parse(item.followedAt) > Date.now() - 60000)));
    localStorage.setItem(RENEWED, String(Date.now()));
  })().finally(() => { renewing = null; }));
}
/** Asks /followers or /followers/latest: for the account, or for the channels followed in this browser. */
export async function askFollowed(path, values, signal) {
  await settings.sure();
  const guest = !settings.signedIn();
  if (guest && !guestFollows().length) return { channels: [], videos: [], posts: [] };
  const ask = () => request(`${path}?${settings.apply(new URLSearchParams(values))}`, { headers: followHeaders(), signal });
  if (guest) await renew(false)?.catch((error) => console.error("SuperVidPlayer could not renew the followed channels", error));
  const data = await ask();
  if (!guest || path !== "/followers" || data.channels?.length) return data;
  await renew(true); // the server forgot this browser's follows
  return ask();
}
/** Did this channel upload in the last 24 hours? */
export const isNew = (channel) => Date.now() - Date.parse(channel.lastUploadAt) < 24 * 60 * 60 * 1000;

const states = new Set(); // weak, so a page that's gone doesn't stay in memory
function everywhere(from, changes) {
  for (const ref of states) {
    const state = ref.deref();
    if (!state) states.delete(ref);
    else if (state !== from && String(state.id) === String(from.id)) state.change(changes);
  }
}

const LEVELS = { all: { icon: "bell-ring", key: "svpNotifyAll" }, few: { icon: "bell", key: "svpNotifyFew" }, none: { icon: "bell-off", key: "svpNotifyNone" } };
const levelOf = (value) => (Object.hasOwn(LEVELS, value) ? value : "few");
/** `level` is undefined when it isn't known yet: see loadLevel. */
export function followState(values, onChange) {
  const state = { ...values, draws: new Set(), change(changes) {
    Object.assign(state, changes);
    for (const draw of state.draws) draw();
    onChange?.(state);
  } };
  states.add(new WeakRef(state));
  return state;
}
export async function loadLevel(state, signal) {
  if (!state.following || state.level) return;
  try {
    const { channel } = await request(`/channel?${new URLSearchParams({ key: state.id, limit: "1" })}`, { headers: followHeaders(true), signal });
    if (channel?.following && !state.level) state.change({ level: levelOf(channel.notificationLevel) });
  } catch (error) { if (!signal.aborted) console.error("SuperVidPlayer could not load the notification choice", error); }
}

/** The Follow button, and the bell that shows beside it for someone who follows. */
export function followControls(state) {
  const button = textButton("mx-btn", "user-plus", "");
  const bell = el("button", "mx-icon-btn svp-follow-bell", ui.icon("bell"));
  bell.type = "button";
  bell.dataset.svpOpens = "";
  bell.setAttribute("aria-haspopup", "menu");
  bell.setAttribute("aria-expanded", "false");

  const draw = () => {
    const level = LEVELS[levelOf(state.level)];
    button.classList.toggle("mx-btn-filled", !state.following);
    button.setAttribute("aria-pressed", String(Boolean(state.following)));
    swapIcon(button, state.following ? "user-check" : "user-plus");
    wordsOf(button).textContent = t(state.following ? "svpChFollowing" : "svpChFollow");
    bell.hidden = !state.following;
    swapIcon(bell, level.icon);
    bell.title = t(level.key);
    bell.setAttribute("aria-label", `${t("svpChNotifyLevel")}: ${t(level.key)}`);
  };
  state.draws.add(draw);
  draw();

  bell.addEventListener("click", (event) => toggle(event, bell, (focus) => {
    const panel = el("div", "mx-menu svp-topbar-menu svp-follow-menu");
    panel.setAttribute("role", "menu");
    panel.setAttribute("aria-label", t("svpChNotifyLevel"));
    const layer = openLayer({ anchor: () => bell, panel, place: near });
    panel.append(...Object.entries(LEVELS).map(([value, { icon, key }]) => {
      const item = textButton("mx-menu-item", icon, t(key));
      item.setAttribute("role", "menuitemradio");
      item.setAttribute("aria-checked", String(value === levelOf(state.level)));
      item.dataset.value = value;
      item.addEventListener("click", async () => {
        closeLayer(layer, true);
        const before = levelOf(state.level);
        if (value === before) return;
        state.change({ level: value });
        try {
          await request("/channel/follow", { method: "POST", headers: followHeaders(true), body: { channelId: state.id, action: "level", level: value } });
          everywhere(state, { level: value });
          ui.toast(t(key), { icon });
        } catch (error) {
          console.error("SuperVidPlayer could not change the channel’s notifications", error);
          state.change({ level: before });
          ui.toast(whatFailed("svpErrNotify", error), { type: "error" });
        }
      });
      return item;
    }));
    ui.enhance(panel);
    if (focus) panel.querySelector('[aria-checked="true"]').focus({ preventScroll: true });
  }));

  // Following didn't work: it says so under the button, and tries again from there
  function showProblem(focus) {
    const title = el("h3", "", t("svpErrSomething")), text = el("p", "", t("svpErrFollowThis"));
    const again = textButton("mx-btn mx-btn-filled", "refresh-cw", t("svpTryAgain"));
    const panel = el("div", "mx-menu svp-topbar-menu svp-follow-problem", [ui.icon("circle-alert"), el("div", "", [title, text]), again]);
    panel.setAttribute("role", "alertdialog");
    title.id = `svpFollowProblem-${Math.random().toString(36).slice(2)}`;
    text.id = `${title.id}-text`;
    panel.setAttribute("aria-labelledby", title.id);
    panel.setAttribute("aria-describedby", text.id);
    const layer = openLayer({ anchor: () => button, panel, place: near });
    again.addEventListener("click", async () => {
      again.disabled = true;
      panel.setAttribute("aria-busy", "true");
      try {
        await change(true);
        closeLayer(layer, true);
      } catch (error) { console.error("SuperVidPlayer could not follow the channel", error); }
      again.disabled = false;
      panel.removeAttribute("aria-busy");
    });
    ui.enhance(panel);
    if (focus) again.focus({ preventScroll: true });
  }

  async function change(on) {
    const { channel } = await request("/channel/follow", { method: "POST", headers: followHeaders(true), body: { channelId: state.id, action: on ? "follow" : "unfollow" } });
    if (!settings.signedIn()) localStorage.setItem(FOLLOWS, JSON.stringify([...guestFollows().filter((item) => item.id !== state.id), ...(on ? [{ id: state.id, followedAt: new Date().toISOString() }] : [])]));
    const known = Number.isFinite(Number(state.followers ?? NaN));
    const changes = {
      following: on,
      level: on ? levelOf(channel?.notificationLevel) : undefined,
      followers: Number.isFinite(Number(channel?.followerCount ?? NaN)) ? Number(channel.followerCount) : known ? Math.max(0, Number(state.followers) + (on ? 1 : -1)) : state.followers,
    };
    state.change(changes);
    everywhere(state, changes);
    document.dispatchEvent(new CustomEvent("svp-follow-change", { detail: { id: state.id, following: on } }));
  }
  button.addEventListener("click", async (event) => {
    if (state.following) {
      return confirm({ id: "svpUnfollowModal", icon: "user-minus", title: t("svpChUnfollowTitle", { name: state.name }), body: t("svpChUnfollowBody"), action: t("svpChUnfollow"), returnTo: button, fail: "svpErrFollow", act: () => change(false) });
    }
    button.disabled = true;
    try { await change(true); } catch (error) {
      console.error("SuperVidPlayer could not follow the channel", error);
      button.disabled = false;
      if (button.isConnected) showProblem(event.isTrusted);
    }
    button.disabled = false;
  });
  return [button, bell];
}
