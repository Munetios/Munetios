/*!
 * New SuperVidPlayer streaming: plays fragmented MP4 files through Media Source Extensions.
 *
 *   onlineRenditions(video)      the qualities of a video from the server
 *   new SegmentStream(media, renditions, { onError, onQuality }).start("auto" or a height, seconds)
 *   new LiveStream(media, { manifest }, { onError, onState }).start()
 *   createScrubber(() => media)  seeks along while someone drags, one frame at a time
 *
 * The same engine as the current SuperVidPlayer (svp-player.js), with a longer buffer at fast speeds.
 */

export class SegmentStream {
  constructor(media, renditions, { onError, onQuality }) {
    this.media = media; this.renditions = [...renditions].sort((a, b) => a.height - b.height);
    this.onError = onError; this.onQuality = onQuality;
    this.mode = "auto"; this.current = null; this.bandwidth = 0; this.destroyed = false;
    this.controller = null; this.pumping = false; this.fullUntil = 0; this.next = 0; this.needInit = true;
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
    this.starts = this.startsOf(first);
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
  // Where each segment begins. Qualities can be cut at different times, so each one has its own list
  startsOf(rendition) {
    let at = 0;
    return rendition.info.segments.map(segment => { const start = at; at += segment.duration; return start; });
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
    // Continue from the same moment (or from the playhead after a jump) in the new quality's own segments
    const ended = this.next >= this.starts.length, at = this.bufferedAhead() ? this.starts[this.next] : this.media.currentTime;
    this.starts = this.startsOf(target);
    this.next = ended ? this.starts.length : this.indexAt(at + 0.01);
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
  // At 16×, half a minute of video is over in two seconds
  wanted() { return 30 * Math.min(8, Math.max(1, this.media.playbackRate)); }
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
    if (this.pumping || this.destroyed || performance.now() < this.fullUntil && this.bufferedAhead() > 2 || !this.buffer || this.source.readyState === "closed") return;
    this.pumping = true;
    let signal;
    try {
      while (!this.destroyed && this.next < this.starts.length && this.bufferedAhead(this.media.seeking ? 0 : 0.3) < this.wanted()) {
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
      if (error.name === "QuotaExceededError" && this.bufferedAhead() > 2) this.fullUntil = performance.now() + 2000; // the browser can't keep more yet
      else if (error.name !== "AbortError" && !signal?.aborted && !this.destroyed) this.onError?.(error);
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
// { kind: "live", manifest: "/api/supervidplayer/live/manifest?videoId=…" }
// Reads the live manifest every second or two and appends new fMP4 segments as the stream grows. Playback starts a
// few segments behind the newest one and catches up when it falls too far behind; Live (the badge) jumps to the edge.
export class LiveStream {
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
// Sliding along a video: each seek shows its frame before the next one starts, and the last spot always wins.
// Starting a new seek on every pointer move would keep cancelling the one before it, and no frame would show.
export function createScrubber(mediaOf) {
  let target = null, timer = 0;
  const apply = () => {
    clearTimeout(timer); timer = 0;
    const media = mediaOf();
    if (target !== null && media && Math.abs(media.currentTime - target) > 0.01) media.currentTime = target;
  };
  return {
    get time() { return target; },
    move(time) {
      const media = mediaOf();
      target = time;
      if (!media.seeking) apply();
      else if (!timer) { timer = setTimeout(apply, 3000); media.addEventListener("seeked", apply, { once: true }); }
    },
    end() { apply(); target = null; },
    cancel() { clearTimeout(timer); timer = 0; target = null; },
  };
}
/** The small pictures of a video, or null: { count, interval, columns, rows, width, height, sheets }. */
export async function storyboard(video, signal) {
  if (typeof video.storyboard !== "string") return null;
  try {
    const address = new URL(video.storyboard, location.origin);
    if (address.origin !== location.origin) return null;
    const response = await fetch(address, { signal });
    if (!response.ok) return null;
    const board = await response.json();
    if (!(board.count > 0 && board.interval > 0 && board.columns > 0 && board.rows > 0) || !Array.isArray(board.sheets)) return null;
    return { ...board, sheets: board.sheets.map((sheet) => new URL(sheet, address).href) };
  } catch { return null; }
}
export function onlineRenditions(video) {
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
