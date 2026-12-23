/*!
 * SuperVidPlayer search suggestions.
 * Matches uploaded video titles, channel handles, and 1,000 common searches as you type,
 * and lets people send feedback about the suggestions they were shown.
 */
// Its panel is one of the overlays (svp-overlays.js), which may mount after this runs (svp-render.js still loading or
// not loaded), so it starts once the panel exists
((start) => {
  if (document.getElementById("svpSearchSuggest")) start();
  else window.SVPOverlays?.ready.then(start);
})(() => {
  "use strict";

  const ui = window.MunetiosExpressive;
  const modals = window.MunetiosUI;
  const topbar = document.querySelector(".svp-app > .mx-topbar-sticky");
  if (!topbar) return;
  const api = "/api/supervidplayer/search/suggest";
  const formSelector = "form.svp-search, form#svpSearchBar";
  const panel = document.getElementById("svpSearchSuggest");
  if (!panel) return;
  const list = panel.querySelector("[data-svp-suggest-list]");
  const feedbackButton = panel.querySelector("[data-svp-suggest-feedback]");
  const modal = document.getElementById("svpSuggestFeedbackDialog");
  const feedbackForm = modal.querySelector("[data-svp-suggest-form]");
  const choices = modal.querySelector("[data-svp-suggest-choices]");
  const errorText = modal.querySelector("[data-svp-suggest-error]");
  const typeIcons = { video: "clapperboard", channel: "at-sign", common: "search" };
  const cache = new Map();
  let items = [];
  let shownQuery = "";
  let activeIndex = -1;
  let activeForm = null;
  let timer = 0;
  let request = null;
  let feedbackSnapshot = { query: "", items: [] };

  ui.enhance(panel);
  ui.translate(panel);
  ui.enhance(modal);

  function prepareInputs() {
    topbar.querySelectorAll(formSelector).forEach((form) => {
      const input = form.elements.q;
      if (!input) return;
      input.setAttribute("role", "combobox");
      input.setAttribute("aria-autocomplete", "list");
      input.setAttribute("aria-controls", "svpSearchSuggestions");
      input.setAttribute("aria-expanded", String(activeForm === form && !panel.hidden));
    });
  }

  function close() {
    clearTimeout(timer);
    request?.abort();
    request = null;
    activeIndex = -1;
    if (activeForm?.elements.q) {
      activeForm.elements.q.setAttribute("aria-expanded", "false");
      activeForm.elements.q.removeAttribute("aria-activedescendant");
    }
    activeForm = null;
    panel.hidden = true;
    if (panel.parentElement !== document.body) document.body.append(panel);
  }

  function highlight(index) {
    const options = list.children;
    if (options[activeIndex]) options[activeIndex].setAttribute("aria-selected", "false");
    activeIndex = index;
    const input = activeForm?.elements.q;
    const option = options[index];
    if (option) {
      option.setAttribute("aria-selected", "true");
      option.scrollIntoView({ block: "nearest" });
      input?.setAttribute("aria-activedescendant", option.id);
    } else input?.removeAttribute("aria-activedescendant");
  }

  // The part already typed stays muted; the rest of the suggestion is full color
  function label(text, query) {
    const bdi = document.createElement("bdi");
    bdi.dir = "auto";
    const at = text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
    if (at === -1 || !query) {
      bdi.className = "svp-suggest-rest";
      bdi.textContent = text;
      return bdi;
    }
    const before = text.slice(0, at), typed = text.slice(at, at + query.length), after = text.slice(at + query.length);
    if (before) bdi.append(Object.assign(document.createElement("span"), { className: "svp-suggest-rest", textContent: before }));
    bdi.append(typed);
    if (after) bdi.append(Object.assign(document.createElement("span"), { className: "svp-suggest-rest", textContent: after }));
    return bdi;
  }

  function render(form, query, found) {
    items = found;
    shownQuery = query;
    activeIndex = -1;
    list.replaceChildren(...found.map((item, index) => {
      const option = document.createElement("li");
      option.className = "svp-suggest-option";
      option.id = "svpSuggestOption" + index;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", "false");
      option.dataset.index = String(index);
      const icon = ui.icon(typeIcons[item.type] || "search");
      icon.setAttribute("aria-hidden", "true");
      option.append(icon, label(item.text, query));
      return option;
    }));
    const input = form.elements.q;
    input.removeAttribute("aria-activedescendant");
    if (!found.length && window.SVPRender) {
      close();
      return;
    }
    if (activeForm && activeForm !== form) activeForm.elements.q?.setAttribute("aria-expanded", "false");
    activeForm = form;
    if (panel.parentElement !== form) form.append(panel);
    panel.hidden = false;
    list.scrollTop = 0;
    input.setAttribute("aria-expanded", "true");
  }

  async function load(form) {
    const input = form.elements.q;
    const query = input.value.trim();
    if (!window.SVPRender) { render(form, query, []); return; }
    request?.abort();
    request = null;
    if (!query || form.hasAttribute("data-mx-search-keep-open") && document.getElementById("svpVoiceSearch")?.hidden === false) {
      close();
      return;
    }
    if (cache.has(query)) {
      render(form, query, cache.get(query));
      return;
    }
    const controller = new AbortController();
    request = controller;
    try {
      const response = await fetch(api + "?" + new URLSearchParams({ q: query }), { signal: controller.signal });
      if (!response.ok) throw new Error();
      const data = await response.json();
      const found = Array.isArray(data.items) ? data.items.filter((item) => item && typeof item.text === "string") : [];
      cache.set(query, found);
      if (request !== controller || document.activeElement !== input || input.value.trim() !== query) return;
      render(form, query, found);
    } catch {
      // Suggestions are optional; typing and searching keep working without them.
    } finally {
      if (request === controller) request = null;
    }
  }

  function schedule(form) {
    clearTimeout(timer);
    timer = setTimeout(() => load(form), 120);
  }

  function choose(index) {
    const item = items[index];
    const form = activeForm;
    if (!item || !form) return;
    form.elements.q.value = item.text;
    close();
    form.requestSubmit();
  }

  // Typing (trusted input only, so the shell syncing the field after a search never reopens the list)
  topbar.addEventListener("input", (event) => {
    if (!event.isTrusted || event.target.name !== "q") return;
    const form = event.target.closest(formSelector);
    if (form) schedule(form);
  });
  topbar.addEventListener("focusin", (event) => {
    if (event.target.name !== "q") return;
    const form = event.target.closest(formSelector);
    if (form && (event.target.value.trim() || !window.SVPRender)) schedule(form);
  });
  topbar.addEventListener("click", (event) => {
    if (event.target.closest("[data-svp-voice-open]")) close();
    else if (event.target.name === "q" && panel.hidden && (event.target.value.trim() || !window.SVPRender)) {
      const form = event.target.closest(formSelector);
      if (form) schedule(form);
    }
  });
  topbar.addEventListener("focusout", (event) => {
    if (!activeForm || !activeForm.contains(event.target)) return;
    if (event.relatedTarget && activeForm.contains(event.relatedTarget)) return;
    close();
  });
  topbar.addEventListener("keydown", (event) => {
    if (event.isComposing || event.target.name !== "q") return;
    const form = event.target.closest(formSelector);
    if (!form) return;
    const open = activeForm === form && !panel.hidden;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!open) {
        if (event.target.value.trim()) schedule(form);
        return;
      }
      event.preventDefault();
      const count = items.length;
      const next = event.key === "ArrowDown"
        ? (activeIndex + 1) % count
        : (activeIndex <= 0 ? count - 1 : activeIndex - 1);
      highlight(next);
    } else if (event.key === "Enter" && open && activeIndex >= 0) {
      event.preventDefault();
      choose(activeIndex);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }, true);
  topbar.addEventListener("submit", (event) => {
    if (event.target.matches(formSelector)) close();
  }, true);
  topbar.addEventListener("mx-search-close", close);
  topbar.addEventListener("component-rendered", () => {
    if (activeForm && !activeForm.isConnected) close();
    prepareInputs();
  });

  // Keep focus in the search field while using the list, so it never closes mid-click
  panel.addEventListener("mousedown", (event) => event.preventDefault());
  list.addEventListener("mousemove", (event) => {
    const option = event.target.closest("[role=option]");
    if (option && Number(option.dataset.index) !== activeIndex) highlight(Number(option.dataset.index));
  });
  list.addEventListener("click", (event) => {
    const option = event.target.closest("[role=option]");
    if (option) choose(Number(option.dataset.index));
  });

  // Feedback
  function openFeedback() {
    feedbackSnapshot = { query: shownQuery, items: items.slice() };
    close();
    feedbackForm.reset();
    errorText.textContent = "";
    choices.replaceChildren(...feedbackSnapshot.items.map((item, index) => {
      const choice = document.createElement("label");
      choice.className = "mx-check";
      const box = Object.assign(document.createElement("input"), { type: "checkbox", name: "suggestion", value: String(index) });
      const text = document.createElement("span");
      const bdi = Object.assign(document.createElement("bdi"), { dir: "auto", textContent: item.text });
      text.append(bdi);
      choice.append(box, text);
      return choice;
    }));
    ui.translate(modal);
    modals.openModal(modal);
  }

  feedbackButton.addEventListener("click", openFeedback);

  feedbackForm.addEventListener("change", () => {
    errorText.textContent = "";
  });

  feedbackForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = feedbackForm.querySelector("[type=submit]");
    if (submit.disabled) return;
    if (!window.SVPRender) return;
    // Feedback is always sent (moderators read it in Studio's moderation console and can hide a suggestion)
    const snapshot = feedbackSnapshot;
    const isCurrentForm = () => !modal.hidden && feedbackSnapshot === snapshot;
    const picked = Array.from(feedbackForm.querySelectorAll("input[name=suggestion]:checked"), (box) => snapshot.items[Number(box.value)]?.text).filter(Boolean);
    const reason = feedbackForm.elements.reason.value;
    if (!picked.length) {
      errorText.textContent = ui.t("svpSuggestFeedbackNeedSuggestion");
      feedbackForm.querySelector("input[name=suggestion]")?.focus();
      return;
    }
    if (!reason) {
      errorText.textContent = ui.t("svpSuggestFeedbackNeedReason");
      feedbackForm.querySelector("input[name=reason]")?.focus();
      return;
    }
    submit.disabled = true;
    errorText.textContent = "";
    try {
      const response = await fetch(api + "/feedback", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: snapshot.query,
          suggestions: picked,
          reason,
          details: feedbackForm.elements.details.value.trim(),
          locale: ui.locale || "",
        }),
      });
      if (!response.ok) throw new Error();
      if (isCurrentForm()) modals.closeModal(modal);
      ui.toast(ui.t("svpSuggestFeedbackThanks"), { type: "success", icon: "check" });
    } catch {
      if (isCurrentForm()) errorText.textContent = ui.t("svpSuggestFeedbackFailed");
    } finally {
      submit.disabled = false;
    }
  });

  window.matchMedia("(width < 768px)").addEventListener("change", close);
  window.addEventListener("popstate", close);
  window.addEventListener("pagehide", close);
  prepareInputs();
});
