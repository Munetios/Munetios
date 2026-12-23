(() => {
  "use strict";
  if (document.currentScript && !document.currentScript.isConnected) return;

  // Followers: the channels you follow, then their recent posts and videos.
  const page = window.SVPPages.host(document.currentScript, "[data-svp-followers-view]");
  const ui = window.MunetiosExpressive;
  const progress = window.SVPProgress;
  const posts = window.SVPPosts;
  const { h } = posts;
  const find = (selector) => page.querySelector(selector);
  const loadingView = find("[data-flw-loading]");
  const state = find("[data-flw-state]");
  const layout = find("[data-flw-layout]");
  const lifecycle = new AbortController();
  let request;
  let lastData = null;

  function mediaUrl(value) {
    if (typeof value !== "string" || !value) return null;
    try {
      const url = new URL(value, location.origin);
      return url.origin === location.origin && url.pathname.startsWith("/api/supervidplayer/media/") ? url.href : null;
    } catch { return null; }
  }

  function showState({ iconName, title, body, actions = [] }) {
    loadingView.hidden = true;
    layout.hidden = true;
    state.hidden = false;
    find("[data-flw-state-shape]").replaceChildren(ui.icon(iconName));
    find("[data-flw-state-title]").dataset.mxI18n = title;
    const bodyNode = find("[data-flw-state-body]");
    bodyNode.hidden = !body;
    if (body) bodyNode.dataset.mxI18n = body;
    find("[data-flw-state-actions]").replaceChildren(...actions);
    ui.enhance(state);
    ui.translate(state);
  }

  function channelCard(channel) {
    const facts = h("p", { class: "svp-flw-channel-sub" }, [h("bdi", { dir: "ltr", text: "@" + (channel.username || "") })]);
    if (channel.followerCount != null) facts.append(h("span", { text: posts.plural("svpChFollowers", channel.followerCount) }));
    const name = h("h3", {}, [h("bdi", { text: channel.name || "" })]);
    if (channel.verified) name.append(h("span", { class: "svp-verified", role: "img", label: "svpVerified" }, [ui.icon("badge-check")]));
    return h("a", { class: "mx-card mx-card-interactive svp-flw-channel", href: posts.channelUrl(channel) }, [
      posts.avatar(channel, "mx-avatar-lg"),
      h("div", { class: "svp-flw-channel-text" }, [name, facts]),
    ]);
  }

  function videoCard(video, dates) {
    const art = h("div", { class: "mx-media-art svp-flw-video-art" }, [ui.icon("play")]);
    const thumb = mediaUrl(video.thumbnail);
    if (thumb) art.replaceChildren(h("img", { src: thumb, alt: "", loading: "lazy" }));
    const date = new Date(video.publishedAt || video.createdAt);
    const meta = h("p", {}, [h("bdi", { text: video.channelName || "" })]);
    if (Number.isFinite(date.getTime())) meta.append(" · ", h("time", { datetime: date.toISOString(), text: dates.format(date) }));
    return h("a", { class: "mx-card mx-media-card mx-card-interactive svp-flw-video", href: "/supervidplayer/watch?v=" + encodeURIComponent(video.id) }, [
      art, h("div", { class: "mx-media-body" }, [h("h3", { dir: "auto", text: video.title || "" }), meta]),
    ]);
  }

  async function sessionInvalid() {
    const account = window.SVPAccount;
    if (!account) return false;
    if (account.known) return account.revoked;
    return Boolean((await account.check().catch(() => null))?.revoked);
  }

  function render(data) {
    lastData = data;
    loadingView.hidden = true;
    if (!data.channels.length) {
      showState({ iconName: "user-plus", title: "svpFlwNone", body: "svpFlwNoneBody", actions: [h("a", { class: "mx-btn mx-btn-filled", href: "/supervidplayer/home" }, [ui.icon("compass"), h("span", { i18n: "home" })])] });
      return;
    }
    state.hidden = true;
    layout.hidden = false;
    const note = find("[data-flw-guest-note]");
    note.hidden = !data.guest;
    note.querySelector("a").href = "/signin/?" + new URLSearchParams({ continue: location.pathname });
    find("[data-flw-count]").textContent = posts.number(data.channels.length);
    find("[data-flw-channels]").replaceChildren(...data.channels.map(channelCard));
    const recentPosts = Array.isArray(data.posts) ? data.posts : [];
    find("[data-flw-posts-section]").hidden = !recentPosts.length;
    find("[data-flw-posts]").replaceChildren(...recentPosts.map((post) => posts.card(post)));
    const dates = new Intl.DateTimeFormat(ui.locale, { dateStyle: "medium" });
    find("[data-flw-videos-section]").hidden = !data.videos?.length;
    // Same video cards as Home and Explore (thumbnail, duration, progress, menu); a plain card if those aren't loaded
    const card = window.SVPVideos?.card
      ? (video) => window.SVPVideos.card(video, { context: "followers" })
      : (video) => videoCard(video, dates);
    find("[data-flw-videos]").replaceChildren(...(Array.isArray(data.videos) ? data.videos : []).map(card));
    ui.enhance(layout);
    ui.translate(layout);
  }

  function cancel() {
    request?.abort();
    request = undefined;
    progress.set(page, false);
  }

  async function load() {
    cancel();
    const controller = new AbortController();
    request = controller;
    state.hidden = true;
    layout.hidden = true;
    loadingView.hidden = false;
    progress.set(page, true);
    try {
      let response = await fetch("/api/supervidplayer/followers", { signal: controller.signal, cache: "no-store" });
      // Guests: the channels followed from this browser (renewed first, so they keep counting).
      // An invalid session isn't a guest: the page fails like any other error.
      // (On a fresh load the session may not be checked yet, so it's checked first.)
      if (response.status === 401 && await sessionInvalid()) throw new Error("Invalid session");
      if (response.status === 401) {
        const follows = window.SVPFollows;
        if (!follows.list().length) {
          if (!controller.signal.aborted) render({ guest: true, channels: [], videos: [], posts: [] });
          return;
        }
        await follows.sync({ force: true }).catch(() => {});
        response = await fetch("/api/supervidplayer/followers", { signal: controller.signal, cache: "no-store", headers: follows.headers() });
      }
      if (!response.ok) throw new Error("Followers request failed");
      const data = await response.json();
      if (!Array.isArray(data.channels) || !Array.isArray(data.videos)) throw new Error("Invalid followers response");
      if (controller.signal.aborted) return;
      render(data);
    } catch {
      if (controller.signal.aborted) return;
      const retry = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [ui.icon("refresh-cw"), h("span", { i18n: "retry" })]);
      retry.addEventListener("click", load);
      showState({ iconName: "cloud-off", title: "couldNotLoad", actions: [retry] });
    } finally {
      if (request === controller) cancel();
    }
  }

  const stopLocale = ui.onLocale(() => { if (page.isConnected && lastData && !layout.hidden) render(lastData); });
  page.addEventListener("svp-followers-show", load, { signal: lifecycle.signal });
  page.addEventListener("svp-followers-hidden", cancel, { signal: lifecycle.signal });
  page.addEventListener("component-loading", () => {
    cancel();
    stopLocale();
    lifecycle.abort();
  }, { signal: lifecycle.signal });
  page.setAttribute("data-svp-followers-ready", "");
})();
