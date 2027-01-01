/*!
 * New SuperVidPlayer: putting the videos of a playlist, or of Watch later, in order. The handles move them: drag one, use
 * the arrow keys on it, or choose from its menu. `rows` has a .svp-pls-row for each video.
 *   moved()       draws what changed        save(ids)  sends the new order, with the videos that don't show, too
 *   failed(error) puts back what was saved  status     the element that says where a video went
 */
import { orderOf } from "./svp-lists.js";
import { menuButton, swapIcon } from "./svp-videos.js";

const t = (key, vars) => window.MunetiosExpressive.t(key, vars);

export function reorder(list, rows, { moved, save, failed, status }) {
  let timer = 0;
  let saving = Promise.resolve();
  const wanted = () => [...rows.children].map((row) => row.dataset.video);
  const same = (a, b) => a.length === b.length && a.every((item, index) => item === b[index]);
  function commit() {
    clearTimeout(timer);
    timer = 0;
    const shownIds = wanted();
    const before = orderOf(list);
    // Videos that don't show here keep their places
    const here = new Set(shownIds);
    let at = 0;
    const next = before.map((id) => (here.has(id) ? shownIds[at++] : id));
    if (same(before, next)) return saving;
    const byId = new Map(list.videos.map((video) => [String(video.id), video]));
    list.videos = next.filter((id) => byId.has(id)).map((id) => byId.get(id));
    if (list.allVideoIds) list.allVideoIds = next;
    moved();
    saving = saving.then(() => save(next)).catch(failed);
    return saving;
  }
  const say = (row) => { status.textContent = t("svpPlsPlace", { n: [...rows.children].indexOf(row) + 1, total: rows.childElementCount }); };
  /** Moves a row, and the others make room. */
  function move(row, to) {
    const all = [...rows.children];
    const from = all.indexOf(row);
    to = Math.max(0, Math.min(all.length - 1, to));
    if (to === from) return;
    const places = new Map(all.map((node) => [node, node.getBoundingClientRect().top]));
    const others = all.filter((node) => node !== row);
    // The row itself stays in the page, so its button keeps the focus
    if (to > from) row.before(...others.slice(from, to)); else row.after(...others.slice(to, from));
    glide(places);
    row.scrollIntoView({ block: "nearest", behavior: "instant" });
    say(row);
  }
  function glide(places) {
    if (window.SVPSettings.calm()) return;
    for (const [node, top] of places) {
      const by = top - node.getBoundingClientRect().top;
      if (by) node.animate([{ translate: `0 ${by}px` }, { translate: "0 0" }], { duration: 260, easing: "cubic-bezier(0.2, 0.9, 0.3, 1)" });
    }
  }
  const later = () => { clearTimeout(timer); timer = setTimeout(commit, 600); };

  function handle(video, row) {
    const place = () => [...rows.children].indexOf(row);
    const to = (at) => () => { move(row, at()); void commit(); };
    const last = () => rows.childElementCount - 1;
    const button = menuButton(t("playlistReorderHandle", { name: video.title || "" }), () => [
      place() > 0 && ["top", "arrow-up-to-line", "playlistMoveTop", to(() => 0)],
      place() > 0 && ["up", "arrow-up", "svpPlsMoveUp", to(() => place() - 1)],
      place() < last() && ["down", "arrow-down", "svpPlsMoveDown", to(() => place() + 1)],
      place() < last() && ["bottom", "arrow-down-to-line", "playlistMoveBottom", to(last)],
    ].filter(Boolean));
    button.classList.replace("svp-card-more", "svp-pls-handle");
    swapIcon(button, "grip-vertical");
    button.title = t("svpPlsDrag");
    button.addEventListener("keydown", (event) => {
      const at = { ArrowUp: place() - 1, ArrowDown: place() + 1, Home: 0, End: last() }[event.key];
      if (at === undefined || event.altKey || event.ctrlKey || event.metaKey || button.getAttribute("aria-expanded") === "true") return;
      event.preventDefault();
      event.stopPropagation();
      move(row, at);
      later();
    }, true);
    let dragged = false;
    button.addEventListener("click", (event) => { if (dragged) { dragged = false; event.preventDefault(); event.stopImmediatePropagation(); } }, true);
    button.addEventListener("pointerdown", (event) => {
      if (event.button || !event.isPrimary) return;
      dragged = false;
      drag(event, button, row, (pressed) => {
        dragged = true; // the click that comes when it's let go isn't one for the menu
        const over = () => setTimeout(() => { dragged = false; }, 80);
        if (pressed) addEventListener("pointerup", over, { once: true }); else over();
      });
    });
    return button;
  }
  function drag(start, button, row, done) {
    let y = start.clientY;
    let active = false;
    let frame = 0;
    let grab = 0; // from the pointer to the top of the row
    const end = new AbortController();
    const placeOf = (node) => rows.getBoundingClientRect().top + node.offsetTop - rows.offsetTop; // where it belongs, also while it glides
    function follow() {
      const edge = 110;
      const [high, low] = [90, innerHeight];
      const speed = y < high + edge ? (y - high - edge) / 7 : y > low - edge ? (y - low + edge) / 7 : 0;
      if (speed) scrollBy({ top: Math.max(-20, Math.min(20, speed)), behavior: "instant" });
      // The neighbors go around it, so the pointer stays on the same row
      const top = y - grab;
      const pass = (node, act) => { const places = new Map([[node, node.getBoundingClientRect().top]]); act(node); glide(places); };
      const half = (node) => placeOf(node) + node.offsetHeight / 2;
      while (row.previousElementSibling && top < half(row.previousElementSibling)) pass(row.previousElementSibling, (node) => row.after(node));
      while (row.nextElementSibling && top + row.offsetHeight > half(row.nextElementSibling)) pass(row.nextElementSibling, (node) => row.before(node));
      row.style.translate = `0 ${top - placeOf(row)}px`;
      frame = requestAnimationFrame(follow);
    }
    const stop = (keep) => {
      end.abort();
      if (!active) return;
      cancelAnimationFrame(frame);
      const top = row.getBoundingClientRect().top;
      row.style.translate = "";
      row.classList.remove("is-dragging");
      rows.classList.remove("is-sorting");
      document.documentElement.classList.remove("svp-is-sorting");
      if (!keep) {
        const byId = new Map([...rows.children].map((node) => [node.dataset.video, node]));
        const places = new Map([...rows.children].map((node) => [node, node.getBoundingClientRect().top]));
        places.set(row, top);
        rows.append(...from.map((id) => byId.get(id)));
        glide(places);
        return;
      }
      glide(new Map([[row, top]]));
      done();
      say(row);
      void commit();
    };
    const from = wanted();
    const { signal } = end;
    addEventListener("dragstart", (event) => event.preventDefault(), { signal, capture: true }); // the browser would drag the video's link
    addEventListener("pointermove", (event) => {
      if (event.pointerId !== start.pointerId) return;
      y = event.clientY;
      if (active || Math.abs(y - start.clientY) < 5) return;
      active = true;
      grab = start.clientY - row.getBoundingClientRect().top;
      row.classList.add("is-dragging");
      rows.classList.add("is-sorting");
      document.documentElement.classList.add("svp-is-sorting");
      follow();
    }, { signal });
    addEventListener("pointerup", (event) => { if (event.pointerId === start.pointerId) stop(true); }, { signal });
    addEventListener("pointercancel", (event) => { if (event.pointerId === start.pointerId) stop(false); }, { signal });
    addEventListener("keydown", (event) => { if (event.key === "Escape" && active) { event.preventDefault(); event.stopPropagation(); done(true); stop(false); } }, { signal, capture: true });
  }
  return { handle, saved: () => (timer ? commit() : saving) };
}
