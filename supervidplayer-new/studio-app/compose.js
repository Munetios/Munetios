/*!
 * New SuperVidPlayer Studio picture engine (compose.js). The video editor's preview and the worker that makes the
 * new file both draw with this, so what's on screen is what's saved. No DOM: it runs in a page and in a worker.
 *
 * A project:
 *   { width, height, fps, background, clips: [clip], overlays: [overlay], audio: [sound] }
 *   clip     { id, src, kind: "video"|"image", in, out, speed, volume, muted, fadeIn, fadeOut, transition: { type, duration },
 *              filter, adjust: {…}, fit: "contain"|"cover"|"blur", zoom, panX, panY, rotate, flipX, flipY, opacity, keys: [{ t, zoom, panX, panY }] }
 *              Clips play one after another. A transition overlaps a clip with the one before it.
 *   overlay  { id, type: "text"|"emoji"|"image"|"video"|"shape"|"blur", start, end, x, y (center, %), w, h (%), rotation, opacity,
 *              animIn, animOut, keys: [{ t, x, y, w, h, rotation, opacity }], … }
 *   sound    { id, src, start, in, out, speed, volume, fadeIn, fadeOut }
 * `source` is "main" (the video being edited) or the id of a file that was added.
 */
(function (root) {
  "use strict";
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const ease = (value) => (value < 0.5 ? 2 * value * value : 1 - (-2 * value + 2) ** 2 / 2);
  const overshoot = (value) => 1 + 2.7 * (value - 1) ** 3 + 1.7 * (value - 1) ** 2;
  const NEUTRAL = { brightness: 100, contrast: 100, saturation: 100, warmth: 0, blur: 0, vignette: 0 };
  // Named looks: CSS filter functions plus a color laid over the picture
  const FILTERS = {
    none: {}, vivid: { css: "saturate(1.45) contrast(1.1)" }, warm: { css: "saturate(1.1)", tint: "rgba(255, 150, 60, 0.16)" }, cool: { css: "saturate(1.05)", tint: "rgba(60, 130, 255, 0.16)" },
    mono: { css: "grayscale(1)" }, noir: { css: "grayscale(1) contrast(1.45) brightness(0.9)", vignette: 45 }, sepia: { css: "sepia(0.75)" }, faded: { css: "contrast(0.8) brightness(1.12) saturate(0.8)" },
    dream: { css: "brightness(1.08) saturate(1.2)", tint: "rgba(214, 100, 255, 0.14)" }, vintage: { css: "sepia(0.35) contrast(0.92) saturate(1.15)", tint: "rgba(255, 190, 110, 0.1)", vignette: 30 }, cinema: { css: "contrast(1.18) saturate(0.92)", tint: "rgba(10, 60, 80, 0.14)", vignette: 20 },
  };
  const TRANSITIONS = ["none", "dissolve", "black", "white", "slideLeft", "slideUp", "wipe", "zoom", "circle"];
  const ANIMATIONS = ["none", "fade", "slideUp", "slideDown", "slideLeft", "slideRight", "zoom", "pop", "wipe"];
  const SHAPES = ["rectangle", "rounded", "ellipse", "line", "arrow", "triangle", "star", "heart", "bubble"];

  const makeCanvas = (width, height) => {
    if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
    const canvas = root.document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width)); canvas.height = Math.max(1, Math.round(height));
    return canvas;
  };
  let filterSupport;
  const canFilter = () => (filterSupport ??= (() => { try { const context = makeCanvas(1, 1).getContext("2d"); context.filter = "grayscale(1)"; return context.filter === "grayscale(1)"; } catch { return false; } })());

  // ------------------------------------------------------------------ time
  const clipLength = (clip) => Math.max(0.01, (clip.out - clip.in) / (clip.speed || 1));
  /** Where each clip is: [{ clip, index, start, end, overlap }]; overlap is the transition's length into it. */
  function layout(project) {
    const placed = [];
    let at = 0;
    project.clips.forEach((clip, index) => {
      const length = clipLength(clip), before = placed[index - 1];
      const wanted = index && clip.transition && clip.transition.type !== "none" ? clip.transition.duration || 0 : 0;
      // A transition never uses more than half of either clip
      const overlap = before ? Math.min(wanted, length / 2, (before.end - before.start) / 2) : 0;
      const start = at - overlap;
      placed.push({ clip, index, start, end: start + length, overlap });
      at = start + length;
    });
    return placed;
  }
  const length = (project) => layout(project).at(-1)?.end || 0;
  const sourceTime = (clip, local) => clamp(clip.in + local * (clip.speed || 1), clip.in, Math.max(clip.in, clip.out - 0.001));
  /** An item's values at a moment, between its keyframes. t counts from the item's start. */
  function valuesAt(item, t, fields) {
    const keys = item.keys || [];
    if (!keys.length) return item;
    const list = keys.length > 1 ? [...keys].sort((a, b) => a.t - b.t) : keys;
    let from = list[0], to = list[0];
    for (const key of list) { if (key.t <= t) { from = key; to = key; } else { to = key; break; } }
    if (t < list[0].t) to = from;
    const share = to === from ? 0 : ease(clamp((t - from.t) / Math.max(0.001, to.t - from.t), 0, 1));
    const result = { ...item };
    for (const field of fields) if (Number.isFinite(from[field])) result[field] = from[field] + ((Number.isFinite(to[field]) ? to[field] : from[field]) - from[field]) * share;
    return result;
  }
  const CLIP_KEYS = ["zoom", "panX", "panY"], OVERLAY_KEYS = ["x", "y", "w", "h", "rotation", "opacity"];
  const overlayAt = (overlay, time) => valuesAt(overlay, time - overlay.start, OVERLAY_KEYS);
  const clipAt = (clip, local) => valuesAt(clip, local, CLIP_KEYS);

  /** The parts of the main video that are still there: [{ from, to, at, speed }], for moving captions and chapters. */
  function kept(project) { return layout(project).filter(({ clip }) => clip.src === "main" && clip.kind === "video").map(({ clip, start }) => ({ from: clip.in, to: clip.out, at: start, speed: clip.speed || 1 })); }
  /** Lines at their new times: cut where the video is cut, repeated where a part is used twice. */
  function moveCues(cues, parts) {
    const result = [];
    for (const part of parts) for (const cue of cues) {
      const start = Math.max(cue.start, part.from), end = Math.min(cue.end, part.to);
      // A sliver left of a line at a cut isn't a line
      if (end - start < Math.min(0.25, (cue.end - cue.start) / 2)) continue;
      const { words, ...rest } = cue;
      result.push({ ...rest, start: round(part.at + (start - part.from) / part.speed), end: round(part.at + (end - part.from) / part.speed) });
    }
    return result.sort((a, b) => a.start - b.start);
  }
  function moveChapters(chapters, parts, total, introTitle = "") {
    const list = [...chapters].sort((a, b) => a.start - b.start), result = [];
    const add = (start, chapter) => { const last = result.at(-1); if (last && last.title === chapter.title) return; if (last && start - last.start < 1) { if (start - last.start < 0.05 || last.partial) result.pop(); else return; } result.push({ ...chapter, start: round(start) }); };
    for (const part of [...parts].sort((a, b) => a.at - b.at)) {
      const active = list.filter((chapter) => chapter.start <= part.from + 0.05).at(-1);
      if (active) add(part.at, active);
      for (const chapter of list) if (chapter.start > part.from + 0.05 && chapter.start < part.to) add(part.at + (chapter.start - part.from) / part.speed, chapter);
    }
    const within = result.filter((chapter) => chapter.start < total - 0.5);
    if (!within.length) return [];
    if (within[0].start >= 1 && introTitle) within.unshift({ start: 0, title: introTitle }); else within[0].start = 0;
    return within;
  }
  const round = (value) => Math.round(value * 1000) / 1000;

  // ------------------------------------------------------------------ pictures
  function filterText(clip, scale) {
    const adjust = { ...NEUTRAL, ...clip.adjust }, parts = [];
    if (FILTERS[clip.filter]?.css) parts.push(FILTERS[clip.filter].css);
    if (adjust.brightness !== 100) parts.push("brightness(" + adjust.brightness / 100 + ")");
    if (adjust.contrast !== 100) parts.push("contrast(" + adjust.contrast / 100 + ")");
    if (adjust.saturation !== 100) parts.push("saturate(" + adjust.saturation / 100 + ")");
    if (adjust.blur) parts.push("blur(" + adjust.blur * scale + "px)");
    return parts.join(" ");
  }
  /** Fits a picture into the frame, turned, mirrored, zoomed and moved. picture = { width, height, draw(context, x, y, w, h) } */
  function drawPicture(context, picture, clip, width, height, scale) {
    const turned = (clip.rotate || 0) % 180 !== 0, w = turned ? picture.height : picture.width, tall = turned ? picture.width : picture.height;
    if (!w || !tall) return;
    const fit = clip.fit === "cover" ? Math.max(width / w, height / tall) : Math.min(width / w, height / tall), zoom = (clip.zoom || 100) / 100;
    const place = (factor) => {
      context.translate(width / 2 + (clip.panX || 0) / 100 * width, height / 2 + (clip.panY || 0) / 100 * height);
      context.rotate((clip.rotate || 0) * Math.PI / 180);
      context.scale(clip.flipX ? -1 : 1, clip.flipY ? -1 : 1);
      picture.draw(context, -picture.width * factor / 2, -picture.height * factor / 2, picture.width * factor, picture.height * factor);
    };
    // The bars around the picture, filled with a blurred copy of it
    if (clip.fit === "blur" && Math.abs(width / w - height / tall) > 0.001) {
      const small = scratch("bars", 48, Math.max(2, Math.round(48 * height / width))), inside = small.getContext("2d");
      const cover = Math.max(small.width / w, small.height / tall);
      inside.setTransform(1, 0, 0, 1, 0, 0);
      inside.translate(small.width / 2, small.height / 2); inside.rotate((clip.rotate || 0) * Math.PI / 180);
      picture.draw(inside, -picture.width * cover / 2, -picture.height * cover / 2, picture.width * cover, picture.height * cover);
      inside.setTransform(1, 0, 0, 1, 0, 0);
      context.save();
      context.imageSmoothingQuality = "high";
      if (canFilter()) context.filter = "blur(" + 14 * scale + "px) brightness(0.72)";
      context.drawImage(small, -width * 0.06, -height * 0.06, width * 1.12, height * 1.12);
      context.restore();
    }
    context.save();
    const css = canFilter() ? filterText(clip, scale) : "";
    if (css) context.filter = css;
    place(fit * zoom);
    context.restore();
    const look = FILTERS[clip.filter] || {}, warmth = clip.adjust?.warmth || 0, vignette = Math.min(100, (look.vignette || 0) + (clip.adjust?.vignette || 0));
    const over = (color) => { context.save(); context.globalCompositeOperation = "soft-light"; context.fillStyle = color; context.fillRect(0, 0, width, height); context.restore(); };
    if (look.tint) { context.save(); context.fillStyle = look.tint; context.fillRect(0, 0, width, height); context.restore(); }
    if (warmth) over(warmth > 0 ? "rgba(255, 140, 30, " + warmth / 140 + ")" : "rgba(30, 120, 255, " + -warmth / 140 + ")");
    if (vignette) {
      const shade = context.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.35, width / 2, height / 2, Math.hypot(width, height) / 2);
      shade.addColorStop(0, "rgba(0, 0, 0, 0)"); shade.addColorStop(1, "rgba(0, 0, 0, " + vignette / 100 * 0.9 + ")");
      context.save(); context.fillStyle = shade; context.fillRect(0, 0, width, height); context.restore();
    }
  }
  const pads = new Map();
  function scratch(name, width, height, options) {
    const w = Math.max(1, Math.round(width)), tall = Math.max(1, Math.round(height));
    let canvas = pads.get(name);
    if (!canvas) { canvas = makeCanvas(w, tall); canvas.getContext("2d", options); pads.set(name, canvas); }
    if (canvas.width !== w || canvas.height !== tall) { canvas.width = w; canvas.height = tall; } else { const context = canvas.getContext("2d"); context.setTransform(1, 0, 0, 1, 0, 0); context.clearRect(0, 0, w, tall); }
    return canvas;
  }

  function shapePath(context, shape, w, tall) {
    context.beginPath();
    if (shape === "ellipse") context.ellipse(0, 0, w / 2, tall / 2, 0, 0, Math.PI * 2);
    else if (shape === "rounded") context.roundRect(-w / 2, -tall / 2, w, tall, Math.min(w, tall) * 0.22);
    else if (shape === "bubble") { const body = tall * 0.8; context.roundRect(-w / 2, -tall / 2, w, body, Math.min(w, body) * 0.28); context.moveTo(-w * 0.22, -tall / 2 + body - 1); context.lineTo(-w * 0.3, tall / 2); context.lineTo(0, -tall / 2 + body - 1); }
    else if (shape === "triangle") { context.moveTo(0, -tall / 2); context.lineTo(w / 2, tall / 2); context.lineTo(-w / 2, tall / 2); context.closePath(); }
    else if (shape === "star") { for (let i = 0; i < 10; i++) { const r = i % 2 ? 0.42 : 1, a = Math.PI * i / 5 - Math.PI / 2; context.lineTo(Math.cos(a) * r * w / 2, Math.sin(a) * r * tall / 2); } context.closePath(); }
    else if (shape === "heart") { const a = w / 2, b = tall / 2; context.moveTo(0, b); context.bezierCurveTo(-a * 1.5, -b * 0.1, -a * 0.75, -b * 1.35, 0, -b * 0.45); context.bezierCurveTo(a * 0.75, -b * 1.35, a * 1.5, -b * 0.1, 0, b); context.closePath(); }
    else if (shape === "line") { context.moveTo(-w / 2, 0); context.lineTo(w / 2, 0); }
    else if (shape === "arrow") { const t = Math.min(tall / 2, w * 0.4), y = tall * 0.17; context.moveTo(-w / 2, -y); context.lineTo(w / 2 - t, -y); context.lineTo(w / 2 - t, -tall / 2); context.lineTo(w / 2, 0); context.lineTo(w / 2 - t, tall / 2); context.lineTo(w / 2 - t, y); context.lineTo(-w / 2, y); context.closePath(); }
    else context.rect(-w / 2, -tall / 2, w, tall);
  }
  // Takes one color out of a picture (green screen)
  function removeColor(picture, overlay, w, tall) {
    const shrink = Math.min(1, 1280 / w), canvas = scratch("key", w * shrink, tall * shrink, { willReadFrequently: true }), context = canvas.getContext("2d", { willReadFrequently: true });
    picture.draw(context, 0, 0, canvas.width, canvas.height);
    const image = context.getImageData(0, 0, canvas.width, canvas.height), data = image.data;
    const color = parseInt(String(overlay.keyColor || "#00ff00").slice(1), 16), r = color >> 16 & 255, g = color >> 8 & 255, b = color & 255;
    // Compared without brightness, so shadows on the screen go too
    const u = (R, G, B) => -0.169 * R - 0.331 * G + 0.5 * B, v = (R, G, B) => 0.5 * R - 0.419 * G - 0.081 * B, ku = u(r, g, b), kv = v(r, g, b);
    const near = 8 + (overlay.keyAmount ?? 40) * 0.9, soft = 24;
    for (let i = 0; i < data.length; i += 4) {
      const off = Math.hypot(u(data[i], data[i + 1], data[i + 2]) - ku, v(data[i], data[i + 1], data[i + 2]) - kv);
      if (off < near) data[i + 3] = 0; else if (off < near + soft) data[i + 3] *= (off - near) / soft;
    }
    context.putImageData(image, 0, 0);
    return { width: canvas.width, height: canvas.height, draw: (target, x, y, dw, dh) => target.drawImage(canvas, x, y, dw, dh) };
  }
  // How an element comes in and goes: { opacity, dx, dy (parts of the frame), scale, reveal }
  function motion(overlay, time) {
    const out = { opacity: 1, dx: 0, dy: 0, scale: 1, reveal: 1 };
    const apply = (type, share) => {
      if (!type || type === "none" || share >= 1) return;
      const p = clamp(share, 0, 1), e = ease(p);
      if (type === "fade") out.opacity *= p;
      else if (type === "zoom") { out.scale *= 0.4 + 0.6 * e; out.opacity *= p; }
      else if (type === "pop") { out.scale *= Math.max(0.01, overshoot(p)); out.opacity *= Math.min(1, p * 3); }
      else if (type === "wipe") out.reveal = Math.min(out.reveal, e);
      else { const by = (1 - e) * 0.25; out.opacity *= p; if (type === "slideUp") out.dy += by; if (type === "slideDown") out.dy -= by; if (type === "slideLeft") out.dx += by; if (type === "slideRight") out.dx -= by; }
    };
    const most = Math.max(0.05, (overlay.end - overlay.start) / 2);
    apply(overlay.animIn, (time - overlay.start) / Math.min(most, overlay.animTime || 0.5));
    apply(overlay.animOut, (overlay.end - time) / Math.min(most, overlay.animTime || 0.5));
    return out;
  }
  function drawOverlay(context, overlay, time, width, height, picture) {
    const item = overlayAt(overlay, time), move = motion(overlay, time);
    const w = item.w / 100 * width, tall = item.h / 100 * height, x = item.x / 100 * width + move.dx * width, y = item.y / 100 * height + move.dy * height;
    const opacity = clamp((item.opacity ?? 100) / 100 * move.opacity, 0, 1);
    if (!opacity || w < 1 || tall < 1) return;
    if (item.type === "blur") {
      // What's under it, made very small and drawn large again. It's the same in every browser
      const strength = item.strength ?? 60, pixels = item.style === "pixels", cells = pixels ? Math.max(3, 34 - strength * 0.3) : Math.max(2, 22 - strength * 0.2);
      const small = scratch("blur", cells, Math.max(2, cells * tall / w)), inside = small.getContext("2d");
      inside.imageSmoothingEnabled = true;
      const left = clamp(x - w / 2, 0, width - 1), top = clamp(y - tall / 2, 0, height - 1), sw = Math.min(width - left, w), sh = Math.min(height - top, tall);
      // Halved step by step so every pixel counts, not a few of them
      let from = context.canvas, box = [left, top, sw, sh], step = 0;
      while (box[2] > small.width * 2.2 && step < 12) { const nw = Math.max(small.width, box[2] / 2), nh = Math.max(small.height, box[3] / 2), half = scratch("half" + step++, nw, nh); half.getContext("2d").drawImage(from, ...box, 0, 0, half.width, half.height); from = half; box = [0, 0, half.width, half.height]; }
      inside.drawImage(from, ...box, 0, 0, small.width, small.height);
      context.save();
      context.globalAlpha = opacity;
      context.beginPath();
      if (item.shape === "ellipse") context.ellipse(x, y, w / 2, tall / 2, 0, 0, Math.PI * 2); else context.roundRect(x - w / 2, y - tall / 2, w, tall, Math.min(w, tall) * 0.08);
      context.clip();
      context.imageSmoothingEnabled = !pixels;
      context.imageSmoothingQuality = "high";
      context.drawImage(small, left, top, sw, sh);
      context.restore();
      return;
    }
    context.save();
    context.globalAlpha = opacity;
    if (item.blend && item.blend !== "normal") context.globalCompositeOperation = item.blend;
    context.translate(x, y);
    context.rotate((item.rotation || 0) * Math.PI / 180);
    context.scale(move.scale * (item.flipX ? -1 : 1), move.scale);
    if (move.reveal < 1) { context.beginPath(); context.rect(-w / 2 - 4, -tall / 2 - 4, (w + 8) * move.reveal, tall + 8); context.clip(); }
    if (item.type === "shape") {
      const line = item.shape === "line" ? Math.max(1, tall) : (item.stroke || 0) / 100 * Math.min(width, height);
      shapePath(context, item.shape, w, tall);
      if (item.shape !== "line" && item.fill !== "none") { context.fillStyle = item.fill || "#a74cff"; context.fill(); }
      if (line > 0) { context.lineWidth = line; context.lineCap = context.lineJoin = "round"; context.strokeStyle = item.shape === "line" ? item.fill || "#a74cff" : item.strokeColor || "#ffffff"; context.stroke(); }
    } else if (picture) {
      const shown = item.keyOn && ["image", "video"].includes(item.type) ? removeColor(picture, item, w, tall) : picture;
      if (item.corner) { context.beginPath(); context.roundRect(-w / 2, -tall / 2, w, tall, item.corner / 100 * Math.min(w, tall)); context.clip(); }
      if (item.filter && canFilter()) context.filter = filterText(item, width / 1920) || "none";
      shown.draw(context, -w / 2, -tall / 2, w, tall);
    }
    context.restore();
  }

  /**
   * One frame. pictures(kind, item, time) gives the picture of a clip or overlay at a time in its own file, or null when it isn't
   * there yet: { width, height, draw(context, x, y, w, h) }
   */
  function draw(context, project, time, pictures) {
    const { width, height } = context.canvas, scale = width / 1920;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalAlpha = 1; context.globalCompositeOperation = "source-over";
    context.fillStyle = project.background || "#000000";
    context.fillRect(0, 0, width, height);
    const active = layout(project).filter(({ start, end }) => time >= start - 1e-6 && time < end - 1e-6);
    const show = (target, { clip, start }) => { const picture = pictures("clip", clip, sourceTime(clip, time - start)); if (picture) drawPicture(target, picture, clipAt(clip, time - start), width, height, scale); };
    if (active.length < 2) { if (active[0]) show(context, active[0]); }
    else {
      const [from, to] = active, share = clamp((time - to.start) / Math.max(0.001, to.overlap), 0, 1), e = ease(share), type = to.clip.transition.type;
      const next = () => { const canvas = scratch("next", width, height), inside = canvas.getContext("2d"); inside.fillStyle = project.background || "#000000"; inside.fillRect(0, 0, width, height); show(inside, to); return canvas; };
      if (type === "black" || type === "white") {
        show(context, share < 0.5 ? from : to);
        context.fillStyle = type === "black" ? "rgba(0, 0, 0, " + (1 - Math.abs(share * 2 - 1)) + ")" : "rgba(255, 255, 255, " + (1 - Math.abs(share * 2 - 1)) + ")";
        context.fillRect(0, 0, width, height);
      } else {
        const canvas = next(), before = scratch("before", width, height), old = before.getContext("2d");
        show(old, from);
        context.save();
        if (type === "slideLeft") { context.drawImage(before, -width * e, 0); context.drawImage(canvas, width * (1 - e), 0); }
        else if (type === "slideUp") { context.drawImage(before, 0, -height * e); context.drawImage(canvas, 0, height * (1 - e)); }
        else if (type === "wipe") { context.drawImage(before, 0, 0); context.beginPath(); context.rect(0, 0, width * e, height); context.clip(); context.drawImage(canvas, 0, 0); }
        else if (type === "circle") { context.drawImage(before, 0, 0); context.beginPath(); context.arc(width / 2, height / 2, Math.hypot(width, height) / 2 * e, 0, Math.PI * 2); context.clip(); context.drawImage(canvas, 0, 0); }
        else if (type === "zoom") { const z = 1 + e * 0.6; context.globalAlpha = 1 - share; context.drawImage(before, width / 2 - width * z / 2, height / 2 - height * z / 2, width * z, height * z); const n = 0.7 + 0.3 * e; context.globalAlpha = share; context.drawImage(canvas, width / 2 - width * n / 2, height / 2 - height * n / 2, width * n, height * n); }
        else { context.drawImage(before, 0, 0); context.globalAlpha = share; context.drawImage(canvas, 0, 0); }
        context.restore();
      }
    }
    // Later ones in the list are on top
    for (const overlay of project.overlays) if (time >= overlay.start && time < overlay.end) drawOverlay(context, overlay, time, width, height, ["text", "emoji", "image", "video"].includes(overlay.type) ? pictures("overlay", overlay, overlay.type === "video" ? (overlay.in || 0) + (time - overlay.start) * (overlay.speed || 1) : 0) : null);
  }

  // ------------------------------------------------------------------ sound
  /** Everything that's heard: [{ id, src, start, end, from, speed, pitch (goes with the speed), volumeAt(time) }] */
  function sounds(project) {
    const list = [], fade = (item, start, end) => (time) => { let gain = (item.volume ?? 100) / 100; if (item.fadeIn) gain *= clamp((time - start) / item.fadeIn, 0, 1); if (item.fadeOut) gain *= clamp((end - time) / item.fadeOut, 0, 1); return gain; };
    const placed = layout(project);
    placed.forEach(({ clip, index, start, end, overlap }) => {
      if (clip.kind !== "video" || clip.muted || clip.volume === 0) return;
      const own = fade(clip, start, end), after = placed[index + 1]?.overlap || 0;
      // Sound crosses over during a transition
      list.push({ id: clip.id, src: clip.src, start, end, from: clip.in, speed: clip.speed || 1, pitch: Boolean(clip.pitch), volumeAt: (time) => own(time) * (overlap ? Math.sin(clamp((time - start) / overlap, 0, 1) * Math.PI / 2) : 1) * (after ? Math.sin(clamp((end - time) / after, 0, 1) * Math.PI / 2) : 1) });
    });
    for (const overlay of project.overlays) if (overlay.type === "video" && !overlay.muted && overlay.volume !== 0) list.push({ id: overlay.id, src: overlay.src, start: overlay.start, end: overlay.end, from: overlay.in || 0, speed: overlay.speed || 1, pitch: Boolean(overlay.pitch), volumeAt: fade(overlay, overlay.start, overlay.end) });
    for (const sound of project.audio) if (!sound.muted && sound.volume !== 0) { const end = sound.start + (sound.out - sound.in) / (sound.speed || 1); list.push({ id: sound.id, src: sound.src, start: sound.start, end, from: sound.in, speed: sound.speed || 1, pitch: Boolean(sound.pitch), volumeAt: fade(sound, sound.start, end) }); }
    return list;
  }

  root.StudioCompose = Object.freeze({ NEUTRAL, FILTERS, TRANSITIONS, ANIMATIONS, SHAPES, CLIP_KEYS, OVERLAY_KEYS, clamp, layout, length, clipLength, sourceTime, clipAt, overlayAt, kept, moveCues, moveChapters, draw, drawPicture, sounds, makeCanvas, canFilter });
})(globalThis);
