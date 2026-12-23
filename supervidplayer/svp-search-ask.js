/*!
 * SuperVidPlayer Ask in the search bar (svp-search-ask.js), loaded by components/topbar.html.
 * Signed in, the search field reads "Search or ask Munetios AI" and a round Ask button sits after the mic, in the
 * desktop field and the phone search bar. Enter and the search button search as before; Ask (or Ctrl/⌘+Enter)
 * stays in SuperVidPlayer: it opens the search page with ask=1, which shows the video moments that answer the
 * question (svp-search.js, GET /api/supervidplayer/ask) above the results. It never leaves SuperVidPlayer.
 * With an invalid session the placeholder stays but Ask hides (search, clear and mic remain).
 * Signed out, the field and buttons stay as they were.
 */
(function () {
  "use strict";
  if (window.SVPSearchAsk) return;
  const ui = window.MunetiosExpressive;
  const FORMS = "form.svp-search, form#svpSearchBar";

  const topbar = () => document.querySelector('[data-svp-startup-component="topbar"] .mx-topbar') || document.querySelector(".mx-topbar");
  const signedIn = () => Boolean(topbar()?.classList.contains("svp-signed-in"));
  // An invalid session (expired or revoked token) keeps the placeholder, but Ask needs a valid session
  const canAsk = () => signedIn() && !topbar()?.classList.contains("svp-session-invalid");

  // Placeholder and label of each search field, and the Ask buttons
  function sync() {
    const bar = topbar();
    if (!bar) return;
    const on = signedIn();
    bar.querySelectorAll(FORMS).forEach((form) => {
      form.classList.toggle("svp-search-ai", on);
      const input = form.elements.q;
      if (input) {
        const key = on ? "svpSearchOrAsk" : "searchIn";
        if (input.dataset.mxI18nPlaceholder !== key) {
          input.dataset.mxI18nPlaceholder = key;
          input.dataset.mxI18nLabel = key;
          ui?.translate(form);
        }
      }
      form.querySelectorAll("[data-svp-ask]").forEach((button) => { button.hidden = !canAsk(); });
    });
  }

  // Submits the search form marked as a question; svp-shell.js adds ask=1 to the search address
  function ask(form) {
    const input = form.elements.q;
    if (!input?.value.trim()) { input?.focus(); return; }
    form.dataset.svpAsk = "1";
    form.requestSubmit();
    delete form.dataset.svpAsk;
    document.querySelector(".svp-suggest")?.setAttribute("hidden", "");
  }

  function bind() {
    const bar = topbar();
    if (!bar || bar._svpAiSearch) return sync();
    bar._svpAiSearch = true;
    // svp-account.js adds svp-signed-in once the session is known, and removes it on sign-out
    new MutationObserver(sync).observe(bar, { attributes: true, attributeFilter: ["class"] });
    bar.addEventListener("click", (event) => {
      const button = event.target.closest("[data-svp-ask]");
      if (!button || !canAsk()) return;
      event.preventDefault();
      ask(button.closest("form"));
    });
    bar.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.isComposing) return;
      const form = event.target.closest?.(FORMS);
      if (!form || event.target !== form.elements.q || !canAsk()) return;
      event.preventDefault();
      event.stopPropagation();
      ask(form);
    }, true);
    sync();
  }

  bind();
  document.querySelector('[data-svp-startup-component="topbar"]')?.addEventListener("component-rendered", bind);
  document.addEventListener("mx-locale", sync);
  window.SVPSearchAsk = Object.freeze({ sync });
})();
