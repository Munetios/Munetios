/*!
 * New SuperVidPlayer: what opens from a name in the comments. Who they are, when they joined, Follow, and what else they wrote
 * lately on the same channel's videos and posts (GET /comments/recent). A wrapper (svp-popover.js), not a dialog.
 */
import { followControls, followHeaders, followState, guestFollowing } from "./svp-follow.js";
import { closeLayer, layout, near, openLayer, toggle } from "./svp-popover.js";
import { request, timeAgo } from "./svp-search.js";
import { avatar, bone, channelAddress, count, el, goes, own, textButton, verified, watchLink } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const t = (key, vars) => ui.t(key, vars);

/** The name of who wrote `comment`. A new tab still opens their channel. `target` is what the comments are on. */
export function commentName(comment, { channelId, channelName, target }) {
  const address = channelAddress(comment.authorChannelId, comment.authorHandle);
  const link = el("a", "svp-channel-link", own(comment.authorName));
  link.href = address;
  link.dataset.svpOpens = "";
  link.setAttribute("aria-haspopup", "dialog");
  link.setAttribute("aria-expanded", "false");
  link.addEventListener("click", (event) => {
    if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    toggle(event, link, (focus) => open(link, comment, address, { channelId, channelName, target }, focus));
  });
  return link;
}

function open(link, comment, address, on, focus) {
  const life = new AbortController();
  const panel = el("div", "svp-popover svp-comment-card");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", comment.authorName);
  const joined = el("p", "svp-comment-card-quiet", bone("svp-bone is-name"));
  const act = el("div", "svp-follow");
  const list = el("ul", "svp-comment-card-list");
  const end = el("div", "svp-comment-card-end");
  const view = goes(el("a", "mx-btn", [ui.icon("square-user"), el("span", "", t("svpChViewChannel"))]), address, () => leave(address));
  const title = el("h3", "", t("svpCardRecent", { name: on.channelName || "" }));
  title.dir = "auto";
  panel.append(
    el("div", "svp-comment-card-who", [
      avatar(comment.authorName, comment.authorAvatar, "mx-avatar-md"),
      el("div", "svp-comment-card-name", [
        el("h2", "", [own(comment.authorName), comment.authorVerified ? verified() : null]),
        comment.authorHandle ? el("bdi", "svp-comment-card-quiet", `@${comment.authorHandle}`) : null,
        joined,
      ]),
    ]),
    el("div", "svp-comment-card-acts", [act, view]), title, list, end,
  );
  const layer = openLayer({ anchor: () => link, panel, place: near, focus, onClose: () => life.abort() });
  ui.enhance(panel);
  function leave(to) {
    closeLayer(layer);
    window.SVPPages.go(to);
    scrollTo({ top: 0, behavior: "instant" });
  }

  async function who() {
    try {
      const { channel } = await request(`/channel?${new URLSearchParams({ key: comment.authorChannelId, limit: "1" })}`, { headers: followHeaders(true), signal: life.signal });
      const since = channel.joinedAt && new Date(channel.joinedAt);
      const followers = el("span");
      joined.replaceChildren(...(since ? [`${t("svpChJoinedOn")} `, el("bdi", "", new Intl.DateTimeFormat(ui.locale, { dateStyle: "medium" }).format(since)), " · "] : []), followers);
      const state = followState({ id: channel.id, name: channel.name, following: Boolean(channel.following) || guestFollowing(channel.id), followers: channel.followerCount, level: channel.notificationLevel });
      const draw = () => { followers.textContent = Number.isFinite(state.followers) ? count(state.followers, "svpFollowersOne", "svpFollowersOther") : ""; };
      state.draws.add(draw);
      draw();
      if (!channel.isOwner) act.append(...followControls(state));
      ui.enhance(act);
    } catch (error) {
      if (life.signal.aborted) return;
      console.error("SuperVidPlayer could not load who wrote the comment", error);
      joined.textContent = t("svpCheckConnection");
    }
    layout();
  }

  let cursor = "";
  async function more() {
    end.replaceChildren(bone("svp-bone"), bone("svp-bone is-name"));
    try {
      const data = await request(`/comments/recent?${window.SVPSettings.comments(new URLSearchParams({ channelId: comment.authorChannelId, on: on.channelId, target: on.target, ...(cursor && { cursor }) }))}`, { signal: life.signal });
      cursor = data.nextCursor || "";
      list.append(...data.comments.map((item) => {
        const to = item.kind === "post" ? window.SVPPages.channel({ c: on.channelId, tab: "posts", post: item.targetId, comments: "1", lc: item.id }) : `${watchLink(item.targetId)}&lc=${encodeURIComponent(item.id)}`;
        const text = el("span", "svp-comment-card-text", item.content);
        text.dir = "auto";
        return el("li", "", goes(el("a", "svp-comment-card-item", [text, el("span", "svp-comment-card-quiet", [...(item.title ? [own(item.title), " · "] : []), timeAgo(item.createdAt)])]), to, () => leave(to)));
      }));
      const next = textButton("mx-btn mx-btn-text", "chevron-down", t("watchShowMore"));
      next.addEventListener("click", () => void more());
      end.replaceChildren(...(cursor ? [next] : list.childElementCount ? [] : [el("p", "svp-comment-card-quiet", t("svpCardNone"))]));
    } catch (error) {
      if (life.signal.aborted) return;
      console.error("SuperVidPlayer could not load the recent comments", error);
      const retry = textButton("mx-btn", "refresh-cw", t("svpRetry"));
      retry.addEventListener("click", () => void more());
      end.replaceChildren(el("p", "svp-comment-card-quiet", t("svpCommentsFailed")), retry);
    }
    ui.enhance(end);
    layout();
  }
  void who();
  void more();
}
