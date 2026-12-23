/*!
 * SuperVidPlayer Shorts (components/shorts.html): a vertical, full-height feed that shows one Short at a time.
 *
 * - Shorts are videos under 300 seconds in a 9:16 frame (the server filters; SVPShortDetect double-checks when loaded).
 * - Scroll snapping moves between Shorts with swipes, the mouse wheel, Arrow Up/Down, Page Up/Down, and J/K.
 * - The visible Short autoplays (muted until the first interaction when the browser requires it) and loops.
 *   The next Short is fetched and buffered ahead, so moving on starts right away.
 * - Playback uses the same media logic as the watch page: GET /watch for playback data, then
 *   SVPPlayerTools.preloadVideo / onlineRenditions (fMP4 segments through Media Source Extensions),
 *   or the MP4 fallback when segments can't play. No native media controls.
 * - Actions reuse the existing helpers: reactions and views (POST /watch), SVPFollows / channel follow,
 *   SVPComments (comments sheet), SVPVideos (Watch later, save to playlist, report, Not interested).
 */
(() => {
  "use strict";
  if (document.currentScript && !document.currentScript.isConnected) return;
  const page = window.SVPPages.host(document.currentScript, "[data-svp-shorts-view]");
  if (!page) return;
  const root = page.querySelector("[data-shorts-page]");
  const ui = window.MunetiosExpressive;
  const posts = window.SVPPosts;
  const { h } = posts;
  const videos = window.SVPVideos;
  const captions = window.SVPCaptions;
  const tools = window.SVPPlayerTools;
  const lifecycle = new AbortController();
  const on = (target, type, handler, options = {}) => target.addEventListener(type, handler, { signal: lifecycle.signal, ...options });
  const signedIn = () => Boolean(window.SVPSettings?.getAccountId());
  const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const store = {
    get(key, fallback) { try { const value = window.SVPStorage.local.getItem(key); return value === null ? fallback : JSON.parse(value); } catch { return fallback; } },
    set(key, value) { window.SVPStorage.local.setItem(key, JSON.stringify(value)); },
  };
  const compact = value => videos?.compact ? videos.compact(value) : new Intl.NumberFormat(ui.locale, { notation: "compact", maximumFractionDigits: 1 }).format(Number(value) || 0);
  const clock = tools?.clock || (s => Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0"));
  const safeMedia = value => videos?.safeMedia ? videos.safeMedia(value) : null;
  const shareUrl = item => new URL("/supervidplayer/shorts?" + new URLSearchParams({ v: item.id }), location.origin).href;
  const channelHref = item => videos?.channelHref ? videos.channelHref(item) : "/supervidplayer/@" + encodeURIComponent(item.channelHandle || "");
  const failToast = error => ui.toast(window.SVPErrors.text(error), { type: "error" });

  // The player agent's detector, when it's loaded. Without it (or without dimensions) the server's filter stands.
  function isShort(item) {
    const detect = window.SVPShortDetect;
    if (!(Number(item.width) > 0 && Number(item.height) > 0)) return true;
    try {
      const fn = typeof detect === "function" ? detect : detect?.isShort || detect?.detect;
      if (typeof fn !== "function") return true;
      const result = fn.call(detect, item);
      return typeof result === "boolean" ? result : typeof result?.isShort === "boolean" ? result.isShort : true;
    } catch { return true; }
  }

  // Same guest voter as the watch page (this tab only), so reactions and views behave the same on both pages
  function guestHeader() {
    if (signedIn()) return {};
    const guest = window.SVPStorage.session.getItem("svp-watch-guest") || "guest:" + crypto.randomUUID();
    window.SVPStorage.session.setItem("svp-watch-guest", guest);
    return { "X-SVP-Guest-Id": guest };
  }
  function withPreferences(values) {
    const params = new URLSearchParams(values);
    window.SVPPreferences?.apply(params);
    return params;
  }

  // ------------------------------------------------------------------ state
  const state = {
    slides: [], active: null, cursor: null, ended: false, loading: false, failed: false,
    muted: true, userMuted: store.get("svp-shorts-muted", null), unlocked: Boolean(navigator.userActivation?.hasBeenActive),
    captionsOn: store.get("svp-captions-on", false), hidden: false, wheelLock: 0, wheelQuiet: null,
  };
  state.muted = state.userMuted === true || (state.userMuted === null && !state.unlocked);
  const params = new URLSearchParams(location.search);
  const deepLink = params.get("v") || "";

  // ------------------------------------------------------------------ shell
  const feed = h("div", { class: "svp-shorts-feed", role: "feed", label: "svpShortsFeed", "aria-busy": "true", tabindex: "-1" });
  const hint = h("p", { class: "mx-visually-hidden", id: "svpShortsHint", i18n: "svpShortsHint" });
  feed.setAttribute("aria-describedby", "svpShortsHint");
  const navUp = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-tonal mx-icon-btn-lg svp-shorts-nav", label: "svpShortsPrevious", "data-shorts-prev": "" }, [ui.icon("chevron-up")]);
  const navDown = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-tonal mx-icon-btn-lg svp-shorts-nav", label: "svpShortsNext", "data-shorts-next": "" }, [ui.icon("chevron-down")]);
  const nav = h("div", { class: "svp-shorts-navs" }, [navUp, navDown]);
  on(navUp, "click", () => go(-1));
  on(navDown, "click", () => go(1));
  const live = h("p", { class: "mx-visually-hidden", role: "status", "aria-live": "polite" });

  // Comments sheet (Expressive UI bottom sheet); SVPComments renders inside it
  const commentsBody = h("section", { class: "svp-shorts-comments", label: "watchComments" });
  const sheet = h("div", { class: "mx-sheet svp-shorts-sheet", id: "svpShortsComments", "aria-labelledby": "svpShortsCommentsTitle", hidden: true }, [
    h("button", { type: "button", class: "mx-sheet-grip", label: "close", "data-mx-close": "" }),
    h("div", { class: "mx-sheet-head" }, [
      h("h2", { id: "svpShortsCommentsTitle", i18n: "watchComments" }),
      h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-tonal", label: "close", "data-mx-close": "" }, [ui.icon("x")]),
    ]),
    commentsBody,
  ]);
  let commentsSlide = null;
  const sheetObserver = new MutationObserver(() => {
    if (sheet.classList.contains("is-open")) return;
    if (commentsSlide) { window.SVPComments?.unmount(); commentsSlide = null; commentsBody.replaceChildren(); }
    setTimeout(() => { if (!sheet.classList.contains("is-open")) sheet.hidden = true; }, 400);
  });
  sheetObserver.observe(sheet, { attributes: true, attributeFilter: ["class"] });

  // ------------------------------------------------------------------ skeleton, empty and error states
  function skeleton() {
    return h("div", { class: "svp-short svp-short-skeleton", "aria-hidden": "true" }, [
      h("div", { class: "svp-short-frame" }, [
        h("div", { class: "svp-short-stage mx-skeleton" }, [
          h("div", { class: "svp-short-info" }, [
            h("div", { class: "svp-short-channel" }, [h("span", { class: "mx-skeleton mx-skeleton-circle" }), h("span", { class: "mx-skeleton mx-skeleton-text", style: "inline-size:40%" })]),
            h("span", { class: "mx-skeleton mx-skeleton-text" }), h("span", { class: "mx-skeleton mx-skeleton-text", style: "inline-size:70%" }),
          ]),
        ]),
        h("div", { class: "svp-short-rail" }, Array.from({ length: 5 }, () => h("span", { class: "mx-skeleton mx-skeleton-circle svp-short-rail-skeleton" }))),
      ]),
    ]);
  }
  function showLoading() {
    root.setAttribute("aria-busy", "true");
    feed.setAttribute("aria-busy", "true");
    feed.replaceChildren(skeleton());
    state.slides = []; state.active = null;
  }
  function showEmpty() {
    root.setAttribute("aria-busy", "false");
    feed.setAttribute("aria-busy", "false");
    nav.hidden = true;
    feed.replaceChildren(h("div", { class: "svp-short svp-shorts-state" }, [h("div", { class: "svp-empty svp-shorts-empty" }, [
      h("span", { class: "mx-shape mx-shape-clover mx-shape-morph", "aria-hidden": "true" }, [ui.icon("smartphone")]),
      h("h2", { i18n: "svpShortsEmpty" }),
      h("p", { i18n: "svpShortsEmptyBody" }),
      h("a", { class: "mx-btn mx-btn-filled", href: "/supervidplayer/home" }, [ui.icon("house"), h("span", { i18n: "svpShortsBrowse" })]),
    ])]));
    ui.translate(feed); ui.enhance(feed);
  }
  function showError() {
    root.setAttribute("aria-busy", "false");
    feed.setAttribute("aria-busy", "false");
    nav.hidden = true;
    const retry = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [ui.icon("refresh-cw"), h("span", { i18n: "retry" })]);
    on(retry, "click", () => start());
    feed.replaceChildren(h("div", { class: "svp-short svp-shorts-state" }, [h("div", { class: "svp-empty svp-shorts-empty", role: "alert" }, [
      h("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [ui.icon(navigator.onLine === false ? "wifi-off" : "circle-alert")]),
      h("h2", { i18n: "svpShortsError" }),
      h("p", { i18n: "svpShortsErrorBody" }),
      retry,
    ])]));
    ui.translate(feed); ui.enhance(feed);
  }

  // ------------------------------------------------------------------ loading the feed
  async function fetchPage() {
    const query = withPreferences({ limit: "12" });
    if (state.cursor) query.set("cursor", state.cursor);
    videos?.excludedParams?.(query);
    const data = await window.SVPApi.request("videosLoad", "/shorts?" + query, { signal: lifecycle.signal });
    state.cursor = data.nextCursor || null;
    state.ended = !state.cursor;
    return (data.videos || []).filter(item => item && item.id && !item.unavailable && isShort(item));
  }
  async function start() {
    state.cursor = null; state.ended = false; state.failed = false;
    for (const slide of state.slides) detach(slide);
    showLoading();
    let items = [];
    try {
      const [first, list] = await Promise.all([
        deepLink ? window.SVPApi.request("videosLoad", "/watch?" + withPreferences({ video: deepLink }), { signal: lifecycle.signal }).then(data => data.video).catch(error => { if (error.name === "AbortError") throw error; return null; }) : null,
        fetchPage(),
      ]);
      items = first && isShort(first) ? [first, ...list.filter(item => String(item.id) !== String(first.id))] : list;
    } catch (error) {
      if (error.name === "AbortError") return;
      state.failed = true;
      showError();
      return;
    }
    if (!items.length) { showEmpty(); return; }
    root.setAttribute("aria-busy", "false");
    feed.setAttribute("aria-busy", "false");
    nav.hidden = false;
    feed.replaceChildren();
    append(items);
    feed.scrollTop = 0;
    activate(state.slides[0]);
  }
  async function loadMore() {
    if (state.loading || state.ended || state.failed) return;
    state.loading = true;
    try {
      const known = new Set(state.slides.map(slide => String(slide.item.id)));
      const items = (await fetchPage()).filter(item => !known.has(String(item.id)));
      append(items);
      syncNav();
      if (!items.length && !state.ended) { state.loading = false; return loadMore(); }
    } catch (error) {
      if (error.name !== "AbortError") failToast(error);
    } finally { state.loading = false; }
  }
  function append(items) {
    for (const item of items) {
      const slide = buildSlide(item);
      state.slides.push(slide);
      feed.append(slide.el);
      observer.observe(slide.el);
    }
    ui.translate(feed); ui.enhance(feed);
  }

  // ------------------------------------------------------------------ one Short
  function railButton(icon, label, extra = {}) {
    const button = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-lg svp-short-action", label, ...extra }, [ui.icon(icon)]);
    const count = h("span", { class: "svp-short-count", "aria-hidden": "true" });
    return { button, count, wrap: h("div", { class: "svp-short-action-wrap" }, [button, count]) };
  }
  function buildSlide(item) {
    const slide = { item, media: null, stream: null, controller: null, renderer: null, tracks: null, counted: false, wasPlaying: false };
    const thumb = safeMedia(item.thumbnail);
    const stage = h("div", { class: "svp-short-stage", "data-short-stage": "" });
    if (thumb) stage.append(h("img", { class: "svp-short-poster", src: thumb, alt: "", loading: "lazy", decoding: "async" }));
    const layer = h("div", { class: "svp-cap-layer svp-short-captions", hidden: true });
    const indicator = h("div", { class: "svp-short-indicator", "aria-hidden": "true" }, [ui.icon("play")]);
    const spinner = h("div", { class: "svp-short-spinner", hidden: true }, [h("span", { class: "mx-loader mx-loader-lg", "aria-hidden": "true" })]);
    const error = h("div", { class: "svp-short-error", role: "alert", hidden: true });
    const unmuteHint = h("button", { type: "button", class: "mx-btn mx-btn-filled svp-short-unmute", hidden: true }, [ui.icon("volume-2"), h("span", { i18n: "svpShortsTapUnmute" })]);

    // Top controls: play/pause, captions, mute
    const playButton = h("button", { type: "button", class: "mx-icon-btn svp-short-top-btn", label: "playerPause" }, [ui.icon("pause")]);
    const captionsButton = h("button", { type: "button", class: "mx-icon-btn svp-short-top-btn", label: "playerCaptions", "aria-pressed": String(state.captionsOn), hidden: true }, [ui.icon("captions")]);
    const muteButton = h("button", { type: "button", class: "mx-icon-btn svp-short-top-btn", "data-short-mute": "", label: state.muted ? "playerUnmute" : "playerMute" }, [ui.icon(state.muted ? "volume-x" : "volume-2")]);
    const top = h("div", { class: "svp-short-top" }, [playButton, h("span", { class: "svp-short-top-gap" }), captionsButton, muteButton]);

    // Bottom: channel, follow chip, title
    const avatar = h("a", { class: "svp-short-avatar", href: channelHref(item), tabindex: "-1", "aria-hidden": "true" }, [posts.avatar({ name: item.channelName, profilePictureUrl: item.channelAvatar }, "mx-avatar-sm")]);
    const channelLink = h("a", { class: "svp-short-channel-name", href: channelHref(item) }, [h("bdi", { text: item.channelName || "" })]);
    if (item.channelVerified) { const badge = ui.icon("badge-check"); badge.setAttribute("aria-label", ui.t("svpVerified")); channelLink.append(badge); }
    const follow = h("button", { type: "button", class: "mx-chip svp-short-follow", "aria-pressed": "false" }, [ui.icon("check"), h("span", { i18n: "svpChFollow" })]);
    follow.firstElementChild.classList.add("mx-chip-check");
    const title = h("h2", { class: "svp-short-title", dir: "auto", text: item.title || "" });
    const meta = h("p", { class: "svp-short-meta" });
    const info = h("div", { class: "svp-short-info" }, [h("div", { class: "svp-short-channel" }, [avatar, channelLink, follow]), title, meta]);

    // Progress bar with scrubbing
    const fill = h("span", { class: "svp-short-progress-fill" });
    const progress = h("div", { class: "svp-short-progress", role: "slider", tabindex: "0", label: "playerSeek", "aria-valuemin": "0", "aria-valuemax": "0", "aria-valuenow": "0" }, [h("span", { class: "svp-short-progress-track" }, [fill])]);
    const time = h("span", { class: "svp-short-time", "aria-hidden": "true" });

    stage.append(layer, indicator, spinner, error, top, unmuteHint, info, time, progress);

    // Right rail
    const like = railButton("thumbs-up", "watchLike", { "aria-pressed": "false" });
    const dislike = railButton("thumbs-down", "watchDislike", { "aria-pressed": "false" });
    const comments = railButton("message-square", "watchComments");
    const share = railButton("share-2", "share");
    const save = railButton("list-plus", "menuSavePlaylist");
    const more = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-lg svp-short-action", label: "more", "data-mx-menu": "svpShortsMenu", "aria-haspopup": "menu", "aria-expanded": "false", "aria-controls": "svpShortsMenu" }, [ui.icon("ellipsis-vertical")]);
    const rail = h("div", { class: "svp-short-rail", role: "toolbar", "aria-orientation": "vertical", label: "videoOptions" }, [like.wrap, dislike.wrap, comments.wrap, share.wrap, save.wrap, h("div", { class: "svp-short-action-wrap mx-menu-anchor" }, [more])]);

    const el = h("article", { class: "svp-short", "data-video-id": item.id, "aria-labelledby": "svpShortTitle-" + item.id, tabindex: "-1" }, [h("div", { class: "svp-short-frame" }, [stage, rail])]);
    title.id = "svpShortTitle-" + item.id;
    Object.assign(slide, { el, stage, layer, indicator, spinner, error, unmuteHint, playButton, captionsButton, muteButton, follow, title, meta, fill, progress, time, like, dislike, comments, share, save, more, channelLink, avatar });

    // Tap the video to pause or play
    on(stage, "click", event => {
      if (event.target.closest("button, a, [role=slider], .svp-short-info")) return;
      if (state.active !== slide) { activate(slide); return; }
      togglePlay(slide);
    });
    on(playButton, "click", () => { if (state.active !== slide) activate(slide); else togglePlay(slide); });
    on(muteButton, "click", () => setMuted(!state.muted, true));
    on(unmuteHint, "click", () => setMuted(false, true));
    on(captionsButton, "click", () => setCaptions(!state.captionsOn));
    on(follow, "click", () => toggleFollow(slide));
    on(like.button, "click", () => react(slide, "like"));
    on(dislike.button, "click", () => react(slide, "dislike"));
    on(comments.button, "click", () => openComments(slide));
    on(share.button, "click", () => shareShort(slide));
    on(save.button, "click", () => videos?.saveToPlaylist(slide.item));
    ui.bindMenu(more, null, { multiple: true, boundary: page, createMenu: () => createMenu(slide) });
    bindScrub(slide);
    renderMeta(slide);
    return slide;
  }
  function renderMeta(slide) {
    const item = slide.item;
    slide.title.textContent = item.title || "";
    const bits = [];
    if (Number.isFinite(Number(item.viewCount))) bits.push(ui.t("viewsCount", { n: compact(item.viewCount) }));
    const date = new Date(item.publishedAt || item.createdAt);
    if (Number.isFinite(date.getTime())) bits.push(posts.timeAgo(date));
    slide.meta.textContent = bits.join(" · ");
    syncRatings(slide);
    syncFollow(slide);
    const commentsOn = item.commentsEnabled !== false || item.isOwner;
    slide.comments.count.textContent = Number.isFinite(Number(item.commentCount)) && commentsOn ? compact(item.commentCount) : "";
    slide.share.wrap.hidden = false;
    slide.like.wrap.hidden = slide.dislike.wrap.hidden = false;
    slide.el.setAttribute("aria-label", item.title || "");
  }
  function syncRatings(slide) {
    const item = slide.item;
    const count = value => value === null || value === undefined ? "" : compact(value);
    slide.like.button.setAttribute("aria-pressed", String(item.selectedReaction === "like"));
    slide.dislike.button.setAttribute("aria-pressed", String(item.selectedReaction === "dislike"));
    slide.like.button.replaceChildren(ui.icon("thumbs-up"));
    slide.dislike.button.replaceChildren(ui.icon("thumbs-down"));
    slide.like.count.textContent = count(item.likeCount);
    slide.dislike.count.textContent = count(item.dislikeCount);
  }
  function following(item) { return Boolean(item.following) || (!signedIn() && Boolean(window.SVPFollows?.has(item.channelId))); }
  function syncFollow(slide) {
    const item = slide.item, value = following(item);
    slide.follow.hidden = Boolean(item.channelOwn || item.isOwner) || !item.channelId;
    slide.follow.setAttribute("aria-pressed", String(value));
    slide.follow.querySelector("span").dataset.mxI18n = value ? "svpChFollowing" : "svpChFollow";
    ui.translate(slide.follow);
  }

  // ------------------------------------------------------------------ media: playback data, segments, fallback
  // A small MSE loader over the watch page's renditions: one quality, the whole Short buffered for smooth looping
  class ShortStream {
    constructor(media, rendition, signal) {
      this.media = media; this.rendition = rendition; this.signal = signal; this.next = 0; this.ended = false; this.pumping = false;
    }
    async start() {
      const info = this.info = await this.rendition.manifest(this.signal);
      this.starts = []; let at = 0;
      for (const segment of info.segments) { this.starts.push(at); at += segment.duration; }
      this.source = new MediaSource();
      const url = URL.createObjectURL(this.source);
      this.media.src = url;
      try {
        await new Promise((resolve, reject) => {
          this.source.addEventListener("sourceopen", resolve, { once: true });
          this.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
        });
      } finally { URL.revokeObjectURL(url); }
      this.source.duration = info.duration;
      this.buffer = this.source.addSourceBuffer(this.rendition.mime);
      this.buffer.mode = "segments";
      await this.append(await this.retry(() => this.rendition.init(this.signal)));
      this.onTime = () => this.pump();
      this.onSeeking = () => this.seek();
      this.media.addEventListener("timeupdate", this.onTime, { signal: this.signal });
      this.media.addEventListener("waiting", this.onTime, { signal: this.signal });
      this.media.addEventListener("seeking", this.onSeeking, { signal: this.signal });
      this.pump();
    }
    indexAt(time) { let index = 0; while (index + 1 < this.starts.length && this.starts[index + 1] <= time + 0.01) index++; return index; }
    idle() { return this.buffer?.updating ? new Promise(resolve => this.buffer.addEventListener("updateend", resolve, { once: true })) : Promise.resolve(); }
    buffered(t) { const ranges = this.buffer.buffered; for (let i = 0; i < ranges.length; i++) if (t >= ranges.start(i) - 0.3 && t < ranges.end(i)) return ranges.end(i) - t; return 0; }
    async append(bytes) {
      await this.idle();
      try { this.buffer.appendBuffer(bytes); }
      catch (error) {
        if (error.name !== "QuotaExceededError") throw error;
        this.buffer.remove(0, Math.max(0, this.media.currentTime - 5));
        await this.idle();
        this.buffer.appendBuffer(bytes);
      }
      await this.idle();
    }
    async retry(work) {
      let last;
      for (let attempt = 0; attempt < 3; attempt++) {
        try { return await work(); }
        catch (error) { if (error.name === "AbortError" || error.permanent) throw error; last = error; await new Promise(resolve => setTimeout(resolve, 400 * 2 ** attempt)); }
      }
      throw last;
    }
    seek() {
      if (!this.buffer) return;
      if (this.buffered(this.media.currentTime) > 0.3) return;
      this.next = this.indexAt(this.media.currentTime);
      this.ended = false;
      setTimeout(() => this.pump(), 0);
    }
    async pump() {
      if (this.pumping || this.signal.aborted || !this.buffer) return;
      this.pumping = true;
      try {
        // Shorts are under five minutes, so buffering ahead generously keeps loops seamless
        while (!this.signal.aborted && this.next < this.starts.length && this.buffered(this.media.currentTime) < 60) {
          const index = this.next;
          const bytes = await this.retry(() => this.rendition.segment(index, this.signal));
          if (this.next !== index) continue;
          await this.append(bytes);
          this.next = index + 1;
        }
        if (this.next >= this.starts.length && !this.ended && this.source.readyState === "open") {
          await this.idle();
          this.ended = true;
          try { this.source.endOfStream(); } catch { /* already ended */ }
        }
      } catch (error) {
        if (error.name !== "AbortError" && !this.signal.aborted) this.media.dispatchEvent(new CustomEvent("svp-stream-error", { detail: error }));
      } finally { this.pumping = false; }
    }
  }
  function pickRendition(renditions) {
    const playable = window.MediaSource ? renditions.filter(item => MediaSource.isTypeSupported(item.mime)).sort((a, b) => a.height - b.height) : [];
    const preferred = store.get("svp-quality", "auto");
    // Same choice as SVPPlayerTools.preloadVideo, so its prefetched init and first segment are reused
    return playable.find(item => item.height === preferred) || playable.find(item => item.height >= 360) || playable.at(-1) || null;
  }
  function attach(slide) {
    if (slide.media) return;
    const media = h("video", { class: "svp-short-video", playsinline: true, "webkit-playsinline": true, loop: true, preload: "auto", "aria-hidden": "true", tabindex: "-1", disableremoteplayback: true });
    media.muted = state.muted;
    media.controls = false;
    const thumb = safeMedia(slide.item.thumbnail);
    if (thumb) media.poster = thumb;
    slide.media = media;
    slide.controller = new AbortController();
    slide.stage.insertBefore(media, slide.layer);
    const signal = slide.controller.signal;
    const listen = (type, handler) => media.addEventListener(type, handler, { signal });
    listen("timeupdate", () => syncProgress(slide));
    listen("loadedmetadata", () => syncProgress(slide));
    listen("durationchange", () => syncProgress(slide));
    listen("playing", () => { slide.spinner.hidden = true; slide.stage.classList.add("is-playing"); syncPlay(slide); countView(slide); });
    listen("pause", () => { slide.stage.classList.remove("is-playing"); syncPlay(slide); });
    listen("waiting", () => { if (state.active === slide) slide.spinner.hidden = false; });
    listen("canplay", () => { slide.spinner.hidden = true; slide.stage.classList.add("has-video"); });
    listen("error", () => { if (media.error) showSlideError(slide, media.error.code === 4 ? "format" : "fetch"); });
    listen("svp-stream-error", event => showSlideError(slide, window.SVPErrors.playerCodeFor(event.detail)));
    slide.ready = load(slide, media, signal);
  }
  async function load(slide, media, signal) {
    slide.error.hidden = true;
    slide.stage.classList.remove("has-error");
    let video = slide.item;
    try {
      // Fresh playback data from the watch endpoint (access checks, current reaction, captions), like the watch page
      const data = await window.SVPApi.request("videosLoad", "/watch?" + withPreferences({ video: slide.item.id }), { signal });
      video = Object.assign(slide.item, data.video);
      renderMeta(slide);
      const source = tools.preloadVideo(video, 0, signal);
      const rendition = pickRendition(source.renditions || []);
      if (rendition) {
        slide.stream = new ShortStream(media, rendition, signal);
        await slide.stream.start();
      } else if (source.fallback) {
        media.src = source.fallback;
      } else {
        throw Object.assign(new Error("format"), { code: "format" });
      }
      if (state.active === slide) { play(slide); loadCaptions(slide); }
    } catch (error) {
      if (error.name === "AbortError" || signal.aborted) return;
      showSlideError(slide, error.code === "format" ? "format" : window.SVPErrors.playerCodeFor(error));
    }
  }
  function detach(slide) {
    if (!slide.media) return;
    slide.controller?.abort();
    slide.renderer?.setTrack(null);
    slide.renderer = null;
    const media = slide.media;
    media.pause();
    media.removeAttribute("src");
    try { media.load(); } catch { /* released */ }
    media.remove();
    slide.media = slide.stream = slide.controller = null;
    slide.stage.classList.remove("is-playing", "has-video");
    slide.spinner.hidden = true;
    slide.layer.hidden = true;
  }
  function showSlideError(slide, code) {
    const reason = window.SVPErrors.player(code);
    slide.spinner.hidden = true;
    slide.stage.classList.add("has-error");
    const children = [
      h("span", { class: "svp-short-error-icon", "aria-hidden": "true" }, [ui.icon("circle-alert")]),
      h("h3", { i18n: "svpShortsPlayFailed" }),
      h("p", { text: reason.description }),
    ];
    if (reason.retry) {
      const retry = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [ui.icon("refresh-cw"), h("span", { i18n: "retry" })]);
      on(retry, "click", () => { detach(slide); attach(slide); });
      children.push(retry);
    }
    const skip = h("button", { type: "button", class: "mx-btn" }, [ui.icon("chevron-down"), h("span", { i18n: "svpShortsNext" })]);
    on(skip, "click", () => go(1));
    if (state.slides.indexOf(slide) < state.slides.length - 1) children.push(skip);
    slide.error.replaceChildren(...children);
    slide.error.hidden = false;
    ui.translate(slide.error); ui.enhance(slide.error);
  }

  // ------------------------------------------------------------------ playback
  function play(slide) {
    const media = slide.media;
    if (!media || state.hidden || document.hidden) return;
    media.muted = state.muted;
    // Pause the watch page's miniplayer, so only one video plays
    document.querySelectorAll("[data-svp-watch-view] video").forEach(other => { if (!other.paused) other.pause(); });
    const attempt = media.play();
    if (!attempt) return;
    attempt.then(() => syncMuteHint(slide)).catch(error => {
      if (error.name === "AbortError") return;
      // Autoplay with sound blocked: play muted until the first interaction
      if (!media.muted) {
        state.muted = true;
        syncMuteButtons();
        media.muted = true;
        media.play().then(() => syncMuteHint(slide)).catch(() => syncPlay(slide));
      } else syncPlay(slide);
    });
  }
  function togglePlay(slide) {
    const media = slide.media;
    if (!media) return;
    if (media.paused) { play(slide); flash(slide, "play"); }
    else { media.pause(); flash(slide, "pause"); }
  }
  function flash(slide, icon) {
    slide.indicator.replaceChildren(ui.icon(icon));
    slide.indicator.classList.remove("is-shown");
    void slide.indicator.offsetWidth;
    slide.indicator.classList.add("is-shown");
    live.textContent = ui.t(icon === "play" ? "playerPlay" : "playerPause");
  }
  function syncPlay(slide) {
    const playing = slide.media && !slide.media.paused;
    slide.playButton.replaceChildren(ui.icon(playing ? "pause" : "play"));
    slide.playButton.dataset.mxI18nLabel = playing ? "playerPause" : "playerPlay";
    ui.translate(slide.playButton);
  }
  function setMuted(muted, explicit) {
    state.muted = muted;
    if (explicit) { state.userMuted = muted; store.set("svp-shorts-muted", muted); }
    for (const slide of state.slides) if (slide.media) slide.media.muted = muted;
    syncMuteButtons();
    if (state.active) syncMuteHint(state.active);
    live.textContent = ui.t(muted ? "playerMute" : "playerUnmute");
  }
  function syncMuteButtons() {
    for (const slide of state.slides) {
      slide.muteButton.replaceChildren(ui.icon(state.muted ? "volume-x" : "volume-2"));
      slide.muteButton.dataset.mxI18nLabel = state.muted ? "playerUnmute" : "playerMute";
      ui.translate(slide.muteButton);
    }
  }
  function syncMuteHint(slide) {
    for (const other of state.slides) other.unmuteHint.hidden = true;
    slide.unmuteHint.hidden = !(state.muted && state.userMuted !== true && slide.media && !slide.media.paused);
  }
  // Muted-then-unmuted: the first interaction anywhere on the page turns sound on, unless the viewer muted on purpose
  function unlock() {
    if (state.unlocked) return;
    state.unlocked = true;
    if (state.userMuted !== true && state.muted) setMuted(false, false);
  }
  function syncProgress(slide) {
    const media = slide.media;
    if (!media) return;
    const duration = Number.isFinite(media.duration) && media.duration > 0 ? media.duration : Number(slide.item.durationSeconds) || 0;
    const current = media.currentTime || 0;
    slide.fill.style.inlineSize = (duration ? Math.min(100, current / duration * 100) : 0) + "%";
    slide.progress.setAttribute("aria-valuemax", String(Math.round(duration)));
    slide.progress.setAttribute("aria-valuenow", String(Math.round(current)));
    slide.progress.setAttribute("aria-valuetext", clock(current) + " / " + clock(duration));
    slide.time.textContent = clock(current) + " / " + clock(duration);
  }
  function bindScrub(slide) {
    const bar = slide.progress;
    const seekTo = clientX => {
      const media = slide.media;
      if (!media || !(media.duration > 0)) return;
      const rect = bar.getBoundingClientRect();
      let fraction = (clientX - rect.left) / rect.width;
      if (getComputedStyle(bar).direction === "rtl") fraction = 1 - fraction;
      media.currentTime = Math.min(media.duration - 0.05, Math.max(0, fraction * media.duration));
      syncProgress(slide);
    };
    on(bar, "pointerdown", event => {
      if (event.button !== 0) return;
      event.preventDefault();
      if (state.active !== slide) activate(slide);
      bar.setPointerCapture(event.pointerId);
      slide.stage.classList.add("is-scrubbing");
      seekTo(event.clientX);
      const move = ev => seekTo(ev.clientX);
      const up = () => { slide.stage.classList.remove("is-scrubbing"); bar.removeEventListener("pointermove", move); };
      bar.addEventListener("pointermove", move);
      bar.addEventListener("pointerup", up, { once: true });
      bar.addEventListener("pointercancel", up, { once: true });
    });
    on(bar, "keydown", event => {
      const media = slide.media;
      if (!media || !(media.duration > 0)) return;
      const rtl = getComputedStyle(bar).direction === "rtl";
      const step = { ArrowRight: rtl ? -5 : 5, ArrowLeft: rtl ? 5 : -5, Home: -Infinity, End: Infinity }[event.key];
      if (step === undefined) return;
      event.preventDefault(); event.stopPropagation();
      media.currentTime = Math.min(media.duration - 0.05, Math.max(0, media.currentTime + step));
      syncProgress(slide);
    });
  }
  async function countView(slide) {
    if (slide.counted || slide.counting) return;
    slide.counting = true;
    try {
      const response = await fetch("/api/supervidplayer/watch", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", ...guestHeader() }, body: JSON.stringify({ action: "view", videoId: slide.item.id }) });
      slide.counted = response.ok;
    } catch { /* counted on the next start */ } finally { slide.counting = false; }
  }

  // ------------------------------------------------------------------ captions
  async function loadCaptions(slide) {
    const item = slide.item;
    if ((slide.tracks === null || slide.captionsPending) && !slide.captionsLoading) {
      const signal = slide.controller?.signal || lifecycle.signal;
      slide.captionsLoading = true;
      try {
        const data = await window.SVPApi.request("captionsLoad", "/captions?" + withPreferences({ video: item.id }), { signal });
        if (signal.aborted) return;
        slide.tracks = (data.tracks || []).filter(track => track.cues?.length);
        slide.captionsPending = ["queued", "processing"].includes(data.captionJob?.state);
        if (data.defaultCaptions === true) slide.defaultCaptions = true;
      } catch { /* retry the next time the Short is opened */ }
      finally { slide.captionsLoading = false; }
    }
    slide.captionsButton.hidden = !slide.tracks?.length;
    if (!slide.media || !slide.tracks?.length) return;
    if (!slide.renderer && captions?.CaptionRenderer) {
      slide.renderer = new captions.CaptionRenderer(slide.layer, slide.media);
      captions.applyStyle?.(slide.layer, window.SVPSettings?.get?.()?.captions);
    }
    applyCaptions(slide);
  }
  function pickTrack(tracks) {
    const preferred = store.get("svp-caption-language", null) || String(ui.locale).split("-")[0];
    return tracks.find(item => item.language === preferred && item.kind === "manual") || tracks.find(item => item.language === preferred) || tracks.find(item => item.kind === "manual") || tracks[0];
  }
  function applyCaptions(slide) {
    const enabled = state.captionsOn || slide.defaultCaptions === true || window.SVPSettings?.get?.()?.alwaysCaptions === true;
    slide.captionsButton.setAttribute("aria-pressed", String(enabled));
    slide.renderer?.setTrack(enabled && slide.tracks?.length ? pickTrack(slide.tracks) : null);
    if (!enabled) slide.layer.hidden = true;
  }
  function setCaptions(value) {
    state.captionsOn = value;
    store.set("svp-captions-on", value);
    for (const slide of state.slides) { slide.defaultCaptions = false; slide.captionsButton.setAttribute("aria-pressed", String(value)); if (slide.renderer) applyCaptions(slide); }
    const slide = state.active;
    if (value && slide && slide.tracks && !slide.tracks.length) ui.toast(ui.t("svpShortsNoCaptions"), { icon: "captions-off" });
    else ui.toast(ui.t(value ? "svpShortsCaptionsOnDone" : "svpShortsCaptionsOffDone"), { icon: value ? "captions" : "captions-off" });
  }

  // ------------------------------------------------------------------ actions
  async function react(slide, reaction) {
    if (slide.reacting) return;
    slide.reacting = true;
    const item = slide.item;
    const previous = { selected: item.selectedReaction || null, likes: item.likeCount, dislikes: item.dislikeCount };
    const next = previous.selected === reaction ? null : reaction;
    const adjust = (count, name) => count === null || count === undefined ? count : Math.max(0, count + (next === name ? 1 : 0) - (previous.selected === name ? 1 : 0));
    Object.assign(item, { selectedReaction: next, likeCount: adjust(item.likeCount, "like"), dislikeCount: adjust(item.dislikeCount, "dislike") });
    syncRatings(slide);
    if (next) (reaction === "like" ? slide.like : slide.dislike).button.classList.add("is-popping");
    setTimeout(() => { slide.like.button.classList.remove("is-popping"); slide.dislike.button.classList.remove("is-popping"); }, 450);
    try {
      const data = await window.SVPApi.request("saveChanges", "/watch", { method: "POST", body: { action: "reaction", videoId: item.id, reaction }, headers: guestHeader() });
      if (item.likeCount !== null && item.likeCount !== undefined) { item.likeCount = data.counts.likeCount; item.dislikeCount = data.counts.dislikeCount; }
      syncRatings(slide);
    } catch {
      const increment = (count, name) => count === null || count === undefined ? count : count + (reaction === name ? 1 : 0);
      Object.assign(item, { selectedReaction: previous.selected, likeCount: increment(previous.likes, "like"), dislikeCount: increment(previous.dislikes, "dislike") });
      syncRatings(slide);

    } finally { slide.reacting = false; }
  }
  async function toggleFollow(slide) {
    if (await window.SVPAccount?.requireFollow?.() === false) return;
    const item = slide.item, was = following(item);
    const button = slide.follow;
    button.disabled = true;
    item.following = !was;
    syncFollow(slide);
    try {
      let channel;
      if (signedIn()) channel = (await window.SVPApi.request(was ? "unfollow" : "follow", "/channel/follow", { method: "POST", body: { channelId: item.channelId, action: was ? "unfollow" : "follow" } })).channel;
      else if (window.SVPFollows) channel = await (was ? window.SVPFollows.unfollow({ id: item.channelId }) : window.SVPFollows.follow({ id: item.channelId }));
      item.following = channel ? Boolean(channel.following ?? !was) : !was;
      // Keep every Short from this channel in step
      for (const other of state.slides) if (other !== slide && other.item.channelId === item.channelId) { other.item.following = item.following; syncFollow(other); }
      syncFollow(slide);
    } catch (error) {
      item.following = was;
      syncFollow(slide);
      ui.toast(window.SVPErrors.text(error, was ? "unfollow" : "follow"), { type: "error" });
    } finally { button.disabled = false; }
  }
  function openComments(slide) {
    if (!window.SVPComments) return;
    commentsSlide = slide;
    sheet.hidden = false;
    if (!sheet.isConnected) document.body.append(sheet);
    ui.translate(sheet); ui.enhance(sheet);
    window.SVPComments.mount(commentsBody, slide.item, { seek: seconds => { if (slide.media) slide.media.currentTime = seconds; }, offline: false });
    requestAnimationFrame(() => ui.openSheet(sheet, slide.comments.button));
  }
  async function shareShort(slide) {
    const item = slide.item, url = shareUrl(item);
    if (navigator.share) {
      try { await navigator.share({ title: item.title || "SuperVidPlayer", text: item.channelName || "", url }); return; }
      catch (error) { if (error.name === "AbortError") return; }
    }
    if (posts.share) posts.share({ url, title: item.title || "SuperVidPlayer", text: item.channelName || "" });
    else copyLink(item);
  }
  function copyLink(item) {
    navigator.clipboard.writeText(shareUrl(item)).then(() => ui.toast(ui.t("linkCopied"), { icon: "link" }), () => ui.toast(ui.t("couldNotCopy"), { type: "error" }));
  }
  function createMenu(slide) {
    const menu = h("div", { class: "mx-menu liquid-glass svp-shorts-menu", id: "svpShortsMenu", role: "menu", label: "more", hidden: true });
    menu.addEventListener("mx-select", event => { void moreAction(event.detail.value, slide); });
    const item = slide.item, owner = item.isOwner || item.canManage;
    const entries = [
      ["watch-later", "clock", "menuWatchLater"],
      ["captions", state.captionsOn ? "captions-off" : "captions", state.captionsOn ? "svpShortsCaptionsOff" : "svpShortsCaptionsOn", true],
      ["copy", "link", "menuCopyLink"],
      ["watch", "monitor-play", "svpShortsOpenPlayer"],
      owner ? null : ["not-interested", "ban", "menuNotInterested", true],
      owner ? null : ["report", "flag", signedIn() ? "menuReport" : "signInToReport"],
    ].filter(Boolean);
    const nodes = [];
    for (const [value, icon, key, separator] of entries) {
      if (separator && nodes.length) nodes.push(h("hr", { class: "mx-menu-sep" }));
      nodes.push(h("button", { type: "button", class: "mx-menu-item", role: "menuitem", tabindex: "-1", "data-value": value }, [ui.icon(icon), h("span", { i18n: key })]));
    }
    menu.replaceChildren(...nodes);
    ui.translate(menu); ui.enhance(menu);
    return menu;
  }
  async function moreAction(action, slide) {
    const item = slide.item;
    try {
      switch (action) {
        case "watch-later": await videos.act("watch-later", item, null, {}); break;
        case "captions": setCaptions(!state.captionsOn); if (state.captionsOn && slide.tracks === null) loadCaptions(slide); break;
        case "copy": copyLink(item); break;
        case "watch": slide.media?.pause(); window.SVPShell ? window.SVPShell.navigate(videos.watchUrl(item)) : location.assign(videos.watchUrl(item)); break;
        case "not-interested": await notInterested(slide); break;
        case "report": videos.report(item); break;
      }
    } catch (error) { failToast(error); }
  }
  async function notInterested(slide) {
    const index = state.slides.indexOf(slide);
    if (index < 0) return;
    await videos.feedback("not-interested", slide.item.id);
    const wasActive = state.active === slide;
    const target = state.slides[index + 1] || state.slides[index - 1] || null;
    observer.unobserve(slide.el);
    detach(slide);
    state.slides.splice(index, 1);
    slide.el.remove();
    if (wasActive) { state.active = null; if (target) { target.el.scrollIntoView({ block: "start" }); activate(target); } else showEmpty(); }
    syncNav();
    ui.toast(ui.t("feedbackVideoRemoved"), {
      icon: "ban",
      actions: [{ label: ui.t("undo"), onClick: async () => {
        try {
          await videos.feedback("restore-video", slide.item.id);
          if (!state.slides.length) { feed.replaceChildren(); nav.hidden = false; root.setAttribute("aria-busy", "false"); }
          const at = Math.min(index, state.slides.length);
          feed.insertBefore(slide.el, state.slides[at]?.el || null);
          state.slides.splice(at, 0, slide);
          observer.observe(slide.el);
          slide.el.scrollIntoView({ block: "start" });
          activate(slide);
        } catch (error) { failToast(error); }
      } }],
    });
  }

  // ------------------------------------------------------------------ moving between Shorts
  function activate(slide) {
    if (!slide || state.active === slide) return;
    const previous = state.active;
    state.active = slide;
    if (previous?.media) { previous.media.pause(); try { previous.media.currentTime = 0; } catch { /* not seekable yet */ } }
    if (previous) previous.unmuteHint.hidden = true;
    const index = state.slides.indexOf(slide);
    for (const [i, other] of state.slides.entries()) {
      other.el.classList.toggle("is-active", other === slide);
      other.el.setAttribute("aria-current", other === slide ? "true" : "false");
      // Keep the current Short and its neighbors loaded; release the rest
      if (Math.abs(i - index) > 1) detach(other);
    }
    attach(slide);
    if (slide.stream?.buffer || (slide.media && slide.media.src && !slide.stream)) { play(slide); loadCaptions(slide); }
    const next = state.slides[index + 1];
    if (next) attach(next);
    if (index >= state.slides.length - 3) loadMore();
    try {
      const url = new URL(location.href);
      url.searchParams.set("v", slide.item.id);
      history.replaceState(history.state, "", url);
    } catch { /* address unchanged */ }
    document.title = (slide.item.title ? slide.item.title + " · " : "") + ui.t("svpShortsTitle") + " · SuperVidPlayer";
    syncNav();
  }
  function syncNav() {
    const index = state.slides.indexOf(state.active);
    navUp.disabled = index <= 0;
    navDown.disabled = index < 0 || index >= state.slides.length - 1;
  }
  function go(delta) {
    const index = state.slides.indexOf(state.active);
    const target = state.slides[index + delta];
    if (!target) { if (delta > 0) loadMore(); return; }
    target.el.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
    activate(target);
    target.el.focus({ preventScroll: true });
  }
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting || entry.intersectionRatio < 0.6) continue;
      const slide = state.slides.find(item => item.el === entry.target);
      if (slide) activate(slide);
    }
  }, { root: feed, threshold: [0.6] });

  const busyElsewhere = target => target instanceof Element && target.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], [role=textbox], .mu-modal:not([hidden]), .mx-menu:not([hidden]), .mx-sheet.is-open, .mx-topbar, .mx-sidebar") !== null;
  function overlayOpen() { return Boolean(document.querySelector(".mu-modal:not([hidden]), .mx-sheet.is-open, .mx-menu:not([hidden])")); }
  on(document, "keydown", event => {
    if (state.hidden || page.hidden || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (busyElsewhere(event.target) || overlayOpen() || !state.slides.length) return;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const slide = state.active;
    const onControl = event.target instanceof Element && event.target.closest("button, a, [role=slider]");
    if (key === "ArrowDown" || key === "PageDown" || key === "j") { event.preventDefault(); unlock(); go(1); }
    else if (key === "ArrowUp" || key === "PageUp" || key === "k") { event.preventDefault(); unlock(); go(-1); }
    else if (key === " " && !onControl && slide) { event.preventDefault(); unlock(); togglePlay(slide); }
    else if (key === "m") { event.preventDefault(); setMuted(!state.muted, true); }
    else if (key === "c" && slide?.tracks?.length) { event.preventDefault(); setCaptions(!state.captionsOn); }
    else if ((key === "ArrowRight" || key === "ArrowLeft") && !onControl && slide?.media?.duration > 0) {
      event.preventDefault();
      const rtl = getComputedStyle(feed).direction === "rtl";
      const step = (key === "ArrowRight") !== rtl ? 5 : -5;
      slide.media.currentTime = Math.min(slide.media.duration - 0.05, Math.max(0, slide.media.currentTime + step));
    }
  });
  // Mouse wheel: one Short per gesture (a trackpad's inertia counts as the same gesture)
  on(feed, "wheel", event => {
    if (event.ctrlKey || Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
    if (event.target instanceof Element && event.target.closest(".svp-shorts-empty")) return;
    event.preventDefault();
    clearTimeout(state.wheelQuiet);
    state.wheelQuiet = setTimeout(() => { state.wheelLock = 0; }, 220);
    if (state.wheelLock || Math.abs(event.deltaY) < 4) return;
    state.wheelLock = 1;
    unlock();
    go(event.deltaY > 0 ? 1 : -1);
  }, { passive: false });
  on(root, "pointerdown", event => {
    // The mute controls decide for themselves, so a tap on them never unmutes and mutes again
    if (event.target instanceof Element && event.target.closest("[data-short-mute], .svp-short-unmute")) { state.unlocked = true; return; }
    unlock();
  });
  on(document, "keydown", event => { if (!state.hidden && root.contains(event.target)) unlock(); });
  on(document, "visibilitychange", () => {
    const slide = state.active;
    if (!slide?.media) return;
    if (document.hidden) { slide.wasPlaying = !slide.media.paused; slide.media.pause(); }
    else if (slide.wasPlaying && !state.hidden) play(slide);
  });
  on(document, "svp-settings-change", () => {
    for (const slide of state.slides) if (slide.renderer) { captions.applyStyle?.(slide.layer, window.SVPSettings?.get?.()?.captions); slide.renderer.refresh?.(); }
  });

  // Full height: the feed fills the space under the top bar
  function fit() {
    const top = Math.max(0, root.getBoundingClientRect().top + window.scrollY);
    root.style.setProperty("--svp-shorts-h", Math.max(420, window.innerHeight - Math.min(top, 200) - 12) + "px");
  }
  on(window, "resize", fit, { passive: true });

  page.addEventListener("svp-view-hidden", () => {
    state.hidden = true;
    for (const slide of state.slides) slide.media?.pause();
  }, { signal: lifecycle.signal });
  page.addEventListener("component-loading", () => {
    lifecycle.abort();
    observer.disconnect();
    sheetObserver.disconnect();
    if (commentsSlide) window.SVPComments?.unmount();
    if (sheet.classList.contains("is-open")) ui.closeSheet(sheet);
    sheet.remove();
    ui.release(page);
    for (const slide of state.slides) detach(slide);
    state.slides = [];
  }, { once: true });

  root.classList.add("svp-shorts");
  const heading = root.querySelector("#svpShortsHeading") || h("h1", { class: "mx-visually-hidden", id: "svpShortsHeading", i18n: "svpShortsTitle" });
  root.replaceChildren(heading, hint, live, feed, nav);
  ui.translate(root); ui.enhance(root);
  showLoading();
  page.setAttribute("data-svp-shorts-ready", "");
  requestAnimationFrame(fit);
  const ready = window.SVPSettings?.ready || Promise.resolve();
  ready.then(() => { if (!lifecycle.signal.aborted) { fit(); start(); } });
})();
