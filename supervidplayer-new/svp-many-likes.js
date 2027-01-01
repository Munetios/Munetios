/*!
 * New SuperVidPlayer likes and dislikes that can be used more than once, for videos whose creator turned on "Allow anyone
 * to like or dislike this video multiple times". Every click counts, and Remove like and Remove dislike take one of this
 * person's own away. The watch page and Shorts share it. Clicks that can't be saved stay too, only here.
 */
import { voter } from "./svp-comments.js";
import { request } from "./svp-search.js";
import { el } from "./svp-videos.js";
import { forgetVotes, freshVotes } from "./svp-votes.js";

const ui = window.MunetiosExpressive;
const OWN = { like: "ownLikes", dislike: "ownDislikes" };
const queues = new WeakMap();
const extras = new WeakMap(); // { like, dislike }: clicks the server didn't get
const extraOf = (video, side) => extras.get(video)?.[side] || 0;
const known = (value) => value !== null && value !== undefined;

/** How many likes ("like") or dislikes on this video are this person's. */
export const ownOf = (video, side) => Number(video[OWN[side]]) || 0;
export const removeLabel = (side) => (side === "like" ? "svpRemoveLike" : "svpRemoveDislike");
/** Clicks are still being saved, so counts from the server may be behind. */
export const busyMany = (video) => Boolean(queues.get(video)?.waiting);
/** A thumb with a minus sign. */
export function minusThumb(side) {
  const mark = el("i", "svp-minus-thumb", [ui.icon(side === "like" ? "thumbs-up" : "thumbs-down"), el("i", "", ui.icon("minus"))]);
  mark.setAttribute("aria-hidden", "true");
  return mark;
}
const choose = (video, side) => { video.selectedReaction = [side, video.selectedReaction, "like", "dislike"].find((value) => value && ownOf(video, value)) || null; };
const add = (video, side, by) => { if (known(video[`${side}Count`])) video[`${side}Count`] = Math.max(0, Number(video[`${side}Count`]) + by); };

/** The creator turned it on or off while this is open. `answer` has this person's own numbers, when the server sent them. */
export function manySetting(video, on, answer = null) {
  if (typeof on !== "boolean" || on === Boolean(video.multipleReactions)) return;
  video.multipleReactions = on;
  extras.delete(video);
  forgetVotes(video);
  if (answer) Object.assign(video, { selectedReaction: answer.selectedReaction, ownLikes: answer.ownLikes, ownDislikes: answer.ownDislikes });
  else if (on) for (const side of ["like", "dislike"]) video[OWN[side]] = Number(video.selectedReaction === side);
  else if (ownOf(video, "like") + ownOf(video, "dislike") > 1) Object.assign(video, { selectedReaction: null, ownLikes: 0, ownDislikes: 0 });
}
/** Newer counts from the server, with this person's clicks it didn't get on top. */
export function freshCounts(video, { likeCount, dislikeCount }) {
  if (video.multipleReactions) Object.assign(video, { likeCount: Math.max(0, likeCount + extraOf(video, "like")), dislikeCount: Math.max(0, dislikeCount + extraOf(video, "dislike")) });
  else freshVotes(video, { likeCount, dislikeCount });
}
/** Counts a click at once, and saves clicks one after another so none is lost. */
export async function rateMany(video, side, { remove = false, id, paint, message }) {
  if (remove && !ownOf(video, side)) return;
  const by = remove ? -1 : 1;
  const change = (amount, chosen) => { video[OWN[side]] = Math.max(0, ownOf(video, side) + amount); add(video, side, amount); choose(video, chosen); };
  const keep = (amount) => extras.set(video, { ...extras.get(video), [side]: extraOf(video, side) + amount });
  change(by, remove ? null : side);
  paint();
  if (remove && extraOf(video, side) > 0) return keep(-1); // the server never had this one
  let queue = queues.get(video);
  if (!queue) queues.set(video, queue = { waiting: 0, last: Promise.resolve(), answer: null });
  queue.waiting++;
  await (queue.last = queue.last.then(async () => {
    try { queue.answer = await request("/watch", { method: "POST", headers: voter(), body: { action: "reaction", videoId: id, reaction: side, ...(remove && { remove: true }) } }); }
    catch (error) {
      console.error(message, error);
      keep(by);
    }
    queue.waiting--;
    // Later clicks are already on screen, so only the last answer is shown
    if (!queue.waiting && queue.answer) {
      const { counts, multipleReactions, selectedReaction, ownLikes, ownDislikes } = queue.answer;
      if (!multipleReactions) extras.delete(video);
      Object.assign(video, { multipleReactions, selectedReaction, ownLikes: Math.max(0, (Number(ownLikes) || 0) + extraOf(video, "like")), ownDislikes: Math.max(0, (Number(ownDislikes) || 0) + extraOf(video, "dislike")) });
      if (known(video.likeCount)) freshCounts(video, counts);
      if (multipleReactions) choose(video, null);
      queue.answer = null;
    }
    paint();
  }));
}
