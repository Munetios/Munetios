/*!
 * New SuperVidPlayer: reading and changing playlists. Signed in they're on the account, and signed out they're in this
 * browser, in the same format as the current SuperVidPlayer. Watch later has the id "WL" in addresses.
 * Every change sends "svp-playlists-change" on document.
 */
import { request } from "./svp-search.js";
import { guestLists, listSnapshot, safeMedia, saveGuestList } from "./svp-videos.js";

const settings = window.SVPSettings;
export const LATER = "WL";
export const listId = (list) => (list.watchLater ? LATER : String(list.id));
export const listTitle = (list) => (list.watchLater ? window.MunetiosExpressive.t("watchLater") : list.title || list.name || "");
/** Its own picture, or null. */
export const listPicture = (list) => (/^data:image\/(png|jpeg|webp|gif);base64,/i.test(list.thumbnail || "") ? list.thumbnail : safeMedia(list.thumbnail)) || null;

const ORDERS = {
  title: (a, b) => String(a.title).localeCompare(String(b.title)),
  newest: (a, b) => String(b.publishedAt || b.createdAt).localeCompare(String(a.publishedAt || a.createdAt)),
  popular: (a, b) => (Number(b.viewCount) || 0) - (Number(a.viewCount) || 0),
};
function fromGuest(list) {
  const videos = [...(list.videos || [])];
  if (ORDERS[list.sort]) videos.sort(ORDERS[list.sort]);
  return { ...list, videos, visibility: "private", isOwner: true, videoCount: videos.length, totalDuration: videos.reduce((sum, video) => sum + (Number(video.durationSeconds) || 0), 0) };
}
const isGuests = (id) => !settings.signedIn() && (id === LATER || String(id).startsWith("guest-"));
const later = () => guestLists()[LATER] || { id: LATER, title: "", videos: [], watchLater: true, sort: "manual" };
const slow = (signal) => AbortSignal.any([signal, AbortSignal.timeout(60000)].filter(Boolean));
const ask = async (values, signal) => request(`/playlists?${settings.apply(new URLSearchParams(values))}`, { signal: slow(signal) });
const changed = () => document.dispatchEvent(new Event("svp-playlists-change"));
async function send(body) {
  const data = await request("/playlists", { method: "POST", body, signal: slow() });
  changed();
  return data;
}

/** { later, mine }: Watch later, and someone's own playlists. */
export async function loadMine(signal) {
  await settings.sure();
  if (!settings.signedIn()) return { later: fromGuest(later()), mine: Object.values(guestLists()).filter((list) => !list.watchLater).map(fromGuest) };
  const [first, mine] = await Promise.all([ask({ watchLater: "1" }, signal), ask({ mine: "1" }, signal)]);
  return { later: first.playlist, mine: mine.playlists || [] };
}
/** Playlists saved from other channels. */
export async function loadSaved(signal) {
  await settings.sure();
  return settings.signedIn() ? (await ask({ saved: "1" }, signal)).playlists || [] : [];
}
export async function loadList(id, signal) {
  if (id === LATER || String(id).startsWith("guest-")) await settings.sure();
  else await settings.ready;
  if (!isGuests(id)) {
    const { playlist } = await ask(id === LATER ? { watchLater: "1" } : { id }, signal);
    if (!playlist) throw new Error("The server sent no playlist");
    return playlist;
  }
  const list = id === LATER ? later() : guestLists()[id];
  if (!list) throw Object.assign(new Error("This browser doesn't have that playlist"), { status: 404 });
  return fromGuest(list);
}

/** `values`: title, description, visibility, sort, thumbnail and videos. */
export async function createList({ videos = [], sort = "manual", ...values }) {
  if (settings.signedIn()) {
    const { playlist } = await send({ action: "create", ...values, videoIds: videos.map((video) => String(video.id)) });
    return sort === "manual" ? playlist : (await send({ action: "update", id: playlist.id, sort })).playlist;
  }
  const id = `guest-${crypto.randomUUID()}`;
  saveGuestList(id, () => videos.map(listSnapshot), values.title, { ...values, sort, visibility: "private" });
  changed();
  return fromGuest(guestLists()[id]);
}
/** Changes a playlist, or its order with `videoIds`, and returns it. */
export async function updateList(list, { videoIds, ...values }) {
  const id = listId(list);
  if (!isGuests(id)) return (await send({ action: "update", id: list.id, ...values, ...(videoIds && { videoIds }) })).playlist;
  saveGuestList(id, (videos) => (videoIds ? videoIds.map((one) => videos.find((video) => video.id === one)).filter(Boolean) : videos), "", values);
  changed();
  return loadList(id);
}
/** Everyone's ids in its own order, also of videos that aren't available. */
export const orderOf = (list) => (list.allVideoIds || list.videos.map((video) => video.id)).map(String);
/** Takes videos out of a playlist. */
export async function removeFromList(list, videoIds) {
  const id = listId(list);
  const gone = new Set(videoIds.map(String));
  if (isGuests(id)) { saveGuestList(id, (videos) => videos.filter((video) => !gone.has(video.id))); return changed(); }
  const body = (ids) => ({ ...(list.watchLater ? { action: "watch-later", remove: true } : { action: "remove", id: list.id }), videoId: ids[0], videoIds: ids });
  const { playlist } = await send(body([...gone]));
  // An older server only takes the first one
  for (const one of orderOf(playlist)) if (gone.has(one)) await send(body([one]));
}
/** Puts videos that were just removed back where they were. `order` is the one from before. */
export async function putBackInList(list, videos, order) {
  const id = listId(list);
  const back = videos.map((video) => String(video.id));
  if (isGuests(id)) {
    saveGuestList(id, (now) => {
      const all = [...now.filter((one) => !back.includes(one.id)), ...videos.map(listSnapshot)];
      return [...order.map((one) => all.find((item) => item.id === one)).filter(Boolean), ...all.filter((item) => !order.includes(item.id))];
    });
    return changed();
  }
  const { playlist } = await send({ ...(list.watchLater ? { action: "watch-later" } : { action: "add", id: list.id }), videoId: back[0], videoIds: back });
  const now = orderOf(playlist);
  await send({ action: "update", id: playlist.id, videoIds: [...order.filter((one) => now.includes(one)), ...now.filter((one) => !order.includes(one))] });
}
export async function deleteList(list) {
  if (!isGuests(listId(list))) return void await send({ action: "delete", id: list.id });
  const lists = guestLists();
  delete lists[list.id];
  localStorage.setItem("svp-guest-playlists", JSON.stringify(lists));
  changed();
}
/** A private copy for this person. */
export async function copyList(list, title) {
  if (settings.signedIn()) return (await send({ action: "copy", id: list.id, title, visibility: "private" })).playlist;
  return createList({ title, description: list.description || "", videos: list.videos, thumbnail: listPicture(list) });
}
/** Saves someone else's public playlist, or stops. */
export async function keepList(list, on) {
  return (await send({ action: on ? "save" : "unsave", id: list.id })).saved;
}
