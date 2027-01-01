/*!
 * New SuperVidPlayer: when the session ended without anyone signing out here, like from another device, or while testError() is on.
 * Pages go on as signed in, and the server refuses what needs the account (401).
 *
 *   lost()                      the account doesn't answer, or its session ended
 *   keepChannel(channel)        remembers someone's own channel in this browser
 *   keptChannel(key)            that channel, the way a visitor sees it. With a key (an id or "@username"), only if it's that one.
 *   showSignedOut()             "You've been signed out", with Sign in
 */
import { openDialog } from "./svp-search.js";
import { el } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const pages = window.SVPPages;
const KEY = "svp-last-channel"; // svp-settings.js removes it when someone signs out
const SHOWN = ["id", "name", "username", "description", "profilePictureUrl", "avatar", "banner", "verified", "followerCount", "videoCount", "links"];

export const lost = () => pages.failing() || settings.invalid() || settings.remembered() && !settings.reachable();

export function keepChannel(channel) {
  const save = (values) => localStorage.setItem(KEY, JSON.stringify({ account: settings.accountId(), channel: values }));
  try {
    if (!channel?.id) return localStorage.removeItem(KEY);
    const values = Object.fromEntries(SHOWN.filter((name) => channel[name] !== undefined).map((name) => [name, channel[name]]));
    try { save(values); } catch { // its pictures can be too big to keep
      for (const name of ["profilePictureUrl", "avatar", "banner"]) if (/^data:/i.test(values[name] || "")) delete values[name];
      save(values);
    }
  } catch { /* storage is blocked or full */ }
}
export function keptChannel(key = "") {
  try {
    const { account, channel } = JSON.parse(localStorage.getItem(KEY)) || {};
    if (!channel?.id || settings.accountId() && account !== settings.accountId()) return null;
    const wanted = key.toLowerCase();
    return !wanted || [String(channel.id), `@${channel.username}`].some((one) => one.toLowerCase() === wanted) ? { ...channel, isOwner: false } : null;
  } catch { return null; }
}

export function showSignedOut() {
  const signIn = el("a", "mx-btn mx-btn-filled", [ui.icon("log-in"), el("span", "", ui.t("signIn"))]);
  signIn.href = pages.signin({ continue: location.pathname + location.search });
  const modal = openDialog("svpSignedOutModal", "log-out", ui.t("svpSignedOutTitle"), [el("p", "svp-search-explain", ui.t("svpSignedOutBody"))], [signIn], null);
  modal.querySelector(".mu-dialog-actions [data-mu-close]").textContent = ui.t("close");
}
