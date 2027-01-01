/*!
 * New SuperVidPlayer wrappers: the panels and menus that open next to a button (never modals).
 *
 * A person's click on the button opens it, and another click closes it. A click made by a script (element.click())
 * only ever opens: it never closes anything, so scripts can have several open at once, and clicking the same button
 * again opens another copy in the same place (not for the app launcher or voice search).
 * Different wrappers stay open together, side by side where there's room. Clicking in one that's covered brings it forward.
 * A person's click outside closes them all, and a click on a button closes what it opened. Escape closes the newest one.
 * NotComeOne: only Escape and a close button close them.
 *
 * A closed one stays in the page, hidden, until its button is gone. With `keep`, opening it again shows the same element as
 * long as a new one would say the same, so changes made to it in DevTools are still there (see svp-keep.js).
 */
const staysOpen = /notcomeone/i.test(navigator.userAgent);
const layers = []; // open ones, from back to front
const openers = new Set(); // ids of what opens them in the top bar
/** A click in this element isn't a click outside. The same goes for elements with data-svp-opens. */
export const markOpener = (id) => openers.add(id);
const MARGIN = 8;
const ITEMS = ".mx-menu-item:not([hidden]):not(:disabled)";

const isRtl = (node) => getComputedStyle(node).direction === "rtl";
const clamp = (value, low, high) => Math.max(low, Math.min(value, high));
const childrenOf = (layer) => layers.filter((other) => other.parent === layer);
const contains = (layer, target) => layer.panel.contains(target) || childrenOf(layer).some((child) => contains(child, target));

let pointer = "mouse"; // some browsers don't say on the click itself
addEventListener("pointerdown", (event) => { pointer = event.pointerType; }, true);
const clickedBy = (event) => (event.detail === 0 ? "keyboard" : event.pointerType || pointer);

const root = (layer) => { while (layer.parent) layer = layer.parent; return layer; };
const isInside = (layer, ancestor) => { for (; layer; layer = layer.parent) if (layer === ancestor) return true; return false; };

// Where a layer ends up, even while it's still growing into place
function boxOf({ panel }) {
  const left = parseFloat(panel.style.left);
  const top = parseFloat(panel.style.top);
  return { left, top, right: left + panel.offsetWidth, bottom: top + panel.offsetHeight };
}
const overlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

// Stacks the layers in order, and fades the ones that something else covers so text never shows through text
function arrange() {
  layers.forEach((layer, index) => {
    layer.panel.style.zIndex = 1100 + index;
    layer.panel.classList.toggle("is-covered", !layer.panel.classList.contains("is-inline") && layers.slice(index + 1)
      .some((other) => !other.panel.classList.contains("is-inline") && !isInside(other, layer) && overlap(boxOf(layer), boxOf(other))));
  });
}

function below(layer) {
  const { panel } = layer;
  const wide = layer.under?.(); // centered under this and as wide, or under its button
  const rect = (wide || layer.anchor()).getBoundingClientRect();
  if (wide) panel.style.width = `${Math.min(Math.max(rect.width, 440), innerWidth - 2 * MARGIN)}px`;
  const width = panel.offsetWidth;
  const top = rect.bottom + (layer.parent ? 4 : 12);
  const left = wide ? rect.left + (rect.width - width) / 2 : isRtl(layer.anchor()) ? rect.left : rect.right - width;
  let x = clamp(left, MARGIN, Math.max(MARGIN, innerWidth - width - MARGIN));
  if (!layer.parent) {
    const first = copiesOf(layer.anchor())[0];
    const others = layers.slice(0, layers.indexOf(layer)).filter((other) => !other.parent && other.anchor() !== layer.anchor()).map(boxOf);
    if (first !== layer) x = parseFloat(first.panel.style.left); // a copy goes right on top of the first one
    else if (others.length) x = beyond(x, width, others) ?? x; // no room beside the others: it goes on top
  }
  panel.style.left = `${x}px`;
  // A menu inside a panel moves up to fit; a panel under the top bar scrolls instead
  // Under the phone search bar, what the keyboard covers doesn't count
  const bottom = wide && visualViewport?.scale === 1 ? Math.min(innerHeight, visualViewport.offsetTop + visualViewport.height) : innerHeight;
  panel.style.maxHeight = `${bottom - (layer.parent ? 2 * MARGIN : top + MARGIN)}px`;
  panel.style.top = `${layer.parent ? clamp(top, MARGIN, Math.max(MARGIN, innerHeight - panel.offsetHeight - MARGIN)) : top}px`;
}

