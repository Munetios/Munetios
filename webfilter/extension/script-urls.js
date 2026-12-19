/*!
 * Munetios WebFilter extension: JavaScript URL blocking (every frame, document_start)
 * JavaScript URLs (javascript:...) are blocked by default. They only run on websites an
 * Admin allowed in Site safety. Until the service worker answers, they stay blocked.
 * - Links and image map areas: the click still reaches the page, only the JavaScript URL is stopped.
 * - Forms whose action (or the button's formaction) is a JavaScript URL can't be submitted.
 * - Frames, embeds and objects pointing at a JavaScript URL are switched to about:blank.
 */
(() => {
  "use strict";
  if (window.__munetiosScriptUrls) return;
  window.__munetiosScriptUrls = true;

  let allowed = false;
  let lastNotice = 0;

  const isJavascriptUrl = value => /^javascript:/i.test(String(value || "").replace(/^[\u0000- ]+/, "").replace(/[\t\n\r]/g, ""));
  const FRAME_ATTRIBUTES = { IFRAME: "src", FRAME: "src", EMBED: "src", OBJECT: "data" };

  function notify() {
    const now = Date.now();
    if (now - lastNotice < 4000) return;
    lastNotice = now;
    chrome.runtime.sendMessage({ type: "mwf:script-url-blocked" }).catch(() => {});
  }

  function linkFrom(event) {
    const path = typeof event.composedPath === "function" ? event.composedPath() : [event.target];
    return path.find(node => node && (node.tagName === "A" || node.tagName === "AREA") && node.hasAttribute?.("href")) || null;
  }

  function stopLink(event) {
    if (allowed || event.defaultPrevented) return;
    const link = linkFrom(event);
    if (!link || !isJavascriptUrl(link.getAttribute("href"))) return;
    // Page click handlers still run; only the JavaScript URL itself is stopped.
    event.preventDefault();
    notify();
  }

  function stopForm(event) {
    if (allowed) return;
    const form = event.target;
    if (!form || form.tagName !== "FORM") return;
    const submitter = event.submitter;
    const action = submitter && submitter.hasAttribute?.("formaction") ? submitter.getAttribute("formaction") : form.getAttribute("action");
    if (!isJavascriptUrl(action)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    notify();
  }

  function neutralize(node) {
    if (allowed || !node || node.nodeType !== 1) return;
    const check = element => {
      const attribute = FRAME_ATTRIBUTES[element.tagName];
      if (attribute && isJavascriptUrl(element.getAttribute(attribute))) {
        element.setAttribute(attribute, "about:blank");
        notify();
      }
    };
    check(node);
    if (node.querySelectorAll) node.querySelectorAll("iframe[src], frame[src], embed[src], object[data]").forEach(check);
  }

  const observer = new MutationObserver(records => {
    if (allowed) return;
    for (const record of records) {
      if (record.type === "attributes") neutralize(record.target);
      else record.addedNodes.forEach(neutralize);
    }
  });

  window.addEventListener("click", stopLink, true);
  window.addEventListener("auxclick", stopLink, true);
  window.addEventListener("submit", stopForm, true);
  observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["src", "data"] });
  if (document.documentElement) neutralize(document.documentElement);

  chrome.runtime.sendMessage({ type: "mwf:script-urls" }).then(reply => {
    allowed = !!(reply && reply.allowed);
    if (allowed) observer.disconnect();
  }, () => { allowed = false; });
})();
