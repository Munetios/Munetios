/*!
 * Remote-control focus for the TV app (tv-focus.js).
 * A layer (page, dialog, player) holds [data-row] groups. Left and right move inside a row, up and down move between
 * rows, and each row remembers its last item. [data-grid] rows also move up and down inside themselves.
 */
(() => {
  "use strict";
  const remembered = new WeakMap();
  const shown = node => !node.hidden && !node.disabled && node.getClientRects().length > 0;
  const items = row => [...row.querySelectorAll("[data-item]")].filter(shown);
  const rows = layer => [...layer.querySelectorAll("[data-row]")].filter(row => shown(row) && items(row).length);
  const center = node => { const box = node.getBoundingClientRect(); return [box.left + box.width / 2, box.top + box.height / 2]; };
  function focus(node, instant = false) {
    if (!node) return false;
    node.focus({ preventScroll: true });
    const row = node.closest("[data-row]");
    if (row) remembered.set(row, node);
    // The parts at the top of a page (chips, hero, search, channel) always show the page from its top
    const top = node.closest("[data-scroll-top]") && node.closest("[data-tv-page]");
    if (top) { top.scrollTo({ top: 0, behavior: instant ? "auto" : "smooth" }); node.closest("[data-row]")?.scrollTo?.({ left: node.offsetLeft - 200, behavior: instant ? "auto" : "smooth" }); }
    else if (!node.closest("[data-tv-rail]")) node.scrollIntoView({ block: "center", inline: "nearest", behavior: instant ? "auto" : "smooth" });
    return true;
  }
  function enter(row, from, instant) {
    const list = items(row), last = remembered.get(row);
    if (last && list.includes(last) && !row.hasAttribute("data-grid")) return focus(last, instant);
    const current = row.querySelector('[data-item][aria-current="page"], [data-item][aria-checked="true"], [data-item][data-first]');
    if (current && shown(current)) return focus(current, instant);
    if (!from) return focus(list[0], instant);
    const [x, y] = center(from);
    return focus(list.reduce((best, node) => { const [nx, ny] = center(node), score = Math.abs(nx - x) + Math.abs(ny - y) * 3; return !best || score < best.score ? { node, score } : best; }, null).node, instant);
  }
  function first(layer) { const row = rows(layer).find(item => item.hasAttribute("data-start")) || rows(layer)[0]; return row ? enter(row, null, true) : false; }
  // direction: "left" | "right" | "up" | "down". Returns false when there is nothing that way.
  function move(layer, direction, instant = false) {
    const active = document.activeElement;
    const row = layer.contains(active) ? active.closest("[data-row]") : null;
    if (!row) return first(layer);
    const list = items(row), index = list.indexOf(active);
    const rtl = document.documentElement.dir === "rtl", vertical = row.hasAttribute("data-vertical");
    if (vertical ? direction === "up" || direction === "down" : direction === "left" || direction === "right") {
      const step = (direction === "right" || direction === "down" ? 1 : -1) * (rtl && !vertical ? -1 : 1);
      const next = list[index + step];
      // The edge of a grid line is an edge, not the next line
      if (next && (vertical || !row.hasAttribute("data-grid") || Math.abs(center(next)[1] - center(active)[1]) < 20)) return focus(next, instant);
      if (!vertical) return false;
    }
    if (direction === "left" || direction === "right") return false;
    if (row.hasAttribute("data-grid")) {
      const [x, y] = center(active);
      const line = list.map(node => ({ node, at: center(node) })).filter(({ at }) => direction === "down" ? at[1] > y + 20 : at[1] < y - 20);
      if (line.length) {
        const near = Math.min(...line.map(({ at }) => Math.abs(at[1] - y)));
        return focus(line.filter(({ at }) => Math.abs(at[1] - y) < near + 20).sort((a, b) => Math.abs(a.at[0] - x) - Math.abs(b.at[0] - x))[0].node, instant);
      }
    }
    const all = rows(layer), target = all[all.indexOf(row) + (direction === "down" ? 1 : -1)];
    return target ? enter(target, active, instant) : false;
  }
  window.TVFocus = Object.freeze({ focus, first, move, enter, rows, items });
})();
