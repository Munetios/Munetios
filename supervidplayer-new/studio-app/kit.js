/*!
 * New SuperVidPlayer Studio kit (kit.js): parts shared by the upload steps, the caption editor, the end screen
 * builder and the video editor.
 *   S.clock(seconds, digits)                 m:ss.s, always counted from whole milliseconds
 *   S.iconButton / S.slider / S.number / S.segment    controls on Expressive UI (no native look anywhere)
 *   S.history(read, write)                   undo and redo of a plain JSON state
 *   S.media.open(source) / frames / still / peaks     reads a video on this device: a chosen file (Blob) or a URL
 *   S.timeline(options)                      rows of blocks on a time scale: drag, resize, snap, zoom, scrub, keyboard.
 *                                            Only the visible part is drawn, so a long video with thousands of lines stays quick
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt } = S;
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

  function clock(seconds, digits = 1) {
    const unit = 10 ** digits, total = Math.round(Math.max(0, Number(seconds) || 0) * unit);
    const whole = Math.floor(total / unit), fraction = total % unit;
    const hours = Math.floor(whole / 3600), minutes = Math.floor(whole / 60) % 60, rest = String(whole % 60).padStart(2, "0");
    return (hours ? hours + ":" + String(minutes).padStart(2, "0") : minutes) + ":" + rest + (digits ? "." + String(fraction).padStart(digits, "0") : "");
  }

  // ------------------------------------------------------------------ controls
  function iconButton(name, key, onClick, { pressed, className = "" } = {}) {
    return h("button", { type: "button", class: "mx-icon-btn" + (className ? " " + className : ""), i18nLabel: key, title: t(key), "aria-pressed": pressed === undefined ? null : String(pressed), onClick }, [icon(name)]);
  }
  // format(value) writes the number next to the label; onInput while dragging, onChange when let go
  function slider(key, { min = 0, max = 100, step = 1, value = 0, format = fmt.number, onInput, onChange } = {}) {
    const output = h("span", { class: "st-slider-value" });
    const input = h("input", { type: "range", min, max, step, value });
    const paint = () => { output.textContent = format(Number(input.value)); input.setAttribute("aria-valuetext", output.textContent); input.style.setProperty("--p", (Number(input.value) - min) / ((max - min) || 1) * 100 + "%"); };
    input.addEventListener("input", () => { paint(); onInput?.(Number(input.value)); });
    input.addEventListener("change", () => onChange?.(Number(input.value)));
    paint();
    const node = h("label", { class: "mx-slider" }, [h("span", { class: "mx-slider-head" }, [h("span", { i18n: key }), output]), input]);
    node.input = input;
    node.set = (next) => { input.value = next; paint(); };
    return node;
  }
  // A number (or a time, with kind "time") with minus and plus
  function number(key, { value = 0, min = -Infinity, max = Infinity, step = 1, kind = "number", digits = 1, onChange } = {}) {
    const inputId = S.id("nm");
    const write = (n) => (kind === "time" ? clock(n, digits) : String(Math.round(n * 100) / 100));
    const read = (text) => (kind === "time" ? S.parseClock(text) : Number(String(text).replace(",", ".")));
    let current = value;
    const input = h("input", { id: inputId, class: "st-input", type: "text", inputmode: kind === "time" ? "text" : "decimal", autocomplete: "off", dir: "ltr", "aria-describedby": inputId + "-error" });
    input.value = write(current);
    const commit = (next) => {
      const ok = Number.isFinite(next);
      wrap.setError(ok ? "" : t(kind === "time" ? "stErrTime" : "stErrNumber"));
      if (!ok) return;
      current = clamp(next, min, max);
      input.value = write(current);
      onChange?.(current);
    };
    input.addEventListener("change", () => commit(read(input.value)));
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); commit(read(input.value)); }
      const by = { ArrowUp: 1, ArrowDown: -1 }[event.key];
      if (by) { event.preventDefault(); commit(current + by * step * (event.shiftKey ? 10 : 1)); }
    });
    const button = (name, by, label) => h("button", { type: "button", class: "mx-icon-btn", "aria-label": t(label, { name: t(key) }), onClick: () => commit(Math.round((current + by * step) * 1000) / 1000) }, [icon(name)]);
    const wrap = S.field(key, h("div", { class: "st-number" }, [button("minus", -1, "stLess"), input, button("plus", 1, "stMore")]), { forId: inputId });
    wrap.input = input;
    wrap.set = (next) => { current = next; if (document.activeElement !== input) input.value = write(next); };
    return wrap;
  }
  // One of a few. items: [{ value, key, icon }]; iconOnly hides the words (they stay for screen readers)
  function segment(key, { value, items, iconOnly = false, onChange } = {}) {
    const labelId = S.id("sg");
    const buttons = items.map((item) => h("button", { type: "button", "aria-pressed": String(item.value === value), "data-value": item.value, ...(iconOnly ? { "aria-label": t(item.key), title: t(item.key) } : {}), onClick: () => { set(item.value); onChange?.(item.value); } }, [item.icon ? icon(item.icon) : null, iconOnly ? null : h("span", { i18n: item.key })]));
    const box = h("div", { class: "mx-segmented st-segment", role: "group", "aria-labelledby": labelId }, buttons);
    const set = (next) => buttons.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.value === String(next))));
    const wrap = S.field(key, box, { labelId });
    wrap.set = set;
    return wrap;
  }
  function history(read, write) {
    let past = [], next = [], now = JSON.stringify(read());
    const go = (from, to) => { if (!from.length) return false; to.push(now); now = from.pop(); write(JSON.parse(now)); return true; };
    return {
      // After a change that's done (not on every step of a drag)
      commit() { const state = JSON.stringify(read()); if (state === now) return false; past.push(now); now = state; next = []; return true; },
      undo: () => go(past, next), redo: () => go(next, past),
      get canUndo() { return past.length > 0; }, get canRedo() { return next.length > 0; },
      reset() { past = []; next = []; now = JSON.stringify(read()); },
    };
  }

  // ------------------------------------------------------------------ reading a video on this device
  let library = null;
  const mediabunny = () => (library ||= import("/supervidplayer/vendor/mediabunny.min.mjs").catch((error) => { library = null; throw error; }));
  async function open(source) {
    const MB = await mediabunny();
    const input = new MB.Input({ source: source instanceof Blob ? new MB.BlobSource(source) : new MB.UrlSource(new URL(source, location.href)), formats: MB.ALL_FORMATS });
    const video = await input.getPrimaryVideoTrack(), audio = await input.getPrimaryAudioTrack();
    return { MB, input, video, audio, duration: await input.computeDuration(), width: video?.displayWidth || 0, height: video?.displayHeight || 0, close: () => input.dispose?.() };
  }
  const toBlob = (canvas, quality) => (canvas.convertToBlob ? canvas.convertToBlob({ type: "image/jpeg", quality }) : new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality)));
  // Pictures through a <video>, for files WebCodecs can't read here
  async function framesWithElement(source, times, { width, signal }) {
    const url = source instanceof Blob ? URL.createObjectURL(source) : source, media = document.createElement("video");
    media.muted = true; media.preload = "auto"; media.src = url;
    const once = (name) => new Promise((resolve, reject) => { media.addEventListener(name, resolve, { once: true }); media.addEventListener("error", () => reject(new Error("unreadable")), { once: true }); });
    try {
      await once("loadeddata");
      const out = [];
      for (const time of times) {
        if (signal?.aborted) break;
        const seeked = once("seeked");
        media.currentTime = Math.min(time, Math.max(0, media.duration - 0.05));
        await seeked;
        const canvas = document.createElement("canvas");
        canvas.width = Math.min(width, media.videoWidth); canvas.height = Math.round(canvas.width * media.videoHeight / media.videoWidth);
        canvas.getContext("2d").drawImage(media, 0, 0, canvas.width, canvas.height);
        out.push(canvas);
      }
      return out;
    } finally { media.removeAttribute("src"); media.load(); if (source instanceof Blob) URL.revokeObjectURL(url); }
  }
  // Canvases at the given times, in order (null where there's no picture)
  async function frames(source, times, { width = 640, signal, onFrame } = {}) {
    let file = null;
    try {
      file = await open(source);
      if (!file.video || !(await file.video.canDecode())) throw new Error("unreadable");
      const sink = new file.MB.CanvasSink(file.video, { width: Math.max(2, Math.round(Math.min(width, file.width) / 2) * 2), fit: "contain" });
      const out = [];
      for await (const wrapped of sink.canvasesAtTimestamps(times)) {
        if (signal?.aborted) break;
        out.push(wrapped?.canvas || null);
        onFrame?.(wrapped?.canvas || null, out.length - 1);
      }
      return out;
    } catch (error) {
      if (signal?.aborted) return [];
      const out = await framesWithElement(source, times, { width, signal });
      out.forEach((canvas, index) => onFrame?.(canvas, index));
      return out;
    } finally { file?.close(); }
  }
  async function still(source, time, { width = 1280, quality = 0.88 } = {}) {
    const [canvas] = await frames(source, [time], { width });
    if (!canvas) throw new Error("no_picture");
    return toBlob(canvas, quality);
  }
  // Loudness, `rate` values a second from 0 to 1
  async function peaks(source, { rate = 20, signal, onProgress } = {}) {
    const file = await open(source);
    try {
      if (!file.audio || !(await file.audio.canDecode())) return { rate, values: new Float32Array(0) };
      const values = new Float32Array(Math.ceil(file.duration * rate) + 1);
      let told = 0;
      for await (const sample of new file.MB.AudioSampleSink(file.audio).samples()) {
        if (signal?.aborted) { sample.close(); break; }
        const plane = new Float32Array(sample.numberOfFrames);
        sample.copyTo(plane, { planeIndex: 0, format: "f32-planar" });
        for (let i = 0; i < plane.length; i += 4) {
          const at = Math.floor((sample.timestamp + i / sample.sampleRate) * rate), value = Math.abs(plane[i]);
          if (at >= 0 && at < values.length && value > values[at]) values[at] = value;
        }
        const done = sample.timestamp;
        sample.close();
        if (Date.now() - told > 400) { told = Date.now(); onProgress?.(values, done / file.duration); }
      }
      return { rate, values };
    } finally { file.close(); }
  }
  const originalUrl = (video) => video.previewSrc || "/api/supervidplayer/media/" + encodeURIComponent(video.id) + "/download.mp4";
  // The waveform the server keeps for a ready video, or one made here from the file
  async function waveform({ video, file, signal, onProgress }) {
    if (!file && video?.status === "ready") {
      try {
        const data = await S.api("videos", { query: { id: video.id, waveform: 1 }, signal });
        const wave = data?.waveform || data;
        if (wave?.peaks?.length) return { rate: 1 / (wave.secondsPerPeak || 0.1), values: Float32Array.from(wave.peaks, (value) => value / 100) };
      } catch (error) { if (S.aborted(error)) throw error; }
    }
    return peaks(file || originalUrl(video), { signal, onProgress });
  }
  function drawWave(context, wave, { from, scale, width, height, top = 0, offset = 0, speed = 1, gain = 1, color }) {
    if (!wave?.values.length) return;
    context.fillStyle = color || "rgba(195, 120, 255, 0.85)";
    const middle = top + height / 2;
    for (let x = 0; x < width; x += 3) {
      const start = (from + x / scale) * speed + offset, end = start + 3 / scale * speed;
      let most = 0;
      for (let i = Math.max(0, Math.floor(start * wave.rate)); i <= Math.min(wave.values.length - 1, Math.floor(end * wave.rate)); i++) if (wave.values[i] > most) most = wave.values[i];
      const tall = Math.max(1, Math.min(1, most * gain) * (height - 4));
      context.fillRect(x, middle - tall / 2, 2, tall);
    }
  }

  // ------------------------------------------------------------------ timeline
  /**
   * rows()      [{ id, label, icon, height, items: [{ id, start, end, label, tone, locked, fixed }], draw?(context, view), controls?: [nodes] }]
   * duration()  seconds shown
   * onSeek(time) · onSelect(id, row, event) · onChange(item, { start, end, mode: "move"|"start"|"end", dx, dy, target }, phase, row)
   * snapTo()    extra times to stick to (the playhead, the ends and other blocks always are)
   */
  function timeline({ label, rows, duration, onSeek, onSelect, onChange, onContext, snapTo, selected = () => [], tail = 0 }) {
    let scale = 0, fitted = true, now = 0, dragging = null, frame = 0;
    const HEAD = 34, PAD = 14;
    const ruler = h("div", { class: "st-tl-ruler" });
    const inner = h("div", { class: "st-tl-inner" }, [ruler]);
    const head = h("div", { class: "st-tl-play", role: "slider", tabindex: "0", "aria-label": t("stPlayhead"), "aria-valuemin": "0" }, [h("span", { "aria-hidden": "true" })]);
    const guide = h("div", { class: "st-tl-guide", hidden: true });
    // They stay in place, so the playhead keeps its focus while rows change
    inner.append(guide, head);
    const scroller = h("div", { class: "st-tl-scroll" }, [inner]);
    const names = h("div", { class: "st-tl-names" });
    const element = h("div", { class: "st-tl", role: "group", "aria-label": label }, [names, scroller]);
    const length = () => Math.max(0.1, duration());
    const fitScale = () => Math.max(0.02, (scroller.clientWidth - PAD * 2) / (length() + tail));
    const x = (time) => PAD + time * scale, timeAt = (clientX) => clamp((clientX - scroller.getBoundingClientRect().left + scroller.scrollLeft - PAD) / scale, 0, length() + tail);
    const nodes = new Map(), lanes = new Map();
    const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

    function paintRuler(from, to) {
      const step = steps.find((value) => value * scale >= 84) || 7200;
      const marks = [];
      for (let i = Math.max(0, Math.floor(from / step)); i * step <= Math.min(to, length() + tail); i++) marks.push(h("span", { style: "left:" + x(i * step) + "px", text: clock(i * step, step < 1 ? 1 : 0) }));
      ruler.replaceChildren(...marks);
    }
    function blockNode(item, row) {
      const node = h("div", { class: "st-tl-block", role: "button", tabindex: "0", "data-id": item.id }, [h("span", { class: "st-tl-text", dir: "auto" }), h("span", { class: "st-tl-grip is-start", "data-edge": "start", "aria-hidden": "true" }), h("span", { class: "st-tl-grip is-end", "data-edge": "end", "aria-hidden": "true" })]);
      node.addEventListener("pointerdown", (event) => begin(event, node));
      node.addEventListener("keydown", (event) => keys(event, node));
      node.addEventListener("contextmenu", (event) => { if (!onContext) return; event.preventDefault(); onSelect?.(node._item.id, node._row, event); onContext(node._item, node._row, event); });
      return node;
    }
    function place(node, item, row) {
      node._item = item; node._row = row;
      const width = Math.max(6, (item.end - item.start) * scale);
      node.style.left = x(item.start) + "px";
      node.style.width = width + "px";
      const on = selected().includes(item.id);
      node.className = "st-tl-block" + (on ? " is-selected" : "") + (item.tone ? " is-" + item.tone : "") + (item.locked ? " is-locked" : "") + (width < 44 ? " is-tiny" : "");
      node.setAttribute("aria-pressed", String(on));
      node.firstChild.textContent = item.label || "";
      node.setAttribute("aria-label", (item.name || item.label || row.label || "") + ", " + clock(item.start) + "–" + clock(item.end));
    }
    // Draws what can be seen (and a little around it)
    function draw() {
      frame = 0;
      if (!element.isConnected) return;
      if (fitted || !scale) scale = fitScale();
      const view = scroller.clientWidth, from = Math.max(0, (scroller.scrollLeft - PAD) / scale), to = from + view / scale, list = rows();
      inner.style.width = Math.max(view, x(length() + tail) + PAD) + "px";
      paintRuler(from - view / scale * 0.2, to + view / scale * 0.2);
      const seen = new Set(), keep = new Set([ruler, head, guide]);
      let top = HEAD;
      const labels = [h("div", { class: "st-tl-corner", style: "height:" + HEAD + "px" })];
      for (const row of list) {
        const height = row.height || 46;
        let lane = lanes.get(row.id);
        if (!lane) {
          lane = h("div", { class: "st-tl-lane", "data-row": row.id }, [h("canvas", { "aria-hidden": "true" })]);
          lanes.set(row.id, lane);
        }
        lane._row = row;
        lane.style.height = height + "px";
        if (lane.parentNode !== inner) inner.insertBefore(lane, guide);
        keep.add(lane);
        const canvas = lane.firstChild;
        canvas.hidden = !row.draw;
        if (row.draw) {
          const ratio = Math.min(2, devicePixelRatio || 1);
          if (canvas.width !== Math.round(view * ratio) || canvas.height !== Math.round(height * ratio)) { canvas.width = Math.round(view * ratio); canvas.height = Math.round(height * ratio); }
          canvas.style.cssText = "left:" + scroller.scrollLeft + "px;width:" + view + "px;height:" + height + "px";
          const context = canvas.getContext("2d");
          context.setTransform(ratio, 0, 0, ratio, 0, 0);
          context.clearRect(0, 0, view, height);
          row.draw(context, { width: view, height, scale, from: (scroller.scrollLeft - PAD) / scale, x: (time) => x(time) - scroller.scrollLeft });
        }
        for (const item of row.items) {
          const id = row.id + "|" + item.id;
          if ((item.end < from - 60 / scale || item.start > to + 60 / scale) && dragging?.node !== nodes.get(id) && document.activeElement !== nodes.get(id)) continue;
          let node = nodes.get(id);
          if (!node) { node = blockNode(item, row); nodes.set(id, node); }
          if (node.parentNode !== lane) lane.append(node);
          if (dragging?.node !== node || !dragging.moved) place(node, item, row);
          seen.add(id);
        }
        labels.push(h("div", { class: "st-tl-name", style: "height:" + height + "px" }, [row.icon ? icon(row.icon) : null, h("span", { text: row.label || "" }), ...(row.controls || [])]));
        top += height;
      }
      for (const [id, node] of nodes) if (!seen.has(id)) { node.remove(); nodes.delete(id); }
      for (const [id, lane] of lanes) if (!keep.has(lane)) { lane.remove(); lanes.delete(id); }
      // The rows in their order
      let before = ruler;
      for (const row of list) { const lane = lanes.get(row.id); if (before.nextSibling !== lane) before.after(lane); before = lane; }
      const names_ = labels.map((node) => node.textContent + node.style.height).join("|") + list.map((row) => row.state || "").join("|");
      if (names._key !== names_) { names._key = names_; names.replaceChildren(...labels); }
      paintHead();
    }
    const paint = () => { if (!frame) frame = requestAnimationFrame(draw); };
    function paintHead() {
      head.style.left = x(now) + "px";
      head.setAttribute("aria-valuemax", String(Math.round(length())));
      head.setAttribute("aria-valuenow", String(Math.round(now)));
      head.setAttribute("aria-valuetext", clock(now));
    }
    function setTime(time, { follow = false } = {}) {
      now = time;
      paintHead();
      if (!follow || dragging) return;
      const at = x(time), left = scroller.scrollLeft, view = scroller.clientWidth;
      if (at < left + 10 || at > left + view - 30) scroller.scrollLeft = at - view * 0.2;
    }
    // Sticks to the playhead, the ends, other blocks and whatever snapTo() adds, within 9 px
    function near(value, own) {
      let best = null, gap = 9 / scale;
      for (const time of [0, length(), now, ...(snapTo?.() || []), ...rows().flatMap((row) => row.items.flatMap((item) => (item.id === own ? [] : [item.start, item.end])))]) { const off = Math.abs(time - value); if (off < gap) { gap = off; best = time; } }
      return best;
    }
    function begin(event, node) {
      if (event.button !== 0) return;
      event.preventDefault();
      const item = node._item, row = node._row, mode = event.target.dataset.edge || "move";
      node.focus({ preventScroll: true });
      onSelect?.(item.id, row, event);
      if (item.locked) return;
      const origin = { x: event.clientX, y: event.clientY, start: item.start, end: item.end, scroll: scroller.scrollLeft };
      dragging = { node, moved: false };
      node.setPointerCapture(event.pointerId);
      const change = (moveEvent, phase) => {
        const by = (moveEvent.clientX - origin.x + scroller.scrollLeft - origin.scroll) / scale;
        let { start, end } = origin, stuck = null;
        if (mode === "move") {
          start += by; end += by;
          const a = moveEvent.altKey ? null : near(start, item.id), b = moveEvent.altKey || a !== null ? null : near(end, item.id);
          if (a !== null) { end += a - start; start = a; stuck = a; } else if (b !== null) { start += b - end; end = b; stuck = b; }
          if (start < 0) { end -= start; start = 0; }
        } else {
          let value = mode === "start" ? start + by : end + by;
          const a = moveEvent.altKey ? null : near(value, item.id);
          if (a !== null) { value = a; stuck = a; }
          if (mode === "start") start = clamp(value, 0, end - 0.05); else end = Math.max(start + 0.05, value);
        }
        guide.hidden = stuck === null || phase === "end";
        if (stuck !== null) guide.style.left = x(stuck) + "px";
        const under = document.elementsFromPoint(moveEvent.clientX, moveEvent.clientY).find((found) => found.classList?.contains("st-tl-lane"));
        const result = onChange?.(item, { start, end, mode, at: timeAt(moveEvent.clientX), row: under?._row || row }, phase, row) || { start, end };
        if (phase === "move") { node.style.left = x(result.start) + "px"; node.style.width = Math.max(6, (result.end - result.start) * scale) + "px"; }
      };
      const move = (moveEvent) => {
        if (!dragging.moved && Math.hypot(moveEvent.clientX - origin.x, moveEvent.clientY - origin.y) < 4) return;
        dragging.moved = true;
        node.classList.add("is-dragging");
        const box = scroller.getBoundingClientRect();
        if (moveEvent.clientX > box.right - 24) scroller.scrollLeft += 12; else if (moveEvent.clientX < box.left + 24) scroller.scrollLeft -= 12;
        change(moveEvent, "move");
      };
      const up = (upEvent) => {
        node.removeEventListener("pointermove", move); node.removeEventListener("pointerup", up); node.removeEventListener("pointercancel", up);
        const moved = dragging.moved;
        node.classList.remove("is-dragging");
        if (moved) change(upEvent, "end");
        dragging = null;
        guide.hidden = true;
        paint();
      };
      node.addEventListener("pointermove", move); node.addEventListener("pointerup", up); node.addEventListener("pointercancel", up);
    }
    // Arrow keys move a block, Alt + arrows its start, Shift + arrows its end; Enter selects it
    function keys(event, node) {
      const item = node._item, row = node._row;
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); onSelect?.(item.id, row, event); return; }
      const by = { ArrowLeft: -0.1, ArrowRight: 0.1 }[event.key];
      if (!by || item.locked || event.ctrlKey || event.metaKey) return;
      event.preventDefault(); event.stopPropagation();
      const mode = event.altKey ? "start" : event.shiftKey ? "end" : "move";
      let { start, end } = item;
      if (mode !== "end") start = Math.max(0, start + by);
      if (mode !== "start") end = Math.max(start + 0.05, end + by);
      if (mode === "start") start = Math.min(start, end - 0.05);
      onChange?.(item, { start, end, mode, at: start, row, keyboard: Math.sign(by) }, "end", row);
      paint();
    }
    function zoom(factor, clientX) {
      const box = scroller.getBoundingClientRect(), at = clientX ?? clamp(box.left + x(now) - scroller.scrollLeft, box.left, box.right), time = timeAt(at);
      scale = clamp(scale * factor, fitScale(), 400);
      fitted = scale <= fitScale() * 1.001;
      inner.style.width = x(length() + tail) + PAD + "px";
      scroller.scrollLeft = x(time) - (at - box.left);
      draw();
    }
    function show(from, to) {
      if (!scroller.clientWidth) { requestAnimationFrame(() => element.isConnected && show(from, to)); return; }
      scale = clamp((scroller.clientWidth - PAD * 2) / Math.max(0.5, to - from), fitScale(), 400);
      fitted = scale <= fitScale() * 1.001;
      inner.style.width = x(length() + tail) + PAD + "px";
      scroller.scrollLeft = x(from) - PAD;
      draw();
    }
    // Scrubbing: anywhere that isn't a block
    inner.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || event.target.closest(".st-tl-block")) return;
      event.preventDefault();
      const seek = (moveEvent) => { const time = Math.min(length(), timeAt(moveEvent.clientX)); setTime(time); onSeek?.(time, "scrub"); };
      if (!event.target.closest(".st-tl-play") && !event.target.closest(".st-tl-ruler")) onSelect?.(null, null, event);
      head.focus({ preventScroll: true });
      seek(event);
      inner.setPointerCapture(event.pointerId);
      const up = () => { inner.removeEventListener("pointermove", seek); inner.removeEventListener("pointerup", up); inner.removeEventListener("pointercancel", up); onSeek?.(now, "end"); };
      inner.addEventListener("pointermove", seek); inner.addEventListener("pointerup", up); inner.addEventListener("pointercancel", up);
    });
    head.addEventListener("keydown", (event) => {
      const by = { ArrowLeft: -1, ArrowRight: 1, PageUp: 10, PageDown: -10 }[event.key];
      const to = event.key === "Home" ? 0 : event.key === "End" ? length() : by ? clamp(now + by * (event.shiftKey ? 0.1 : 1), 0, length()) : null;
      if (to === null) return;
      event.preventDefault(); event.stopPropagation();
      setTime(to, { follow: true }); onSeek?.(to, "end");
    });
    scroller.addEventListener("scroll", paint, { passive: true });
    scroller.addEventListener("wheel", (event) => { if (!event.ctrlKey && !event.metaKey) return; event.preventDefault(); zoom(Math.exp(-event.deltaY / 300), event.clientX); }, { passive: false });
    const resize = new ResizeObserver(paint);
    resize.observe(scroller);
    return {
      element, paint, setTime, show,
      zoomIn: () => zoom(1.5), zoomOut: () => zoom(1 / 1.5), fit() { fitted = true; draw(); },
      rowAt: (y) => [...lanes.values()].find((lane) => { const box = lane.getBoundingClientRect(); return y >= box.top && y <= box.bottom; })?._row || null,
      timeAt, get scale() { return scale; },
      focus(id) { [...nodes.values()].find((node) => node._item.id === id)?.focus({ preventScroll: true }); },
      destroy() { resize.disconnect(); cancelAnimationFrame(frame); },
    };
  }
  const zoomButtons = (line) => h("div", { class: "st-row st-tight" }, [iconButton("zoom-out", "stZoomOut", () => line.zoomOut()), iconButton("zoom-in", "stZoomIn", () => line.zoomIn()), iconButton("maximize", "stZoomFit", () => line.fit())]);

  // Saves text or a file from the page
  function saveFile(name, data, type = "text/plain") {
    const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
    const link = h("a", { href: url, download: name, hidden: true });
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  Object.assign(S, { clamp, clock, iconButton, slider, number, segment, history, timeline, zoomButtons, saveFile, media: { library: mediabunny, open, frames, still, peaks, waveform, drawWave, toBlob, originalUrl } });
})();
