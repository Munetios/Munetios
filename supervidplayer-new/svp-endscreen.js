/*!
 * New SuperVidPlayer end screens: the videos, playlists, channels and links a creator put at the end of a video in Studio.
 *   loadEnds(video, signal)   what this viewer may see of them, from GET /end-screens
 *   endItem(item)             one of them, placed on the picture the way Studio showed it. Player.setEnds() draws them.
 */
import { followControls, followState, guestFollowing } from "./svp-follow.js";
import { request } from "./svp-search.js";
import { avatar, channelAddress, el, goes, own, picture, safeMedia, watch, watchLink } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;

export async function loadEnds(video, signal) {
  if (video.endScreensEnabled === false || !video.endScreens?.length) return [];
  const { items } = await request(`/end-screens?${settings.apply(new URLSearchParams({ video: video.id }))}`, { signal });
  return items || [];
}

const label = (text) => { const node = own(text); node.className = "svp-end-label"; return node; };
function link(kind, address, children, act) {
  return goes(el("a", `svp-end-item is-${kind}`, children), address, act);
}
export function endItem(item) {
  let node = null;
  if (item.video) {
    const { id, title, thumbnail } = item.video;
    node = link("video", watchLink(id), [picture(safeMedia(thumbnail), () => ui.icon("play")), label(title)], () => watch(id));
  } else if (item.playlist) {
    node = link("playlist", window.SVPPages.playlists({ list: item.playlist.id }), [ui.icon("list-video"), label(item.playlist.title)]);
  } else if (item.channel) {
    const { id, name, username, avatar: face, following, own: mine } = item.channel;
    const about = link("channel", channelAddress(id, username), [avatar(name, safeMedia(face), "mx-avatar-md"), label(name)]);
    if (item.type === "follow" && !mine) {
      const [button] = followControls(followState({ id, name, following: following || guestFollowing(id) }));
      about.className = "svp-end-who";
      node = el("div", "svp-end-item is-follow", [about, button]);
    } else node = about;
  } else if (/^https?:\/\//i.test(item.link?.url || "")) {
    node = el("a", "svp-end-item is-link", [ui.icon("link"), label(item.link.label)]);
    Object.assign(node, { href: item.link.url, target: "_blank", rel: "noopener noreferrer nofollow" });
  }
  if (!node) return null;
  for (const [name, value] of [["inset-inline-start", item.x], ["top", item.y], ["width", item.w], ["height", item.h]]) node.style.setProperty(name, `${Number(value) || 0}%`);
  return node;
}
