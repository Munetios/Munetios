/*!
 * New SuperVidPlayer: following games. Signed in it's on the account, and signed out it's in this browser.
 * Following or unfollowing one changes its buttons on every page, and sends "svp-game-follow-change" on document.
 */
import { request, whatFailed } from "./svp-search.js";
import { swapIcon, textButton, wordsOf } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const t = (key) => ui.t(key);

const FOLLOWS = "svp-guest-game-follows"; // signed out: [{ id, followedAt }], the newest first
function guestGames() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(FOLLOWS)); } catch { /* storage is blocked */ }
  return Array.isArray(saved) ? saved.filter((item) => item?.id) : [];
}
/** Does this browser follow it, signed out? */
export const guestFollowsGame = (id) => !settings.signedIn() && guestGames().some((item) => item.id === String(id));

/** A game's picture, which comes with SuperVidPlayer. */
export const gameArt = (url) => (typeof url === "string" && /^\/supervidplayer\/games\/art\/[\w.-]+$/.test(url) ? url : "");
export const gameAddress = (id) => window.SVPPages.explore({ topic: "game", game: id });

/** Every followed game, the one followed last first. */
export async function followedGames(signal) {
  await settings.ready;
  const apply = (values) => settings.apply(new URLSearchParams(values));
  if (settings.signedIn()) {
    const data = await request(`/games?${apply({ followed: "1" })}`, { signal });
    return data.followed === true ? data.games || [] : []; // an older server answers with every game
  }
  const saved = guestGames();
  const found = [];
  for (let at = 0; at < saved.length; at += 8) { // a few at a time
    found.push(...await Promise.all(saved.slice(at, at + 8).map((item) => request(`/games/${encodeURIComponent(item.id)}?${apply({})}`, { signal }).then(({ game }) => game, (error) => {
      if (error.status === 404) return null; // SafeVideo hides it
      throw error;
    }))));
  }
  return found.filter(Boolean);
}

const buttons = new Set(); // weak, so a page that's gone doesn't stay in memory
/** The Follow button of a game. `onChange(following)` runs when it changes, here or in another place. */
export function gameFollowButton(game, following, onChange) {
  const button = textButton("mx-btn", "plus", "");
  const state = { id: String(game.id), following: Boolean(following), draw() {
    button.setAttribute("aria-pressed", String(state.following));
    button.setAttribute("aria-label", `${t(state.following ? "svpGameFollowing" : "svpGameFollow")}: ${game.title}`);
    button.classList.toggle("mx-btn-filled", !state.following);
    swapIcon(button, state.following ? "check" : "plus");
    wordsOf(button).textContent = t(state.following ? "svpGameFollowing" : "svpGameFollow");
  }, set(on) {
    if (state.following === on) return;
    state.following = on;
    state.draw();
    onChange?.(on);
  } };
  button.svpGame = state; // lives as long as its button
  buttons.add(new WeakRef(state));
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      let on = !state.following;
      if (settings.signedIn()) on = (await request(`/games/${encodeURIComponent(game.id)}/follow`, { method: "POST", body: { follow: on } })).following;
      else localStorage.setItem(FOLLOWS, JSON.stringify([...(on ? [{ id: state.id, followedAt: new Date().toISOString() }] : []), ...guestGames().filter((item) => item.id !== state.id)]));
      for (const ref of buttons) {
        const other = ref.deref();
        if (!other) buttons.delete(ref);
        else if (other.id === state.id) other.set(on);
      }
      document.dispatchEvent(new CustomEvent("svp-game-follow-change", { detail: { id: state.id, following: on } }));
    } catch (error) {
      console.error("SuperVidPlayer could not follow the game", error);
      ui.toast(whatFailed("svpErrFollow", error), { type: "error" });
    }
    button.disabled = false;
  });
  state.draw();
  return button;
}
