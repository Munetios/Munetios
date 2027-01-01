/*!
 * New SuperVidPlayer: changes made in DevTools stay.
 *
 * Pages, wrappers, menus and dialogs stay in the page when they're left or closed, hidden, and the same element comes back
 * (svp-popover.js, openDialog in svp-search.js, and the pages do that). When something has to be made again, because its
 * details changed or it's about something else, this file puts back the text that was edited in DevTools.
 *
 * Editing text in the Elements panel changes the text node itself. SuperVidPlayer always replaces text nodes instead, so
 * the two can't be mixed up. Edits last until the page is loaded again.
 */
(() => {
  "use strict";
  const edits = new Set(); // { scope, path, from, to, at, node }
  const known = new WeakMap(); // text node -> its edit
  const addresses = new WeakMap(); // page -> the address it shows
  const here = () => location.pathname + location.search;

  /** What an element belongs to: a dialog, a wrapper, a page at an address, or the site around them. */
  function scopeOf(node) {
    const root = node.parentElement?.closest(".mu-modal, .svp-layer, [data-svp-route], #svpWatch") || document.body;
    if (root.matches(".mu-modal")) return { root, name: `dialog ${root.id.split("-instance-")[0]}` };
    if (root.matches(".svp-layer")) return { root, name: `wrapper ${root.getAttribute("aria-label") || root.id.replace(/[-\d]+$/, "")} ${root.className.replace(/\b(is-|mx-|mu-)\S+/g, "").trim()}` };
    if (root === document.body) return { root, name: "site" };
    if (!root.hidden) addresses.set(root, here());
    return { root, name: `page ${root.dataset.svpRoute || root.id} ${addresses.get(root) || ""}` };
  }
  // Where a text is, without the classes that only say what's going on
  function pathOf(node, root) {
    const steps = [];
    for (let at = node.parentElement; at && at !== root; at = at.parentElement) {
      const { video, post, comment, channel, value, part } = at.dataset;
      steps.push([at.localName, ...[...at.classList].filter((name) => !/^(is-|has-|mu-press|mu-ripple)/.test(name)).sort(), video || post || comment || channel || value || part || at.getAttribute("value") || at.getAttribute("href") || ""].join("."));
    }
    return steps.join(" ");
  }
  function textsAt(root, path) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const found = [];
    while (walker.nextNode()) if (pathOf(walker.currentNode, root) === path) found.push(walker.currentNode);
    return found;
  }

  function remember({ target: node, oldValue }) {
    if (!node.isConnected || node.nodeType !== Node.TEXT_NODE || node.data === oldValue || node.parentElement?.isContentEditable) return;
    // The browser adds to texts while it reads the page, and blank space isn't an edit
    if (document.readyState === "loading" || !node.data.trim() && !oldValue.trim()) return;
    const edit = known.get(node);
    if (edit) {
      edit.to = node.data;
      if (edit.to === edit.from) { edits.delete(edit); known.delete(node); }
      return;
    }
    const { root, name } = scopeOf(node);
    const path = pathOf(node, root);
    const same = textsAt(root, path).filter((other) => other === node || other.data === oldValue);
    const made = { scope: name, path, from: oldValue, to: node.data, at: same.indexOf(node), node: new WeakRef(node) };
    edits.add(made);
    known.set(node, made);
  }
  function putBack(added) {
    const roots = new Map();
    for (const node of added) {
      if (!node.isConnected) continue;
      const inside = node.nodeType === Node.ELEMENT_NODE ? [node, ...node.querySelectorAll(".mu-modal, .svp-layer, [data-svp-route], #svpWatch")] : [node];
      for (const one of inside) { const { root, name } = scopeOf(one.firstChild || one); roots.set(root, name); }
    }
    for (const [root, name] of roots) {
      for (const edit of edits) {
        if (edit.scope !== name) continue;
        if (root.contains(edit.node.deref() || null)) continue; // the edited one is still there
        const texts = textsAt(root, edit.path);
        const text = texts.filter((one) => one.data === edit.from)[edit.at];
        if (!text) continue;
        text.data = edit.to;
        known.set(text, edit);
        edit.node = new WeakRef(text);
      }
    }
  }
  const observer = new MutationObserver((records) => {
    const added = [];
    for (const record of records) {
      if (record.type === "characterData") remember(record);
      else if (edits.size) added.push(...record.addedNodes);
    }
    if (!added.length) return;
    putBack(added);
    observer.takeRecords(); // the ones just made here
  });
  observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, characterDataOldValue: true });

  // Which address each page shows, so an edit made to a hidden one belongs to the right address
  const note = () => { for (const page of document.querySelectorAll("[data-svp-route]:not([hidden]), #svpWatch:not([hidden])")) addresses.set(page, here()); };
  document.addEventListener("svp-route-change", () => setTimeout(note));
  addEventListener("popstate", () => setTimeout(note));

  // What's closed is only kept: nothing in it can be used, also not by a script
  addEventListener("click", (event) => {
    if (!event.target.closest?.(".mu-modal[hidden], .svp-layer[hidden]")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
})();
