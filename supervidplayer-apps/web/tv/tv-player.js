/*!
 * Full-screen TV player (tv-player.js): SuperVidPlayer's own player engine (quality, captions, errors) with controls made
 * for a remote. TVPlayer.open(videos, index, { shorts, onClose }) · back() · key(name, event) · media(action)
 */
(() => {
  "use strict";
  const ui = window.MunetiosExpressive, t = (key, values) => ui.t(key, values);
  const root = document.querySelector("[data-tv-player]");
  let player = null, video = null, queue = [], at = 0, related = [], shorts = false, onClose = null;
  let hideTimer = 0, load = new AbortController(), counted = false, watched = 0, lastTime = null, lastSave = 0, scrub = null, scrubTimer = 0;
  const TV = () => window.SVPTV;
  const el = (...args) => TV().el(...args);
  const clock = seconds => window.SVPPlayerTools.clock(Math.max(0, seconds || 0));

  const act = (name, icon, key, extra = {}) => el("button", { type: "button", class: "mx-icon-btn", "data-item": true, "data-act": name, "data-mx-i18n-label": key, ...extra }, [ui.icon(icon)]);
  const parts = {};
  function build() {
    const host = el("div", { class: "svp-player", "data-tv-host": true });
    parts.title = el("h1", { dir: "auto" }); parts.sub = el("p", { class: "tv-overlay-sub", dir: "auto" });
    parts.fill = el("span", { class: "tv-seek-fill" });
    parts.seek = el("div", { class: "tv-seek", role: "slider", tabindex: "0", "data-item": true, "data-mx-i18n-label": "playerSeek", "aria-valuemin": "0" }, [parts.fill, el("span", { class: "tv-seek-thumb" })]);
    parts.now = el("span"); parts.total = el("span");
    parts.play = act("play", "pause", "playerPause", { "data-first": true }); parts.play.classList.add("mx-icon-btn-filled");
    parts.next = act("next", "skip-forward", "playerNext");
    parts.like = act("like", "thumbs-up", "tvLike", { "aria-pressed": "false" });
    parts.captions = act("captions", "captions", "playerCaptions", { "aria-pressed": "false" });
    parts.follow = el("button", { type: "button", class: "mx-btn", "data-item": true, "data-act": "follow", "aria-pressed": "false" }, [ui.icon("user-plus"), el("span", { "data-mx-i18n": "tvFollow" })]);
    parts.controls = el("div", { class: "tv-controls", "data-row": true, "data-start": true }, [
      parts.play, act("seek-back", "rewind", "playerSeekBack"), act("seek-forward", "fast-forward", "playerSeekForward"), act("restart", "rotate-ccw", "tvRestart"), parts.next,
      el("span", { class: "tv-gap" }), parts.like, parts.follow, parts.captions, act("quality", "sliders-horizontal", "playerQuality"), act("speed", "gauge", "playerSpeed"), act("channel", "square-user", "tvChannel"), parts.flag = act("flag", "flag", "menuReport"),
    ]);
    parts.more = el("div", { class: "tv-more" }, [el("h2", { "data-mx-i18n": "svpWatchUpNext" }), parts.list = el("div", { class: "tv-row", "data-row": true })]);
    parts.flash = el("div", { class: "tv-flash", "aria-hidden": "true" });
    root.replaceChildren(host, el("div", { class: "tv-overlay" }, [el("div", { class: "tv-overlay-text" }, [parts.title, parts.sub]),
      el("div", { class: "tv-seek-line", "data-row": true }, [parts.now, parts.seek, parts.total]), parts.controls, parts.more]), parts.flash);
    root.classList.toggle("is-shorts", shorts);
    parts.controls.toggleAttribute("data-vertical", shorts);
    ui.enhance(root); ui.translate(root);
    player = new window.SVPPlayer(host, { onNext: next, onPrevious: previous, onEnded: ended, errorActions: () => [] });
    player.autoplayNext = true; // ended() decides, using the TV setting
    const media = player.media;
    for (const type of ["play", "pause", "timeupdate", "durationchange", "seeked"]) media.addEventListener(type, sync);
    media.addEventListener("pause", () => { if (!media.ended) show(); });
    media.addEventListener("timeupdate", track);
    media.addEventListener("pause", () => void save(true));
    host.addEventListener("svp-player-ended", () => { if (media.loop) return; void save(true); });
    parts.controls.addEventListener("click", event => { const name = event.target.closest("[data-act]")?.dataset.act; if (name) void run(name); });
    // The engine shows its own error text; the TV adds a focusable way out
    new MutationObserver(() => { if (host.classList.contains("has-error")) { TV().dialog({ title: t("playerFailed"), text: host.querySelector(".svp-player-error-text")?.textContent || "", options: [{ value: "retry", label: t("retry"), icon: "refresh-cw" }, { value: "back", label: t("svpMenuBack"), icon: "arrow-left" }], done: value => value === "retry" ? void start() : close() }); } }).observe(host, { attributes: true, attributeFilter: ["class"] });
  }

  async function open(videos, index = 0, options = {}) {
    queue = videos; at = index; shorts = Boolean(options.shorts); onClose = options.onClose || null;
    root.hidden = false;
    build();
    await start(options.startAt);
  }
  async function start(startAt) {
    load.abort(); load = new AbortController();
    const signal = load.signal;
    counted = false; watched = 0; lastTime = null; lastSave = 0; related = []; scrub = null;
    video = queue[at];
    paint();
    root.classList.remove("is-more"); parts.list.replaceChildren();
    show(); if (shorts) { if (!root.classList.contains("is-actions")) document.activeElement?.blur(); } else window.TVFocus.focus(parts.play, true);
    try {
      const data = await TV().api("/watch?" + TV().query({ video: video.id }), { signal });
      if (signal.aborted) return;
      video = { ...video, ...data.video };
    } catch (error) {
      if (!signal.aborted) player.fail(window.SVPErrors.playerCodeFor(error), []);
      return;
    }
    paint();
    const duration = Number(video.durationSeconds) || 0;
    const saved = Number(video.playbackProgress?.positionSeconds) || (window.SVPSettings.getAccountId() ? 0 : Number(window.SVPGuestHistory.list().find(item => item.id === String(video.id))?.position) || 0);
    const from = shorts ? 0 : startAt ?? (saved > 5 && saved < duration * 0.95 ? saved : 0);
    player.media.dataset.svpHistoryVideo = String(video.id);
    player.media.loop = shorts;
    void player.load({
      video, source: { kind: "segments", renditions: window.SVPPlayerTools.onlineRenditions(video), fallback: video.previewSrc }, tracks: [], defaultCaptions: video.defaultCaptions,
      chapters: video.chapters || [], startAt: from, autoplay: true, hasNext: true, hasPrevious: at > 0,
    });
    TV().api("/captions?" + TV().query({ video: video.id }), { signal }).then(data => {
      if (signal.aborted) return;
      player.addTracks((data.tracks || []).filter(track => track.cues?.length), data.defaultCaptions); sync();
    }).catch(() => {});
    if (!shorts) TV().api("/related?" + TV().query({ video: video.id, limit: 20 }), { signal }).then(data => {
      if (signal.aborted) return;
      related = data.videos || [];
      parts.list.replaceChildren(...related.map((item, index) => TV().card(item, () => { queue = [...queue.slice(0, at + 1), item, ...related.slice(index + 1)]; at++; void start(); })));
      ui.enhance(parts.list); ui.translate(parts.list); sync();
    }).catch(() => {});
  }
  function paint() {
    parts.title.textContent = video.title || "";
    parts.sub.textContent = [video.channelName, video.showCounts === false ? "" : TV().views(video.viewCount)].filter(Boolean).join(" · ");
    sync();
  }
  const following = () => Boolean(video?.following || window.SVPFollows.has(video?.channelId));
  function sync() {
    if (!player || !video) return;
    const media = player.media, duration = player.duration(), now = scrub ?? media.currentTime;
    const symbol = media.paused ? "play" : "pause";
    if (parts.play.dataset.state !== symbol) { parts.play.dataset.state = symbol; parts.play.replaceChildren(ui.icon(symbol)); parts.play.dataset.mxI18nLabel = media.paused ? "playerPlay" : "playerPause"; ui.translate(root); }
    parts.seek.style.setProperty("--at", (duration ? Math.min(100, now / duration * 100) : 0) + "%");
    parts.now.textContent = clock(now); parts.total.textContent = clock(duration);
    parts.seek.setAttribute("aria-valuemax", String(Math.round(duration))); parts.seek.setAttribute("aria-valuenow", String(Math.round(now))); parts.seek.setAttribute("aria-valuetext", clock(now));
    parts.next.hidden = at + 1 >= queue.length && !related.length;
    parts.captions.hidden = !player.tracks.length; parts.captions.setAttribute("aria-pressed", String(player.captionsOn));
    parts.like.hidden = video.allowRatings === false; parts.like.setAttribute("aria-pressed", String(video.selectedReaction === "like"));
    parts.follow.hidden = parts.flag.hidden = Boolean(video.channelOwn);
    const on = following();
    if (parts.follow.getAttribute("aria-pressed") !== String(on)) { parts.follow.setAttribute("aria-pressed", String(on)); const text = parts.follow.querySelector("span"); text.dataset.mxI18n = on ? "tvFollowing" : "tvFollow"; ui.translate(parts.follow); parts.follow.firstElementChild.replaceWith(ui.icon(on ? "user-check" : "user-plus")); }
  }

  // ------------------------------------------------------------------ views, history and resume
  function track() {
    const media = player.media, now = media.currentTime;
    if (lastTime !== null && !media.paused && now > lastTime && now - lastTime < 2) watched += now - lastTime;
    lastTime = now;
    if (!counted && watched >= Math.min(3, player.duration() / 2 || 3)) {
      counted = true;
      TV().api("/watch", { method: "POST", body: { action: "view", videoId: video.id } }).catch(() => {});
    }
    if (Date.now() - lastSave > 10000) void save();
  }
  async function save(now = false) {
    const accountId = window.SVPSettings.getAccountId();
    if (!accountId || shorts || !video || !counted || !now && Date.now() - lastSave < 10000) return;
    lastSave = Date.now();
    await TV().api("/progress", { method: "POST", body: { accountId, videoId: video.id, positionSeconds: player.media.currentTime, updatedAt: new Date().toISOString() } }).catch(() => {});
  }

  // ------------------------------------------------------------------ actions
  function next() {
    if (at + 1 < queue.length) at++;
    else if (related.length) { queue = [...queue, ...related.filter(item => !queue.some(old => old.id === item.id))]; if (at + 1 >= queue.length) queue.push(related[0]); at++; }
    else return;
    void start(shorts ? 0 : undefined);
  }
  function previous() { if (at > 0) { at--; void start(); } }
  function ended() { if (!shorts && TV().autoplay() && (at + 1 < queue.length || related.length)) next(); else show(true); }
  function flash(icon) { parts.flash.replaceChildren(ui.icon(icon)); parts.flash.classList.remove("is-on"); void parts.flash.offsetWidth; parts.flash.classList.add("is-on"); }
  function toggle() { player.toggle(); flash(player.media.paused ? "play" : "pause"); }
  // Holding the button seeks faster; the video jumps once the button is released
  let speed = 10, lastSeek = 0;
  function seek(direction) {
    const now = Date.now();
    speed = now - lastSeek < 260 ? Math.min(speed * 1.12, 90) : 10; lastSeek = now;
    scrub = Math.min(Math.max(0, (scrub ?? player.media.currentTime) + direction * speed), Math.max(0, player.duration() - 0.5));
    show(); sync();
    clearTimeout(scrubTimer);
    scrubTimer = setTimeout(() => { if (scrub === null || !player) return; const to = scrub; scrub = null; player.seekTo(to); }, 350);
  }
  async function run(name) {
    show();
    if (name === "play") toggle();
    else if (name === "seek-back") seek(-1);
    else if (name === "seek-forward") seek(1);
    else if (name === "restart") { player.seekTo(0); void player.play(); }
    else if (name === "next") next();
    else if (name === "like") {
      const reaction = video.selectedReaction === "like" ? null : "like", target = video, before = video.selectedReaction;
      target.selectedReaction = reaction; sync();
      try { await TV().api("/watch", { method: "POST", body: { action: "reaction", videoId: target.id, reaction: "like" } }); }
      catch { target.selectedReaction = before; sync(); ui.toast(t("tvLoadFailed"), { type: "error" }); }
    } else if (name === "follow") {
      const target = video; parts.follow.disabled = true;
      try { target.following = await TV().follow({ id: target.channelId }, following()); } catch { ui.toast(t("tvLoadFailed"), { type: "error" }); }
      parts.follow.disabled = false; window.TVFocus.focus(parts.follow, true); sync();
    } else if (name === "channel") { const id = video.channelId; close(true); TV().go("channel", { id }); }
    else if (name === "flag") { player.media.pause(); TV().flag({ channel: { id: video.channelId, name: video.channelName }, video, blocked: on => { if (on) close(); } }); }
    else if (name === "captions") {
      const names = new Intl.DisplayNames([ui.locale], { type: "language", fallback: "code" });
      const label = track => { let text = track.label || track.language; try { text = names.of(track.language) || text; } catch { /* custom code */ } return text + (track.kind === "auto" ? " · " + t("playerAutoGenerated") : ""); };
      TV().dialog({ title: t("playerCaptions"), value: player.captionsOn ? player.tracks.indexOf(player.track) : -1, options: [{ value: -1, label: t("tvOff") }, ...player.tracks.map((track, value) => ({ value, label: label(track) }))],
        done: value => { player.selectTrack(value < 0 ? null : player.tracks[value]); sync(); } });
    } else if (name === "quality") {
      const list = [...new Set((video.qualities || []).map(item => item.height))].sort((a, b) => b - a);
      TV().dialog({ title: t("playerQuality"), value: player.quality, options: [{ value: "auto", label: t("playerQualityAuto") }, ...list.map(value => ({ value, label: value + "p" }))], done: value => player.setQuality(value) });
    } else if (name === "speed") TV().dialog({ title: t("playerSpeed"), value: player.rate, options: [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map(value => ({ value, label: value === 1 ? t("playerSpeedNormal") : window.SVPPlayerTools.rateLabel(value) })), done: value => player.setRate(value) });
  }

  // ------------------------------------------------------------------ controls on screen
  function show(stay = false) {
    root.classList.add("is-shown");
    clearTimeout(hideTimer);
    if (!stay) hideTimer = setTimeout(() => { if (player && !player.media.paused && !document.querySelector(".tv-dialog") && !player.failed) hide(); }, 5000);
  }
  function hide() { root.classList.remove("is-shown", "is-more"); if (!shorts) window.TVFocus.focus(parts.play, true); }
  const shown = () => root.classList.contains("is-shown");

  // Returns true when the player used the button
  function key(name) {
    const more = parts.more.contains(document.activeElement);
    if (shorts) {
      if (parts.controls.contains(document.activeElement) && root.classList.contains("is-actions")) {
        if (name === "left") root.classList.remove("is-actions"), document.activeElement.blur();
        else if (name === "enter") document.activeElement.click();
        else window.TVFocus.move(parts.controls.parentElement, name);
        return true;
      }
      if (name === "down") next(); else if (name === "up") previous(); else if (name === "enter") toggle();
      else if (name === "right") { root.classList.add("is-actions"); window.TVFocus.focus(parts.play, true); }
      return true;
    }
    if (!shown()) {
      if (name === "left" || name === "right") { window.TVFocus.focus(parts.seek, true); seek(name === "right" ? 1 : -1); }
      else if (name === "enter") { toggle(); show(); }
      else { show(); window.TVFocus.focus(parts.play, true); }
      return true;
    }
    show();
    const active = document.activeElement;
    if (active === parts.seek && (name === "left" || name === "right")) { const rtl = document.documentElement.dir === "rtl"; seek((name === "right") !== rtl ? 1 : -1); return true; }
    if (name === "enter") { if (active === parts.seek) toggle(); else if (root.contains(active)) active.click(); else toggle(); return true; }
    if (name === "down" && parts.controls.contains(active) && related.length) root.classList.add("is-more");
    if (name === "up" && more) root.classList.remove("is-more");
    if (name === "up" && active === parts.seek) { hide(); return true; }
    window.TVFocus.move(root, name);
    return true;
  }
  function back() {
    if (root.hidden) return false;
    if (root.classList.contains("is-more")) { root.classList.remove("is-more"); window.TVFocus.focus(parts.play, true); return true; }
    if (!shorts && shown() && player && !player.media.paused) { hide(); return true; }
    close(); return true;
  }
  function media(action) {
    if (root.hidden || !player) return false;
    if (action === "toggle") toggle(); else if (action === "play") void player.play(); else if (action === "pause") player.media.pause();
    else if (action === "forward") seek(1); else if (action === "back") seek(-1); else if (action === "next") next(); else if (action === "previous") previous();
    else if (action === "captions") { player.toggleCaptions(); sync(); }
    return true;
  }
  function close(silent = false) {
    if (root.hidden) return;
    void save(true);
    load.abort(); clearTimeout(hideTimer); clearTimeout(scrubTimer); scrub = null;
    player?.destroy(); player = null; video = null;
    root.hidden = true; root.replaceChildren(); root.className = "tv-player";
    window.SVPNative?.setPlaying?.("0");
    if (!silent) onClose?.();
  }
  window.TVPlayer = Object.freeze({ open, close, back, key, media, get isOpen() { return !root.hidden; } });
})();
