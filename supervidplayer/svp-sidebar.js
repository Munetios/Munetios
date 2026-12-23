(() => {
  "use strict";
  if (document.currentScript && !document.currentScript.isConnected) return;

  const host = document.currentScript.closest('[data-svp-startup-component="sidebar"]');
  if (!host) return;
  const full = host.querySelector("#svpSidebar");
  const mini = host.querySelector("#svpSidebarMini");
  const ui = window.MunetiosExpressive;
  const mobile = matchMedia("(width < 500px)");
  const rail = matchMedia("(500px <= width < 1190px)");

  function syncMode() {
    const compact = !mobile.matches && (rail.matches
      ? !full.classList.contains("is-expanded")
      : full.classList.contains("is-collapsed"));
    mini.toggleAttribute("hidden", !compact);
    mini.toggleAttribute("inert", !compact);
    full.toggleAttribute("hidden", compact);
    full.toggleAttribute("inert", compact || mobile.matches && !full.classList.contains("is-open"));
  }

  function syncItems() {
    const focused = mini.contains(document.activeElement) ? document.activeElement.closest("a")?.href : null;
    mini.replaceChildren(...Array.from(full.children, item => item.cloneNode(true)));
    const ids = new Map(Array.from(mini.querySelectorAll("[id]"), node => [node.id, `${node.id}-mini`]));
    for (const node of mini.querySelectorAll("[id]")) node.id = ids.get(node.id);
    for (const attr of ["aria-labelledby", "aria-describedby", "aria-controls"]) {
      for (const node of mini.querySelectorAll(`[${attr}]`)) {
        const tokens = node.getAttribute(attr).split(/\s+/);
        node.setAttribute(attr, tokens.map(token => ids.get(token) || token).join(" "));
      }
    }
    ui.enhance(mini);
    ui.translate(mini);
    if (focused) Array.from(mini.querySelectorAll("a")).find(link => link.href === focused)?.focus({ preventScroll: true });
  }

  const observer = new MutationObserver(records => {
    if (records.some(record => record.type === "childList" || record.target !== full)) syncItems();
    syncMode();
  });
  observer.observe(full, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "hidden", "aria-current", "href"] });
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  mobile.addEventListener("change", syncMode, { signal });
  rail.addEventListener("change", syncMode, { signal });
  host.addEventListener("component-loading", event => {
    if (event.target !== host) return;
    observer.disconnect();
    lifecycle.abort();
  }, { signal });

  syncItems();
  syncMode();
})();
