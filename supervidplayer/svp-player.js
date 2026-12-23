/*!
 * SuperVidPlayer custom player (svp-player.js)
 *
 *   const player = new SVPPlayer(host, { onNext, onPrevious, onTheater, onRetry });
 *   player.load({ video, source, tracks, storyboard, chapters, startAt, autoplay, hasNext, hasPrevious });
 *   player.fail(code, actions)   // error screen ("Failed to play the video" + reason)
 *
 * Sources:
 *   { kind: "segments", renditions: [{ height, label, mime, bandwidth, manifest(), init(signal), segment(index, signal) }] }
 *     fMP4 segments through Media Source Extensions: adaptive (Auto) or manual quality, switched at segment boundaries.
 *   { kind: "progressive", url, label }   one MP4 file (fallback, alternate audio tracks, original-quality offline files)
 * Everything that follows time (captions, chapters, end screens, progress) reads the media element's currentTime.
 */
(function () {
  "use strict";
  if (window.SVPPlayer) return;
  const ui = window.MunetiosExpressive;
  const captions = window.SVPCaptions;
  const settings = window.SVPSettings;
  const pageFullscreenOnly = /notcomeone/i.test(navigator.userAgent);
  const appleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent) || navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  const airPlayMedia = media => typeof media.webkitShowPlaybackTargetPicker === "function";
  const remoteState = media => media.webkitCurrentPlaybackTargetIsWireless ? "connected" : media.remote?.state || "disconnected";
  let pageFullscreenPlayer = null;
  const MIN_RATE = 0.07, MAX_RATE = 16;
  const PRESETS = [0.07, 0.1, 0.15, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 14, 16];
  const store = {
    get(key, fallback) { try { const value = window.SVPStorage.local.getItem(key); return value === null ? fallback : JSON.parse(value); } catch { return fallback; } },
    set(key, value) { window.SVPStorage.local.setItem(key, JSON.stringify(value)); },
  };
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  function h(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (name === "class") node.className = value;
      else if (name === "text") node.textContent = value;
      else if (name === "label") node.dataset.mxI18nLabel = value;
      else if (name === "i18n") node.dataset.mxI18n = value;
      else if (name.startsWith("on")) node.addEventListener(name.slice(2), value);
      else node.setAttribute(name, value === true ? "" : value);
    }
    for (const child of [].concat(children)) if (child !== null && child !== undefined && child !== false) node.append(child);
    return node;
  }
  function clock(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
    const s = Math.floor(seconds), hours = Math.floor(s / 3600), minutes = Math.floor(s / 60) % 60, rest = s % 60;
    return (hours ? hours + ":" + String(minutes).padStart(2, "0") : String(minutes)) + ":" + String(rest).padStart(2, "0");
  }
  const rateLabel = rate => new Intl.NumberFormat(ui.locale, { maximumFractionDigits: 2 }).format(rate) + "×";
  const sliderToRate = value => Math.round(MIN_RATE * Math.pow(MAX_RATE / MIN_RATE, value / 1000) * 100) / 100;
  const rateToSlider = rate => Math.round(Math.log(rate / MIN_RATE) / Math.log(MAX_RATE / MIN_RATE) * 1000);
  const typing = target => target instanceof Element && (target.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], [role=textbox], .mu-modal:not([hidden]), .mx-menu:not([hidden])") !== null);

  // ------------------------------------------------------------------ MSE segment streaming
  class SegmentStream {
    constructor(media, renditions, { onError, onQuality }) {
      this.media = media; this.renditions = [...renditions].sort((a, b) => a.height - b.height);
      this.onError = onError; this.onQuality = onQuality;
      this.mode = "auto"; this.current = null; this.bandwidth = 0; this.destroyed = false;
      this.controller = null; this.pumping = false; this.next = 0; this.needInit = true;
      this.startup = new AbortController();
      this.onSeeking = () => this.seek();
      this.onTime = () => this.pump();
      media.addEventListener("seeking", this.onSeeking);
      media.addEventListener("timeupdate", this.onTime);
      media.addEventListener("waiting", this.onTime);
    }
    async start(quality, time = 0) {
      this.mode = quality || "auto";
      const first = this.pick();
      this.current = first;
      const signal = this.startup.signal;
      first.info = await first.manifest(signal);
      if (this.destroyed) return;
      this.starts = []; let at = 0;
      for (const segment of first.info.segments) { this.starts.push(at); at += segment.duration; }
      this.source = new MediaSource();
      this.url = URL.createObjectURL(this.source);
      this.media.src = this.url;
      try {
        await new Promise(resolve => {
          this.source.addEventListener("sourceopen", resolve, { once: true, signal });
          signal.addEventListener("abort", resolve, { once: true });
        });
      } finally { URL.revokeObjectURL(this.url); }
      if (this.destroyed) return;
      this.source.duration = first.info.duration;
      this.buffer = this.source.addSourceBuffer(first.mime);
      this.buffer.mode = "segments";
      this.next = this.indexAt(time);
      if (time > 0) this.media.currentTime = time;
      this.onQuality?.(this.current, this.mode);
      this.pump();
    }
    indexAt(time) {
      let index = 0;
      while (index + 1 < this.starts.length && this.starts[index + 1] <= time) index++;
      return index;
    }
    // Auto: the highest rendition the measured bandwidth sustains and the player's size can show
    pick() {
      if (this.mode !== "auto") return this.renditions.find(item => item.height === this.mode) || this.renditions.at(-1);
      const screen = Math.max(240, (this.media.clientHeight || 360) * (window.devicePixelRatio || 1) * 1.25);
      const fitting = this.renditions.filter(item => item.height <= Math.max(screen, this.renditions[0].height));
      if (!this.bandwidth) return this.renditions.find(item => item.height >= 360) || this.renditions.at(-1);
      return [...fitting].reverse().find(item => (item.bandwidth || item.height * 4000) <= this.bandwidth * 0.75) || this.renditions[0];
    }
    async setQuality(quality) {
      this.mode = quality;
      const target = this.pick();
      if (!this.buffer || target === this.current) { this.onQuality?.(this.current, this.mode); return; }
      try { await this.switchTo(target, true); }
      catch (error) { if (!this.destroyed && target === this.pick()) this.onError?.(error); }
    }
    async switchTo(target, now, signal = this.startup.signal) {
      target.info ||= await target.manifest(signal);
      signal.throwIfAborted();
      if (target !== this.pick()) return;
      this.current = target; this.needInit = true;
      if (now) {
        // Manual change: drop future data and resume from the end of the remaining buffer.
        this.controller?.abort();
        await this.whenIdle();
        if (this.destroyed || target !== this.current) return;
        const t = this.media.currentTime;
        try { if (this.buffer.buffered.length && this.buffer.buffered.end(this.buffer.buffered.length - 1) > t + 1) { this.buffer.remove(t + 1, Infinity); await this.whenIdle(); } } catch { /* nothing to remove */ }
        this.seek();
      }
      this.onQuality?.(this.current, this.mode);
      this.pump();
    }
    whenIdle() { return this.buffer?.updating ? new Promise(resolve => this.buffer.addEventListener("updateend", resolve, { once: true })) : Promise.resolve(); }
    seek() {
      if (this.destroyed || !this.buffer) return;
      const t = this.media.currentTime;
      const end = t + this.bufferedAhead(0);
      // The buffer can contain separate ranges after seeking around the video.
      const next = end >= this.source.duration - 0.01 && end > t
        ? this.starts.length
        : this.indexAt(end > t ? end + 0.01 : t);
      if (next !== this.next) {
        this.next = next;
        this.controller?.abort();
      }
      this.pump();
    }
    bufferedAhead(startTolerance = 0.3) {
      const t = this.media.currentTime, ranges = this.buffer.buffered;
      for (let i = 0; i < ranges.length; i++) if (t >= ranges.start(i) - startTolerance && t < ranges.end(i)) return ranges.end(i) - t;
      return 0;
    }
    async append(bytes, signal) {
      await this.whenIdle();
      signal.throwIfAborted();
      try { this.buffer.appendBuffer(bytes); }
      catch (error) {
        if (error.name !== "QuotaExceededError") throw error;
        const t = this.media.currentTime;
        this.buffer.remove(0, Math.max(0, t - 10));
        await this.whenIdle();
        signal.throwIfAborted();
        this.buffer.appendBuffer(bytes);
      }
      await this.whenIdle();
    }
    async fetchWithRetry(work, signal) {
      let last;
      for (let attempt = 0; attempt < 4; attempt++) {
        signal.throwIfAborted();
        try { return await work(); }
        catch (error) {
          signal.throwIfAborted();
          if (error.name === "AbortError" || error.permanent) throw error;
          last = error;
          if (navigator.onLine === false || attempt === 3) break;
          await new Promise(resolve => {
            const finish = () => { clearTimeout(timer); signal.removeEventListener("abort", finish); resolve(); };
            const timer = setTimeout(finish, 400 * 2 ** attempt);
            signal.addEventListener("abort", finish, { once: true });
          });
        }
      }
      throw last;
    }
    async pump() {
      // Appending a missing segment can reopen an ended MediaSource after a seek.
      if (this.pumping || this.destroyed || !this.buffer || this.source.readyState === "closed") return;
      this.pumping = true;
      let signal;
      try {
        while (!this.destroyed && this.next < this.starts.length && this.bufferedAhead(this.media.seeking ? 0 : 0.3) < 30) {
          this.controller = new AbortController();
          signal = this.controller.signal;
          if (this.mode === "auto") { const best = this.pick(); if (best !== this.current) await this.switchTo(best, false, signal); }
          signal.throwIfAborted();
          const rendition = this.current, index = this.next;
          if (this.needInit) {
            const init = await this.fetchWithRetry(() => rendition.init(signal), signal);
            if (this.buffer.changeType && rendition.mime) {
              await this.whenIdle();
              signal.throwIfAborted();
              try { this.buffer.changeType(rendition.mime); } catch { /* same type */ }
            }
            await this.append(init, signal);
            signal.throwIfAborted();
            this.needInit = false;
          }
          const began = performance.now();
          const bytes = await this.fetchWithRetry(() => rendition.segment(index, signal), signal);
          const seconds = (performance.now() - began) / 1000;
          if (seconds > 0.02 && bytes.byteLength > 20000) {
            const sample = bytes.byteLength * 8 / seconds;
            this.bandwidth = this.bandwidth ? this.bandwidth * 0.7 + sample * 0.3 : sample;
          }
          await this.append(bytes, signal);
          signal.throwIfAborted();
          this.next = index + 1;
        }
        if (!this.destroyed && this.next >= this.starts.length && this.source.readyState === "open" && !this.buffer.updating) {
          this.source.endOfStream();
        }
      } catch (error) {
        if (error.name !== "AbortError" && !signal?.aborted && !this.destroyed) this.onError?.(error);
      } finally {
        this.controller = null;
        this.pumping = false;
        if (signal?.aborted && !this.destroyed) this.pump();
      }
    }
    destroy() {
      this.destroyed = true;
      this.startup.abort();
      this.controller?.abort();
      this.media.removeEventListener("seeking", this.onSeeking);
      this.media.removeEventListener("timeupdate", this.onTime);
      this.media.removeEventListener("waiting", this.onTime);
    }
  }

  // ------------------------------------------------------------------ live streams
  // { kind: "live", manifest: "/api/supervidplayer/live/manifest?videoId=…" }
  // Reads the live manifest every second or two and appends new fMP4 segments as the stream grows. Playback starts a
  // few segments behind the newest one and catches up when it falls too far behind; Live (the badge) jumps to the edge.
  class LiveStream {
    constructor(media, source, { onError, onState }) {
      this.media = media; this.url = source.manifest; this.onError = onError; this.onState = onState;
      this.destroyed = false; this.buffer = null; this.nextSeq = null; this.state = "starting"; this.failures = 0;
      this.controller = new AbortController();
    }
    async start() {
      this.source = new MediaSource();
      const url = URL.createObjectURL(this.source);
      this.media.src = url;
      try {
        await new Promise(resolve => {
          this.source.addEventListener("sourceopen", resolve, { once: true, signal: this.controller.signal });
          this.controller.signal.addEventListener("abort", resolve, { once: true });
        });
      } finally { URL.revokeObjectURL(url); }
      if (this.destroyed) return;
      void this.loop();
    }
    async get(url, json = false) {
      const response = await fetch(url, { credentials: "same-origin", cache: "no-store", signal: this.controller.signal });
      if (!response.ok) {
        let code = "";
        try { code = (await response.json()).error; } catch { /* no body */ }
        throw Object.assign(new Error("live"), { status: response.status, code, permanent: [401, 403, 404, 410].includes(response.status) });
      }
      return json ? response.json() : response.arrayBuffer();
    }
    whenIdle() { return this.buffer?.updating ? new Promise(resolve => this.buffer.addEventListener("updateend", resolve, { once: true })) : Promise.resolve(); }
    async append(bytes) {
      await this.whenIdle();
      if (this.destroyed) return;
      try { this.buffer.appendBuffer(bytes); }
      catch (error) {
        if (error.name !== "QuotaExceededError") throw error;
        this.buffer.remove(0, Math.max(0, this.media.currentTime - 10));
        await this.whenIdle();
        this.buffer.appendBuffer(bytes);
      }
      await this.whenIdle();
    }
    edge() {
      const ranges = this.buffer?.buffered;
      return ranges && ranges.length ? ranges.end(ranges.length - 1) : 0;
    }
    behind() { return Math.max(0, this.edge() - this.media.currentTime); }
    goLive() {
      const ranges = this.buffer?.buffered;
      if (!ranges || !ranges.length) return;
      this.media.currentTime = Math.max(ranges.start(ranges.length - 1), this.edge() - 3);
      void this.media.play().catch(() => {});
    }
    setState(state) {
      if (state === this.state) return;
      this.state = state;
      this.onState?.(state);
    }
    async loop() {
      while (!this.destroyed) {
        let info;
        try {
          info = await this.get(this.url, true);
          this.failures = 0;
        } catch (error) {
          if (this.destroyed || error.name === "AbortError") return;
          // The replay is processing or the stream is gone: the stream is over
          if (this.nextSeq !== null && (error.status === 409 || error.status === 404 || error.status === 410)) { this.finish(); return; }
          if (error.permanent || ++this.failures > 6) { this.onError?.(error); return; }
          await this.wait(2000);
          continue;
        }
        try {
          const segments = Array.isArray(info.segments) ? info.segments : [];
          if (segments.length && info.mime) {
            if (!this.buffer) {
              this.buffer = this.source.addSourceBuffer(info.mime);
              this.buffer.mode = "segments";
              await this.append(await this.get(info.base + info.init));
              // Start three segments behind the newest one
              this.nextSeq = segments[Math.max(0, segments.length - 3)].seq;
            }
            for (const segment of segments) {
              if (this.destroyed || segment.seq < this.nextSeq) continue;
              await this.append(await this.get(info.base + segment.file));
              this.nextSeq = segment.seq + 1;
              const ranges = this.buffer.buffered;
              if (ranges.length && this.media.currentTime < ranges.start(0)) this.media.currentTime = ranges.start(0) + 0.05;
            }
            // Keep about a minute behind the playhead
            if (this.media.currentTime > 90 && !this.buffer.updating) { this.buffer.remove(0, this.media.currentTime - 60); await this.whenIdle(); }
            // Fell far behind (a stall or a long pause): catch up
            if (!this.media.paused && this.behind() > 14) this.goLive();
            this.setState(info.ended ? "ended" : "live");
          } else this.setState(info.ended ? "ended" : info.state === "live" ? "live" : "starting");
          if (info.ended) { this.finish(); return; }
        } catch (error) {
          if (this.destroyed || error.name === "AbortError") return;
          if (error.permanent) { this.onError?.(error); return; }
        }
        await this.wait(segmentsPause(info));
      }
    }
    finish() {
      this.setState("ended");
      void this.whenIdle().then(() => { try { if (this.source.readyState === "open") this.source.endOfStream(); } catch { /* closed */ } });
    }
    wait(ms) {
      return new Promise(resolve => {
        const timer = setTimeout(resolve, ms);
        this.controller.signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
      });
    }
    destroy() { this.destroyed = true; this.controller.abort(); }
  }
  const segmentsPause = info => Math.max(800, Math.min(2000, (Number(info?.segmentSeconds) || 2) * 600));

  // Online renditions from manifest.json files
  async function fetchMedia(url, options) {
    for (let attempt = 0; ; attempt++) {
      options.signal?.throwIfAborted();
      try {
        const response = await fetch(url, options);
        if (![502, 503, 504].includes(response.status) || attempt >= 2) return response;
        await response.body?.cancel();
      } catch (error) { if (options.signal?.aborted || attempt >= 2 || error.name !== "TypeError") throw error; }
      await new Promise(resolve => setTimeout(resolve, 400 * 2 ** attempt));
    }
  }
  function onlineRenditions(video) {
    return (video.qualities || []).filter(item => /\/manifest\.json$/.test(item.src || "")).map(item => {
      const base = item.src.slice(0, item.src.lastIndexOf("/") + 1);
      const get = async (file, signal) => {
        const response = await fetchMedia(base + file, { signal, credentials: "same-origin" });
        if (!response.ok) {
          let code = "";
          try { code = (await response.json()).error; } catch { /* no body */ }
          throw Object.assign(new Error("segment"), { status: response.status, code, permanent: [401, 403, 404, 410].includes(response.status) });
        }
        return response.arrayBuffer();
      };
      let info = null, pending = null;
      const prefetched = new Map();
      const manifest = signal => pending ||= fetchMedia(item.src, { credentials: "same-origin", signal }).then(response => {
        if (!response.ok) throw Object.assign(new Error("manifest"), { status: response.status, permanent: [401, 403, 404, 410].includes(response.status) });
        return response.json();
      }).then(value => info = value).catch(error => { pending = null; throw error; });
      const consume = async (file, signal) => {
        const preloaded = prefetched.get(file);
        if (!preloaded) return get(file, signal);
        prefetched.delete(file);
        return await preloaded || get(file, signal);
      };
      return {
        height: item.height, label: item.label || item.height + "p", mime: item.mime, bandwidth: item.bandwidth,
        manifest,
        init: signal => consume(info.init, signal),
        segment: (index, signal) => consume(info.segments[index].file, signal),
        async preload(time, signal) {
          const value = await manifest(signal);
          let start = 0;
          const first = value.segments.find(segment => { start += segment.duration; return start > time; });
          for (const file of [value.init, first?.file].filter(Boolean)) prefetched.set(file, get(file, signal).catch(() => null));
        },
      };
    });
  }
  function preloadVideo(video, time, signal) {
    const renditions = onlineRenditions(video);
    const playable = window.MediaSource ? renditions.filter(item => MediaSource.isTypeSupported(item.mime)).sort((a, b) => a.height - b.height) : [];
    const preferred = store.get("svp-quality", "auto");
    const first = playable.find(item => item.height === preferred) || playable.find(item => item.height >= 360) || playable.at(-1);
    if (!video.ageRestricted && video.rating !== "mature") first?.preload(time, signal).catch(() => {});
    return { kind: "segments", renditions, fallback: video.previewSrc };
  }

  // ------------------------------------------------------------------ player
  // Every listener added to the media element while a player owns it goes away with that player (whoever added it: the
  // player, captions, VR, watch parties), so a casting element can move on to the next video's player cleanly
  function scopeListeners(media) {
    const scope = new AbortController();
    media.addEventListener = function (type, listener, options) {
      const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
      const own = options && typeof options === "object" ? { ...options } : { capture };
      const outer = own.signal;
      if (outer?.aborted) return;
      own.signal = scope.signal;
      if (outer) outer.addEventListener("abort", () => EventTarget.prototype.removeEventListener.call(media, type, listener, capture), { once: true });
      EventTarget.prototype.addEventListener.call(media, type, listener, own);
    };
    return scope;
  }
  function releaseMedia(media) {
    try { media.pause(); media.removeAttribute("src"); media.load(); } catch { /* nothing loaded */ }
  }

  class Player {
    constructor(host, options = {}) {
      this.host = host; this.options = options; this.stream = null; this.track = null; this.tracks = [];
      this.rate = 1; this.quality = store.get("svp-quality", "auto"); this.autoplayNext = store.get("svp-autoplay-next", true);
      this.preservePitch = store.get("svp-preserve-pitch", true);
      this.autoplayMuted = false;
      this.captionsOn = false; this.idle = null; this.failed = false; this.audioTrack = 0;
      this.build();
      this.renderer = new captions.CaptionRenderer(this.layer, this.media);
      this.renderer.onRender = () => { if (!this.layer.classList.contains("is-dragging")) this.fitCaptions(); };
      this.applyCaptionStyle();
      if (!options.editorPreview) this.bindCaptionDrag();
      document.addEventListener("svp-settings-change", this.styleListener = () => this.applyCaptionStyle());
      document.addEventListener("mx-locale", this.timeLocaleListener = () => this.tick());
      this.keyListener = event => this.key(event);
      this.keyTarget = options.editorPreview ? host : document;
      this.keyTarget.addEventListener("keydown", this.keyListener);
      this.fullscreenListener = () => this.syncFullscreen();
      document.addEventListener("fullscreenchange", this.fullscreenListener);
      document.addEventListener("webkitfullscreenchange", this.fullscreenListener);
      this.resizeObserver = new ResizeObserver(() => {
        if (this.menuPage === "main" || this.menuPage === "controls") this.renderMenu(this.menuPage, false);
        this.renderer.refresh();
      });
      this.resizeObserver.observe(host);
      this.bindMediaSession();
      // Extensions (svp-player-extras.js, Shorts mode): each returns { key, menu, page, load, reset, destroy } or null
      this.extensions = Player.plugins.map(plugin => { try { return plugin(this); } catch (error) { console.error(error); return null; } }).filter(Boolean);
    }
    extend(method, ...args) { const results = []; for (const extension of this.extensions || []) if (typeof extension[method] === "function") results.push(extension[method](...args)); return results; }

    build() {
      const host = this.host;
      host.classList.add("svp-player");
      host.tabIndex = 0;
      host.setAttribute("role", "region");
      host.dataset.mxI18nLabel = "playerRegion";
      // A video that is casting when its page closes is handed to the next player (the next video goes to the same receiver)
      const handoff = Player.castHandoff;
      Player.castHandoff = null;
      if (handoff) clearTimeout(handoff.timer);
      if (handoff && !this.options.editorPreview && remoteState(handoff.media) !== "disconnected") this.media = handoff.media;
      else {
        if (handoff) releaseMedia(handoff.media);
        this.media = h("video", { playsinline: true, "webkit-playsinline": true, preload: this.options.editorPreview ? "metadata" : "auto", class: "svp-player-video" });
        this.media.disableRemotePlayback = false;
        this.media.setAttribute("x-webkit-airplay", "allow");
      }
      this.mediaScope = scopeListeners(this.media);
      this.layer = h("div", { class: "svp-cap-layer", hidden: true });
      // While a receiver plays the video the page shows this instead of a blank picture
      this.castIcon = appleMobile || airPlayMedia(this.media) ? "airplay" : "cast";
      this.castNotice = h("div", { class: "svp-cast-notice", hidden: true, role: "status" }, [h("span", { class: "svp-cast-notice-card liquid-glass" }, [ui.icon(this.castIcon), h("span", { i18n: "playerCastConnected" })])]);
      this.endscreen = h("div", { class: "svp-endscreen", hidden: true });
      this.spinner = h("div", { class: "svp-player-spinner", hidden: Boolean(this.options.editorPreview), role: "status", label: "playerLoading" }, [h("span", { class: "mx-loader mx-loader-lg", "aria-hidden": "true" })]);
      if (!this.options.editorPreview) host.setAttribute("aria-busy", "true");
      this.flash = h("div", { class: "svp-player-flash", "aria-hidden": "true" });
      this.error = h("div", { class: "svp-player-error", hidden: true, role: "alert" }, [
        h("span", { class: "svp-player-error-icon", "aria-hidden": "true" }, [ui.icon("circle-alert")]),
        h("h2", { class: "svp-player-error-title", i18n: "playerFailed" }),
        h("p", { class: "svp-player-error-text" }),
        h("div", { class: "svp-player-error-actions" }),
      ]);
      const button = (name, icon, label, handler) => {
        const symbol = icon.includes("_") ? h("span", { class: "mu-icon", "aria-hidden": "true", text: icon }) : ui.icon(icon);
        const node = h("button", { type: "button", class: "svp-ctl mx-icon-btn", "data-control": name, label, "data-tooltip": "" }, [symbol]);
        node.addEventListener("click", event => {
          event.stopPropagation();
          if (name !== "play" && name !== "mute") this.restoreAutoplayAudio();
          handler(event);
        });
        return node;
      };
      this.buttons = {
        previous: button("previous", "skip-back", "playerPrevious", () => this.options.onPrevious?.()),
        play: button("play", "play", "playerPlay", () => this.toggle()),
        next: button("next", "skip-forward", "playerNext", () => this.options.onNext?.()),
        back: button("back", "replay_10", "playerSeekBack", () => this.seekBy(-10)),
        forward: button("forward", "forward_10", "playerSeekForward", () => this.seekBy(10)),
        mute: button("mute", "volume-2", "playerMute", () => this.toggleMute()),
        captions: button("captions", "captions", "playerCaptions", () => this.toggleCaptions()),
        settings: button("settings", "settings", "playerSettings", () => this.toggleMenu()),
        theater: button("theater", "rectangle-horizontal", "playerTheater", () => this.options.onTheater?.()),
        cast: button("cast", this.castIcon, this.castIcon === "airplay" ? "playerAirPlay" : "playerCast", () => void this.cast()),
        pip: button("pip", "picture-in-picture-2", "playerPip", () => this.togglePip()),
        fullscreen: button("fullscreen", "maximize", "playerFullscreen", () => this.toggleFullscreen()),
      };
      for (const name of ["previous", "next", "captions", "cast"]) this.buttons[name].hidden = true;
      this.buttons.cast.setAttribute("aria-pressed", "false");
      if (this.options.editorPreview) this.buttons.theater.hidden = this.buttons.pip.hidden = true;
      else if (!(window.SVPPages || window.SVPRender)) {
        this.buttons.pip.hidden = true;
        window.SVPOverlays?.ready.then(() => {
          if (this.host.isConnected) this.buttons.pip.hidden = false;
        });
      }
      this.buttons.pip.addEventListener("contextmenu", event => this.nativePipMenu(event));
      this.buttons.settings.setAttribute("aria-haspopup", "dialog");
      this.buttons.settings.setAttribute("aria-expanded", "false");
      for (const name of ["play", "back", "forward"]) this.buttons[name].classList.add("liquid-glass", "svp-control-glass");
      this.volume = this.volumeSlider();
      this.menuVolume = this.volumeSlider();
      this.volumeGroup = h("div", { class: "svp-volume-group liquid-glass svp-control-glass" }, [this.buttons.mute, h("div", { class: "mx-slider svp-volume-slider" }, [this.volume])]);
      this.showRemaining = store.get("svp-time-remaining", false) === true;
      this.time = h("button", { type: "button", class: "svp-time liquid-glass svp-control-glass", "aria-pressed": String(this.showRemaining) });
      this.time.addEventListener("click", event => {
        event.stopPropagation();
        this.showRemaining = !this.showRemaining;
        store.set("svp-time-remaining", this.showRemaining);
        this.tick();
        this.wake();
      });
      this.fullscreenTitle = h("div", { class: "svp-fullscreen-title liquid-glass svp-control-glass", dir: "auto" });
      this.chapterName = h("button", { type: "button", class: "svp-chapter-name", hidden: true }, []);
      this.chapterName.addEventListener("click", event => { event.stopPropagation(); this.options.onChapters?.(); });
      // Seek bar
      this.played = h("span", { class: "svp-seek-played" });
      this.buffered = h("span", { class: "svp-seek-buffered" });
      this.markers = h("span", { class: "svp-seek-markers" });
      this.preview = h("div", { class: "svp-seek-preview liquid-glass", hidden: true }, [h("span", { class: "svp-seek-thumb" }), h("span", { class: "svp-seek-chapter" }), h("span", { class: "svp-seek-time" })]);
      this.seekbar = h("div", { class: "svp-seek", role: "slider", tabindex: "0", label: "playerSeek", "aria-valuemin": "0" }, [h("span", { class: "svp-seek-track" }, [this.buffered, this.played, this.markers]), h("span", { class: "svp-seek-handle" }), this.preview]);
      this.bindSeekbar();
      this.speedBadge = h("span", { class: "svp-speed-badge", hidden: true });
      // Live streams: the Live badge replaces the time; it shows when playback is behind and jumps to the newest part
      this.liveButton = h("button", { type: "button", class: "svp-live-btn liquid-glass svp-control-glass", label: "svpLiveGoToLive", hidden: true }, [h("span", { class: "svp-live-dot", "aria-hidden": "true" }), h("span", { i18n: "svpLiveBadge" })]);
      this.liveButton.addEventListener("click", event => { event.stopPropagation(); this.stream?.goLive?.(); });
      this.controls = h("div", { class: "svp-controls" }, [
        this.seekbar,
        h("div", { class: "svp-controls-row" }, [
          h("div", { class: "svp-controls-group" }, [this.buttons.previous, this.buttons.play, this.buttons.next, this.buttons.back, this.buttons.forward,
            this.volumeGroup, this.time, this.liveButton, this.chapterName]),
          h("div", { class: "svp-controls-group svp-controls-end liquid-glass svp-control-glass" }, [this.speedBadge, this.buttons.captions, this.buttons.settings, this.buttons.theater, this.buttons.cast, this.buttons.pip, this.buttons.fullscreen]),
        ]),
      ]);
      this.menu = h("div", { class: "svp-player-menu liquid-glass", role: "dialog", label: "playerSettings", hidden: true });
      this.menu.addEventListener("click", event => event.stopPropagation());
      this.menu.addEventListener("keydown", event => this.menuKey(event));
      this.bigPlay = h("button", { type: "button", class: "svp-big-play mx-icon-btn mx-icon-btn-xl liquid-glass svp-control-glass", label: "playerPlay" }, [ui.icon("play")]);
      this.bigPlay.addEventListener("click", event => { event.stopPropagation(); this.toggle(); });
      this.fitMini = () => { if (this.host.classList.contains("is-miniplayer")) this.positionMini(); };
      window.addEventListener("resize", this.fitMini);
      host.replaceChildren(this.media, this.castNotice, this.layer, this.endscreen, this.flash, this.spinner, this.bigPlay, this.fullscreenTitle, this.controls, this.menu, this.error);
      this.bindMedia();
      this.bindPointer();
      this.outsideMenuListener = event => {
        if (this.menu.hidden) return;
        const panel = this.host.closest(".svp-vcard, [data-watch], .svp-up-dialog, [data-svp-video-panel]") || this.host;
        if (!panel.contains(event.target) && !ui.containsMenu?.(panel, event.target)) this.closeMenu();
      };
      document.addEventListener("click", this.outsideMenuListener, true);
      ui.translate(host);
      ui.enhance(host);
      if (!this.options.editorPreview) {
        this.media.volume = store.get("svp-volume", 1);
        this.media.muted = store.get("svp-muted", false);
      }
      this.syncPlay(); this.syncVolume();
    }

    volumeSlider() {
      const slider = h("input", { type: "range", min: "0", max: "100", step: "1", label: "playerVolume" });
      slider.addEventListener("input", () => {
        this.autoplayMuted = false;
        this.media.volume = Number(slider.value) / 100;
        this.media.muted = this.media.volume === 0;
      });
      return slider;
    }

    bindMedia() {
      const m = this.media;
      m.addEventListener("play", () => { this.syncPlay(); this.wake(); });
      m.addEventListener("pause", () => { this.syncPlay(); this.showControls(true); });
      // Short stalls don't flash the spinner; it appears only when loading takes noticeably long
      m.addEventListener("waiting", () => this.showSpinner());
      m.addEventListener("seeking", () => this.showSpinner());
      for (const type of ["playing", "canplay", "seeked", "loadeddata"]) m.addEventListener(type, () => this.hideSpinner());
      // Frame rate, measured while playing at normal speed (frame-by-frame stepping and stats use it)
      const sampleFrames = (now, meta) => {
        const last = this.lastFrame;
        if (last && m.playbackRate === 1 && meta.presentedFrames > last.frames && meta.mediaTime > last.time) {
          const fps = (meta.presentedFrames - last.frames) / (meta.mediaTime - last.time);
          if (fps > 5 && fps < 241) this.fps = this.fps ? this.fps * 0.9 + fps * 0.1 : fps;
        }
        this.lastFrame = { frames: meta.presentedFrames, time: meta.mediaTime };
        if (!m.paused) m.requestVideoFrameCallback(sampleFrames);
      };
      if (typeof m.requestVideoFrameCallback === "function") m.addEventListener("play", () => { this.lastFrame = null; m.requestVideoFrameCallback(sampleFrames); });
      for (const type of ["play", "pause", "ratechange", "seeked", "durationchange"]) m.addEventListener(type, () => this.syncMediaSession());
      m.addEventListener("timeupdate", () => this.tick());
      m.addEventListener("progress", () => this.syncBuffered());
      m.addEventListener("durationchange", () => this.tick());
      m.addEventListener("volumechange", () => {
        this.syncVolume();
        if (this.options.editorPreview) return;
        store.set("svp-volume", m.volume);
        if (!this.autoplayMuted) store.set("svp-muted", m.muted);
      });
      m.addEventListener("ratechange", () => this.syncRate());
      m.addEventListener("ended", () => { this.syncPlay(); this.host.dispatchEvent(new CustomEvent("svp-player-ended")); if (this.autoplayNext && !m.loop && this.source?.kind !== "live") this.options.onEnded?.(); });
      m.addEventListener("enterpictureinpicture", () => this.syncPip());
      m.addEventListener("leavepictureinpicture", () => this.syncPip());
      m.addEventListener("error", () => {
        if (this.failed || !m.error) return;
        const code = m.error.code === 4 && !this.stream ? "format" : m.error.code === 3 ? "format" : navigator.onLine === false ? "offline" : "fetch";
        this.handleError(Object.assign(new Error("media"), { code }));
      });
    }

    bindPointer() {
      const host = this.host;
      host.addEventListener("pointermove", event => { if (event.pointerType === "mouse") this.wake(); });
      host.addEventListener("focusin", () => this.wake());
      host.addEventListener("mouseleave", () => { if (!this.media.paused) this.hideSoon(600); });
      let lastTap = 0, tapTimer = null;
      host.addEventListener("click", event => {
        if (event.target.closest(".svp-controls, .svp-player-menu, .svp-mini-bar, .svp-endscreen a, .svp-endscreen button, .svp-player-error, .svp-big-play")) return;
        const touch = event.pointerType === "touch" || matchMedia("(pointer: coarse)").matches;
        if (!touch || host.classList.contains("is-short")) { this.toggle(); return; }
        if (this.restoreAutoplayAudio()) {
          if (this.media.paused) void this.play();
          return;
        }
        // Touch: double-tap the sides to seek, a single tap shows or hides the controls
        const now = Date.now(), rect = host.getBoundingClientRect(), x = (event.clientX - rect.left) / rect.width;
        if (now - lastTap < 300 && (x < 0.35 || x > 0.65)) {
          clearTimeout(tapTimer);
          const forward = (x > 0.5) !== (getComputedStyle(host).direction === "rtl");
          this.seekBy(forward ? 10 : -10);
          this.ripple(forward, event.clientX, event.clientY);
          lastTap = now; // keep tapping the same side to keep seeking
          return;
        }
        lastTap = now;
        tapTimer = setTimeout(() => { if (host.classList.contains("is-idle") || this.media.paused) this.wake(); else this.hideSoon(0); }, 260);
      });
      host.addEventListener("dblclick", event => {
        if (matchMedia("(pointer: coarse)").matches || event.target.closest(".svp-controls, .svp-player-menu, .svp-mini-bar, .svp-player-error")) return;
        this.toggleFullscreen();
      });
    }

    // Keeps the captions inside the video: an offset that would push a caption box past an edge is pulled back on
    // screen (the saved offset stays, so a bigger player can show them where they were put). Returns the offset shown.
    fitCaptions(dx, dy) {
      const layer = this.layer;
      if (dx === undefined) {
        const style = this.captionPreview || settings?.get?.().captions || {};
        dx = Number(style.offsetX) || 0; dy = Number(style.offsetY) || 0;
      }
      layer.style.setProperty("--svp-cap-dx", dx + "%");
      layer.style.setProperty("--svp-cap-dy", dy + "%");
      const boxes = layer.hidden ? [] : [...layer.querySelectorAll(".svp-cap-box")].map(box => box.getBoundingClientRect()).filter(rect => rect.width);
      if (!boxes.length || !layer.offsetWidth || !layer.offsetHeight) return [dx, dy];
      const frame = this.host.getBoundingClientRect();
      const outer = { left: Math.min(...boxes.map(r => r.left)), right: Math.max(...boxes.map(r => r.right)), top: Math.min(...boxes.map(r => r.top)), bottom: Math.max(...boxes.map(r => r.bottom)) };
      // Taller or wider than the video: line up with its start edge
      const shift = (low, high, min, max) => high - low > max - min || low < min ? min - low : high > max ? max - high : 0;
      const px = shift(outer.left, outer.right, frame.left, frame.right), py = shift(outer.top, outer.bottom, frame.top, frame.bottom);
      if (!px && !py) return [dx, dy];
      const direction = getComputedStyle(layer).direction === "rtl" ? -1 : 1;
      dx = Math.round((dx + direction * px / layer.offsetWidth * 100) * 10) / 10;
      dy = Math.round((dy + py / layer.offsetHeight * 100) * 10) / 10;
      layer.style.setProperty("--svp-cap-dx", dx + "%");
      layer.style.setProperty("--svp-cap-dy", dy + "%");
      return [dx, dy];
    }

    // Drag the captions anywhere on the video (they stay inside it); the spot is saved as the caption offset
    // (Settings › Captions). Double-click (or double-tap) the captions to put them back. While Customize captions
    // is open from the player, a drag goes to its preview (captionPreviewMoved) and Customize captions saves it.
    bindCaptionDrag() {
      const layer = this.layer, host = this.host;
      layer.classList.add("is-draggable");
      let drag = null, suppressUntil = 0;
      const clamp40 = value => Math.round(Math.max(-40, Math.min(40, value)) * 10) / 10;
      const saveOffset = (offsetX, offsetY) => {
        if (this.captionPreview && this.captionPreviewMoved) { this.captionPreviewMoved(offsetX, offsetY); return; }
        settings?.save?.({ captions: { ...(settings.get().captions || {}), offsetX, offsetY } }).catch(() => ui.toast(ui.t("errCaptionPrefs"), { type: "error" }));
      };
      const move = event => {
        if (!drag || event.pointerId !== drag.id) return;
        const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
        if (!drag.moved && Math.hypot(dx, dy) < 6) return;
        if (!drag.moved) { drag.moved = true; layer.classList.add("is-dragging"); }
        event.preventDefault();
        const direction = getComputedStyle(layer).direction === "rtl" ? -1 : 1;
        [drag.nx, drag.ny] = this.fitCaptions(clamp40(drag.ox + direction * dx / drag.width * 100), clamp40(drag.oy + dy / drag.height * 100));
      };
      const end = event => {
        if (!drag || event.pointerId !== drag.id) return;
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", end);
        removeEventListener("pointercancel", end);
        layer.classList.remove("is-dragging");
        if (drag.moved) { suppressUntil = Date.now() + 400; void saveOffset(clamp40(drag.nx), clamp40(drag.ny)); }
        drag = null;
      };
      layer.addEventListener("pointerdown", event => {
        if (event.button > 0 || !event.target.closest(".svp-cap-box")) return;
        // Start from where the captions are on screen (fitCaptions may have pulled them in from the saved spot)
        const shown = name => Number.parseFloat(layer.style.getPropertyValue(name)) || 0;
        const rect = layer.getBoundingClientRect();
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY, ox: shown("--svp-cap-dx"), oy: shown("--svp-cap-dy"), width: Math.max(1, rect.width), height: Math.max(1, rect.height), moved: false, nx: 0, ny: 0 };
        drag.nx = drag.ox; drag.ny = drag.oy;
        addEventListener("pointermove", move, { passive: false });
        addEventListener("pointerup", end);
        addEventListener("pointercancel", end);
      });
      // A drag isn't a click: don't pause or show the controls when it ends
      host.addEventListener("click", event => { if (Date.now() < suppressUntil) { event.stopPropagation(); event.preventDefault(); } }, { capture: true });
      layer.addEventListener("dblclick", event => {
        if (!event.target.closest(".svp-cap-box")) return;
        event.stopPropagation();
        this.fitCaptions(0, 0);
        void saveOffset(0, 0);
      });
    }

    bindSeekbar() {
      const bar = this.seekbar;
      let dragging = false;
      const at = event => {
        const rect = bar.getBoundingClientRect();
        let fraction = clamp((event.clientX - rect.left) / rect.width, 0, 1);
        if (getComputedStyle(bar).direction === "rtl") fraction = 1 - fraction;
        return fraction * (this.duration() || 0);
      };
      bar.addEventListener("pointerdown", event => { if (!this.duration()) return; dragging = true; bar.setPointerCapture(event.pointerId); this.media.currentTime = at(event); this.tick(); });
      bar.addEventListener("pointermove", event => { if (dragging) { this.media.currentTime = at(event); this.tick(); } this.showPreview(at(event), event); });
      bar.addEventListener("pointerup", () => { dragging = false; });
      bar.addEventListener("pointercancel", () => { dragging = false; });
      bar.addEventListener("pointerleave", () => { if (!dragging) this.preview.hidden = true; });
      bar.addEventListener("click", event => event.stopPropagation());
      bar.addEventListener("keydown", event => {
        const step = { ArrowLeft: -5, ArrowRight: 5, PageDown: -10, PageUp: 10 }[event.key];
        if (step === undefined) return;
        event.preventDefault(); event.stopPropagation();
        this.seekBy(getComputedStyle(bar).direction === "rtl" && event.key.startsWith("Arrow") ? -step : step);
      });
    }

    // ------------------------------------------------------------------ loading
    async load(options) {
      const { video, tracks = [], storyboard = null, chapters = [], startAt = 0, autoplay = false, hasNext = false, hasPrevious = false, defaultCaptions = false, endScreens = [], offline = false, keepAudio = false, castUrl = null } = options;
      let { source } = options;
      this.reset();
      const load = new AbortController();
      this.loadRequest = load;
      this.lastLoad = options;
      if (!keepAudio) { this.primarySource = source; this.audioTrack = 0; }
      // A cast link belongs to one video: another video waits for its own (setCastSource)
      if (castUrl) { this.castUrl = castUrl; this.castFor = String(video?.id); }
      else if (this.castFor !== String(video?.id)) { this.castUrl = null; this.castFor = null; }
      if (this.castReturn && String(this.castReturn.video?.id) !== String(video?.id)) this.castReturn = null;
      // While casting, the receiver keeps playing: the next video (or another audio track) loads as an MP4 it can play,
      // and the adaptive stream comes back when casting ends
      const remote = this.media.remote;
      const castable = this.castUrl || source.fallback;
      if (remoteState(this.media) !== "disconnected" && !offline && !["progressive", "live"].includes(source.kind) && castable) {
        this.castReturn = options;
        source = { kind: "progressive", url: castable, label: "original" };
        this.lastLoad = options = { ...options, source, keepAudio: true };
      }
      this.video = video; this.chapters = (chapters || []).filter(item => Number.isFinite(item.start)).sort((a, b) => a.start - b.start);
      this.endScreens = endScreens; this.offline = offline;
      this.fullscreenTitle.textContent = video.title || "";
      if (this.miniBar) this.miniBar.querySelector(".svp-mini-title").textContent = video.title || "";
      this.source = source;
      this.buttons.next.hidden = !hasNext; this.buttons.previous.hidden = !hasPrevious;
      this.media.poster = video.thumbnail || "";
      this.setTracks(tracks, defaultCaptions);
      this.loadStoryboard(storyboard);
      this.renderMarkers();
      this.spinner.hidden = false;
      this.host.setAttribute("aria-busy", "true");
      this.syncMediaSession(true);
      this.extend("load", options);
      const live = source.kind === "live";
      this.host.classList.toggle("is-live", live);
      this.liveButton.hidden = !live;
      this.liveButton.classList.remove("is-behind");
      try {
        if (live) {
          if (!window.MediaSource) throw Object.assign(new Error("format"), { code: "format" });
          this.stream = new LiveStream(this.media, source, {
            onError: error => this.handleError(error),
            onState: state => {
              this.host.dataset.liveState = state;
              this.host.dispatchEvent(new CustomEvent("svp-player-live", { detail: { state } }));
            },
          });
          await this.stream.start();
        } else if (source.kind === "segments" && window.MediaSource && source.renditions.length && source.renditions.some(item => MediaSource.isTypeSupported(item.mime))) {
          const playable = source.renditions.filter(item => MediaSource.isTypeSupported(item.mime));
          this.stream = new SegmentStream(this.media, playable, { onError: error => this.handleError(error), onQuality: () => this.syncQuality() });
          const preferred = this.quality === "auto" ? "auto" : playable.find(item => item.height === this.quality)?.height || "auto";
          await this.stream.start(preferred, startAt);
        } else if (source.kind === "progressive" || source.fallback) {
          this.media.src = source.kind === "progressive" ? source.url : source.fallback;
          if (startAt > 0) this.media.addEventListener("loadedmetadata", () => { this.media.currentTime = startAt; }, { once: true, signal: load.signal });
        } else throw Object.assign(new Error("format"), { code: "format" });
        if (load.signal.aborted) return;
        this.setRate(live ? 1 : this.options.editorPreview ? this.rate : store.get("svp-rate-session", 1), { quiet: true });
        if (autoplay) await this.play(true);
      } catch (error) { if (!load.signal.aborted) this.handleError(error); }
      if (load.signal.aborted) return;
      this.syncPlay();
      this.tick();
      this.syncCast();
    }
    reset() {
      this.loadRequest?.abort();
      this.stream?.destroy(); this.stream = null;
      this.failed = false; this.error.hidden = true; this.host.classList.remove("has-error");
      this.closeMenu();
      if (!this.handingOff) { try { this.media.removeAttribute("src"); this.media.load(); } catch { /* nothing loaded */ } }
      this.endscreen.hidden = true; this.endscreen.replaceChildren();
      this.preview.hidden = true;
      this.extend("reset");
    }
    destroy() {
      this.setPageFullscreen(false);
      // Still casting: the receiver keeps playing while the next page's player takes the element over
      this.handingOff = Boolean(remoteState(this.media) !== "disconnected" && !this.options.editorPreview);
      this.reset();
      this.extend("destroy");
      this.clearMediaSession();
      clearTimeout(this.spinTimer);
      clearTimeout(this.castReturnTimer);
      clearTimeout(this.idle);
      this.resizeObserver.disconnect();
      this.setMiniplayer(false);
      window.removeEventListener("resize", this.fitMini);
      document.removeEventListener("click", this.outsideMenuListener, true);
      this.keyTarget.removeEventListener("keydown", this.keyListener);
      document.removeEventListener("svp-settings-change", this.styleListener);
      document.removeEventListener("mx-locale", this.timeLocaleListener);
      document.removeEventListener("fullscreenchange", this.fullscreenListener);
      document.removeEventListener("webkitfullscreenchange", this.fullscreenListener);
      if (document.pictureInPictureElement === this.media) document.exitPictureInPicture().catch(() => {});
      this.mediaScope.abort();
      if (this.handingOff) {
        const media = this.media;
        media.remove();
        // Nobody took it (the viewer left the watch page): casting ends
        Player.castHandoff = { media, timer: setTimeout(() => { if (Player.castHandoff?.media === media) { Player.castHandoff = null; releaseMedia(media); } }, 15000) };
      }
    }
    duration() { return Number.isFinite(this.media.duration) ? this.media.duration : Number(this.video?.durationSeconds) || 0; }
    waitUntilReady(signal) {
      if (this.failed || signal.aborted) return Promise.resolve(false);
      if (this.media.readyState >= 3) return Promise.resolve(true);
      return new Promise(resolve => {
        const listeners = new AbortController();
        const finish = ready => { listeners.abort(); resolve(ready); };
        const options = { once: true, signal: listeners.signal };
        this.media.addEventListener("canplay", () => finish(true), options);
        this.host.addEventListener("svp-player-error", () => finish(false), options);
        signal.addEventListener("abort", () => finish(false), options);
      });
    }

    handleError(error) {
      if (this.failed) return;
      const code = error.code && window.SVPErrors.playerReasons[error.code] ? error.code
        : error.status ? window.SVPErrors.playerCodeFor(error)
        : navigator.onLine === false ? (this.offline ? "offline_file" : "offline")
        : error.name === "NotSupportedError" ? "format" : this.offline ? "offline_file" : "chunks";
      this.fail(code, this.options.errorActions?.(code) || []);
    }
    // Error screen: same size as the player, controls hidden, loading stopped
    fail(code, actions = []) {
      this.failed = true;
      this.stream?.destroy(); this.stream = null;
      try { this.media.pause(); } catch { /* not playing */ }
      const reason = window.SVPErrors.player(code);
      this.hideSpinner(); this.bigPlay.hidden = true; this.closeMenu();
      this.host.classList.add("has-error");
      this.error.querySelector(".svp-player-error-title").dataset.mxI18n = code === "processing" ? "playerLoading" : "playerFailed";
      this.error.querySelector(".svp-player-error-text").textContent = reason.description;
      const buttons = [];
      if (reason.retry) {
        const retry = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [ui.icon("refresh-cw"), h("span", { i18n: "retry" })]);
        retry.addEventListener("click", () => this.options.onRetry ? this.options.onRetry() : this.retry());
        buttons.push(retry);
      }
      buttons.push(...actions);
      this.error.querySelector(".svp-player-error-actions").replaceChildren(...buttons);
      this.error.hidden = false;
      ui.translate(this.error); ui.enhance(this.error);
      this.host.dispatchEvent(new CustomEvent("svp-player-error", { detail: { code } }));
    }
    retry() {
      const time = this.media.currentTime || 0;
      if (this.lastLoad) this.load({ ...this.lastLoad, startAt: time, autoplay: true });
    }

    // ------------------------------------------------------------------ playback
    async play(auto = false) {
      try { await this.media.play(); }
      catch (error) {
        if (error.name === "NotAllowedError" && auto && !this.media.muted) {
          this.autoplayMuted = this.media.volume > 0;
          this.media.muted = true;
          try { await this.media.play(); } catch { /* user starts it */ }
        }
        else if (error.name === "NotSupportedError") this.handleError(Object.assign(error, { code: "format" }));
      }
    }
    restoreAutoplayAudio() {
      if (!this.autoplayMuted || this.failed) return false;
      this.autoplayMuted = false;
      if (!this.media.muted || this.media.volume === 0) return false;
      this.media.muted = false;
      this.wake();
      return true;
    }
    toggle() {
      if (this.failed) return;
      const restored = this.restoreAutoplayAudio();
      if (this.media.paused || this.media.ended) void this.play();
      else if (!restored) this.media.pause();
      if (!restored) this.flashIcon(this.media.paused ? "pause" : "play");
    }
    seekBy(seconds) { if (this.failed || !this.duration()) return; this.media.currentTime = clamp(this.media.currentTime + seconds, 0, this.duration()); this.wake(); }
    seekTo(seconds) { if (this.failed) return; this.media.currentTime = clamp(seconds, 0, this.duration() || seconds); this.wake(); }
    toggleMute() {
      this.autoplayMuted = false;
      this.media.muted = !this.media.muted;
      if (!this.media.muted && this.media.volume === 0) this.media.volume = 0.5;
    }
    flashIcon(icon, side = "center") {
      this.flash.replaceChildren(ui.icon(icon));
      this.flash.dataset.side = side;
      this.flash.classList.remove("is-on"); void this.flash.offsetWidth; this.flash.classList.add("is-on");
    }
    // Double-tap seek: a ripple on the tapped side with the total skipped while the taps continue
    ripple(forward, x, y) {
      const side = forward ? "end" : "start";
      let node = this.rippleNode;
      if (!node || node.dataset.side !== side || !node.isConnected) {
        node?.remove();
        node = this.rippleNode = h("div", { class: "svp-seek-ripple", "data-side": side, "aria-hidden": "true" }, [h("span", { class: "svp-seek-ripple-icon" }), h("span", { class: "svp-seek-ripple-text" })]);
        node.firstChild.append(ui.icon(forward ? "fast-forward" : "rewind"));
        node.total = 0;
        this.host.append(node);
      }
      node.total += 10;
      node.querySelector(".svp-seek-ripple-text").textContent = ui.t("svpPxSeekSeconds", { n: new Intl.NumberFormat(ui.locale).format(node.total) });
      const box = node.getBoundingClientRect();
      const wave = h("span", { class: "svp-seek-ripple-wave", style: "left:" + (x - box.left) + "px;top:" + (y - box.top) + "px" });
      node.append(wave);
      setTimeout(() => wave.remove(), 650);
      clearTimeout(node.timer);
      node.timer = setTimeout(() => { node.remove(); if (this.rippleNode === node) this.rippleNode = null; }, 900);
    }
    showSpinner(delay = 220) {
      if (this.failed) return;
      clearTimeout(this.spinTimer);
      this.spinTimer = setTimeout(() => { if (!this.failed && (this.media.seeking || this.media.readyState < 3)) { this.spinner.hidden = false; this.host.setAttribute("aria-busy", "true"); } }, delay);
    }
    hideSpinner() { clearTimeout(this.spinTimer); this.spinner.hidden = true; this.host.removeAttribute("aria-busy"); }
    // Frame by frame (while paused): uses the measured frame rate, 30 fps until it's known
    stepFrame(direction) {
      if (this.failed || !this.duration()) return;
      if (!this.media.paused) this.media.pause();
      const fps = this.fps || 30;
      this.media.currentTime = clamp(this.media.currentTime + direction / fps, 0, this.duration());
      this.wake();
    }
    // System media controls (lock screen, keyboard media keys, headset buttons)
    bindMediaSession() {
      if (this.options.editorPreview || !("mediaSession" in navigator)) return;
      const session = navigator.mediaSession;
      const handlers = {
        play: () => void this.play(), pause: () => this.media.pause(),
        seekbackward: details => this.seekBy(-(details?.seekOffset || 10)),
        seekforward: details => this.seekBy(details?.seekOffset || 10),
        seekto: details => { if (Number.isFinite(details?.seekTime)) this.seekTo(details.seekTime); },
        previoustrack: () => this.options.onPrevious?.(),
        nexttrack: () => this.options.onNext?.(),
      };
      this.sessionHandlers = handlers;
      for (const [action, handler] of Object.entries(handlers)) { try { session.setActionHandler(action, handler); } catch { /* not supported */ } }
    }
    syncMediaSession(metadata = false) {
      if (!this.sessionHandlers) return;
      const session = navigator.mediaSession;
      try {
        if (metadata && this.video && "MediaMetadata" in window) {
          session.metadata = new MediaMetadata({ title: this.video.title || "", artist: this.video.channelName || "", album: "SuperVidPlayer", artwork: this.video.thumbnail ? [{ src: this.video.thumbnail }] : [] });
        }
        session.playbackState = this.media.paused ? "paused" : "playing";
        const duration = this.duration();
        if (duration && session.setPositionState) session.setPositionState({ duration, playbackRate: this.media.playbackRate || 1, position: clamp(this.media.currentTime, 0, duration) });
        if (metadata) {
          session.setActionHandler("previoustrack", this.buttons.previous.hidden ? null : this.sessionHandlers.previoustrack);
          session.setActionHandler("nexttrack", this.buttons.next.hidden ? null : this.sessionHandlers.nexttrack);
        }
      } catch { /* optional */ }
    }
    clearMediaSession() {
      if (!this.sessionHandlers) return;
      for (const action of Object.keys(this.sessionHandlers)) { try { navigator.mediaSession.setActionHandler(action, null); } catch { /* not supported */ } }
      try { navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = "none"; } catch { /* optional */ }
      this.sessionHandlers = null;
    }
    // Speed: only reported as applied when the browser really plays at it
    setRate(value, { quiet = false } = {}) {
      const rate = Math.round(clamp(Number(value) || 1, MIN_RATE, MAX_RATE) * 100) / 100;
      const previous = this.media.playbackRate;
      let applied = true;
      try {
        for (const name of ["preservesPitch", "mozPreservesPitch", "webkitPreservesPitch"]) if (name in this.media) this.media[name] = this.preservePitch;
        this.media.playbackRate = rate;
        this.media.defaultPlaybackRate = rate;
      } catch { applied = false; }
      if (!applied || Math.abs(this.media.playbackRate - rate) > 0.001) {
        try { this.media.playbackRate = previous; } catch { this.media.playbackRate = 1; }
        if (!quiet) ui.toast(ui.t("playerSpeedUnsupported", { rate: rateLabel(rate) }), { type: "error" });
        this.syncRate();
        return false;
      }
      this.rate = rate;
      if (!this.options.editorPreview) store.set("svp-rate-session", rate);
      this.syncRate();
      return true;
    }
    setQuality(quality) {
      this.quality = quality;
      store.set("svp-quality", quality);
      if (this.stream) this.stream.setQuality(quality);
      this.syncQuality();
    }
    setAudioTrack(index) {
      const track = (this.video.audioTracks || [])[index];
      if (!track) return;
      const time = this.media.currentTime, playing = !this.media.paused;
      this.audioTrack = index;
      if (index === 0) this.load({ ...this.lastLoad, source: this.primarySource, startAt: time, autoplay: playing, keepAudio: false });
      else if (track.src) this.load({ ...this.lastLoad, source: { kind: "progressive", url: track.src, label: "original" }, startAt: time, autoplay: playing, keepAudio: true });
    }
    toggleFullscreen() {
      if (pageFullscreenOnly || pageFullscreenPlayer === this) {
        this.setPageFullscreen(pageFullscreenPlayer !== this);
        return;
      }
      const element = document.fullscreenElement || document.webkitFullscreenElement;
      if (element) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else if (this.host.requestFullscreen) this.host.requestFullscreen().catch(() => this.setPageFullscreen(true));
      else if (this.host.webkitRequestFullscreen) { try { this.host.webkitRequestFullscreen(); } catch { this.setPageFullscreen(true); } }
      else this.setPageFullscreen(true);
    }
    isFullscreen() {
      if (pageFullscreenPlayer === this) return true;
      if (pageFullscreenOnly) return false;
      return (document.fullscreenElement || document.webkitFullscreenElement) === this.host;
    }
    async exitFullscreen() {
      if (pageFullscreenPlayer === this) { this.setPageFullscreen(false); return; }
      if (!this.isFullscreen()) return;
      try { await (document.exitFullscreen || document.webkitExitFullscreen)?.call(document); } catch { /* Already closed. */ }
    }
    setPageFullscreen(open) {
      if (open === (pageFullscreenPlayer === this) || (open && !this.host.isConnected)) return;
      if (open) pageFullscreenPlayer?.setPageFullscreen(false);
      const focus = this.host.contains(document.activeElement) ? document.activeElement : this.host;
      if (open) {
        this.fullscreenOrigin = document.createComment("player position");
        this.fullscreenScroll = { left: window.scrollX, top: window.scrollY, behavior: "instant" };
        this.host.before(this.fullscreenOrigin);
        pageFullscreenPlayer = this;
        this.host.classList.add("is-page-fullscreen");
        this.host.toggleAttribute("data-svp-fullscreen-preview", Boolean(this.options.editorPreview));
        this.movePlayer(document.body);
        this.fullscreenEscape = event => {
          if (event.key !== "Escape" || event.defaultPrevented) return;
          if (!this.host.contains(document.activeElement) && document.activeElement?.closest('[aria-modal="true"]')) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          if (this.menu.hidden) this.setPageFullscreen(false);
          else this.closeMenu(true);
        };
        document.addEventListener("keydown", this.fullscreenEscape, true);
      } else {
        pageFullscreenPlayer = null;
        document.removeEventListener("keydown", this.fullscreenEscape, true);
        this.host.classList.remove("is-page-fullscreen");
        this.host.removeAttribute("data-svp-fullscreen-preview");
        if (this.fullscreenOrigin.isConnected) this.movePlayer(this.fullscreenOrigin.parentNode, this.fullscreenOrigin);
        else this.host.remove();
        this.fullscreenOrigin.remove();
        this.fullscreenOrigin = null;
      }
      this.syncFullscreen();
      if (!open && this.host.isConnected && !this.host.closest("[hidden]")) window.scrollTo(this.fullscreenScroll);
      if (focus.isConnected && !focus.closest("[hidden]")) focus.focus({ preventScroll: true });
    }
    // Cast (the Remote Playback API: Chromecast in Chrome, AirPlay in Safari). A receiver plays one MP4, not the adaptive
    // stream, so casting first switches to the video's MP4 (a signed link the page passes to setCastSource) at the same point.
    setCastSource(url, videoId) {
      if (videoId !== undefined && String(videoId) !== String(this.video?.id)) return; // a reply for a video that's no longer open
      this.castUrl = url || null;
      this.castFor = url ? String(this.video?.id) : null;
      this.syncCast();
    }
    syncCast() {
      const remote = this.media.remote;
      const airPlay = airPlayMedia(this.media);
      const usable = Boolean((airPlay || remote) && this.castUrl && this.castFor === String(this.video?.id) && !this.options.editorPreview && this.source?.kind !== "live" && !this.lastLoad?.offline);
      this.buttons.cast.hidden = !usable && remoteState(this.media) !== "connected";
      if ((!airPlay && !remote) || this.castWatching) return;
      this.castWatching = true;
      const paint = () => {
        const state = remoteState(this.media);
        this.host.classList.toggle("is-casting", state === "connected");
        this.castNotice.hidden = state !== "connected";
        this.buttons.cast.setAttribute("aria-pressed", String(state === "connected"));
        this.buttons.cast.classList.toggle("is-connecting", state === "connecting");
        this.buttons.cast.dataset.mxI18nLabel = airPlay ? "playerAirPlay" : state === "connected" ? "playerCastStop" : "playerCast";
        ui.translate(this.buttons.cast);
      };
      const scope = { signal: this.mediaScope.signal };
      if (airPlay) {
        this.media.addEventListener("webkitcurrentplaybacktargetiswirelesschanged", () => { clearTimeout(this.castReturnTimer); paint(); if (remoteState(this.media) === "disconnected") this.leaveCastSource(); }, scope);
        this.media.addEventListener("webkitplaybacktargetavailabilitychanged", paint, scope);
        paint();
        return;
      }
      remote.addEventListener("connecting", () => { clearTimeout(this.castReturnTimer); paint(); }, scope);
      remote.addEventListener("connect", () => { clearTimeout(this.castReturnTimer); paint(); ui.toast(ui.t("playerCastConnected"), { type: "success", icon: "cast" }); }, scope);
      // Back to the adaptive stream at the same point when casting ends (or a connection attempt fails)
      remote.addEventListener("disconnect", () => { paint(); this.leaveCastSource(); this.syncCast(); }, scope);
      paint();
    }
    // Whether the loaded file is one a receiver can fetch: the signed cast link, or a progressive file of a public video
    // (a receiver has no session, so other videos need the signed link)
    onCastableSource() {
      if (this.source?.kind !== "progressive" || !this.source.url || /^blob:/.test(this.source.url)) return false;
      return this.source.url === this.castUrl || this.video?.visibility === "public";
    }
    // Resolves once the loaded file's metadata is in (or after `ms`), so the device picker sees a source it can cast
    mediaReady(ms) {
      if (this.media.readyState >= 1) return Promise.resolve(true);
      return new Promise(resolve => {
        const finish = ok => { clearTimeout(timer); this.media.removeEventListener("loadedmetadata", ready); this.media.removeEventListener("error", failed); resolve(ok); };
        const ready = () => finish(true), failed = () => finish(false), timer = setTimeout(() => finish(false), ms);
        this.media.addEventListener("loadedmetadata", ready);
        this.media.addEventListener("error", failed);
      });
    }
    async cast() {
      const remote = this.media.remote;
      const airPlay = airPlayMedia(this.media);
      if ((!airPlay && !remote) || this.castPicking) return;
      if (remoteState(this.media) === "disconnected" && !this.castUrl) return;
      let switched = false;
      if (remoteState(this.media) === "disconnected" && !this.onCastableSource()) {
        this.castReturn = this.lastLoad;
        const at = this.media.currentTime || 0, playing = !this.media.paused;
        void this.load({ ...this.lastLoad, source: { kind: "progressive", url: this.castUrl, label: "original" }, startAt: at, autoplay: playing, keepAudio: true });
        switched = true;
        if (!airPlay) await this.mediaReady(4000);
      }
      clearTimeout(this.castReturnTimer);
      this.castPicking = true;
      try {
        if (airPlay) this.media.webkitShowPlaybackTargetPicker();
        else await remote.prompt();
        if (airPlay && this.castReturn && remoteState(this.media) === "disconnected") this.castReturnTimer = setTimeout(() => this.leaveCastSource(), 30000);
      } catch (error) {
        const name = error?.name;
        // Browsers only open the picker shortly after a tap. If loading the MP4 took longer, it's ready now: one more tap
        // opens the picker straight away. Without one, the adaptive stream comes back after 30 seconds.
        if (switched && (name === "InvalidAccessError" || name === "SecurityError")) {
          ui.toast(ui.t("playerCastReady"), { icon: this.castIcon });
          this.castReturnTimer = setTimeout(() => this.leaveCastSource(), 30000);
          return;
        }
        this.leaveCastSource();
        if (name === "AbortError" || name === "NotAllowedError") return; // the device picker was closed
        ui.toast(ui.t(name === "NotFoundError" ? "playerCastNoDevices" : "playerCastUnavailable"), { type: "error" });
      } finally {
        this.castPicking = false;
      }
    }
    leaveCastSource() {
      clearTimeout(this.castReturnTimer);
      const remote = this.media.remote, back = this.castReturn;
      if (!back || remoteState(this.media) !== "disconnected") return;
      this.castReturn = null;
      if (String(back.video?.id) !== String(this.video?.id)) return;
      void this.load({ ...back, startAt: this.media.currentTime || 0, autoplay: !this.media.paused && !this.media.ended });
    }
    togglePip() {
      if (document.pictureInPictureElement === this.media) document.exitPictureInPicture().catch(() => {});
      this.setMiniplayer(!this.host.classList.contains("is-miniplayer"));
    }
    setMiniplayer(open) {
      const active = this.host.classList.contains("is-miniplayer");
      if (open === active) return;
      const portal = document.querySelector("[data-svp-miniplayer]");
      if (open && (!(window.SVPPages || window.SVPRender) || !portal)) return;
      if (open && !this.miniBar) this.mountMiniControls();
      if (open || pageFullscreenPlayer === this) void this.exitFullscreen();
      this.host.classList.toggle("is-miniplayer", open);
      this.miniBar.hidden = !open;
      if (open) {
        this.miniOrigin = this.host.parentNode;
        portal.hidden = false;
        this.movePlayer(portal);
        this.positionMini();
        this.miniBar.querySelector(".svp-mini-drag").focus({ preventScroll: true });
      } else {
        const restoreFocus = this.miniBar.contains(document.activeElement);
        const visible = this.miniOrigin?.isConnected && !this.miniOrigin.closest("[hidden]");
        if (!visible) this.media.pause();
        if (this.miniOrigin?.isConnected) this.movePlayer(this.miniOrigin);
        else this.host.remove();
        if (portal) portal.hidden = true;
        this.miniOrigin = null;
        if (visible && restoreFocus) this.host.focus({ preventScroll: true });
      }
      this.syncPip();
      this.wake();
      this.options.onMiniplayerChange?.(open);
    }
    mountMiniControls() {
      const drag = h("button", { type: "button", class: "mx-icon-btn svp-mini-drag", label: "miniMove" }, [ui.icon("grip-horizontal")]);
      const resize = h("button", { type: "button", class: "mx-icon-btn svp-mini-resize", label: "miniResize" }, [ui.icon("move-diagonal-2")]);
      this.miniBar = h("div", { class: "svp-mini-bar liquid-glass svp-control-glass" }, [
        drag, h("bdi", { class: "svp-mini-title", text: this.video?.title || "" }), resize,
        h("button", { type: "button", class: "mx-icon-btn", label: "playerExitPip", onclick: () => this.setMiniplayer(false) }, [ui.icon("x")]),
      ]);
      this.bindMiniHandle(drag, false);
      this.bindMiniHandle(resize, true);
      this.host.append(this.miniBar);
      ui.translate(this.miniBar);
      ui.enhance(this.miniBar);
    }
    movePlayer(parent, before = null) {
      if (typeof parent.moveBefore === "function") {
        parent.moveBefore(this.host, before);
        return;
      }
      const playing = !this.media.paused;
      parent.insertBefore(this.host, before);
      if (playing) this.media.play().catch(() => {});
    }
    positionMini(next = this.miniPosition || {}) {
      const edge = 12;
      const navigation = document.querySelector("[data-svp-mobile-nav]");
      const bottom = navigation?.offsetHeight ? navigation.getBoundingClientRect().top : innerHeight;
      const maximum = Math.max(1, Math.min(innerWidth - edge * 2, (bottom - edge * 2) * 16 / 9, 780));
      const width = clamp(next.width || 400, Math.min(220, maximum), maximum);
      const left = clamp(next.left ?? innerWidth - width - edge, edge, Math.max(edge, innerWidth - width - edge));
      const topLimit = Math.max(edge, bottom - width * 9 / 16 - edge);
      const top = clamp(next.top ?? topLimit, edge, topLimit);
      this.miniPosition = { left, top, width };
      for (const [key, value] of Object.entries(this.miniPosition)) this.host.style.setProperty("--svp-mini-" + key, value + "px");
    }
    bindMiniHandle(handle, resize) {
      handle.addEventListener("pointerdown", event => {
        if (event.button !== 0) return;
        handle.setPointerCapture(event.pointerId);
        const origin = { ...this.miniPosition };
        const start = { x: event.clientX, y: event.clientY };
        const drag = move => {
          const dx = move.clientX - start.x, dy = move.clientY - start.y;
          const change = Math.abs(dx) >= Math.abs(dy) ? dx : dy * 16 / 9;
          this.positionMini(resize ? { ...origin, width: origin.width + change } : { ...origin, left: origin.left + dx, top: origin.top + dy });
        };
        handle.addEventListener("pointermove", drag);
        handle.addEventListener("lostpointercapture", () => handle.removeEventListener("pointermove", drag), { once: true });
      });
      handle.addEventListener("keydown", event => {
        const delta = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[event.key];
        if (!delta) return;
        event.preventDefault();
        const { left, top, width } = this.miniPosition;
        this.positionMini(resize ? { left, top, width: width + (delta[0] || delta[1]) } : { left: left + delta[0], top: top + delta[1], width });
      });
    }
    async nativePipMenu(event) {
      event.preventDefault();
      event.stopPropagation();
      try {
        if (document.pictureInPictureElement === this.media) await document.exitPictureInPicture();
        else if (document.pictureInPictureEnabled && !this.media.disablePictureInPicture) {
          await this.media.requestPictureInPicture();
          if (this.host.classList.contains("is-miniplayer")) this.setMiniplayer(false);
        } else if (this.media.webkitSupportsPresentationMode?.("picture-in-picture")) {
          const entering = this.media.webkitPresentationMode !== "picture-in-picture";
          this.media.webkitSetPresentationMode(entering ? "picture-in-picture" : "inline");
          if (entering && this.host.classList.contains("is-miniplayer")) this.setMiniplayer(false);
        } else ui.toast(ui.t("nativePipUnavailable"));
      } catch { ui.toast(ui.t("nativePipUnavailable")); }
    }

    // ------------------------------------------------------------------ captions
    setTracks(tracks, defaultCaptions, preserveChoice = false) {
      this.tracks = tracks || [];
      this.defaultCaptions = defaultCaptions;
      this.buttons.captions.hidden = !this.tracks.length;
      if (!this.tracks.length) { this.track = null; this.captionsOn = false; this.renderer.setTrack(null); this.syncCaptions(); this.extend("tracks", preserveChoice); return; }
      const preferred = store.get("svp-caption-language", null) || ui.locale.split("-")[0];
      const pick = this.tracks.find(item => item.language === preferred && item.kind === "manual") || this.tracks.find(item => item.language === preferred) || this.tracks.find(item => item.kind === "manual") || this.tracks[0];
      // An auto-translated track (svp-caption-translate.js) isn't in the list; it stays chosen
      this.track = this.track?.translated && preserveChoice ? this.track : this.track && this.tracks.find(item => item.language === this.track.language && item.kind === this.track.kind) || pick;
      // Default captions: on whenever the video opens; turning them off lasts only until it opens again
      const always = settings?.get?.().alwaysCaptions === true;
      if (!preserveChoice) this.captionsOn = Boolean(defaultCaptions || always || store.get("svp-captions-on", false));
      this.renderer.setTrack(this.captionsOn ? this.track : null);
      this.syncCaptions();
      this.extend("tracks", preserveChoice);
    }
    addTracks(tracks, defaultCaptions = this.defaultCaptions) {
      this.setTracks(tracks, defaultCaptions, this.tracks.length > 0);
    }
    selectTrack(track) {
      this.track = track;
      this.captionsOn = Boolean(track);
      if (track && !this.options.editorPreview) store.set("svp-caption-language", track.language);
      if (!this.defaultCaptions) store.set("svp-captions-on", this.captionsOn);
      this.renderer.setTrack(this.captionsOn ? track : null);
      this.syncCaptions();
    }
    toggleCaptions() {
      if (!this.tracks.length) return;
      this.captionsOn = !this.captionsOn;
      // The temporary choice isn't saved for videos with Default captions
      if (!this.defaultCaptions) store.set("svp-captions-on", this.captionsOn);
      this.renderer.setTrack(this.captionsOn ? this.track : null);
      this.syncCaptions();
    }
    applyCaptionStyle(style = this.captionPreview || settings?.get?.().captions) { captions.applyStyle(this.layer, style); this.renderer?.refresh(); }
    previewCaptions(text, style) {
      this.captionPreview = style || null;
      this.renderer.setTrack(text ? { cues: [{ start: 0, end: Infinity, text }], renderMode: "progressive" } : this.captionsOn ? this.track : null);
      this.applyCaptionStyle();
    }

    // ------------------------------------------------------------------ storyboard, chapters, end screens
    async loadStoryboard(storyboard) {
      this.storyboard = null;
      try {
        if (typeof storyboard === "string") { const response = await fetch(storyboard, { credentials: "same-origin" }); if (response.ok) this.storyboard = await response.json(); }
        else this.storyboard = storyboard;
      } catch { this.storyboard = null; }
    }
    showPreview(time, event) {
      const duration = this.duration();
      if (!duration) return;
      this.preview.hidden = false;
      const thumb = this.preview.querySelector(".svp-seek-thumb");
      const sb = this.storyboard;
      if (sb?.sheets?.length) {
        const index = Math.min(sb.count - 1, Math.floor(time / sb.interval)), perSheet = sb.columns * sb.rows;
        const sheet = sb.sheets[Math.floor(index / perSheet)], cell = index % perSheet;
        thumb.hidden = !sheet;
        if (sheet) Object.assign(thumb.style, { width: sb.width + "px", height: sb.height + "px", backgroundImage: "url(" + JSON.stringify(sheet) + ")", backgroundPosition: -(cell % sb.columns) * sb.width + "px " + -Math.floor(cell / sb.columns) * sb.height + "px" });
      } else thumb.hidden = true;
      const chapter = this.chapterAt(time);
      this.preview.querySelector(".svp-seek-chapter").textContent = chapter?.title || "";
      this.preview.querySelector(".svp-seek-time").textContent = clock(time);
      const rect = this.seekbar.getBoundingClientRect(), width = this.preview.offsetWidth || 180;
      this.preview.style.left = clamp(event.clientX - rect.left - width / 2, 0, rect.width - width) + "px";
    }
    chapterAt(time) { let found = null; for (const chapter of this.chapters || []) { if (chapter.start <= time) found = chapter; else break; } return found; }
    renderMarkers() {
      const duration = this.duration();
      this.markers.replaceChildren(...(duration ? (this.chapters || []).filter(item => item.start > 0).map(item => h("span", { class: "svp-seek-marker", style: "inset-inline-start:" + (item.start / duration * 100) + "%" })) : []));
    }
    renderEndScreen(time) {
      const duration = this.duration();
      const items = (this.endScreens || []).filter(item => {
        const start = Number.isFinite(item.start) ? item.start : duration - 20, end = Number.isFinite(item.end) ? item.end : duration + 1;
        return duration && time >= start && time <= end;
      });
      const key = items.map(item => item.id).join(",");
      if (key === this.endKey) return;
      this.endKey = key;
      this.endscreen.hidden = !items.length;
      this.endscreen.replaceChildren(...items.map(item => this.options.renderEndScreenItem?.(item)).filter(Boolean));
      ui.translate(this.endscreen); ui.enhance(this.endscreen);
    }

    // ------------------------------------------------------------------ state sync
    tick() {
      const t = this.media.currentTime, duration = this.duration();
      const fraction = duration ? t / duration : 0;
      this.played.style.inlineSize = fraction * 100 + "%";
      this.seekbar.style.setProperty("--progress", fraction);
      const remaining = Math.max(0, duration - t);
      this.time.textContent = (this.showRemaining ? "-" + clock(remaining) : clock(t)) + " / " + clock(duration);
      this.time.setAttribute("aria-pressed", String(this.showRemaining));
      this.time.setAttribute("aria-label", ui.t(this.showRemaining ? "playerTimeRemaining" : "playerTimeElapsed", { time: clock(this.showRemaining ? remaining : t) }));
      if (!this.liveButton.hidden) this.liveButton.classList.toggle("is-behind", (this.stream?.behind?.() || 0) > 8);
      this.seekbar.setAttribute("aria-valuemax", String(Math.floor(duration)));
      this.seekbar.setAttribute("aria-valuenow", String(Math.floor(t)));
      this.seekbar.setAttribute("aria-valuetext", ui.t("playerTimeOf", { current: clock(t), duration: clock(duration) }));
      const chapter = this.chapterAt(t);
      this.chapterName.hidden = !chapter;
      if (chapter && this.chapterName.textContent !== chapter.title) this.chapterName.textContent = chapter.title;
      if (this.markers.childElementCount === 0 && this.chapters?.length > 1 && duration) this.renderMarkers();
      this.renderEndScreen(t);
      this.syncBuffered();
      this.host.dispatchEvent(new CustomEvent("svp-player-time", { detail: { time: t, duration } }));
    }
    syncBuffered() {
      const ranges = this.media.buffered, duration = this.duration(), t = this.media.currentTime;
      let end = 0;
      for (let i = 0; i < ranges.length; i++) if (ranges.start(i) <= t + 0.5) end = Math.max(end, ranges.end(i));
      this.buffered.style.inlineSize = duration ? Math.min(100, end / duration * 100) + "%" : "0";
    }
    syncPlay() {
      const paused = this.media.paused || this.media.ended;
      this.buttons.play.replaceChildren(ui.icon(paused ? "play" : "pause"));
      this.buttons.play.dataset.mxI18nLabel = paused ? "playerPlay" : "playerPause";
      this.bigPlay.hidden = !paused || this.failed || this.media.currentTime > 0.1;
      this.host.classList.toggle("is-paused", paused);
      ui.translate(this.buttons.play);
    }
    syncVolume() {
      const m = this.media, level = m.muted ? 0 : m.volume;
      this.buttons.mute.replaceChildren(ui.icon(level === 0 ? "volume-x" : level < 0.5 ? "volume-1" : "volume-2"));
      this.buttons.mute.dataset.mxI18nLabel = m.muted ? "playerUnmute" : "playerMute";
      const value = String(Math.round(level * 100));
      for (const slider of [this.volume, this.menuVolume]) {
        slider.value = value;
        slider.style.setProperty("--p", value + "%");
      }
      ui.translate(this.buttons.mute);
    }
    syncRate() {
      const rate = this.media.playbackRate;
      this.speedBadge.hidden = Math.abs(rate - 1) < 0.001;
      this.speedBadge.textContent = rateLabel(rate);
      if (this.menuPage === "main" || this.menuPage === "speed") this.renderMenu(this.menuPage, false);
      if (this.menuPage === "custom-speed") {
        const slider = this.menu.querySelector(".svp-speed-slider");
        slider.value = rateToSlider(rate);
        slider.style.setProperty("--p", slider.value / 10 + "%");
        this.menu.querySelector(".svp-speed-value").textContent = rateLabel(rate);
        this.menu.querySelector(".svp-speed-input").value = rate;
        for (const item of this.menu.querySelectorAll("[data-rate]")) {
          const selected = Math.abs(rate - Number(item.dataset.rate)) < 0.001;
          item.setAttribute("aria-checked", String(selected));
        }
      }
    }
    syncCaptions() {
      this.buttons.captions.replaceChildren(ui.icon(this.captionsOn ? "captions" : "captions-off"));
      this.buttons.captions.setAttribute("aria-pressed", String(this.captionsOn));
      this.buttons.captions.classList.toggle("is-on", this.captionsOn);
      if (this.menuPage === "main" || this.menuPage === "captions") this.renderMenu(this.menuPage, false);
    }
    syncQuality() { if (this.menuPage === "main" || this.menuPage === "quality") this.renderMenu(this.menuPage, false); }
    syncPip() {
      const on = this.host.classList.contains("is-miniplayer");
      this.buttons.pip.setAttribute("aria-pressed", String(on));
      this.buttons.pip.dataset.mxI18nLabel = on ? "playerExitPip" : "playerPip";
      ui.translate(this.buttons.pip);
    }
    syncFullscreen() {
      const on = this.isFullscreen();
      const changed = this.host.classList.contains("is-fullscreen") !== on;
      this.host.classList.toggle("is-fullscreen", on);
      this.buttons.fullscreen.replaceChildren(ui.icon(on ? "minimize" : "maximize"));
      this.buttons.fullscreen.dataset.mxI18nLabel = on ? "playerExitFullscreen" : "playerFullscreen";
      ui.translate(this.buttons.fullscreen);
      this.wake();
      if (changed) this.host.dispatchEvent(new Event("svp-player-fullscreen"));
    }
    setTheater(on) {
      this.buttons.theater.dataset.mxI18nLabel = on ? "playerExitTheater" : "playerTheater";
      this.buttons.theater.setAttribute("aria-pressed", String(on));
      ui.translate(this.buttons.theater);
    }

    // ------------------------------------------------------------------ controls visibility
    showControls(stay) { this.host.classList.remove("is-idle"); clearTimeout(this.idle); if (!stay) this.hideSoon(); }
    wake() { this.showControls(this.media.paused); }
    hideSoon(delay = 3000) {
      clearTimeout(this.idle);
      if (this.options.editorPreview) return;
      this.idle = setTimeout(() => {
        // Controls stay while paused, while a menu is open, or while focus is in them
        if (this.media.paused || !this.menu.hidden || this.controls.contains(document.activeElement) && document.activeElement.matches(":focus-visible")) return;
        this.host.classList.add("is-idle");
      }, delay);
    }

    // ------------------------------------------------------------------ keyboard
    key(event) {
      if (this.host.closest("[hidden]") && !this.host.classList.contains("is-miniplayer") || !this.host.isConnected || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (typing(event.target) && !this.menu.contains(event.target)) return;
      if (this.menu.contains(event.target)) return;
      const key = event.key, lower = key.length === 1 ? key.toLowerCase() : key;
      const done = () => { event.preventDefault(); this.wake(); };
      if (this.failed && !["f", "t"].includes(lower)) return;
      if (this.extend("key", event, key, lower, done).includes(true)) return;
      if (key === " " && event.target.closest("button, a, [role=slider]")) return;
      if (key === " " || lower === "k") { done(); this.toggle(); }
      else if (key === ",") { done(); this.stepFrame(-1); }
      else if (key === ".") { done(); this.stepFrame(1); }
      else if (lower === "i" && !event.shiftKey && !this.options.editorPreview) { done(); this.togglePip(); }
      else if (lower === "j") { done(); this.seekBy(-10); this.flashIcon("rewind", "start"); }
      else if (lower === "l") { done(); this.seekBy(10); this.flashIcon("fast-forward", "end"); }
      else if (key === "ArrowLeft" && event.target !== this.seekbar && !event.target.closest("input[type=range]")) { done(); this.seekBy(-5); }
      else if (key === "ArrowRight" && event.target !== this.seekbar && !event.target.closest("input[type=range]")) { done(); this.seekBy(5); }
      else if (key === "ArrowUp" && !event.target.closest("input[type=range]")) { done(); this.autoplayMuted = false; this.media.muted = false; this.media.volume = clamp(this.media.volume + 0.05, 0, 1); }
      else if (key === "ArrowDown" && !event.target.closest("input[type=range]")) { done(); this.media.volume = clamp(this.media.volume - 0.05, 0, 1); }
      else if (lower === "m") { done(); this.toggleMute(); }
      else if (lower === "c") { done(); this.toggleCaptions(); }
      else if (lower === "f") { done(); this.toggleFullscreen(); }
      else if (lower === "t") { done(); this.options.onTheater?.(); }
      else if (key === "Home") { done(); this.seekTo(0); }
      else if (key === "End") { done(); this.seekTo(this.duration()); }
      else if (/^[0-9]$/.test(key)) { done(); this.seekTo(this.duration() * Number(key) / 10); }
      else if (key === "N" && event.shiftKey) { done(); this.options.onNext?.(); }
      else if (key === "P" && event.shiftKey) { done(); this.options.onPrevious?.(); }
      else if (key === ">" ) { done(); this.setRate(PRESETS.find(item => item > this.media.playbackRate + 0.001) || MAX_RATE); }
      else if (key === "<") { done(); this.setRate([...PRESETS].reverse().find(item => item < this.media.playbackRate - 0.001) || MIN_RATE); }
    }

    // ------------------------------------------------------------------ settings menu
    toggleMenu() { this.menu.hidden ? this.renderMenu("main", true) : this.closeMenu(); }
    closeMenu(focus = false) {
      if (this.menu.hidden) return;
      if (this.menuPage === "caption-style") window.SVPCaptionStyle?.unmountPlayer(this);
      this.menu.hidden = true; this.menuPage = null;
      this.buttons.settings.setAttribute("aria-expanded", "false");
      if (focus) this.buttons.settings.focus();
      this.hideSoon();
    }
    backMenu() {
      const page = this.menuPage;
      if (page === "main") { this.closeMenu(true); return; }
      const owner = this.extensions.find(extension => extension.pages?.includes(page));
      const parent = page === "caption-style" ? "captions" : page === "custom-speed" ? "speed" :
        owner ? owner.parentPage?.(page) || "more" : "main";
      this.renderMenu(parent, true, page);
    }
    menuKey(event) {
      if (event.defaultPrevented) return;
      const items = [...this.menu.querySelectorAll(".svp-menu-item:not([disabled]), .svp-menu-back")];
      const index = items.indexOf(document.activeElement);
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); this.backMenu(); }
      else if (event.key === "ArrowDown" && index >= 0) { event.preventDefault(); items[(index + 1) % items.length].focus(); }
      else if (event.key === "ArrowUp" && index >= 0) { event.preventDefault(); items[(index - 1 + items.length) % items.length].focus(); }
    }
    item(label, value, onClick, { icon, checked, submenu = false, disabled = false, role = "menuitem" } = {}) {
      const node = h("button", { type: "button", class: "svp-menu-item", role, disabled, "aria-checked": checked === undefined ? null : String(checked) }, [
        typeof icon === "string" ? ui.icon(icon) : icon,
        h("span", { class: "svp-menu-label" }, [typeof label === "string" ? h("span", { i18n: label }) : label]),
        value !== undefined && value !== null ? h("span", { class: "svp-menu-value", text: value }) : null,
        submenu ? ui.icon("chevron-right") : checked ? ui.icon("check") : null,
      ]);
      if (submenu) node.querySelector("icon[name=chevron-right]")?.classList.add("mx-icon-flip");
      node.addEventListener("click", onClick);
      return node;
    }
    menuLink(page, label, value, icon, disabled) {
      const row = this.item(label, value, () => this.renderMenu(page), { icon, submenu: !disabled, disabled });
      row.dataset.menuPage = page;
      return row;
    }
    renderMenu(page, focus = true, returnTo) {
      const previousPage = this.menuPage;
      if (previousPage === "caption-style" && page !== previousPage) window.SVPCaptionStyle?.unmountPlayer(this);
      this.menu.hidden = false;
      this.buttons.settings.setAttribute("aria-expanded", "true");
      this.showControls(true);
      const nodes = [];
      const back = titleKey => {
        const node = h("button", { type: "button", class: "svp-menu-back" }, [ui.icon("chevron-left"), h("span", { i18n: titleKey })]);
        node.querySelector("icon").classList.add("mx-icon-flip");
        node.addEventListener("click", () => this.backMenu());
        return node;
      };
      const quality = () => {
        if (!this.stream) return this.source?.kind === "progressive" ? ui.t("playerQualityOriginal") : "";
        const current = this.stream.current?.label || "";
        return this.quality === "auto" ? (current ? ui.t("playerQualityAutoCurrent", { quality: current }) : ui.t("playerQualityAuto")) : current;
      };
      const trackName = track => track ? (languageName(track.language) + (track.translated ? " (" + ui.t("playerAutoTranslated") + ")" : track.autoLabel ? " (" + ui.t("playerAutoGenerated") + ")" : "")) : ui.t("playerCaptionsOff");
      const captionStyle = !this.options.editorPreview && window.SVPCaptionStyle;
      const displaced = [
        [this.buttons.mute, () => this.toggleMute()], [this.buttons.previous, () => this.options.onPrevious?.()],
        [this.buttons.next, () => this.options.onNext?.()], [this.buttons.back, () => this.seekBy(-10)],
        [this.buttons.forward, () => this.seekBy(10)], [this.buttons.theater, () => this.options.onTheater?.()],
        [this.buttons.pip, () => this.togglePip()],
      ].filter(([button]) => !button.hidden && !button.getClientRects().length);
      const volumeHidden = !this.volume.getClientRects().length;
      if (page === "controls" && !displaced.length && !volumeHidden) { page = "main"; focus = true; }
      this.menuPage = page;
      this.menu.dataset.page = page;
      if (page === "main") {
        nodes.push(this.menuLink("speed", "playerSpeed", this.media.playbackRate === 1 ? ui.t("playerSpeedNormal") : rateLabel(this.media.playbackRate), "gauge"));
        if (!this.options.editorPreview && (this.stream || this.source?.kind === "progressive")) nodes.push(this.menuLink("quality", "playerQuality", quality(), "sliders-horizontal", !this.stream));
        if (this.tracks.length || captionStyle) nodes.push(this.menuLink("captions", "playerCaptions", this.tracks.length ? trackName(this.captionsOn ? this.track : null) : null, "captions"));
        if (!this.options.editorPreview && (this.video?.audioTracks || []).length > 1) nodes.push(this.menuLink("audio", "playerAudioTrack", audioName(this.video.audioTracks[this.audioTrack], this.audioTrack), "audio-lines"));
        if (displaced.length || volumeHidden) nodes.push(this.menuLink("controls", "playerControls", null, "gamepad-2"));
        if (!this.options.editorPreview) nodes.push(this.menuLink("more", "playerMoreOptions", null, "ellipsis"));
      } else if (page === "controls") {
        nodes.push(back("playerControls"));
        if (volumeHidden) nodes.push(h("div", { class: "mx-slider svp-menu-volume" }, [
          h("span", { i18n: "playerVolume" }), this.menuVolume,
        ]));
        for (const [button, handler] of displaced) {
          const option = this.item(button.dataset.mxI18nLabel, null, () => { this.closeMenu(true); handler(); }, { icon: button.firstElementChild?.cloneNode(true) });
          if (button === this.buttons.pip) option.addEventListener("contextmenu", event => this.nativePipMenu(event));
          nodes.push(option);
        }
      } else if (page === "more") {
        nodes.push(back("playerMoreOptions"));
        nodes.push(this.item("playerAutoplay", null, () => { this.autoplayNext = !this.autoplayNext; store.set("svp-autoplay-next", this.autoplayNext); this.renderMenu(page, false); }, { icon: "circle-play", role: "menuitemcheckbox", checked: this.autoplayNext }));
      } else if (page === "speed" || page === "custom-speed") {
        const custom = page === "custom-speed";
        nodes.push(back(custom ? "playerSpeedCustom" : "playerSpeed"));
        if (custom) nodes.push(this.speedPanel());
        const rates = PRESETS.filter(rate => (rate < 0.5 || rate > 2) === custom);
        for (const rate of rates) {
          const checked = Math.abs(this.media.playbackRate - rate) < 0.001;
          const preset = this.item(h("span", { text: rate === 1 ? ui.t("playerSpeedNormal") : rateLabel(rate) }), null, () => this.setRate(rate), { role: "menuitemradio", checked });
          if (custom) {
            preset.dataset.rate = rate;
            if (!checked) preset.append(ui.icon("check"));
          }
          nodes.push(preset);
        }
        if (!custom) nodes.push(this.menuLink("custom-speed", "playerSpeedCustom", null, "sliders-horizontal"));
      } else if (page === "quality") {
        nodes.push(back("playerQuality"));
        nodes.push(this.item("playerQualityAuto", this.quality === "auto" ? this.stream?.current?.label : null, () => this.setQuality("auto"), { role: "menuitemradio", checked: this.quality === "auto" }));
        for (const rendition of [...(this.stream?.renditions || [])].reverse()) {
          nodes.push(this.item(h("span", { text: rendition.label + (rendition.height >= 2160 ? " 4K" : rendition.height >= 1440 ? " QHD" : rendition.height >= 720 ? " HD" : "") }), null, () => this.setQuality(rendition.height), { role: "menuitemradio", checked: this.quality === rendition.height }));
        }
      } else if (page === "captions") {
        nodes.push(back("playerCaptions"));
        if (captionStyle) nodes.push(this.menuLink("caption-style", "playerCaptionStyle", null, "type"));
        if (this.tracks.length) nodes.push(this.item("playerCaptionsOff", null, () => this.selectTrack(null), { role: "menuitemradio", checked: !this.captionsOn }));
        for (const track of this.tracks) nodes.push(this.item(h("span", { text: trackName(track) }), null, () => this.selectTrack(track), { role: "menuitemradio", checked: this.captionsOn && this.track === track }));
        if (this.tracks.length) nodes.push(...this.extend("captionsMenu").flat().filter(Boolean));
      } else if (page === "caption-style") {
        nodes.push(back("playerCaptionStyle"), captionStyle?.mountPlayer(this));
      } else if (this.extensions?.some(extension => extension.pages?.includes(page))) {
        const extension = this.extensions.find(item => item.pages?.includes(page));
        nodes.push(back(extension.pageTitle(page)), ...extension.page(page));
      } else if (page === "audio") {
        nodes.push(back("playerAudioTrack"));
        (this.video.audioTracks || []).forEach((track, index) => nodes.push(this.item(h("span", { text: audioName(track, index) }), null, () => this.setAudioTrack(index), { role: "menuitemradio", checked: this.audioTrack === index, disabled: index > 0 && !track.src })));
      }
      if (page === "more" || (page === "main" && this.options.editorPreview)) {
        nodes.push(this.item("playerLoop", null, () => { this.media.loop = !this.media.loop; this.renderMenu(page, false); }, { icon: "repeat", role: "menuitemcheckbox", checked: this.media.loop }));
        if (page === "more") nodes.push(...this.extend("menu").flat().filter(Boolean));
      }
      const active = focus ? null : this.menu.contains(document.activeElement) ? [...this.menu.querySelectorAll("button, input")].indexOf(document.activeElement) : -1;
      this.menu.replaceChildren(...nodes.filter(Boolean));
      ui.translate(this.menu); ui.enhance(this.menu);
      if (page !== previousPage) this.menu.scrollTop = 0;
      const focusables = [...this.menu.querySelectorAll("button, input")];
      if (focus) {
        const returned = returnTo && focusables.find(node => node.dataset.menuPage === returnTo);
        const selected = page === "custom-speed" ? this.menu.querySelector(".svp-speed-slider") : this.menu.querySelector('[role="menuitemradio"][aria-checked="true"]');
        const first = page === "caption-style" ? focusables[0] : focusables.find(node => !node.disabled && !node.matches(".svp-menu-back"));
        (returned || selected || first || focusables[0])?.focus();
      } else if (active >= 0) focusables[active]?.focus({ preventScroll: true });
    }
    speedPanel() {
      const rate = this.media.playbackRate;
      const panel = h("div", { class: "svp-speed-panel" });
      const output = h("output", { class: "svp-speed-value", text: rateLabel(rate) });
      const slider = h("input", { type: "range", min: "0", max: "1000", step: "1", value: String(rateToSlider(rate)), label: "playerSpeed", class: "svp-speed-slider" });
      slider.style.setProperty("--p", rateToSlider(rate) / 10 + "%");
      slider.addEventListener("input", () => { const value = sliderToRate(Number(slider.value)); output.textContent = rateLabel(value); slider.style.setProperty("--p", slider.value / 10 + "%"); });
      slider.addEventListener("change", () => this.setRate(sliderToRate(Number(slider.value))));
      const input = h("input", { type: "number", min: String(MIN_RATE), max: String(MAX_RATE), step: "0.01", value: String(rate), class: "svp-speed-input", label: "playerSpeedCustom", inputmode: "decimal" });
      input.addEventListener("change", () => { const value = Number(input.value); if (Number.isFinite(value) && value >= MIN_RATE && value <= MAX_RATE) this.setRate(value); else input.value = String(this.media.playbackRate); });
      const step = delta => this.setRate(Math.round((this.media.playbackRate + delta) * 100) / 100);
      const minus = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-sm svp-menu-item-inline", label: "decrease" }, [ui.icon("minus")]);
      minus.addEventListener("click", () => step(this.media.playbackRate <= 1 ? -0.05 : -0.25));
      const plus = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-sm svp-menu-item-inline", label: "increase" }, [ui.icon("plus")]);
      plus.addEventListener("click", () => step(this.media.playbackRate < 1 ? 0.05 : 0.25));
      const reset = h("button", { type: "button", class: "mx-btn mx-btn-sm", i18n: "playerSpeedReset" });
      reset.addEventListener("click", () => this.setRate(1));
      const pitch = h("label", { class: "svp-speed-pitch" }, [
        h("span", { class: "mx-switch" }, [h("input", { type: "checkbox", role: "switch", checked: this.preservePitch }), h("span", { class: "mx-switch-track" }, [h("span", { class: "mx-switch-thumb" })])]),
        h("span", { i18n: "playerPreservePitch" }),
      ]);
      pitch.querySelector("input").addEventListener("change", event => {
        this.preservePitch = event.target.checked;
        if (!this.options.editorPreview) store.set("svp-preserve-pitch", this.preservePitch);
        this.setRate(this.media.playbackRate, { quiet: true });
      });
      panel.append(h("div", { class: "svp-speed-head" }, [minus, output, plus]), slider, h("div", { class: "svp-speed-row" }, [input, reset]), pitch);
      return panel;
    }
  }
  function languageName(code) {
    try { return new Intl.DisplayNames([ui.locale, "en"], { type: "language" }).of(code) || code; } catch { return code; }
  }
  function audioName(track, index) {
    if (!track) return "";
    const name = track.title || (track.language && track.language !== "und" ? languageName(track.language) : "");
    return (name || ui.t("playerAudioTrackNumber", { n: index + 1 })) + (index === 0 ? " · " + ui.t("playerAudioDefault") : "");
  }

  Player.plugins = [];
  window.SVPPlayer = Player;
  window.SVPPlayerTools = Object.freeze({ h, store, clamp, typing, onlineRenditions, preloadVideo, clock, rateLabel, PRESETS, MIN_RATE, MAX_RATE, sliderToRate, rateToSlider, languageName });
})();
