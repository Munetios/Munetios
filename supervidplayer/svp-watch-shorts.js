/*!
 * SuperVidPlayer watch page Shorts mode (svp-watch-shorts.js)
 *
 *   const shorts = SVPWatchShorts.create({ player, root, find, page });
 *   shorts.update(video, { offline })   // after the record loads: enters or leaves Shorts mode
 *   shorts.check()                      // after loadedmetadata: the real picture size can make it a Short
 *   shorts.destroy()
 *
 * Shorts mode: vertical 9:16 stage, tap to pause, loops, progress along the bottom, mute toggle,
 * title / channel / Follow over the picture and big Expressive circle buttons on the side
 * (Like, Dislike, Comments, Share, Remix, More). The buttons drive the watch page's own controls,
 * so ratings, follows, and sharing behave exactly like the regular layout.
 */
(function () {
  "use strict";
  if (window.SVPWatchShorts) return;
  const ui = window.MunetiosExpressive;
  const { h, clock, clamp } = window.SVPPlayerTools;

  function create({ player, root, find, page }) {
    const host = player.host, media = player.media;
    const listeners = new AbortController();
    const on = (target, type, handler) => target.addEventListener(type, handler, { signal: listeners.signal });
    const renderPending = () => page.hasAttribute("data-svp-render-pending");
    let video = null, offline = false, active = false, ui_ = null, sheet = null, sectionHome = null, commentTotal = null;

    // ------------------------------------------------------------ overlay
    function circle(name, icon, label, handler) {
      const button = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-lg svp-shorts-btn", "data-shorts": name, label }, [ui.icon(icon)]);
      button.addEventListener("click", event => { event.stopPropagation(); handler(event); });
      const count = h("span", { class: "svp-shorts-count", "aria-hidden": "true" });
      return { wrap: h("div", { class: "svp-shorts-action" }, [button, count]), button, count };
    }
    function build() {
      const actions = {
        like: circle("like", "thumbs-up", "watchLike", () => find("[data-watch-like]")?.click()),
        dislike: circle("dislike", "thumbs-down", "watchDislike", () => find("[data-watch-dislike]")?.click()),
        comments: circle("comments", "message-circle", "watchComments", event => openComments(event.currentTarget)),
        share: circle("share", "share-2", "share", () => find("[data-watch-share]")?.click()),
        remix: circle("remix", "scissors", "svpPxRemix", event => openClip(event.currentTarget)),
      };
      actions.dislike.count.dataset.mxI18n = "watchDislike";
      actions.share.count.dataset.mxI18n = "share";
      actions.remix.count.dataset.mxI18n = "svpPxRemix";
      const more = h("div", { class: "svp-shorts-action svp-shorts-more" });
      const rail = h("div", { class: "svp-shorts-rail", role: "toolbar", "aria-orientation": "vertical", label: "svpPxShortsActions" }, [...Object.values(actions).map(item => item.wrap), more]);
      // Waiting for svp-render.js: Remix and More do nothing (Share drives the watch page's button, which waits too)
      rail.addEventListener("click", event => {
        if (!renderPending() || !event.target.closest('[data-shorts="remix"], .svp-shorts-more button')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      }, { capture: true, signal: listeners.signal });
      on(rail, "keydown", event => {
        if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
        const buttons = [...rail.querySelectorAll("button:not([disabled])")].filter(node => node.getClientRects().length);
        const index = buttons.indexOf(document.activeElement);
        if (index < 0) return;
        event.preventDefault(); event.stopPropagation();
        buttons[(index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length].focus();
      });
      const mute = h("button", { type: "button", class: "mx-icon-btn svp-shorts-top-btn", "data-shorts": "mute" });
      const settings = h("button", { type: "button", class: "mx-icon-btn svp-shorts-top-btn", label: "playerSettings", "aria-haspopup": "dialog" }, [ui.icon("settings")]);
      const fullscreen = h("button", { type: "button", class: "mx-icon-btn svp-shorts-top-btn", label: "playerFullscreen" }, [ui.icon("maximize")]);
      const play = h("button", { type: "button", class: "mx-icon-btn svp-shorts-top-btn" });
      for (const [button, handler] of [[mute, () => player.toggleMute()], [settings, () => player.toggleMenu()], [fullscreen, () => player.toggleFullscreen()], [play, () => player.toggle()]]) {
        button.addEventListener("click", event => { event.stopPropagation(); handler(); });
      }
      const top = h("div", { class: "svp-shorts-top" }, [play, h("span", { class: "svp-shorts-spacer" }), mute, settings, fullscreen]);
      const avatar = h("a", { class: "svp-shorts-avatar", tabindex: "-1", "aria-hidden": "true" });
      const channel = h("a", { class: "svp-shorts-channel" });
      const follow = h("button", { type: "button", class: "mx-btn mx-btn-filled svp-shorts-follow" });
      follow.addEventListener("click", event => { event.stopPropagation(); find("[data-watch-follow]")?.click(); });
      const title = h("p", { class: "svp-shorts-title", dir: "auto" });
      const info = h("div", { class: "svp-shorts-info" }, [h("div", { class: "svp-shorts-byline" }, [avatar, channel, follow]), title]);
      for (const link of [avatar, channel]) link.addEventListener("click", event => event.stopPropagation());
      const layer = h("div", { class: "svp-shorts-ui", hidden: true }, [top, info, rail]);
      host.append(layer);
      ui_ = { layer, actions, more, mute, settings, fullscreen, play, avatar, channel, follow, title };
    }

    // ------------------------------------------------------------ mirror the watch page's controls
    function compact(value) { return value === null || value === undefined || value === "" ? "" : window.SVPVideos.compact(Number(value)); }
    function sync() {
      if (!ui_ || !active) return;
      const { actions } = ui_;
      const like = find("[data-watch-like]"), dislike = find("[data-watch-dislike]"), rating = find("[data-watch-rating]");
      for (const [item, source] of [[actions.like, like], [actions.dislike, dislike]]) {
        const pressed = source?.getAttribute("aria-pressed") === "true";
        item.button.setAttribute("aria-pressed", String(pressed));
        item.button.classList.toggle("mx-icon-btn-filled", pressed);
        item.button.disabled = Boolean(source?.disabled);
        item.wrap.hidden = Boolean(rating?.hidden);
      }
      const likes = find("[data-watch-like-count]")?.textContent || "";
      actions.like.count.textContent = likes;
      actions.like.count.removeAttribute("data-mx-i18n");
      if (!likes) { actions.like.count.dataset.mxI18n = "watchLike"; }
      actions.share.wrap.hidden = Boolean(find("[data-watch-share]")?.hidden);
      actions.remix.wrap.hidden = offline || !video || video.allowClips === false && !video.isOwner;
      actions.comments.wrap.hidden = offline || video?.commentsEnabled === false;
      actions.comments.count.textContent = commentTotal !== null ? compact(commentTotal) : "";
      if (commentTotal === null) actions.comments.count.dataset.mxI18n = "watchComments"; else actions.comments.count.removeAttribute("data-mx-i18n");
      // Follow
      const source = find("[data-watch-follow]");
      const following = source?.getAttribute("aria-pressed") === "true";
      ui_.follow.hidden = !source || source.hidden;
      ui_.follow.disabled = Boolean(source?.disabled);
      ui_.follow.className = "mx-btn svp-shorts-follow " + (following ? "mx-btn-tonal" : "mx-btn-filled");
      ui_.follow.setAttribute("aria-pressed", String(following));
      ui_.follow.replaceChildren(h("span", { i18n: following ? "svpChFollowing" : "svpChFollow" }));
      syncPlayer();
      ui.translate(ui_.layer);
    }
    function syncPlayer() {
      if (!ui_) return;
      const muted = media.muted || media.volume === 0;
      ui_.mute.replaceChildren(ui.icon(muted ? "volume-x" : "volume-2"));
      ui_.mute.dataset.mxI18nLabel = muted ? "playerUnmute" : "playerMute";
      ui_.mute.setAttribute("aria-pressed", String(muted));
      const paused = media.paused || media.ended;
      ui_.play.replaceChildren(ui.icon(paused ? "play" : "pause"));
      ui_.play.dataset.mxI18nLabel = paused ? "playerPlay" : "playerPause";
      const full = player.isFullscreen();
      ui_.fullscreen.replaceChildren(ui.icon(full ? "minimize" : "maximize"));
      ui_.fullscreen.dataset.mxI18nLabel = full ? "playerExitFullscreen" : "playerFullscreen";
      ui_.settings.setAttribute("aria-expanded", String(!player.menu.hidden));
      ui.translate(ui_.layer.firstChild);
    }
    const observer = new MutationObserver(() => sync());
    function observe() {
      observer.disconnect();
      for (const selector of ["[data-watch-rating]", "[data-watch-follow]", "[data-watch-share]"]) {
        const node = find(selector);
        if (node) observer.observe(node, { attributes: true, childList: true, subtree: true, characterData: true, attributeFilter: ["aria-pressed", "hidden", "disabled", "class"] });
      }
    }
    for (const type of ["volumechange", "play", "pause", "ended"]) on(media, type, syncPlayer);
    on(host, "svp-player-fullscreen", syncPlayer);
    on(host, "click", () => queueMicrotask(syncPlayer));
    on(page, "svp-comments-count", event => { commentTotal = Number(event.detail?.total); if (!Number.isFinite(commentTotal)) commentTotal = null; sync(); });

    function render() {
      if (!ui_) build();
      const { avatar, channel, title, more } = ui_;
      // Like the watch page, the channel opens only once svp-render.js is ready
      const href = window.SVPVideos.channelHref(video);
      for (const link of [avatar, channel]) {
        if (renderPending()) link.removeAttribute("href");
        else link.href = href;
      }
      avatar.replaceChildren(window.SVPPosts.avatar({ name: video.channelName, profilePictureUrl: video.channelAvatar }, "mx-avatar-sm"));
      channel.replaceChildren(h("bdi", { text: video.channelName || "" }));
      title.textContent = video.title || "";
      more.replaceChildren();
      if (!offline) {
        const button = window.SVPVideos.menuButton(video, null, { context: "watch" });
        button.className = "mx-icon-btn mx-icon-btn-lg svp-shorts-btn svp-card-menu";
        button.addEventListener("click", event => event.stopPropagation());
        more.append(button, h("span", { class: "svp-shorts-count", "aria-hidden": "true", i18n: "svpPxMore" }));
      }
      more.hidden = offline;
      observe();
      sync();
      ui.enhance(ui_.layer);
    }

    // ------------------------------------------------------------ enter / leave
    function setActive(next) {
      if (next === active) { if (active) render(); return; }
      active = next;
      root.classList.toggle("is-short", active);
      host.classList.toggle("is-short", active);
      media.loop = active;
      if (active) {
        render();
        ui_.layer.hidden = false;
        player.renderer?.refresh?.();
      } else {
        if (ui_) ui_.layer.hidden = true;
        observer.disconnect();
        closeComments();
      }
      root.dispatchEvent(new CustomEvent("svp-shorts-mode", { bubbles: true, detail: { active } }));
    }
    function update(next, options = {}) {
      video = next; offline = Boolean(options.offline);
      commentTotal = null;
      setActive(Boolean(video) && window.SVPShortDetect.isShort(video));
    }
    function check() {
      if (!video) return;
      setActive(window.SVPShortDetect.isShortMedia(video, media));
    }
    on(media, "loadedmetadata", check);

    // ------------------------------------------------------------ comments sheet
    const leaveFullscreen = () => player.exitFullscreen();
    async function openComments(opener) {
      await leaveFullscreen();
      const section = find("[data-watch-comments]");
      if (!section) return;
      if (!sheet) {
        const close = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-tonal", "data-mx-close": "", label: "close" }, [ui.icon("x")]);
        sheet = h("div", { class: "mx-sheet liquid-glass svp-shorts-sheet", "aria-labelledby": "svpShortsCommentsTitle" }, [
          h("button", { type: "button", class: "mx-sheet-grip", "data-mx-close": "", label: "close" }),
          h("div", { class: "mx-sheet-head" }, [h("h2", { id: "svpShortsCommentsTitle", i18n: "watchComments" }), close]),
          h("div", { class: "svp-shorts-sheet-body" }),
        ]);
        new MutationObserver(() => { if (!sheet.classList.contains("is-open")) restoreComments(); }).observe(sheet, { attributeFilter: ["class"] });
        ui.translate(sheet); ui.enhance(sheet);
      }
      sheet.classList.toggle("mx-side-sheet", matchMedia("(min-width: 1100px)").matches);
      sheet.classList.toggle("mx-sheet", !sheet.classList.contains("mx-side-sheet"));
      if (!sectionHome) {
        sectionHome = document.createComment("svp-comments-home");
        section.before(sectionHome);
        sheet.querySelector(".svp-shorts-sheet-body").append(section);
      }
      section.hidden = false;
      ui.openSheet(sheet, opener);
    }
    function restoreComments() {
      if (!sectionHome) return;
      const section = sheet?.querySelector("[data-watch-comments]");
      if (section && sectionHome.parentNode) sectionHome.replaceWith(section);
      else sectionHome.remove();
      sectionHome = null;
    }
    function closeComments() {
      if (sheet?.classList.contains("is-open")) ui.closeSheet(sheet);
      restoreComments();
    }

    // ------------------------------------------------------------ remix (create a clip)
    async function openClip(opener) {
      if (!video || window.MunetiosOrgPolicies?.blocked("supervidplayer", "clips")) return;
      await leaveFullscreen();
      if (!window.SVPSettings.getAccountId()) {
        ui.toast(ui.t("svpPxClipSignIn"), { icon: "log-in" });
        return;
      }
      const controls = window.MunetiosUI;
      const duration = player.duration() || Number(video.durationSeconds) || 0;
      const now = media.currentTime || 0;
      const short = root.classList.contains("is-short");
      const startValue = short ? 0 : Math.max(0, now - 15), endValue = short ? duration : Math.min(duration, now + 15);
      const field = (label, input) => h("label", { class: "mx-field" }, [h("span", { class: "mx-field-box" }, [h("span", { class: "mx-field-control" }, [input, h("span", { class: "mx-field-label", i18n: label })])])]);
      const name = h("input", { type: "text", maxlength: "100", placeholder: " ", dir: "auto", required: true, value: (video.title || "").slice(0, 100) });
      const timeInput = value => h("input", { type: "number", min: "0", max: String(Math.floor(duration * 10) / 10), step: "0.1", inputmode: "decimal", placeholder: " ", value: String(Math.round(value * 10) / 10) });
      const start = timeInput(startValue), end = timeInput(endValue);
      const timeRow = (label, input) => {
        const out = h("output", { class: "svp-clip-clock", "aria-live": "polite", dir: "ltr" });
        const refresh = () => { out.textContent = clock(Number(input.value) || 0); };
        input.addEventListener("input", refresh); refresh();
        const now_ = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-tonal", label: "svpPxClipUseCurrent", "data-tooltip": "" }, [ui.icon("timer")]);
        now_.addEventListener("click", () => { input.value = String(Math.round(clamp(media.currentTime, 0, duration) * 10) / 10); refresh(); });
        return h("div", { class: "svp-clip-row" }, [field(label, input), out, now_]);
      };
      const channelPicker = h("select", { class: "mu-select", "aria-label": ui.t("svpPxClipChannel") });
      const visibility = h("select", { class: "mu-select", "aria-label": ui.t("svpPxClipVisibility") }, ["public", "unlisted", "followers_only", "private"].map(value => h("option", { value, i18n: "visibility_" + value })));
      const status = h("p", { class: "svp-clip-status", role: "status" });
      const submit = h("button", { type: "submit", class: "mx-btn mx-btn-filled", disabled: true }, [ui.icon("scissors"), h("span", { i18n: "svpPxClipCreate" })]);
      const form = h("form", { class: "svp-clip-form", novalidate: true }, [
        field("svpPxClipName", name),
        timeRow("svpPxClipStart", start),
        timeRow("svpPxClipEnd", end),
        h("div", { class: "svp-clip-row" }, [h("span", { class: "svp-clip-label", i18n: "svpPxClipChannel" }), channelPicker]),
        h("div", { class: "svp-clip-row" }, [h("span", { class: "svp-clip-label", i18n: "svpPxClipVisibility" }), visibility]),
        status,
        h("div", { class: "mu-dialog-actions" }, [h("button", { type: "button", class: "mx-btn", "data-mu-close": "", i18n: "cancel" }), submit]),
      ]);
      const modal = h("div", { class: "mu-modal svp-video-dialog svp-clip-dialog", hidden: true }, [
        h("div", { class: "mu-dialog liquid-glass", role: "dialog", "aria-modal": "true", "aria-labelledby": "svpClipTitle" }, [
          h("div", { class: "mx-dialog-hero" }, [h("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [ui.icon("scissors")]), h("h2", { id: "svpClipTitle", i18n: "svpPxClipTitle" })]),
          form,
        ]),
      ]);
      document.body.append(modal);
      ui.translate(modal); ui.enhance(modal);
      controls.enhanceSelect?.(visibility);
      controls.openModal(modal, opener);
      new MutationObserver((_, watcher) => { if (modal.hidden) { watcher.disconnect(); setTimeout(() => modal.remove(), 400); } }).observe(modal, { attributeFilter: ["hidden"] });
      try {
        await window.SVPSettings.ready;
        const data = await window.SVPApi.request("videosLoad", "/channels");
        const channels = (data.channels || []).filter(item => item.isOwner || ["owner", "manager", "editor"].includes(item.role));
        if (!channels.length) { status.textContent = ui.t("svpPxClipNeedChannel"); return; }
        const preferred = window.SVPSettings.get().activeChannelId;
        channelPicker.replaceChildren(...channels.map(item => h("option", { value: item.id, text: item.name })));
        channelPicker.value = (channels.find(item => item.id === preferred) || channels[0]).id;
        controls.enhanceSelect?.(channelPicker);
        controls.refreshSelect?.(channelPicker);
        submit.disabled = false;
      } catch (error) { status.textContent = window.SVPErrors.text(error); }
      form.addEventListener("submit", async event => {
        event.preventDefault();
        const from = Number(start.value), to = Number(end.value), title = name.value.trim();
        if (!title) { status.textContent = ui.t("svpPxClipNeedTitle"); name.focus(); return; }
        if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to - from < 1 || (duration && to > duration + 0.5)) { status.textContent = ui.t("svpPxClipRange"); start.focus(); return; }
        submit.disabled = true;
        status.textContent = ui.t("loading");
        try {
          await window.SVPApi.request("saveChanges", "/clips", { method: "POST", body: { sourceId: video.id, start: from, end: to, title, channelId: channelPicker.value, visibility: visibility.value } });
          controls.closeModal(modal);
          ui.toast(ui.t("svpPxClipCreated"), { icon: "scissors" });
        } catch (error) {
          status.textContent = error.code === "clips_disabled" ? ui.t("svpPxClipDisabled") : ui.t("svpPxClipFailed") + " " + window.SVPErrors.text(error);
          submit.disabled = false;
        }
      });
    }

    function destroy() {
      listeners.abort();
      observer.disconnect();
      closeComments();
      sheet?.remove();
      ui_?.layer.remove();
      root.classList.remove("is-short");
      host.classList.remove("is-short");
    }
    return { update, check, destroy, openComments, openClip, get active() { return active; } };
  }

  window.SVPWatchShorts = Object.freeze({ create });
})();
