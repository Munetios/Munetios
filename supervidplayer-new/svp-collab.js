/*!
 * New SuperVidPlayer videos and Shorts with collaborators: the channel's place shows every channel on it, as one button. It opens a
 * dialog with all of them, the video's own first, each with Follow. Someone whose channel is there can take it off again.
 */
import { followControls, followState, guestFollowing } from "./svp-follow.js";
import { openDialog, request } from "./svp-search.js";
import { avatar, channelLink, channelPicture, confirm, count, el, own, textButton, verified } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const t = (key, vars) => ui.t(key, vars);

const everyone = (video) => [
  { channelId: video.channelId, name: video.channelName, username: video.channelHandle, profilePictureUrl: video.channelAvatar, verified: video.channelVerified, followerCount: video.channelFollowerCount, following: video.following, isOwn: video.channelOwn || video.isOwner, main: true },
  ...video.collaborators,
];
const nameList = (names) => { try { return new Intl.ListFormat(ui.locale, { type: "conjunction" }).format(names); } catch { return names.join(", "); } };

/** The channels of a video that has collaborators. `state` is the Follow state of its own channel; `left` runs when one leaves. */
export function collabButton(video, { size, state, left }) {
  const channels = everyone(video);
  const faces = el("span", "mx-avatar-group", channels.slice(0, 3).map((one) => avatar(one.name, one.profilePictureUrl, size))); // the names say who else
  faces.setAttribute("aria-hidden", "true");
  const names = own(nameList(channels.map((one) => one.name)));
  const button = el("button", "svp-collab-open", [faces, el("span", "svp-collab-words", [names, el("span", "svp-result-facts", t("detailsCollaborators"))]), ui.icon("chevron-right")]);
  button.type = "button";
  button.setAttribute("aria-haspopup", "dialog");
  button.addEventListener("click", () => openChannels(video, { state, left, returnTo: button }));
  return button;
}

function openChannels(video, { state: mainState, left, returnTo }) {
  const signedIn = window.SVPSettings.signedIn();
  const list = el("ul", "svp-collab-list", everyone(video).map((one) => {
    const followers = el("span", "svp-result-facts");
    const keep = (next) => {
      if (one.main) Object.assign(video, { following: next.following, channelFollowerCount: next.followers });
      else Object.assign(one, { following: next.following, followerCount: next.followers });
    };
    const state = one.main && mainState || followState({ id: one.channelId, name: one.name, following: one.following || guestFollowing(one.channelId), followers: one.followerCount }, keep);
    const draw = () => { followers.textContent = Number.isFinite(state.followers) ? count(state.followers, "svpFollowersOne", "svpFollowersOther") : ""; };
    state.draws.add(draw);
    draw();
    let act = one.isOwn ? null : el("div", "svp-follow", followControls(state));
    if (one.isOwn && !one.main && signedIn) {
      act = textButton("mx-btn", "user-minus", t("svpCollabLeave"));
      act.addEventListener("click", () => confirm({ id: "svpCollabLeaveModal", icon: "user-minus", title: t("svpCollabLeaveTitle"), body: t("svpCollabLeaveBody"), action: t("svpCollabLeave"), returnTo, fail: "svpErrSave", async act() {
        await request("/studio/collaborations", { method: "POST", body: { channelId: one.channelId, videoId: video.id, action: "decline" } });
        video.collaborators = video.collaborators.filter((other) => other !== one);
        left();
        ui.toast(t("svpCollabLeft"), { icon: "user-minus" });
      } }));
    }
    return el("li", "", [channelPicture(one.channelId, one.name, one.username, one.profilePictureUrl, "mx-avatar-md"), el("div", "svp-result-text", [el("div", "svp-watch-name", [channelLink(one.channelId, one.name, one.username), one.verified ? verified() : null]), followers]), act]);
  }));
  const modal = openDialog("svpCollaboratorsModal", "users", t("detailsCollaborators"), [list], [], returnTo);
  list.addEventListener("click", (event) => { if (event.target.closest("a")) window.MunetiosUI.closeModal(modal); });
}
