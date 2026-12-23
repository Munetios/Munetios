(() => {
  "use strict";
  if (document.currentScript && !document.currentScript.isConnected) return;

  const component = window.SVPRender?.host(document.currentScript, "[data-svp-home-view]") ??
    document.currentScript.closest("[data-svp-home-view]");
  const element = (selector) => component.querySelector(selector);
  const ui = window.MunetiosExpressive;
  const modalUI = window.MunetiosUI;
  const addModal = element("#svpAddFeed");
  const form = addModal.querySelector("form");
  const feedButtons = element("[data-svp-custom-feeds]");
  const defaultFeed = element("[data-svp-default-feed]");
  const addButton = element("[data-svp-add-feed]");
  const editButton = element("[data-svp-edit-feed]");
  const resumeSection = element("[data-svp-resume]");
  const resumeList = element("[data-svp-resume-list]");
  const empty = element("[data-svp-feed-state]");
  const message = element("[data-svp-feed-message]");
  const findButton = element("[data-svp-focus-search]");
  const emptyDescription = element("[data-svp-empty-description]");
  const skeleton = element("[data-svp-skeleton]");
  const loading = skeleton.content.firstElementChild.cloneNode(false);
  const loadingCard = skeleton.content.lastElementChild;
  const content = element("[data-svp-feed-content]");
  const title = element("[data-svp-feed-title]");
  const description = element("[data-svp-feed-description]");
  const results = element("[data-svp-feed-results]");
  const next = element("[data-svp-next]");
  const storageKey = "supervidplayer-custom-feeds";
  const lifecycle = new AbortController();
  let feeds = [];
  let view = { type: "home" };
  let request;
  let resumeRequest;
  let cursor;
  const visitedCursors = new Set();
  let editing = null;

  try {
    const saved = JSON.parse(window.SVPStorage.local.getItem(storageKey));
    if (Array.isArray(saved)) {
      feeds = saved.filter((feed) => feed && ["id", "name", "keywords", "description"]
        .every((field) => typeof feed[field] === "string"));
    }
  } catch {
    // Ignore malformed saved feeds.
  }

  function saveFeeds() {
    window.SVPStorage.local.setItem(storageKey, JSON.stringify(feeds));
  }

  function renderFeedButtons() {
    defaultFeed.setAttribute("aria-pressed", String(view.type === "home"));
    feedButtons.replaceChildren();
    for (const feed of feeds) {
      const group = document.createElement("div");
      group.className = "mx-chip mx-chip-input svp-feed-chip";
      const select = document.createElement("button");
      select.type = "button";
      select.className = "mx-btn mx-btn-text";
      select.dataset.svpFeed = feed.id;
      select.setAttribute("aria-pressed", String(view.feed?.id === feed.id));
      const label = document.createElement("span");
      label.textContent = feed.name;
      select.append(label);
      select.addEventListener("click", () => {
        openView({ type: "custom", feed });
        feedButtons.querySelector('[aria-pressed="true"]')?.focus();
      });

      const close = document.createElement("button");
      close.type = "button";
      close.className = "mx-chip-remove";
      close.setAttribute("data-mx-i18n-label", "svpCloseCustomFeed");
      close.setAttribute("data-mx-i18n-name", feed.name);
      close.append(ui.icon("x"));
      close.addEventListener("click", (event) => {
        event.stopPropagation();
        feeds = feeds.filter((item) => item.id !== feed.id);
        saveFeeds();
        if (view.feed?.id === feed.id) {
          openView({ type: "home" });
          defaultFeed.focus();
        } else {
          renderFeedButtons();
          addButton.focus();
        }
      });
      group.append(select, close);
      feedButtons.append(group);
    }
    ui.translate(feedButtons);
  }

  // Real published videos, with the shared card and three-dot menu (recommendation feedback included)
  function videoCard(entry) {
    return window.SVPVideos.card(entry, { context: view.type === "home" ? "home" : "search", onRemove: () => {
      if (!results.querySelector(".svp-vcard")) showMessage(view.type === "home" ? "svpStartSearching" : "svpNoMatchingVideos");
    } });
  }

  function showMessage(key) {
    message.dataset.mxI18n = key;
    ui.translate(message);
    empty.hidden = false;
    content.hidden = true;
  }

  function canResume(item) {
    const position = Number(item.playbackProgress?.positionSeconds);
    return !item.unavailable && position >= 1 && position < Number(item.durationSeconds) - 2;
  }

  function clearResume() {
    resumeSection.hidden = true;
    resumeList.replaceChildren();
  }

  async function loadResume({ retain = false } = {}) {
    resumeRequest?.abort();
    if (!retain || view.type !== "home") clearResume();
    if (view.type !== "home") return;
    const request = new AbortController();
    resumeRequest = request;
    const { signal } = request;
    await window.SVPSettings.ready;
    if (signal.aborted) return;
    const accountId = window.SVPSettings.getAccountId();
    const guest = window.SVPGuestHistory;
    const params = new URLSearchParams();
    window.SVPPreferences.apply(params);
    const api = (path, query) => window.SVPApi.request("videosLoad", path + "?" + query, { signal });
    let entries;
    try {
      if (accountId) {
        params.set("unfinished", "1");
        const data = await api("/library/history", params);
        if (signal.aborted || window.SVPSettings.getAccountId() !== accountId) return;
        if (data.settings?.saveHistory !== true || data.settings.paused) { clearResume(); return; }
        if (!Array.isArray(data.videos)) return;
        entries = data.videos;
      } else {
        if (guest.paused()) { clearResume(); return; }
        const candidates = guest.list().filter(item => item.position >= 1 && (!item.duration || item.position <= item.duration - 2));
        entries = await Promise.all(candidates.map(async item => {
          try {
            const { video } = await api("/watch", new URLSearchParams([...params, ["video", item.id]]));
            return { ...video, playbackProgress: { positionSeconds: item.position } };
          } catch {
            return null;
          }
        }));
      }
    } catch {
      return;
    }
    if (signal.aborted || window.SVPSettings.getAccountId() !== accountId || !accountId && guest.paused()) return;
    const feedback = window.SVPVideos.localFeedback.read();
    const cards = (entries || []).filter(item => item && canResume(item) && (accountId ||
      !feedback.videos.includes(String(item.id)) && !feedback.channels.includes(item.channelId)))
      .map(item => window.SVPVideos.card(item, { context: "history", params: { t: String(Math.floor(item.playbackProgress.positionSeconds)) } }));
    resumeList.replaceChildren(...cards);
    resumeSection.hidden = cards.length === 0;
  }

  async function loadFeed(mode = "replace") {
    const append = mode === "append";
    const retainVideos = mode === "refresh" && !content.hidden && results.childElementCount > 0;
    const done = component.hidden ? null : window.SVPProgress.begin();
    request?.abort();
    const operation = new AbortController();
    request = operation;
    const selection = view;
    if (!append && !retainVideos) {
      component.removeAttribute("data-svp-home-ready");
      cursor = null;
      results.replaceChildren();
      empty.hidden = true;
      content.hidden = true;
    }
    if (retainVideos) {
      loading.remove();
      loading.replaceChildren();
    } else {
      loading.replaceChildren(...Array.from({ length: 10 }, () => loadingCard.cloneNode(true)));
      ui.translate(loading);
      content.after(loading);
    }
    next.hidden = !cursor;
    next.disabled = true;
    component.setAttribute("aria-busy", "true");

    try {
      const params = new URLSearchParams();
      window.SVPPreferences.apply(params);
      window.SVPVideos.excludedParams(params);
      if (append) params.set("cursor", cursor);
      let hideGuestHistory = false;
      if (selection.type === "custom") {
        params.set("tab", "custom");
        params.set("keywords", selection.feed.keywords);
        for (const name of ["channels", "excludedKeywords", "sort"]) {
          if (selection.feed[name]) params.set(name, selection.feed[name]);
        }
        if (selection.feed.hideWatched) {
          await window.SVPSettings.ready;
          if (operation.signal.aborted) return;
          hideGuestHistory = !window.SVPSettings.getAccountId();
          if (!hideGuestHistory) params.set("hideWatched", "1");
        }
      }
      const local = window.SVPVideos.localFeedback.read();
      const signedIn = Boolean(window.SVPSettings.getAccountId());
      const watched = hideGuestHistory ? new Set(window.SVPGuestHistory.list().map(item => item.id)) : new Set();
      if (!append) visitedCursors.clear();
      let entries;
      let nextCursor;
      do {
        visitedCursors.add(params.get("cursor"));
        const data = await window.SVPApi.request("videosLoad", "/home?" + params, { signal: operation.signal });
        if (operation.signal.aborted) return;
        if (!Array.isArray(data.videos)) throw new Error("Invalid feed");
        entries = data.videos.filter(item => !watched.has(String(item.id)) &&
          (signedIn || !local.videos.includes(String(item.id)) && !local.channels.includes(item.channelId)));
        nextCursor = data.nextCursor && !visitedCursors.has(String(data.nextCursor)) ? String(data.nextCursor) : null;
        if (!nextCursor) break;
        params.set("cursor", nextCursor);
      } while (watched.size && !entries.length);
      const cards = entries.map(videoCard);
      if (append) results.append(...cards);
      else results.replaceChildren(...cards);
      cursor = nextCursor;
      if (results.childElementCount) {
        empty.hidden = true;
        content.hidden = false;
        ui.translate(results);
      } else {
        showMessage(view.type === "home" ? "svpStartSearching" : "svpNoMatchingVideos");
      }
    } catch {
      if (operation.signal.aborted) return;
      if (append || (retainVideos && !content.hidden)) ui.toast(ui.t("errVideosLoad"), { type: "error" });
      else showMessage("errVideosLoad");
    } finally {
      if (!operation.signal.aborted) {
        loading.remove();
        loading.replaceChildren();
        next.hidden = !cursor;
        next.disabled = false;
        component.removeAttribute("aria-busy");
        if (!component.hasAttribute("data-svp-home-ready")) {
          component.setAttribute("data-svp-home-ready", "");
          component.dispatchEvent(new Event("svp-home-ready"));
        }
      }
      done?.();
    }
  }

  function openView(selection) {
    const sameFeed = selection.type === view.type && selection.feed === view.feed;
    view = selection;
    editButton.hidden = !selection.feed;
    const heading = selection.feed?.name || "";
    const detail = selection.feed?.description || "";
    title.textContent = heading;
    title.hidden = !heading;
    for (const item of [description, emptyDescription]) {
      item.textContent = detail;
      item.hidden = !detail;
    }
    renderFeedButtons();
    loadResume({ retain: sameFeed });
    loadFeed(sameFeed ? "refresh" : "replace");
  }

  function prepareForm(feed) {
    editing = feed;
    form.reset();
    if (feed) {
      for (const [field, name] of [["feedName", "name"], ["keywords", "keywords"], ["description", "description"], ["channels", "channels"], ["excludedKeywords", "excludedKeywords"], ["sort", "sort"]]) {
        form.elements[field].value = feed[name] || (field === "sort" ? "newest" : "");
      }
    }
    form.elements.hideWatched.checked = Boolean(feed?.hideWatched);
    const heading = addModal.querySelector("#svpAddFeedTitle");
    const submit = form.querySelector("[data-svp-feed-submit]");
    heading.dataset.mxI18n = feed ? "svpEditFeed" : "svpAddCustomFeed";
    submit.dataset.mxI18n = feed ? "save" : "create";
    modalUI.refreshSelect?.(form.elements.sort);
    ui.translate(addModal);
  }
  addButton.addEventListener("click", () => prepareForm(null));
  editButton.addEventListener("click", () => prepareForm(view.feed));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const fields = new FormData(form);
    const feed = {
      id: editing?.id || crypto.randomUUID(),
      keywords: fields.get("keywords").trim(),
      name: fields.get("feedName").trim(),
      description: fields.get("description").trim(),
      channels: fields.get("channels").trim(),
      excludedKeywords: fields.get("excludedKeywords").trim(),
      hideWatched: fields.has("hideWatched"),
      sort: fields.get("sort"),
    };
    if (editing) feeds = feeds.map(item => item.id === editing.id ? feed : item);
    else feeds.push(feed);
    saveFeeds();
    form.reset();
    modalUI.closeModal(addModal);
    openView({ type: "custom", feed });
    editButton.focus();
  });

  defaultFeed.addEventListener("click", () => openView({ type: "home" }));
  element("[data-svp-reload]").addEventListener("click", () => { loadResume({ retain: true }); loadFeed("refresh"); });
  document.addEventListener("svp-preferences-change", () => { loadResume(); loadFeed(); }, { signal: lifecycle.signal });
  document.addEventListener("svp-history-policy-change", loadResume, { signal: lifecycle.signal });
  addEventListener("storage", event => {
    if (!event.key || event.key.startsWith("svp-guest-history")) loadResume();
  }, { signal: lifecycle.signal });
  next.addEventListener("click", () => loadFeed("append"));
  findButton.addEventListener("click", () => {
    const mobileSearch = document.querySelector('[data-mx-search-open="svpSearchBar"]');
    if (mobileSearch?.getClientRects().length) {
      queueMicrotask(() => ui.openSearchBar("svpSearchBar", mobileSearch));
    } else {
      document.querySelector(".svp-search input")?.focus();
    }
  });
  component.addEventListener("component-loading", (event) => {
    if (event.target !== component) return;
    lifecycle.abort();
    request?.abort();
    resumeRequest?.abort();
    if (!addModal.hidden) modalUI.closeModal(addModal);
    addModal.remove();
  }, { signal: lifecycle.signal });

  openView(view);
  component.setAttribute("data-svp-home-initialized", "");
})();
