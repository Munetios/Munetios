/*!
 * New SuperVidPlayer likes and dislikes, on videos, Shorts, comments and posts, where everyone has one.
 * A click shows at once. If it can't be saved it stays, only here, and every click after it adds one more: two clicks on
 * Dislike add two. The next click that can be saved shows what the server has again.
 * (svp-many-likes.js is for videos whose creator allows more than one.)
 *
 *   vote(item, side, { fields: { like: "likeCount", dislike: "dislikeCount" }, send, paint, message })
 *     send(next)   saves it (null takes it back), and may return { answer, counts } with the server's own numbers
 *     Resolves to `answer` when it was saved and nothing was clicked since.
 */
const states = new WeakMap();
const bump = (item, field, by) => { if (item[field] !== null && item[field] !== undefined) item[field] = Math.max(0, Number(item[field]) + by); };
/** One click: the same side again takes it back, unless clicks add up. */
function press(item, fields, side, adds) {
  const was = item.selectedReaction ?? null;
  if (!adds && was !== null) bump(item, fields[was], -1);
  if (adds || was !== side) bump(item, fields[side], 1);
  item.selectedReaction = !adds && was === side ? null : side;
}
/** What the server has, with the clicks it didn't get on top. */
function redo(item, { base, fields, kept }) {
  Object.assign(item, base);
  kept.forEach((side, index) => press(item, fields, side, index > 0));
}
export async function vote(item, side, { fields, send, paint, message }) {
  let state = states.get(item);
  if (!state) states.set(item, state = { fields, kept: [], waiting: 0, turn: 0, base: null });
  const { kept } = state, adds = kept.length > 0;
  if (!state.waiting && !adds) state.base = { ...Object.fromEntries(Object.values(fields).map((field) => [field, item[field]])), selectedReaction: item.selectedReaction ?? null };
  press(item, fields, side, adds);
  paint();
  if (adds && state.base.selectedReaction === side) return void kept.push(side); // the server has this one: sending it again would take it back
  const next = item.selectedReaction, turn = ++state.turn;
  let saved = null;
  state.waiting++;
  try {
    saved = await send(next) || {};
    kept.length = 0;
    const { base } = state;
    if (base.selectedReaction !== next) {
      if (base.selectedReaction !== null) bump(base, fields[base.selectedReaction], -1);
      if (next !== null) bump(base, fields[next], 1);
      base.selectedReaction = next;
    }
    Object.assign(base, saved.counts);
    if (turn === state.turn) Object.assign(item, base);
  } catch (error) {
    console.error(message, error);
    kept.push(side);
  }
  state.waiting--;
  if (states.get(item) !== state) return; // the creator changed the setting meanwhile
  if (!state.waiting && kept.length) redo(item, state);
  paint();
  if (saved && turn === state.turn) return saved.answer;
}
/** Newer counts from the server. Clicks it didn't get stay on top. */
export function freshVotes(item, counts) {
  const state = states.get(item);
  if (state?.waiting) return;
  if (!state?.kept.length) return void Object.assign(item, counts);
  Object.assign(state.base, counts);
  redo(item, state);
}
export const forgetVotes = (item) => states.delete(item);