/** For a menu on a card: right under its button, or above it when there's more room there. */
export function near(layer) {
  const { panel } = layer;
  const rect = layer.anchor().getBoundingClientRect();
  if (!rect.width && panel.style.top) return; // the button is hidden for now: stays where it is
  const scrolled = [panel, ...panel.children].map((node) => [node, node.scrollTop]); // measuring would lose it
  const room = { below: innerHeight - rect.bottom - 2 * MARGIN, above: rect.top - 2 * MARGIN };
  panel.style.maxHeight = "";
  const up = panel.scrollHeight > room.below && room.above > room.below;
  panel.style.maxHeight = `${Math.max(180, up ? room.above : room.below)}px`;
  const width = panel.offsetWidth;
  panel.style.left = `${clamp(isRtl(layer.anchor()) ? rect.left : rect.right - width, MARGIN, Math.max(MARGIN, innerWidth - width - MARGIN))}px`;
  // Always on the screen, even when the button is partly off it
  panel.style.top = `${clamp(up ? rect.top - panel.offsetHeight - 4 : rect.bottom + 4, MARGIN, Math.max(MARGIN, innerHeight - panel.offsetHeight - MARGIN))}px`;
  for (const [node, top] of scrolled) if (node.scrollTop !== top) node.scrollTop = top;
}

// The nearest free spot next to the wrappers that are open already
function beyond(x, width, others) {
  const free = (at) => at >= MARGIN && at + width <= innerWidth - MARGIN && others.every((box) => at >= box.right || at + width <= box.left);
  return [x, ...others.flatMap((box) => [box.left - width - MARGIN, box.right + MARGIN])].filter(free)
    .sort((a, b) => Math.abs(a - x) - Math.abs(b - x))[0];
}

function place(layer) {
  if (!layer.anchor()?.isConnected) closeLayer(layer);
  else layer.place(layer);
  arrange();
}

// Buttons also move without any scrolling, for example when something above them finishes loading. Wrappers go with them.
let following = 0;
const spot = (layer) => { const rect = layer.anchor()?.getBoundingClientRect(); return rect ? [rect.left, rect.top, rect.width, rect.height, layer.panel.scrollHeight, layer.panel.offsetHeight].map(Math.round).join() : ""; };
function follow() {
  cancelAnimationFrame(following);
  if (!layers.length) return;
  following = requestAnimationFrame(() => {
    for (const layer of [...layers]) {
      if (!layers.includes(layer) || layer.spot === spot(layer)) continue;
      if (layer.anchor()?.closest(`[data-svp-route][hidden], .svp-watch-page [hidden]${document.documentElement.dataset.svpPage === "watch" ? "" : ", .svp-watch-page"}`)) closeLayer(layer); // its page or tab was left
      else place(layer);
      layer.spot = spot(layer);
    }
    follow();
  });
}

/* ------------------------------------------------------------- closed ones, kept hidden */
const closed = new Map(); // a button, or the id of one in the top bar -> its layer
const keyOf = (button) => (openers.has(button?.id) ? button.id : button);
// What a panel says when it's new, without its ids and the choices in it: those are brought up to date
const PASSING = / (?:id|for|aria-(?:labelledby|controls|describedby|pressed|checked|selected|expanded)|tabindex|disabled|style)="[^"]*"/g;
export const signOf = (panel) => `${document.documentElement.lang} ${panel.outerHTML.replace(PASSING, "")}`;
const CHOICES = "[aria-pressed], [aria-checked], [aria-selected], input, button";
function sameChoices(from, to) {
  const [now, before] = [from, to].map((panel) => [...panel.querySelectorAll(CHOICES)]);
  if (now.length !== before.length) return;
  now.forEach((node, index) => {
    const old = before[index];
    for (const name of ["aria-pressed", "aria-checked", "aria-selected"]) if (node.hasAttribute(name)) old.setAttribute(name, node.getAttribute(name));
    old.disabled = node.disabled;
    if (["checkbox", "radio"].includes(node.type)) old.checked = node.checked;
  });
}
function forget(key) { closed.get(key)?.panel.remove(); closed.delete(key); }
function tidy() { for (const key of [...closed.keys()]) if (key instanceof Element && !key.isConnected) forget(key); }

