/*!
 * New SuperVidPlayer Studio editor stage (editor-stage.js): plays a project (see compose.js) on a canvas.
 * Videos and sounds are hidden media elements that follow one clock; the canvas draws them with the same code that makes
 * the saved file. Also the text and emoji pictures, and the box around a chosen element: drag, resize, rotate, guides.
 *   S.editorStage({ project(), media, selected(), onTime(t), onSelect(id), onEdit(values, done), onState(playing) })
 *   S.editorStore   projects and added files kept in this browser (IndexedDB), so an edit can go on another day
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, clamp } = S;
  const C = window.StudioCompose;

  // ------------------------------------------------------------------ kept in this browser
  let database = null;
  const open = () => (database ||= new Promise((resolve, reject) => {
    const request = indexedDB.open("svp-studio-editor", 1);
    request.onupgradeneeded = () => { request.result.createObjectStore("projects"); request.result.createObjectStore("media", { keyPath: "id" }).createIndex("video", "videoId"); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { database = null; reject(request.error); };
  }));
  const work = async (stores, mode, run) => { const db = await open(); return new Promise((resolve, reject) => { const transaction = db.transaction(stores, mode); let result; const request = run(transaction); if (request) request.onsuccess = () => { result = request.result; }; transaction.oncomplete = () => resolve(result); transaction.onerror = transaction.onabort = () => reject(transaction.error); }); };
  S.editorStore = {
    load: (videoId) => work(["projects"], "readonly", (tx) => tx.objectStore("projects").get(videoId)),
    media: (videoId) => work(["media"], "readonly", (tx) => tx.objectStore("media").index("video").getAll(videoId)),
    save: (videoId, value) => work(["projects"], "readwrite", (tx) => { tx.objectStore("projects").put(value, videoId); }),
    keep: (entry) => work(["media"], "readwrite", (tx) => { tx.objectStore("media").put(entry); }),
    async clear(videoId) {
      const list = await this.media(videoId);
      await work(["projects", "media"], "readwrite", (tx) => { tx.objectStore("projects").delete(videoId); for (const item of list) tx.objectStore("media").delete(item.id); });
    },
  };

  // ------------------------------------------------------------------ text and emoji as pictures
  const FONTS = ["Munetios UI v4 Font", "Inter", "Montserrat", "Poppins", "Oswald", "Bebas Neue", "Playfair Display", "Merriweather", "Lora", "Raleway", "Nunito", "Rubik", "Work Sans", "DM Sans", "Dancing Script", "Roboto Mono"];
  const alpha = (hex, percent) => { const n = parseInt(String(hex).slice(1), 16); return "rgba(" + (n >> 16 & 255) + ", " + (n >> 8 & 255) + ", " + (n & 255) + ", " + percent / 100 + ")"; };
  function textPicture(item, width, height) {
    const boxWidth = Math.max(8, item.w / 100 * width), canvas = document.createElement("canvas"), context = canvas.getContext("2d");
    if (item.type === "emoji") {
      const tall = item.h / 100 * height, size = Math.min(boxWidth, tall) * 0.82;
      canvas.width = Math.ceil(boxWidth); canvas.height = Math.ceil(tall);
      context.font = size + 'px "Noto Color Emoji", "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
      context.textAlign = "center"; context.textBaseline = "middle";
      context.fillText(item.text, canvas.width / 2, canvas.height / 2 + size * 0.05);
      return canvas;
    }
    const size = Math.max(4, item.size / 100 * height), pad = item.background > 0 ? size * 0.38 : size * 0.16, room = Math.max(size, boxWidth - pad * 2), spacing = (item.spacing || 0) / 100 * size;
    const font = size + 'px "' + (item.font || FONTS[0]) + '", "Munetios UI v4 Font", system-ui, sans-serif';
    context.font = font;
    if ("letterSpacing" in context) context.letterSpacing = spacing + "px";
    const lines = [];
    for (const paragraph of String(item.upper ? item.text.toLocaleUpperCase() : item.text).split("\n")) {
      let line = "";
      for (const word of paragraph.split(/(\s+)/)) {
        if (line.trim() && context.measureText(line + word).width > room) { lines.push(line.trimEnd()); line = word.trimStart(); } else line += word;
        // A word longer than the box is broken
        while (context.measureText(line).width > room && Array.from(line).length > 1) { const letters = Array.from(line); let n = letters.length - 1; while (n > 1 && context.measureText(letters.slice(0, n).join("")).width > room) n--; lines.push(letters.slice(0, n).join("")); line = letters.slice(n).join(""); }
      }
      lines.push(line.trimEnd());
    }
    const step = size * (item.leading || 1.2);
    canvas.width = Math.ceil(boxWidth); canvas.height = Math.ceil(lines.length * step + pad * 2);
    context.font = font; context.textBaseline = "middle"; context.lineJoin = "round";
    if ("letterSpacing" in context) context.letterSpacing = spacing + "px";
    const align = item.align || "center", x = align === "left" ? pad : align === "right" ? canvas.width - pad : canvas.width / 2;
    context.textAlign = align;
    if (item.background > 0) { context.fillStyle = alpha(item.backgroundColor || "#000000", item.background); context.beginPath(); context.roundRect(0, 0, canvas.width, canvas.height, Math.min(size * 0.5, canvas.height / 2)); context.fill(); }
    lines.forEach((line, index) => {
      const y = pad + step * (index + 0.5);
      if (item.shadow > 0) { context.shadowColor = "rgba(0, 0, 0, " + Math.min(0.9, item.shadow / 100) + ")"; context.shadowBlur = size * 0.18; context.shadowOffsetY = size * 0.05; }
      if (item.outline > 0) { context.lineWidth = item.outline / 100 * size * 0.6; context.strokeStyle = item.outlineColor || "#000000"; context.strokeText(line, x, y); context.shadowColor = "transparent"; }
      context.fillStyle = item.color || "#ffffff";
      context.fillText(line, x, y);
      context.shadowColor = "transparent";
    });
    return canvas;
  }
  // Text decides its own height
  function sizeText(item, project) { if (item.type === "text") { const canvas = textPicture(item, 960, 960 * project.height / project.width); item.h = canvas.height / (960 * project.height / project.width) * 100; for (const key of item.keys || []) key.h = item.h; } return item; }

  // ------------------------------------------------------------------ stage
  S.editorStage = function editorStage({ project, media, selected, onTime, onSelect, onEdit, onState, muteAll = () => false }) {
    const canvas = h("canvas", { class: "st-ed-canvas", "aria-hidden": "true" }), context = canvas.getContext("2d", { alpha: false });
    const guides = h("div", { class: "st-es-guides", "aria-hidden": "true" });
    const box = h("div", { class: "st-ed-box", hidden: true, tabindex: "0", role: "group", "aria-label": t("stChosenElement") }, [...["nw", "ne", "sw", "se", "w", "e", "n", "s"].map((edge) => h("span", { class: "st-ed-handle is-" + edge, "data-edge": edge, "aria-hidden": "true" })), h("span", { class: "st-ed-rotate", "data-edge": "rotate", "aria-hidden": "true" }, [icon("rotate-cw")])]);
    const frame = h("div", { class: "st-ed-frame" }, [canvas, guides, box]);
    const element = h("div", { class: "st-ed-stage" }, [frame]);
    let now = 0, playing = false, alive = true, loop = 0, last = 0, queued = 0, audioContext = null;
    const players = new Map(), pictures = new Map(), images = new Map();
    const total = () => C.length(project());

    // Media elements by clip, overlay or sound id
    function player(key, src) {
      let entry = players.get(key);
      const url = media.get(src)?.url;
      if (!url) return null;
      if (entry && entry.url !== url) { drop(key); entry = null; }
      if (!entry) {
        const node = document.createElement("video");
        node.preload = "auto"; node.playsInline = true; node.src = url;
        node.addEventListener("seeked", redraw); node.addEventListener("loadeddata", redraw);
        entry = { node, url, gain: null };
        players.set(key, entry);
      }
      entry.used = performance.now();
      return entry;
    }
    function drop(key) { const entry = players.get(key); if (!entry) return; entry.node.pause(); entry.source?.disconnect(); entry.gain?.disconnect(); entry.node.removeAttribute("src"); entry.node.load(); players.delete(key); }
    // Everything that should be ready around this moment: { key, src, time in the file, speed, on, volume }
    function wanted(time) {
      const list = new Map(), sounds = new Map(C.sounds(project()).map((sound) => [sound.id, sound]));
      const add = (key, src, start, end, from, speed) => { if (time < start - 1.2 || time >= end + 0.1) return; const on = time >= start - 0.001 && time < end, sound = sounds.get(key); list.set(key, { key, src, at: from + Math.max(0, time - start) * speed, speed, pitch: Boolean(sound?.pitch), on, volume: on && sound ? sound.volumeAt(time) : 0 }); };
      for (const { clip, start, end } of C.layout(project())) if (clip.kind === "video") add(clip.id, clip.src, start, end, clip.in, clip.speed || 1);
      for (const overlay of project().overlays) if (overlay.type === "video") add(overlay.id, overlay.src, overlay.start, overlay.end, overlay.in || 0, overlay.speed || 1);
      for (const sound of sounds.values()) if (!list.has(sound.id)) add(sound.id, sound.src, sound.start, sound.end, sound.from, sound.speed);
      return list;
    }
    function sync(time) {
      const list = wanted(time);
      for (const want of list.values()) {
        const entry = player(want.key, want.src);
        if (!entry) continue;
        const { node } = entry;
        const rate = clamp(want.speed, 0.0625, 16);
        if (node.playbackRate !== rate) node.playbackRate = rate;
        if (node.preservesPitch === want.pitch) node.preservesPitch = !want.pitch;
        const off = Math.abs(node.currentTime - want.at);
        if (playing && want.on) {
          if (node.paused) { if (off > 0.04) node.currentTime = want.at; node.play().catch(() => {}); }
          else if (off > 0.25 * Math.max(1, rate) && !node.seeking) node.currentTime = want.at;
        } else {
          if (!node.paused) node.pause();
          if (off > 0.015 && !node.seeking) node.currentTime = want.at; else if (off > 0.015) entry.again = want.at;
        }
        const volume = muteAll() ? 0 : want.volume;
        if (audioContext && !entry.gain) { try { entry.source = audioContext.createMediaElementSource(node); entry.gain = audioContext.createGain(); entry.source.connect(entry.gain).connect(audioContext.destination); } catch { entry.gain = null; } }
        if (entry.gain) entry.gain.gain.value = volume; else node.volume = clamp(volume, 0, 1);
      }
      for (const [key, entry] of players) if (!list.has(key)) { if (!entry.node.paused) entry.node.pause(); if (performance.now() - entry.used > 4000 || !media.has("main")) drop(key); }
      return list;
    }
    // A font is fetched the first time a text uses it; until then the text shows in another one
    const fonts = new Set();
    function needFont(name, text = "") { // emojis come in parts, so the text decides which ones it needs
      const key = name + (/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u.test(text) ? " " + text : "");
      if (!name || fonts.has(key)) return;
      fonts.add(key);
      void document.fonts?.load('40px "' + name + '"', text || undefined).then(() => { if (alive) { pictures.clear(); redraw(); } }, () => {});
    }
    function pictureOf(kind, item) {
      if (item.type === "text" || item.type === "emoji") {
        const width = canvas.width, { start, end, x, y, rotation, opacity, animIn, animOut, animTime, keys, id, ...look } = item, key = JSON.stringify([look, width]);
        let made = pictures.get(id);
        needFont(item.type === "text" ? item.font : "Noto Color Emoji", item.text);
        if (made?.key !== key) { made = { key, canvas: textPicture(item, width, canvas.height) }; pictures.set(id, made); }
        return { width: made.canvas.width, height: made.canvas.height, draw: (target, dx, dy, w, tall) => target.drawImage(made.canvas, dx, dy, w, tall) };
      }
      if (item.kind === "image" || item.type === "image") {
        const url = media.get(item.src)?.url;
        let image = images.get(item.src);
        if (!image && url) { image = new Image(); image.onload = redraw; image.src = url; images.set(item.src, image); }
        return image?.complete && image.naturalWidth ? { width: image.naturalWidth, height: image.naturalHeight, draw: (target, dx, dy, w, tall) => target.drawImage(image, dx, dy, w, tall) } : null;
      }
      const node = players.get(item.id)?.node;
      return node && node.readyState >= 2 && node.videoWidth ? { width: node.videoWidth, height: node.videoHeight, draw: (target, dx, dy, w, tall) => target.drawImage(node, dx, dy, w, tall) } : null;
    }
    function draw() {
      queued = 0;
      if (!alive) return;
      const value = project(), ratio = value.width / value.height, room = element.getBoundingClientRect();
      if (!room.width) return;
      const width = Math.min(room.width, room.height * ratio), tall = width / ratio;
      frame.style.width = width + "px"; frame.style.height = tall + "px";
      const pixels = Math.min(value.width, Math.round(Math.min(1920, width * Math.min(2, devicePixelRatio || 1)) / 2) * 2), high = Math.round(pixels / ratio);
      if (canvas.width !== pixels || canvas.height !== high) { canvas.width = pixels; canvas.height = high; }
      // While paused, the chosen element is there completely: at its first moment one that fades in couldn't be seen
      const chosen = playing ? null : selected(), shown = value.overlays.some((item) => item.id === chosen) ? { ...value, overlays: value.overlays.map((item) => (item.id === chosen ? { ...item, animIn: "none", animOut: "none" } : item)) } : value;
      C.draw(context, shown, moment(), pictureOf);
      paintBox();
    }
    function redraw() {
      // A seek asked for while another one was going on
      for (const entry of players.values()) if (entry.again !== undefined && !entry.node.seeking) { const at = entry.again; entry.again = undefined; if (!playing && Math.abs(entry.node.currentTime - at) > 0.015) entry.node.currentTime = at; }
      if (!queued) queued = requestAnimationFrame(draw);
    }
    function tick(stamp) {
      if (!playing || !alive) return;
      const by = Math.min(0.25, (stamp - last) / 1000);
      last = stamp;
      // The clock follows the video that's playing, so picture and sound stay together, and waits while it loads
      const active = C.layout(project()).filter(({ clip, start, end }) => clip.kind === "video" && now >= start && now < end).at(-1), node = active && players.get(active.clip.id)?.node;
      let next = now + by;
      if (node) {
        const from = active.start + (node.currentTime - active.clip.in) / (active.clip.speed || 1);
        if (node.seeking || node.readyState < 3) next = now; else if (Math.abs(from - next) < 0.3) next = Math.max(now, from);
      }
      now = next;
      if (now >= total()) { now = total(); pause(); }
      sync(now); draw(); onTime(now);
      if (playing) loop = requestAnimationFrame(tick);
    }
    function play() {
      if (playing || !total()) return;
      if (now >= total() - 0.05) now = 0;
      try { audioContext ||= new AudioContext(); void audioContext.resume(); } catch { /* volumes over 100% need it; the rest plays without */ }
      playing = true; last = performance.now();
      sync(now); onState(true);
      loop = requestAnimationFrame(tick);
    }
    function pause() { if (!playing) return; playing = false; cancelAnimationFrame(loop); sync(now); onState(false); redraw(); }
    function seek(time) { now = clamp(time, 0, total()); sync(now); redraw(); onTime(now); }

    // ------------------------------------------------------------------ the chosen element
    const overlay = () => project().overlays.find((item) => item.id === selected()) || null;
    // At the very end the last picture is shown, with what's on it
    const moment = () => Math.min(now, Math.max(0, total() - 0.001));
    const visible = (item) => moment() >= item.start && moment() < item.end;
    function paintBox() {
      const item = overlay();
      box.hidden = !item || playing || !visible(item);
      if (box.hidden) return;
      const at = C.overlayAt(item, now);
      box.style.cssText = "left:" + (at.x - at.w / 2) + "%;top:" + (at.y - at.h / 2) + "%;width:" + at.w + "%;height:" + at.h + "%;transform:rotate(" + (at.rotation || 0) + "deg)";
      box.dataset.type = item.type;
    }
    function hit(event) {
      const area = frame.getBoundingClientRect(), px = (event.clientX - area.left), py = (event.clientY - area.top);
      return [...project().overlays].reverse().find((item) => {
        if (!visible(item)) return false;
        const at = C.overlayAt(item, now), dx = px - at.x / 100 * area.width, dy = py - at.y / 100 * area.height, angle = -(at.rotation || 0) * Math.PI / 180;
        const x = dx * Math.cos(angle) - dy * Math.sin(angle), y = dx * Math.sin(angle) + dy * Math.cos(angle);
        return Math.abs(x) <= Math.max(12, at.w / 200 * area.width) && Math.abs(y) <= Math.max(12, at.h / 200 * area.height);
      });
    }
    frame.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const edge = event.target.closest("[data-edge]")?.dataset.edge || "";
      if (!edge) {
        const found = hit(event), clip = C.layout(project()).filter(({ start, end }) => now >= start && now < end).at(-1)?.clip;
        const id = found?.id || clip?.id || null;
        if (id !== selected()) onSelect(id);
        paintBox();
      }
      if (playing) { pause(); return; }
      const item = overlay(), clip = item ? null : project().clips.find((entry) => entry.id === selected());
      if (!item && !clip) return;
      const area = frame.getBoundingClientRect(), origin = item ? { ...C.overlayAt(item, now) } : { ...C.clipAt(clip, now - (C.layout(project()).find((entry) => entry.clip === clip)?.start || 0)) };
      const sx = event.clientX, sy = event.clientY, angle = (origin.rotation || 0) * Math.PI / 180, keepShape = item && ["image", "video", "emoji", "text"].includes(item.type);
      if (item) box.focus({ preventScroll: true });
      frame.setPointerCapture(event.pointerId);
      let moved = false;
      const move = (moveEvent) => {
        const dx = moveEvent.clientX - sx, dy = moveEvent.clientY - sy;
        if (!moved && Math.hypot(dx, dy) < 3) return;
        moved = true;
        const values = {}, lines = [];
        if (clip) { values.panX = clamp(origin.panX + dx / area.width * 100 || 0, -100, 100); values.panY = clamp(origin.panY + dy / area.height * 100 || 0, -100, 100); for (const field of ["panX", "panY"]) if (Math.abs(values[field]) < 1.2) values[field] = 0; }
        else if (edge === "rotate") {
          const cx = area.left + origin.x / 100 * area.width, cy = area.top + origin.y / 100 * area.height;
          let degrees = Math.atan2(moveEvent.clientY - cy, moveEvent.clientX - cx) * 180 / Math.PI + 90;
          const near = Math.round(degrees / 45) * 45;
          if (moveEvent.shiftKey) degrees = Math.round(degrees / 15) * 15; else if (Math.abs(near - degrees) < 3) degrees = near;
          values.rotation = Math.round(((degrees + 540) % 360 - 180) * 10) / 10;
        } else if (edge) {
          // In the element's own directions; the opposite side stays where it is
          const ux = dx * Math.cos(-angle) - dy * Math.sin(-angle), uy = dx * Math.sin(-angle) + dy * Math.cos(-angle), ow = origin.w / 100 * area.width, oh = origin.h / 100 * area.height;
          const kx = edge.includes("e") ? 1 : edge.includes("w") ? -1 : 0, ky = edge.includes("s") ? 1 : edge.includes("n") ? -1 : 0;
          let w = Math.max(10, ow + ux * kx), tall = Math.max(item.shape === "line" ? 2 : 10, oh + uy * ky);
          if (kx && ky && keepShape !== moveEvent.shiftKey) { const factor = Math.max(w / ow, tall / oh); w = ow * factor; tall = oh * factor; }
          if (item.type === "text") { if (!ky) tall = oh; if (!kx) { w = ow; tall = oh; } }
          const cx = (w - ow) / 2 * kx, cy = (tall - oh) / 2 * ky;
          values.w = w / area.width * 100; values.h = tall / area.height * 100;
          values.x = origin.x + (cx * Math.cos(angle) - cy * Math.sin(angle)) / area.width * 100; values.y = origin.y + (cx * Math.sin(angle) + cy * Math.cos(angle)) / area.height * 100;
          if (item.type === "text" && kx && ky) values.size = clamp(origin.size * w / ow, 1, 60);
        } else {
          values.x = origin.x + dx / area.width * 100; values.y = origin.y + dy / area.height * 100;
          if (!moveEvent.altKey) for (const [axis, half] of [["x", origin.w / 2], ["y", origin.h / 2]]) for (const [offset, target] of [[0, 50], [-half, 0], [half, 100], [-half, 5], [half, 95]]) if (Math.abs(values[axis] + offset - target) < 1) { values[axis] = target - offset; lines.push([axis, target]); break; }
        }
        guides.replaceChildren(...lines.map(([axis, at]) => h("span", { class: "is-" + axis, style: (axis === "x" ? "left:" : "top:") + at + "%" })));
        onEdit(values, false);
        redraw();
      };
      const up = () => { frame.removeEventListener("pointermove", move); frame.removeEventListener("pointerup", up); frame.removeEventListener("pointercancel", up); guides.replaceChildren(); if (moved) onEdit({}, true); };
      frame.addEventListener("pointermove", move); frame.addEventListener("pointerup", up); frame.addEventListener("pointercancel", up);
    });
    box.addEventListener("keydown", (event) => {
      const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key], item = overlay();
      if (!by || !item) return;
      event.preventDefault(); event.stopPropagation();
      const at = C.overlayAt(item, now), step = event.shiftKey ? 5 : 0.5;
      onEdit({ x: at.x + by[0] * step, y: at.y + by[1] * step }, true);
      redraw();
    });
    const resize = new ResizeObserver(redraw);
    resize.observe(element);
    void document.fonts?.ready.then(() => { pictures.clear(); redraw(); });
    return {
      element, canvas, play, pause, seek, redraw: () => { sync(now); redraw(); }, toggle: () => (playing ? pause() : play()), get time() { return now; }, get playing() { return playing; },
      forgetText: () => { pictures.clear(); redraw(); },
      destroy() { alive = false; playing = false; cancelAnimationFrame(loop); cancelAnimationFrame(queued); resize.disconnect(); for (const key of [...players.keys()]) drop(key); void audioContext?.close(); },
    };
  };
  Object.assign(S.editorStage, { FONTS, textPicture, sizeText });
})();
