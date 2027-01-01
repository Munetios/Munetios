/*!
 * New SuperVidPlayer page scrollbar: a glass thumb over the page, with no strip beside it.
 * The page still scrolls by itself (wheel, keys, touch); this shows where it is, and can be dragged or clicked.
 * On touchscreens it only shows; swiping scrolls. A click on it isn't a click on the page (svp-popover.js), so wrappers stay open.
 * Scrollbars inside wrappers and lists are styled in index.html.
 */
(() => {
  "use strict";
  const page = document.documentElement;
  const bar = document.createElement("div");
  bar.className = "svp-scrollbar";
  bar.setAttribute("aria-hidden", "true"); // the keyboard and screen readers scroll the page itself
  const thumb = document.createElement("div");
  thumb.className = "svp-scrollbar-thumb";
  bar.append(thumb);

  let height = 0; // of the thumb
  let room = 0; // how far the thumb can move
  let queued = false;
  function draw() {
    queued = false;
    const hidden = page.scrollHeight - page.clientHeight; // how far the page can scroll
    bar.hidden = hidden < 2;
    if (bar.hidden) return;
    const track = bar.clientHeight;
    height = Math.max(56, (track * page.clientHeight) / page.scrollHeight);
    room = track - height;
    thumb.style.height = `${height}px`;
    thumb.style.transform = `translateY(${(room * Math.min(1, Math.max(0, scrollY / hidden)))}px)`;
  }
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(draw); } };
  const go = (top, behavior) => scrollTo({ top, behavior });

  let grabbed = null; // where on the thumb it's held
  bar.addEventListener("pointerdown", (event) => {
    if (event.button) return;
    event.preventDefault(); // keeps the focus where it is, and selects no text
    if (event.target !== thumb) {
      const down = event.clientY > thumb.getBoundingClientRect().top;
      go(scrollY + (down ? 1 : -1) * page.clientHeight * 0.9, window.SVPSettings.calm() ? "instant" : "smooth");
      return;
    }
    grabbed = event.clientY - thumb.getBoundingClientRect().top;
    bar.setPointerCapture(event.pointerId);
    bar.classList.add("is-dragging");
  });
  bar.addEventListener("pointermove", (event) => {
    if (grabbed === null || !room) return;
    const at = event.clientY - bar.getBoundingClientRect().top - grabbed;
    go((at / room) * (page.scrollHeight - page.clientHeight), "instant");
  });
  for (const type of ["pointerup", "pointercancel"]) bar.addEventListener(type, () => { grabbed = null; bar.classList.remove("is-dragging"); });

  document.body.append(bar);
  page.classList.add("svp-own-scrollbar"); // hides the browser's
  addEventListener("scroll", queue, { passive: true });
  addEventListener("resize", queue);
  const sizes = new ResizeObserver(queue);
  sizes.observe(document.body);
  sizes.observe(page);
  draw();
})();