/** Closes a layer and everything opened from it. */
export function closeLayer(layer, returnFocus = false) {
  if (!layers.includes(layer)) return;
  for (const child of childrenOf(layer)) closeLayer(child);
  layers.splice(layers.indexOf(layer), 1);
  const anchor = layer.anchor();
  const hadFocus = layer.panel.contains(document.activeElement);
  if (!anchor?.isConnected || copiesOf(anchor).length) layer.panel.remove();
  else {
    layer.panel.hidden = true;
    const key = keyOf(anchor);
    if (closed.get(key) !== layer) forget(key);
    closed.set(key, layer);
  }
  tidy();
  if (anchor) describe(anchor);
  arrange();
  layer.onClose?.();
  if (returnFocus || hadFocus) anchor?.focus({ preventScroll: true });
}

/** Closes menus whose button is gone, for example after a list was drawn again. */
export function closeOrphans() {
  for (const layer of [...layers]) if (!layer.anchor()?.isConnected) closeLayer(layer);
}

const copiesOf = (button) => layers.filter((layer) => layer.anchor() === button);
function closeCopies(button, returnFocus) {
  for (const layer of copiesOf(button).reverse()) closeLayer(layer, returnFocus);
}

// Tells assistive technology what the button has open
function describe(button) {
  const open = copiesOf(button);
  button.setAttribute("aria-expanded", String(open.length > 0));
  if (open.length) button.setAttribute("aria-controls", open.map((layer) => layer.panel.id).join(" "));
  else button.removeAttribute("aria-controls");
}

/** Closes every wrapper, for example before a dialog opens. */
export function closeAll(returnFocus) {
  for (const layer of [...layers].reverse()) closeLayer(layer, returnFocus);
}

document.addEventListener("svp-link-chosen", () => closeAll()); // a link in a menu opened a page in place

/** An id for a copy: the plain one if it's free. */
export function uniqueId(base) {
  return document.getElementById(base) ? `${base}-${++sequence}` : base;
}

let sequence = 0;
/** The layer may be the one from before, with `keep`: use layer.panel, not the panel that was passed. */
export function openLayer({ anchor, panel, parent = null, place: placing = below, under, onClose, focus, keep = false }) {
  tidy();
  const key = keyOf(anchor());
  const before = copiesOf(anchor()).length ? null : closed.get(key);
  const sign = keep && signOf(panel);
  if (before && sign && before.sign === sign) {
    sameChoices(panel, before.panel);
    before.parent = parent;
    return show(before, focus);
  }
  if (before) forget(key);
  panel.id ||= `svpLayer${++sequence}`;
  panel.classList.add("svp-layer");
  return show({ anchor, panel, parent, place: placing, under, onClose, sign }, focus);
}
function show(layer, focus) {
  const { anchor, panel } = layer;
  closed.delete(keyOf(anchor()));
  panel.hidden = false;
  // In full screen, only what's inside the player can be seen
  const host = document.fullscreenElement || document.querySelector(".svp-player.is-page-full") || document.body;
  if (panel.parentElement !== host) host.append(panel);
  layers.push(layer);
  place(layer);
  layer.spot = spot(layer);
  follow();
  describe(anchor());
  if (focus) focusInto(panel);
  return layer;
}

export function focusInto(panel) {
  const target = panel.querySelector("[data-autofocus]") || panel.querySelector(`${ITEMS}[aria-checked="true"]`) || panel.querySelector(ITEMS) || panel;
  if (target === panel) panel.tabIndex = -1;
  target.focus({ preventScroll: true });
  if (target !== panel) target.scrollIntoView({ block: "nearest" });
}

/** What a click on a button does. `open(focus)` opens one. */
export function toggle(event, button, open, copies = true) {
  if (!copiesOf(button).length) open(event.isTrusted);
  else if (!event.isTrusted) { if (copies) open(false); }
  else if (!staysOpen) closeCopies(button, true);
}

/**
 * Opens layers from a top bar button, found by its id, since the top bar can be replaced while they're open.
 * `build(own)` makes one copy; own.layer is its layer. What it returns with `live: true` always keeps itself up to date
 * after onOpen(), so it's never made again. `keep: false` makes a new one every time. `under` returns an element to open under, instead of the button. Returns `close`, which closes every copy.
 */
