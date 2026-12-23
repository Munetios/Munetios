(() => {
  "use strict";
  if (document.currentScript && !document.currentScript.isConnected) return;

  const content = window.SVPPages.host(document.currentScript, "[data-svp-search-component]");
  const page = content.closest("[data-svp-search-view]");
  const placeholder = page.querySelector("[data-svp-search-placeholder]");
  const loading = placeholder.content.firstElementChild.cloneNode(false);
  const loadingRow = placeholder.content.lastElementChild;
  const ui = window.MunetiosExpressive;
  const modalUI = window.MunetiosUI;
  const sort = content.querySelector("#svpSortMenu");
  const sortButton = content.querySelector("[data-mx-menu=svpSortMenu]");
  const sortLabel = content.querySelector("[data-svp-sort-label]");
  const filterButton = content.querySelector("[data-mu-open=svpAdvancedFilters]");
  const insideButton = content.querySelector("[data-svp-search-inside]");
  const more = content.querySelector("[data-svp-search-more]");
  const filterModal = content.querySelector("#svpAdvancedFilters");
  const form = filterModal.querySelector("form");
  const sortLabels = { relevance: "svpRelevance", newest: "svpNewest", views: "svpMostViewed" };
  const filterValues = {
    type: ["videos", "shorts", "live", "channels"],
    uploaded: ["week", "month"],
    duration: ["short", "medium", "long"],
    captions: ["1"],
  };
  const lifecycle = new AbortController();
  let params;
  let request;
  let cursor = null;
  const visitedCursors = new Set();
  const list = content.querySelector("[data-svp-result-list]");
  const message = content.querySelector("[data-svp-search-message]");
  const retry = content.querySelector("[data-svp-search-retry]");
  const channelBox = content.querySelector("[data-svp-search-channels]");
  const channelList = content.querySelector("[data-svp-search-channel-list]");
  const videoHeading = content.querySelector("[data-svp-search-video-heading]");
  const askCard = content.querySelector("[data-svp-ask-card]");
  const askList = askCard.querySelector("[data-svp-ask-list]");
  const askLoading = askCard.querySelector("[data-svp-ask-loading]");
  const askEmpty = askCard.querySelector("[data-svp-ask-empty]");
  const askMore = askCard.querySelector("[data-svp-ask-more]");
  const askRetry = askCard.querySelector("[data-svp-ask-retry]");
  const ASK_FIRST = 3;
  let askRequest = null;

  // Ask (?ask=1, signed in): video moments that answer the question, shown above the results.
  // Words of the quote that match the question's terms are marked (terms are folded the same way as on the server).
  const fold = value => String(value).normalize("NFKC").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
  function markedQuote(quote, terms) {
    const words = terms.filter(term => !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(term));
    return String(quote).split(/([\p{L}\p{N}]+)/u).filter(Boolean).map(part => {
      const folded = fold(part);
      return words.some(term => folded.startsWith(term) && folded.length - term.length <= 4) ? window.SVPPosts.h("mark", { text: part }) : document.createTextNode(part);
    });
  }
  function askMoment(moment, terms) {
    const h = window.SVPPosts.h;
    const watch = new URLSearchParams({ v: moment.id, t: String(moment.start) });
    if (moment.language) watch.set("transcript", moment.language);
    const image = window.SVPVideos?.safeMedia?.(moment.thumbnail);
    const clock = window.SVPPlayerTools?.clock?.(moment.start) ?? String(moment.start);
    return h("li", {}, [h("a", { class: "svp-ask-moment", href: "/supervidplayer/watch?" + watch }, [
      h("span", { class: "svp-ask-thumb" }, [
        image ? h("img", { src: image, alt: "", loading: "lazy" }) : ui.icon("play"),
        h("time", { class: "svp-ask-time", dateTime: "PT" + moment.start + "S", dir: "ltr", text: clock }),
      ]),
      h("span", { class: "svp-ask-text" }, [
        h("bdi", { class: "svp-ask-title", dir: "auto", text: moment.title || "" }),
        moment.channelName ? h("bdi", { class: "svp-ask-channel", dir: "auto", text: moment.channelName }) : null,
        h("q", { class: "svp-ask-quote", dir: "auto", ...(moment.language ? { lang: moment.language } : {}) }, markedQuote(moment.quote || "", terms)),
      ]),
    ])]);
  }
  function endAsk() {
    askRequest?.abort();
    askRequest = null;
  }
  async function ask() {
    endAsk();
    const question = params.get("q");
    if (!question || new URLSearchParams(location.search).get("ask") !== "1") { askCard.hidden = true; return; }
    askCard.hidden = false;
    askCard.querySelector("[data-svp-ask-question]").textContent = question;
    askLoading.hidden = false;
    askList.replaceChildren();
    askEmpty.hidden = true;
    askMore.hidden = true;
    askRetry.hidden = true;
    ui.translate(askCard);
    const controller = askRequest = new AbortController();
    try {
      const response = await fetch("/api/supervidplayer/ask?" + new URLSearchParams({ q: question }), { signal: controller.signal });
      // Ask is for signed-in accounts: signed out, only the search results show
      if (response.status === 401) { askCard.hidden = true; return; }
      if (!response.ok) throw new Error("Ask failed");
      const { moments = [], terms = [] } = await response.json();
      if (controller.signal.aborted) return;
      const items = moments.map(moment => askMoment(moment, terms));
      items.forEach((item, index) => { item.hidden = index >= ASK_FIRST; });
      askList.replaceChildren(...items);
      const rest = items.length - ASK_FIRST;
      askMore.hidden = rest <= 0;
      if (rest > 0) askMore.textContent = ui.t("svpAskMore", { n: rest });
      askEmpty.hidden = items.length > 0;
      askEmpty.textContent = items.length ? "" : ui.t("svpAskEmpty");
    } catch {
      if (controller.signal.aborted) return;
      askEmpty.hidden = false;
      askEmpty.textContent = ui.t("couldNotLoad");
      askRetry.hidden = false;
    } finally {
      if (askRequest === controller) { askRequest = null; askLoading.hidden = true; }
    }
  }
  askMore.addEventListener("click", () => {
    const first = askList.querySelector("li[hidden]");
    askList.querySelectorAll("li[hidden]").forEach(item => { item.hidden = false; });
    askMore.hidden = true;
    first?.querySelector("a")?.focus();
  });
  askRetry.addEventListener("click", ask);

  function endLoading() {
    request?.abort();
    request = null;
    loading.remove();
    loading.replaceChildren();
    window.SVPProgress.set("search", false);
  }

  function syncFromURL() {
    const url = new URLSearchParams(location.search);
    params = new URLSearchParams();
    const query = url.get("q")?.trim() || "";
    if (query) params.set("q", query);
    const inside = url.get("inside") === "1";
    if (inside) params.set("inside", "1");
    if (["newest", "views"].includes(url.get("sort"))) params.set("sort", url.get("sort"));
    for (const [name, allowed] of Object.entries(filterValues)) {
      const value = url.get(name);
      if (allowed.includes(value)) params.set(name, value);
    }

    const currentSort = params.get("sort") || (inside ? "newest" : "relevance");
    sortButton.setAttribute("aria-pressed", String(params.has("sort")));
    sortLabel.dataset.mxI18n = sortLabels[currentSort];
    ui.translate(sortLabel);
    for (const option of sort.querySelectorAll("[role=menuitemradio]")) {
      option.setAttribute("aria-checked", String(option.dataset.value === currentSort));
      option.hidden = inside && option.dataset.value === "relevance";
    }
    filterButton.setAttribute("aria-pressed", String(Object.keys(filterValues).some((name) => params.has(name))));
    insideButton.setAttribute("aria-pressed", String(inside));
    filterButton.hidden = inside;
  }

  async function search({ append = false } = {}) {
    if (!append) syncFromURL();
    endLoading();
    if (!append) {
      ask();
      cursor = null;
      list.replaceChildren();
      channelList.replaceChildren();
      channelBox.hidden = true;
      videoHeading.hidden = true;
    }
    more.hidden = !append;
    more.disabled = append;
    message.textContent = "";
    retry.hidden = true;
    if (!params.has("q")) return;
    loading.replaceChildren(...Array.from({ length: 4 }, () => loadingRow.cloneNode(true)));
    ui.translate(loading);
    page.append(loading);
    const controller = new AbortController();
    request = controller;
    window.SVPProgress.set("search", true);
    try {
      const query = new URLSearchParams(params);
      const inside = query.has("inside");
      if (inside) for (const name of Object.keys(filterValues)) query.delete(name);
      await window.SVPSettings.ready;
      window.SVPPreferences.apply(query);
      if (append && cursor) query.set("cursor", cursor);
      if (!append) visitedCursors.clear();
      visitedCursors.add(query.get("cursor"));
      const response = await fetch("/api/supervidplayer/search?" + query, { signal: controller.signal });
      if (!response.ok) throw new Error();
      const { channels, videos, signedIn, nextCursor } = await response.json();
      if (controller.signal.aborted) return;
      const showChannels = params.get("type") === "channels" || !["type","uploaded","duration","captions"].some(key => params.has(key));
      const posts = window.SVPPosts;
      const found = showChannels ? channels : [];
      if (!append) channelList.replaceChildren(...found.map((channel) => {
        const name = posts.h("h3", {}, [posts.h("bdi", { text: channel.name })]);
        if (channel.verified) name.append(posts.h("span", { class: "svp-verified", role: "img", "data-mx-i18n-label": "svpVerified" }, [ui.icon("badge-check")]));
        const facts = posts.h("p", { class: "svp-search-channel-sub" }, [posts.h("bdi", { dir: "ltr", text: "@" + channel.username })]);
        if (channel.followerCount != null) facts.append(posts.h("span", { text: posts.plural("svpChFollowers", channel.followerCount) }));
        const card = posts.h("a", { class: "mx-card mx-card-interactive svp-search-channel", href: posts.channelUrl(channel) }, [
          posts.avatar(channel, "mx-avatar-lg"),
          posts.h("div", { class: "svp-search-channel-text" }, [name, facts, channel.description ? posts.h("p", { class: "svp-search-channel-desc", dir: "auto", text: channel.description }) : null]),
        ]);
        if (channel.following || (signedIn === false && window.SVPFollows?.has(channel.id))) card.append(posts.h("span", { class: "mx-badge mx-badge-tonal svp-search-following" }, [ui.icon("check"), posts.h("span", { "data-mx-i18n": "svpChFollowing" })]));
        return card;
      }));
      if (!append) {
        channelBox.hidden = !found.length;
        ui.translate(channelBox);
      }
      const firstNewCard = list.childElementCount;
      for (const video of videos) {
        const match = video.transcriptMatch;
        const options = { context: "search" };
        if (match) {
          options.params = { t: match.start, transcript: match.language || "1" };
          options.extra = [posts.h("p", { class: "svp-search-moment" }, [
            posts.h("time", { dateTime: "PT" + match.start + "S", dir: "ltr", text: window.SVPPlayerTools.clock(match.start) }),
            posts.h("q", { dir: "auto", lang: match.language, text: match.quote }),
          ])];
        }
        list.append(window.SVPVideos.card(video, options));
      }
      videoHeading.hidden = !list.childElementCount || !channelList.childElementCount;
      cursor = nextCursor && !visitedCursors.has(String(nextCursor)) ? String(nextCursor) : null;
      if (append && document.activeElement === more) list.children[firstNewCard]?.querySelector(".svp-vcard-title a")?.focus();
      more.hidden = !cursor;
      if (!list.childElementCount && !channelList.childElementCount) message.textContent = ui.t(inside ? "svpNoSpokenMatches" : "svpNoMatchingVideos");
    } catch {
      if (!controller.signal.aborted) { message.textContent = ui.t("couldNotLoad"); retry.hidden = false; retry.onclick = () => search({ append }); }
    } finally {
      if (request === controller) { more.disabled = false; endLoading(); }
    }
  }

  function updateURL(changes) {
    const updated = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) updated.set(key, value);
      else updated.delete(key);
    }
    if (updated.toString() === params.toString()) return;
    const url = new URL(location.href);
    url.search = updated.toString();
    history.pushState(null, "", url);
    search();
  }

  sort.addEventListener("mx-select", (event) => {
    const value = event.detail.value;
    updateURL({ sort: value === "relevance" ? "" : value });
  });
  insideButton.addEventListener("click", () => updateURL({ inside: params.has("inside") ? "" : "1" }));
  more.addEventListener("click", () => search({ append: true }));
  document.addEventListener("svp-preferences-change", () => {
    if (!page.hidden) search();
  }, { signal: lifecycle.signal });
  filterButton.addEventListener("click", () => {
    for (const name of ["type", "uploaded", "duration"]) {
      form.elements[name].value = params.get(name) || "";
    }
    form.elements.captions.checked = params.has("captions");
  });
  form.querySelector("[data-svp-clear-filters]").addEventListener("click", () => form.reset());
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    modalUI.closeModal(filterModal);
    const fields = new FormData(form);
    updateURL(Object.fromEntries(Object.keys(filterValues).map((name) => [name, fields.get(name)])));
  });

  content.addEventListener("svp-search-change", search, { signal: lifecycle.signal });
  content.addEventListener("svp-search-hidden", () => {
    endLoading();
    endAsk();
    if (!filterModal.hidden) modalUI.closeModal(filterModal);
  }, { signal: lifecycle.signal });
  content.addEventListener("component-loading", () => {
    lifecycle.abort();
    endLoading();
    endAsk();
    if (!filterModal.hidden) modalUI.closeModal(filterModal);
    filterModal.remove();
  }, { signal: lifecycle.signal });

  retry.onclick = search;
  search();
  content.setAttribute("data-svp-search-ready", "");
})();
