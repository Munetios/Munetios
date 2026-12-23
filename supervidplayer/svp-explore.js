/*!
 * SuperVidPlayer sections (components/explore.html):
 *   /supervidplayer/music | gaming | live | podcasts | learning | news
 *
 * - Music, Gaming and Live open with a full-width banner carousel that moves on by itself every 6 seconds (dots show
 *   progress; pause button; waits on hover, focus, swipe, hidden tab): each slide has its big light-weight title and
 *   details on one side and the thumbnail filling the other. Music and Gaming feature the category's trending videos
 *   (GET /home?category=…, its `featured` list). Live features live streams and premieres, upcoming ones with a
 *   countdown (GET /premieres).
 * - Below, every section lists its videos (GET /home with the section's filter), with "Show more" for the next page.
 */
(() => {
  "use strict";
  if (document.currentScript && !document.currentScript.isConnected) return;
  const page = window.SVPPages.host(document.currentScript, "[data-svp-explore-view]");
  const root = page.querySelector("[data-explore-page]");
  const ui = window.MunetiosExpressive;
  const posts = window.SVPPosts;
  const { h } = posts;
  const videos = window.SVPVideos;
  const lifecycle = new AbortController();
  const SECTIONS = {
    music: { icon: "music", label: "music", sub: "svpExploreSubMusic", params: { category: "music" }, carousel: "featured" },
    gaming: { icon: "gamepad-2", label: "gaming", sub: "svpExploreSubGaming", params: { category: "gaming" }, carousel: "featured" },
    live: { icon: "radio", label: "live", sub: "svpExploreSubLive", params: { tab: "live" }, carousel: "live" },
    podcasts: { icon: "podcast", label: "podcasts", sub: "svpExploreSubPodcasts", params: { tab: "podcasts" } },
    learning: { icon: "graduation-cap", label: "learning", sub: "svpExploreSubLearning", params: { category: "education" } },
    news: { icon: "newspaper", label: "news", sub: "svpExploreSubNews", params: { category: "news" } },
  };
  const id = location.pathname.split("/").filter(Boolean).pop().toLowerCase();
  const section = SECTIONS[id] || SECTIONS.music;
  let request = null, timer = null, cursor = null;

  const finish = scope => { ui.translate(scope); ui.enhance(scope); };
  const number = value => new Intl.NumberFormat(ui.locale).format(Number(value) || 0);
  const button = (key, icon, onClick, classes = "mx-btn mx-btn-tonal") => {
    const node = h("button", { type: "button", class: classes }, [icon ? ui.icon(icon) : null, key ? h("span", { i18n: key }) : null]);
    node.addEventListener("click", onClick);
    return node;
  };
  function query(extra = {}) {
    const params = new URLSearchParams({ ...section.params, ...extra });
    window.SVPPreferences?.apply(params);
    videos.excludedParams?.(params);
    return params;
  }
  const get = (path, signal) => window.SVPApi.request("videosLoad", path, { signal });

  // ------------------------------------------------------------------ countdown text for premieres
  const startsAt = video => Date.now() + (Number(video.premiereStartsInMs) || 0);
  function countdown(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const days = Math.floor(total / 86400), hours = Math.floor(total % 86400 / 3600), minutes = Math.floor(total % 3600 / 60), seconds = total % 60;
    const pad = value => String(value).padStart(2, "0");
    return (days ? ui.t("svpPremiereDaysShort", { n: number(days) }) + " " : "") + (days || hours ? pad(hours) + ":" : "") + pad(minutes) + ":" + pad(seconds);
  }

  // ------------------------------------------------------------------ carousel
  function slide(video, index) {
    const premiere = video.premiere === true && Number.isFinite(video.premiereStartsInMs);
    const upcoming = premiere && video.premiereStartsInMs > 0;
    const live = !upcoming && (video.status === "live" || video.kind === "live" && !video.endedAt || premiere);
    const href = videos.watchUrl(video);
    const image = videos.safeMedia(video.thumbnail);
    const badge = upcoming ? h("span", { class: "svp-feature-badge is-upcoming" }, [ui.icon("clapperboard"), h("span", { i18n: "svpPremiere" })])
      : live ? h("span", { class: "svp-feature-badge is-live" }, [h("span", { class: "svp-feature-dot", "aria-hidden": "true" }), h("span", { i18n: premiere ? "svpPremiereLive" : "svpExploreLiveNow" })])
      : h("span", { class: "svp-feature-badge" }, [ui.icon("trending-up"), h("span", { text: ui.t("svpExploreRank", { n: number(index + 1) }) })]);
    const clock = upcoming ? h("span", { class: "svp-feature-clock", "data-starts": String(startsAt(video)), role: "timer" }) : null;
    const meta = [video.channelName, upcoming ? null : video.viewCount != null ? ui.t("viewsCount", { n: videos.compact(video.viewCount) }) : null].filter(Boolean).join(" · ");
    return h("article", { class: "mx-carousel-item svp-feature-slide" }, [
      h("div", { class: "svp-feature-text" }, [
        badge,
        h("h3", { class: "svp-feature-title", dir: "auto" }, [h("a", { href, text: video.title || "" })]),
        meta ? h("p", { class: "svp-feature-meta", dir: "auto", text: meta }) : null,
        clock ? h("p", { class: "svp-feature-when" }, [h("span", { i18n: "svpPremiereIn" }), " ", clock]) : null,
        h("a", { class: "mx-btn mx-btn-filled svp-feature-cta", href }, [ui.icon(upcoming ? "message-circle" : "play"), h("span", { i18n: upcoming ? "svpExploreWaitingRoom" : "svpExploreWatch" })]),
      ]),
      h("a", { class: "svp-feature-thumb", href, tabindex: "-1", "aria-hidden": "true" }, [
        image ? h("img", { src: image, alt: "", loading: index ? "lazy" : "eager" }) : h("span", { class: "mx-shape mx-shape-clover", "aria-hidden": "true" }, [ui.icon(section.icon)]),
      ]),
    ]);
  }
  function tickClocks(scope) {
    clearInterval(timer);
    const clocks = [...scope.querySelectorAll(".svp-feature-clock")];
    if (!clocks.length) return;
    const tick = () => {
      for (const clock of clocks) {
        const left = Number(clock.dataset.starts) - Date.now();
        clock.textContent = left > 0 ? countdown(left) : ui.t("svpPremiereStarting");
      }
    };
    tick();
    timer = setInterval(tick, 1000);
  }
  // Full-width banner, one slide at a time. Like YouTube's category banners it moves on by itself every
  // 6 seconds and loops; it waits while the pointer or focus is on it, while it's swiped, when the tab is hidden or the
  // banner is off screen, and stays paused after the pause button (or when Reduce motion is on).
  const ROTATE_MS = 6000;
  let rotator = null;
  function carousel(items) {
    rotator?.destroy();
    rotator = null;
    if (!items.length) return null;
    const track = h("div", { class: "mx-carousel-track svp-feature-track", "aria-live": "off" }, items.map((item, index) => {
      const node = slide(item, index);
      node.setAttribute("role", "group");
      node.setAttribute("aria-roledescription", "slide");
      node.setAttribute("aria-label", ui.t("svpExploreSlide", { n: number(index + 1), total: number(items.length) }));
      return node;
    }));
    const many = items.length > 1;
    const step = (icon, label, delta) => {
      const node = h("button", { type: "button", class: "mx-icon-btn", label }, [ui.icon(icon)]);
      node.querySelector("icon, svg")?.classList.add("mx-icon-flip");
      node.addEventListener("click", () => { go(index + delta, true); });
      return node;
    };
    const toggle = h("button", { type: "button", class: "mx-icon-btn svp-feature-pause", "aria-pressed": "false" });
    const dots = h("div", { class: "svp-feature-dots", role: "group", label: "svpExploreFeatured" }, items.map((_, at) => {
      const dot = h("button", { type: "button", class: "svp-feature-dot-btn", "aria-label": ui.t("svpExploreSlide", { n: number(at + 1), total: number(items.length) }) }, [h("span", { class: "svp-feature-progress" })]);
      dot.addEventListener("click", () => go(at, true));
      return dot;
    }));
    const node = h("section", { class: "mx-carousel svp-feature", "aria-roledescription": "carousel", label: "svpExploreFeatured" }, [
      h("div", { class: "svp-feature-head" }, [
        h("h2", { i18n: section.carousel === "live" ? "svpExploreLiveAndPremieres" : "svpExploreFeatured" }),
        many ? h("div", { class: "mx-carousel-controls" }, [toggle, step("chevron-left", "previous", -1), step("chevron-right", "next", 1)]) : null,
      ]),
      track,
      many ? dots : null,
    ]);
    if (!many) return node;

    const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.hasAttribute("data-svp-reduce-motion");
    let index = 0, timeout = 0, started = 0, left = ROTATE_MS, paused = reduce(), holds = new Set(), scrollEnd = 0;
    const rtl = () => getComputedStyle(track).direction === "rtl";
    const width = () => track.clientWidth || 1;
    function paint() {
      [...dots.children].forEach((dot, at) => {
        dot.classList.toggle("is-active", at === index);
        if (at === index) dot.setAttribute("aria-current", "true"); else dot.removeAttribute("aria-current");
      });
      [...track.children].forEach((item, at) => { item.inert = at !== index; });
      const running = !paused && !holds.size;
      node.classList.toggle("is-running", running);
      toggle.setAttribute("aria-pressed", String(paused));
      toggle.setAttribute("aria-label", ui.t(paused ? "svpExplorePlay" : "svpExplorePause"));
      toggle.dataset.tooltip = toggle.getAttribute("aria-label");
      toggle.replaceChildren(ui.icon(paused ? "play" : "pause"));
    }
    // The active dot fills up over the time left; restarting the animation keeps it in step after a pause
    function restartBar() {
      const bar = dots.children[index]?.querySelector(".svp-feature-progress");
      if (!bar) return;
      bar.style.animation = "none";
      void bar.offsetWidth;
      bar.style.animation = "";
      bar.style.setProperty("--svp-feature-ms", left + "ms");
      bar.style.setProperty("--svp-feature-from", String(1 - left / ROTATE_MS));
    }
    function schedule() {
      clearTimeout(timeout);
      paint();
      if (paused || holds.size) return;
      started = Date.now();
      restartBar();
      timeout = setTimeout(() => { left = ROTATE_MS; go(index + 1, false); }, left);
    }
    function hold(reason) {
      if (holds.has(reason)) return;
      if (!holds.size && !paused) left = Math.max(400, left - (Date.now() - started));
      holds.add(reason);
      clearTimeout(timeout);
      paint();
    }
    function release(reason) {
      if (!holds.delete(reason)) return;
      schedule();
    }
    function go(target, byUser) {
      index = (target + items.length) % items.length;
      if (byUser) left = ROTATE_MS;
      const x = index * width() * (rtl() ? -1 : 1);
      track.scrollTo({ left: x, behavior: reduce() ? "auto" : "smooth" });
      schedule();
    }
    toggle.addEventListener("click", () => {
      paused = !paused;
      if (!paused) left = ROTATE_MS;
      schedule();
    });
    // Swipes and trackpad scrolls: follow where the track settles
    track.addEventListener("scroll", () => {
      clearTimeout(scrollEnd);
      scrollEnd = setTimeout(() => {
        const at = Math.round(Math.abs(track.scrollLeft) / width());
        if (at !== index) { index = Math.min(items.length - 1, at); left = ROTATE_MS; schedule(); }
      }, 140);
    }, { passive: true });
    node.addEventListener("pointerenter", () => hold("pointer"));
    node.addEventListener("pointerleave", () => release("pointer"));
    // Keyboard focus holds the slide (time to read it); a mouse click on a dot or arrow doesn't
    node.addEventListener("focusin", event => { if (event.target.matches?.(":focus-visible")) hold("focus"); });
    node.addEventListener("focusout", event => { if (!node.contains(event.relatedTarget)) release("focus"); });
    track.addEventListener("touchstart", () => hold("touch"), { passive: true });
    track.addEventListener("touchend", () => setTimeout(() => release("touch"), 600), { passive: true });
    const onHidden = () => (document.hidden ? hold("hidden") : release("hidden"));
    document.addEventListener("visibilitychange", onHidden);
    const observer = "IntersectionObserver" in window ? new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && entry.intersectionRatio >= 0.5) release("offscreen"); else hold("offscreen");
    }, { threshold: [0, 0.5, 1] }) : null;
    observer?.observe(node);
    // Width changes (sidebar, window) keep the current slide in place
    const resize = "ResizeObserver" in window ? new ResizeObserver(() => { track.scrollTo({ left: index * width() * (rtl() ? -1 : 1), behavior: "auto" }); }) : null;
    resize?.observe(track);
    rotator = {
      destroy() {
        clearTimeout(timeout); clearTimeout(scrollEnd);
        document.removeEventListener("visibilitychange", onHidden);
        observer?.disconnect(); resize?.disconnect();
      },
    };
    requestAnimationFrame(schedule);
    return node;
  }

  // ------------------------------------------------------------------ page
  function state(icon, title, body, actions = []) {
    return h("div", { class: "svp-empty" }, [h("span", { class: "mx-shape mx-shape-clover mx-shape-morph", "aria-hidden": "true" }, [ui.icon(icon)]), h("h2", { i18n: title }), body ? h("p", { class: "mu-muted", i18n: body }) : null, ...actions]);
  }
  async function load() {
    request?.abort();
    request = new AbortController();
    const signal = request.signal;
    clearInterval(timer);
    cursor = null;
    const head = h("header", { class: "svp-page-head svp-explore-head" }, [
      h("span", { class: "mx-shape mx-shape-cookie svp-explore-shape", "aria-hidden": "true" }, [ui.icon(section.icon)]),
      h("div", {}, [h("h1", { id: "svpExploreTitle", i18n: section.label }), h("p", { class: "mu-muted", i18n: section.sub })]),
    ]);
    if (id === "gaming") head.append(h("a", { class: "mx-btn mx-btn-tonal", style: "margin-inline-start:auto", href: "/supervidplayer/games" }, [ui.icon("gamepad-2"), h("span", { i18n: "svpGames" })]));
    const featured = h("div", { class: "svp-explore-featured" }, section.carousel ? [h("div", { class: "svp-feature-skeleton mx-skeleton", "aria-hidden": "true" })] : []);
    const grid = h("div", { class: "svp-video-grid" }, Array.from({ length: 8 }, () => videos.skeleton()));
    const more = h("div", { class: "svp-explore-more" });
    root.replaceChildren(head, featured, h("h2", { class: "svp-explore-sub", i18n: section.carousel === "live" ? "svpExploreLiveAll" : "svpExploreLatest" }), grid, more);
    root.setAttribute("aria-busy", "true");
    finish(root);
    try {
      const [feed, premieres] = await Promise.all([
        get("/home?" + query(), signal),
        section.carousel === "live" ? get("/premieres", signal).catch(error => { if (error.name === "AbortError") throw error; return { videos: [] }; }) : null,
      ]);
      if (signal.aborted) return;
      const list = feed.videos || [];
      const slides = section.carousel === "featured" ? feed.featured || []
        : section.carousel === "live" ? dedupe([...(premieres?.videos || []), ...list.filter(item => item.status === "live" || item.kind === "live" && !item.endedAt)]) : [];
      featured.replaceChildren(...[carousel(slides)].filter(Boolean));
      finish(featured);
      tickClocks(featured);
      showVideos(grid, list, true);
      cursor = feed.nextCursor || null;
      paintMore(more, grid);
    } catch (error) {
      if (error.name === "AbortError") return;
      featured.replaceChildren();
      grid.replaceChildren(state("cloud-off", "svpExploreError", null, [button("retry", "refresh-cw", load, "mx-btn mx-btn-filled")]));
      finish(grid);
    } finally {
      if (!signal.aborted) root.removeAttribute("aria-busy");
    }
  }
  function dedupe(items) {
    const seen = new Set();
    return items.filter(item => !seen.has(item.id) && seen.add(item.id));
  }
  function showVideos(grid, list, replace) {
    const cards = list.map(item => videos.card(item, { context: "home" }));
    if (replace) {
      grid.replaceChildren(...(cards.length ? cards : [state(section.icon, "svpExploreEmpty", "svpExploreEmptyBody", [h("a", { class: "mx-btn mx-btn-filled", href: "/supervidplayer/home" }, [ui.icon("house"), h("span", { i18n: "home" })])])]));
      grid.classList.toggle("is-empty", !cards.length);
    } else grid.append(...cards);
    finish(grid);
  }
  function paintMore(more, grid) {
    more.replaceChildren();
    if (!cursor) return;
    const next = button("svpExploreShowMore", "chevron-down", async () => {
      next.disabled = true;
      try {
        const data = await get("/home?" + query({ cursor }), request.signal);
        showVideos(grid, data.videos || [], false);
        cursor = data.nextCursor && data.nextCursor !== cursor ? data.nextCursor : null;
        paintMore(more, grid);
      } catch (error) { if (error.name !== "AbortError") { next.disabled = false; ui.toast(window.SVPErrors.text(error, "videosLoad"), { type: "error" }); } }
    });
    more.append(next);
    finish(more);
  }

  document.addEventListener("svp-preferences-change", load, { signal: lifecycle.signal });
  page.addEventListener("svp-view-hidden", () => { request?.abort(); clearInterval(timer); rotator?.destroy(); rotator = null; }, { signal: lifecycle.signal });
  page.addEventListener("component-loading", () => { lifecycle.abort(); request?.abort(); clearInterval(timer); rotator?.destroy(); rotator = null; }, { once: true });
  document.title = ui.t(section.label) + " · SuperVidPlayer";
  page.setAttribute("data-svp-explore-ready", "");
  (window.SVPSettings?.ready || Promise.resolve()).then(() => { if (!lifecycle.signal.aborted) load(); });
})();