export function bindTopbarButton(id, build, { copies = true, under, keep = true } = {}) {
  markOpener(id);
  const find = () => document.getElementById(id);
  const close = (returnFocus) => { const button = find(); if (button) closeCopies(button, returnFocus); };
  function open(focus) {
    const before = copiesOf(find()).length ? null : closed.get(id);
    if (before?.made.live && before.lang === document.documentElement.lang) {
      show(before, focus);
      return before.made.onOpen?.();
    }
    const own = { layer: null, close };
    const made = build(own);
    const layer = own.layer = openLayer({ anchor: find, panel: made.panel, under, focus, onClose: made.onClose, keep });
    layer.made ||= made;
    layer.lang = document.documentElement.lang;
    layer.made.onOpen?.();
  }
  document.addEventListener("click", (event) => {
    const button = event.target.closest?.(`#${id}`);
    if (button) toggle(event, button, open, copies);
  });
  document.addEventListener("svp-component-ready", () => {
    const button = find();
    if (!button || !copiesOf(button).length) return;
    describe(button);
    copiesOf(button).forEach(place);
  });
  return { close };
}

/* ------------------------------------------------------------- groups: a menu inside a menu */
const roomy = () => innerWidth >= 760;

// Beside the menu, on the side with room, and never on top of another open group. On phones it unfolds under its item.
function beside(layer) {
  const { panel } = layer;
  const item = layer.anchor();
  const inline = !roomy();
  panel.classList.toggle("is-inline", inline);
  if (inline) {
    panel.removeAttribute("style");
    if (panel.parentElement !== layer.parent.panel) item.after(panel);
    return;
  }
  if (panel.parentElement !== document.body) document.body.append(panel);
  const first = copiesOf(item)[0];
  if (first !== layer) { // a copy goes right on top of the first one
    panel.style.left = first.panel.style.left;
    panel.style.top = first.panel.style.top;
    panel.style.maxHeight = first.panel.style.maxHeight;
    return;
  }
  const menu = boxOf(layer.parent);
  const rowTop = menu.top + item.offsetTop - layer.parent.panel.scrollTop;
  panel.style.maxHeight = `${Math.min(560, innerHeight - 2 * MARGIN)}px`;
  const width = panel.offsetWidth;
  const height = panel.offsetHeight;
  const top = clamp(rowTop - MARGIN, MARGIN, Math.max(MARGIN, innerHeight - height - MARGIN));
  const before = { x: menu.left - width - MARGIN, step: -1 };
  const after = { x: menu.right + MARGIN, step: 1 };
  const fits = ({ x }) => x >= MARGIN && x + width <= innerWidth - MARGIN;
  const side = [before, after].find(fits) || before;
  const others = childrenOf(layer.parent).filter((other) => other.anchor() !== item && layers.indexOf(other) < layers.indexOf(layer))
    .map(boxOf);
  let x = side.x;
  for (let moved = true; moved;) {
    moved = false;
    for (const rect of others) {
      if (x < rect.right && x + width > rect.left && top < rect.bottom && top + height > rect.top) {
        x = side.step < 0 ? rect.left - width - MARGIN : rect.right + MARGIN;
        moved = true;
      }
    }
  }
  if (!fits({ x })) x = side.x; // no room left: the newest one goes on top
  panel.style.left = `${clamp(x, MARGIN, Math.max(MARGIN, innerWidth - width - MARGIN))}px`;
  panel.style.top = `${top}px`;
}

/**
 * Makes a menu item open a group.
 * Hovering shows it and leaving hides it. A script's click opens it (another one opens a copy) and keeps it open until
 * a person clicks outside, or hovers it again and leaves. Touch and keyboard clicks open and close it.
 */
export function bindGroup(item, parentLayer, build) {
  const open = () => copiesOf(item).length > 0;
  let kept = false;
  let timer = 0;
  item.setAttribute("aria-haspopup", "menu");
  item.setAttribute("aria-expanded", "false");
  const group = { get kept() { return kept; } };

  function show(keep, focus, copy = false) {
    kept = keep;
    if (open() && !copy) { if (focus) focusInto(copiesOf(item).at(-1).panel); return; }
    const panel = build();
    const layer = openLayer({ anchor: () => item, panel, parent: parentLayer(), place: beside, focus, keep: true });
    layer.group = group;
    layer.panel.addEventListener("pointerenter", enter);
    layer.panel.addEventListener("pointerleave", leave);
  }
  function enter(event) {
    if (event.pointerType !== "mouse") return;
    clearTimeout(timer);
    // One group at a time follows the pointer; the ones a script opened stay
    if (!staysOpen) for (const other of childrenOf(parentLayer())) if (other.group !== group && !other.group?.kept) closeLayer(other);
    show(false, false);
  }
  function leave(event) {
    if (event.pointerType !== "mouse" || kept || staysOpen) return;
    clearTimeout(timer);
    timer = setTimeout(() => { if (!kept) closeCopies(item); }, 250); // time to cross the gap
  }
  item.addEventListener("pointerenter", enter);
  item.addEventListener("pointerleave", leave);
  item.addEventListener("click", (event) => {
    clearTimeout(timer);
    if (!event.isTrusted) return show(true, false, true);
    const by = clickedBy(event);
    if (by === "mouse") return show(false, false); // hovering already shows it
    if (open() && !staysOpen) closeCopies(item, true);
    else show(true, by === "keyboard");
  });
  item.addEventListener("keydown", (event) => {
    if (event.key !== (isRtl(item) ? "ArrowLeft" : "ArrowRight")) return;
    event.preventDefault();
    event.stopPropagation();
    show(true, true);
  });
  return group;
}

/* ------------------------------------------------------------- closing and keys, for all of them */
document.addEventListener("click", (event) => {
  if (!event.isTrusted || staysOpen || event.target.closest?.(".mu-toast-stack, .svp-scrollbar, .mu-picker")) return;
  const { target } = event;
  const clicked = layers.findLast((layer) => layer.panel.contains(target));
  const outside = !clicked && !target.closest?.("[data-svp-opens]") && ![...openers].some((id) => target.closest?.(`#${id}`));
  for (const layer of [...layers].reverse()) {
    if (!layers.includes(layer)) continue;
    // A click elsewhere in the same wrapper closes the menus and groups in it
    const leftBehind = layer.parent && clicked && root(clicked) === root(layer)
      && !copiesOf(layer.anchor()).some((copy) => contains(copy, target)) && !layer.anchor().contains(target);
    if (outside || leftBehind) closeLayer(layer);
  }
}, true);

// Pressing a covered wrapper brings it, and what it opened, to the front
document.addEventListener("pointerdown", (event) => {
  const pressed = layers.findLast((layer) => layer.panel.contains(event.target));
  if (!pressed || !root(pressed).panel.classList.contains("is-covered")) return;
  const family = layers.filter((layer) => root(layer) === root(pressed));
  layers.push(...layers.splice(0).filter((layer) => !family.includes(layer)), ...family);
  arrange();
}, true);

// On window, so a dialog behind doesn't close as well
addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.isComposing || !layers.length || document.querySelector(".mu-picker")) return; // a color picker closes itself first
  event.preventDefault();
  event.stopImmediatePropagation();
  closeLayer(layers.at(-1), true);
}, true);

let typed = "";
let typedAt = 0;
document.addEventListener("keydown", (event) => {
  const menu = event.target.closest?.('.svp-layer[role="menu"]');
  if (!menu || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  const layer = layers.find((entry) => entry.panel === menu);
  // A group unfolded inside its menu (phones) keeps its own items
  const items = [...menu.querySelectorAll(ITEMS)].filter((item) => item.closest('[role="menu"]') === menu && item.getClientRects().length);
  const index = items.indexOf(event.target.closest(ITEMS));
  let next;
  if (event.key === "ArrowDown") next = items[(index + 1) % items.length];
  else if (event.key === "ArrowUp") next = items[(index - 1 + items.length) % items.length];
  else if (event.key === "Home") next = items[0];
  else if (event.key === "End") next = items.at(-1);
  else if (event.key === (isRtl(menu) ? "ArrowRight" : "ArrowLeft") && layer?.group) return event.preventDefault(), closeLayer(layer, true);
  else if (event.key === "Tab") { if (layer && !staysOpen) closeLayer(layer, true); return; }
  else if (event.key.length === 1 && event.key.trim()) { // type the start of a name to jump to it
    const now = Date.now();
    typed = now - typedAt < 800 ? typed + event.key : event.key;
    typedAt = now;
    const from = typed.length > 1 ? index : index + 1;
    const locale = document.documentElement.lang || undefined;
    next = [...items.slice(from), ...items.slice(0, from)]
      .find((item) => item.textContent.trim().slice(0, typed.length).localeCompare(typed, locale, { sensitivity: "base" }) === 0);
  }
  if (!next) return;
  event.preventDefault();
  next.focus();
});

/** Places everything again, for example after a wrapper's contents changed size. */
export function layout() { for (const layer of [...layers]) place(layer); }
addEventListener("resize", layout);
visualViewport?.addEventListener("resize", layout);
addEventListener("scroll", (event) => {
  // Scrolling a panel moves the buttons in it, so only what those buttons opened follows
  const target = event.target.nodeType === 1 ? event.target : null;
  for (const layer of [...layers]) if (!target || !layer.panel.contains(target) && layer.anchor()?.closest(".svp-layer") === target.closest(".svp-layer")) place(layer);
}, { capture: true, passive: true });
