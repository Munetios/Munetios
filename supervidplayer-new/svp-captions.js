/*!
 * New SuperVidPlayer captions: how they're drawn, and how they look.
 *
 *   const captions = new CaptionRenderer(layer, media);   captions.setTrack(track)   captions.delay = 0.5
 *   applyStyle(layer, style)   style: SVPSettings.get().captions, with the names in SVPSettings.captionRules
 *
 * Automatic captions are always aligned to the left and appear word by word, rolling up to three lines. Others show a
 * whole line at a time. The background is one shape that follows the words of every line.
 * Drawn like in the current SuperVidPlayer (svp-captions.js), with the same style names.
 */
// A sound tag, or several at once ("[Music] [Applause]")
const isTag = (text) => /^\[[^[\]]{1,40}\](?:\s*\[[^[\]]{1,40}\])*$/.test(String(text).trim());

const fonts = {
  munetios: '"Munetios UI v4 Font", system-ui, sans-serif', system: "system-ui, sans-serif", sans: "Arial, Helvetica, sans-serif",
  serif: "Georgia, 'Times New Roman', serif", mono: "ui-monospace, Menlo, Consolas, monospace", rounded: '"Munetios UI v4 Font", ui-rounded, sans-serif', // with its rounded shapes on
  casual: '"Comic Sans MS", "Chalkboard SE", "Comic Neue", cursive', accessible: '"Atkinson Hyperlegible", Verdana, Tahoma, sans-serif',
};
export const variableFonts = new Set(["munetios", "rounded"]);
/** The weights this font really has here, lightest first. Most installed fonts have two or three, so the others look the same. */
export function weightsOf(style) {
  const canvas = document.createElement("canvas");
  canvas.width = 150;
  canvas.height = 40;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  let last = "";
  return [100, 200, 300, 400, 500, 600, 700, 800, 900].filter((weight) => {
    context.clearRect(0, 0, 150, 40);
    context.font = `${weight} 28px ${familyOf(style)}`;
    context.fillText("Hagemo", 2, 30);
    const look = context.getImageData(0, 0, 150, 40).data.join();
    const fresh = look !== last;
    last = look;
    return fresh;
  });
}
const familyOf = (s) => s.font === "custom" && s.customFont ? '"' + String(s.customFont).replace(/["\\]/g, "") + '", system-ui, sans-serif' : fonts[s.font] || fonts.munetios;
function rgba(hex, alpha) {
  const value = /^#([0-9a-f]{6})$/i.exec(hex || "") ? hex.slice(1) : "000000";
  return "rgba(" + [0, 2, 4].map(i => parseInt(value.slice(i, i + 2), 16)).join(",") + "," + Math.max(0, Math.min(1, alpha)) + ")";
}
// Viewer appearance -> CSS custom properties on the caption layer
export function applyStyle(element, style) {
  const s = style?.preset === "classic" && style.font === "sans" ? { ...style, font: "munetios" } : style || {};
  const set = (name, value) => element.style.setProperty(name, value);
  set("--svp-cap-font", familyOf(s));
  set("--svp-cap-axes", s.font === "rounded" ? '"ROND" 100' : "normal");
  set("--svp-cap-scale", String((s.size || 100) / 100));
  set("--svp-cap-weight", String(variableFonts.has(s.font || "munetios") ? s.weight ?? 380 : Math.round((s.weight ?? 400) / 100) * 100));
  set("--svp-cap-spacing", (s.letterSpacing || 0) / 100 + "em");
  set("--svp-cap-line", String((s.lineHeight || 135) / 100));
  set("--svp-cap-color", rgba(s.color || "#FFFFFF", (s.opacity ?? 100) / 100));
  // Past the default, a second and wider shadow makes the strong end of the slider stand out on dark backgrounds too
  const depth = s.shadow ? (s.shadowIntensity ?? 60) / 100 : 0;
  const shadow = depth ? "0 0.06em 0.18em " + rgba("#000000", depth) + (depth > 0.6 ? ", 0 0.08em 0.4em " + rgba("#000000", (depth - 0.6) / 0.4) : "") : "none";
  set("--svp-cap-shadow", shadow);
  set("--svp-cap-stroke", s.outline ? (s.outlineWidth ?? 2) / 16 + "em " + (s.outlineColor || "#000000") : "0 transparent");
  const appearance = s.appearance || "solid";
  let background = "transparent", filter = "none", border = "none";
  if (appearance === "transparent") background = rgba(s.background, 0.2);
  if (appearance === "solid") background = rgba(s.background, (s.backgroundOpacity ?? 50) / 100);
  if (appearance === "liquid" || appearance === "frosted") {
    const chosen = (s.glassOpacity ?? 30) / 100;
    // Frosted glass is denser, and still changes all the way up to 50%
    const alpha = Math.min(0.5, Math.max(0.01, appearance !== "frosted" ? chosen : chosen <= 0.3 ? chosen + 0.12 : 0.42 + (chosen - 0.3) * 0.4));
    background = appearance === "frosted" ? "linear-gradient(" + rgba("#FFFFFF", Math.min(0.5, alpha * 0.6)) + "," + rgba(s.glassTint, alpha) + ")" : rgba(s.glassTint, alpha);
    filter = "blur(" + Math.min(2, s.glassBlur ?? 2) + "px) saturate(" + (s.glassSaturation ?? 180) + "%) brightness(" + (s.glassBrightness ?? 100) / 100 + ")";
    border = "1px solid " + rgba("#FFFFFF", appearance === "frosted" ? 0.32 : 0.22);
  }
  if ((s.borderWidth || 0) > 0 && (s.borderOpacity || 0) > 0) border = s.borderWidth + "px solid " + rgba(s.borderColor, s.borderOpacity / 100);
  set("--svp-cap-bg", background);
  set("--svp-cap-backdrop", filter);
  set("--svp-cap-border", border);
  set("--svp-cap-pad", appearance === "none" ? "0em" : (s.padding ?? 8) / 16 + "em"); // always a length (used in calc())
  set("--svp-cap-radius", (s.radius ?? 14) + "px");
  set("--svp-cap-max", (s.maxWidth || 80) + "%");
  set("--svp-cap-margin", (s.safeMargin ?? 5) + "%");
  set("--svp-cap-dx", (s.offsetX || 0) + "%");
  set("--svp-cap-dy", (s.offsetY || 0) + "%");
  element.dataset.placement = s.placement || "bottom";
  element.dataset.width = s.backgroundWidth || "line";
  element.dataset.override = String(Boolean(s.override));
  // A new size, padding, radius or border changes the outline's shape (the player and the style preview)
  if (typeof requestAnimationFrame === "function" && element.classList?.contains("svp-cap-layer")) requestAnimationFrame(() => outlineCaptions(element));
}

// One outline per caption box that follows every line, instead of a separate rounded box per line.
// A line that wraps becomes several boxes (box-decoration-break: clone), which can't be styled one by one, so
// their rectangles are measured and joined into a single shape: rounded outer corners, rounded inner corners where
// a shorter line meets a longer one, and no border between lines. The background (with its blur) is clipped to that
// shape and the border is drawn along it; the lines' own background and border are hidden (.has-shape). Without
// this script the per-line boxes from svp-video.css still show. "Container" width keeps its single box.
// Chromium doesn’t cut the blur and color of the glass along clip-path, so a rectangle shows around the words. A mask does.
const leaky = Boolean(navigator.userAgentData);
let masks = 0;
const SVG_NS = "http://www.w3.org/2000/svg";
const point = value => Math.round(value * 100) / 100;
// Rectilinear outline of rows stacked top to bottom (each touches the next), clockwise from the top-left
function stackPolygon(rows) {
  const points = [[rows[0].l, rows[0].t], [rows[0].r, rows[0].t]];
  for (let index = 0; index < rows.length; index++) {
    points.push([rows[index].r, rows[index].b]);
    if (index + 1 < rows.length) points.push([rows[index + 1].r, rows[index].b]);
  }
  points.push([rows.at(-1).l, rows.at(-1).b]);
  for (let index = rows.length - 1; index > 0; index--) {
    points.push([rows[index].l, rows[index].t]);
    points.push([rows[index - 1].l, rows[index].t]);
  }
  // Drop repeated points and points in the middle of a straight edge
  let clean = points.filter((value, index) => { const next = points[(index + 1) % points.length]; return Math.hypot(next[0] - value[0], next[1] - value[1]) > 0.5; });
  clean = clean.filter((value, index) => {
    const before = clean[(index - 1 + clean.length) % clean.length], after = clean[(index + 1) % clean.length];
    return Math.abs((value[0] - before[0]) * (after[1] - value[1]) - (value[1] - before[1]) * (after[0] - value[0])) > 0.01;
  });
  return clean;
}
// A closed path through the points with each corner rounded (circle-like curves, smaller where edges are short)
function roundedPath(points, radius) {
  const count = points.length;
  if (count < 3) return "";
  const corners = points.map((corner, index) => {
    const before = points[(index - 1 + count) % count], after = points[(index + 1) % count];
    const inLength = Math.hypot(corner[0] - before[0], corner[1] - before[1]), outLength = Math.hypot(after[0] - corner[0], after[1] - corner[1]);
    const r = Math.max(0, Math.min(radius, inLength / 2, outLength / 2));
    const start = [corner[0] + (before[0] - corner[0]) * r / inLength, corner[1] + (before[1] - corner[1]) * r / inLength];
    const end = [corner[0] + (after[0] - corner[0]) * r / outLength, corner[1] + (after[1] - corner[1]) * r / outLength];
    const k = 0.5523; // control point distance of a quarter circle
    return { start, end, c1: [start[0] + (corner[0] - start[0]) * k, start[1] + (corner[1] - start[1]) * k], c2: [end[0] + (corner[0] - end[0]) * k, end[1] + (corner[1] - end[1]) * k] };
  });
  const xy = value => point(value[0]) + " " + point(value[1]);
  return "M " + xy(corners[0].start) + corners.map((corner, index) => " C " + xy(corner.c1) + " " + xy(corner.c2) + " " + xy(corner.end) + " L " + xy(corners[(index + 1) % count].start)).join("") + " Z";
}
function outlineBox(box, container) {
  box.querySelectorAll(":scope > .svp-cap-shape, :scope > .svp-cap-outline").forEach(node => node.remove());
  box.classList.remove("has-shape");
  const spans = [...box.querySelectorAll(":scope > .svp-cap-line > span")];
  if (container || !spans.length || !box.isConnected) return;
  const styles = getComputedStyle(spans[0]);
  const origin = box.getBoundingClientRect();
  if (!origin.width) return;
  const size = parseFloat(styles.fontSize) || 18;
  const radius = parseFloat(styles.borderTopLeftRadius) || 0;
  const border = styles.borderTopStyle === "none" ? 0 : parseFloat(styles.borderTopWidth) || 0;
  const rows = spans.flatMap(span => [...span.getClientRects()])
    .filter(rect => rect.width > 0.5 && rect.height > 0.5)
    .map(rect => ({ l: rect.left - origin.left, r: rect.right - origin.left, t: rect.top - origin.top, b: rect.bottom - origin.top }))
    .sort((a, b) => a.t - b.t || a.l - b.l);
  if (!rows.length) return;
  // Rows close together (wrapped lines, and the small gap between a cue's lines) join into one stack;
  // a big gap, or rows that don't overlap side to side, start a new shape
  const stacks = [[rows[0]]];
  for (const row of rows.slice(1)) {
    const stack = stacks.at(-1), last = stack.at(-1);
    if (row.t - last.b <= size * 0.5 && row.l < last.r - 1 && row.r > last.l + 1) {
      const middle = (Math.max(last.b, row.t) + Math.min(last.b, row.t)) / 2;
      last.b = middle; row.t = middle;
      stack.push(row);
    } else stacks.push([row]);
  }
  const shapePath = stacks.map(stack => roundedPath(stackPolygon(stack), radius)).join(" ");
  // The border is centered on a line half its width inside the edge, like a CSS border
  const half = border / 2;
  const strokePath = border ? stacks.map(stack => roundedPath(stackPolygon(stack.map((row, index) => ({
    l: row.l + half, r: row.r - half, t: index ? row.t : row.t + half, b: index === stack.length - 1 ? row.b - half : row.b,
  }))), Math.max(0, radius - half))).join(" ") : "";
  const shape = document.createElement("span");
  shape.className = "svp-cap-shape";
  shape.setAttribute("aria-hidden", "true");
  shape.style.clipPath = "path('" + shapePath + "')";
  const nodes = [shape];
  if (leaky) {
    const id = "svpCapMask" + ++masks;
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "svp-cap-outline");
    svg.setAttribute("width", "0");
    svg.setAttribute("height", "0");
    svg.innerHTML = `<mask id="${id}" maskUnits="userSpaceOnUse" x="-9" y="-9" width="9999" height="9999"><path fill="#fff" d="${shapePath}"/></mask>`;
    shape.style.mask = `url(#${id})`;
    nodes.push(svg);
  }
  if (strokePath) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "svp-cap-outline");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("width", String(point(origin.width)));
    svg.setAttribute("height", String(point(origin.height)));
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", strokePath);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", styles.borderTopColor);
    path.setAttribute("stroke-width", String(border));
    path.setAttribute("stroke-linejoin", "round");
    svg.append(path);
    nodes.push(svg);
  }
  box.prepend(...nodes);
  box.classList.add("has-shape");
}
function outlineCaptions(layer) {
  if (!layer?.querySelectorAll || typeof getComputedStyle !== "function") return;
  const container = layer.dataset?.width === "container";
  layer.querySelectorAll(".svp-cap-box").forEach(box => outlineBox(box, container));
}

// Cues without word timings still reveal word by word: each word gets a share of the cue by its length
const wordCache = new WeakMap();
const joinsPrevious = text => /^[,.!?;:%)\]}…'’、。！？]/u.test(text);
const progressiveHold = 1.2;
function estimatedWords(cue) {
  if (wordCache.has(cue)) return wordCache.get(cue);
  const parts = String(cue.text || "").trim().split(/\s+/u).filter(Boolean);
  const total = parts.reduce((sum, word) => sum + word.length + 1, 0) || 1;
  const span = Number.isFinite(cue.end) ? (cue.end - cue.start) * 0.85 : 0;
  let at = cue.start;
  const words = parts.map(word => { const item = { start: at, end: at + span * (word.length + 1) / total, text: word }; at = item.end; return item; });
  wordCache.set(cue, words);
  return words;
}

export class CaptionRenderer {
  constructor(layer, media) {
    this.layer = layer; this.media = media; this.track = null; this.signature = "";
    this.delay = 0; // seconds later than the video
    this.sample = ""; // shown when nothing is said, while someone changes how captions look
    // The outline follows the lines when the player (and so the caption size) changes or the font loads
    if (typeof ResizeObserver === "function") {
      let width = 0, height = 0;
      new ResizeObserver(([entry]) => {
        const box = entry.contentRect;
        if (Math.abs(box.width - width) < 0.5 && Math.abs(box.height - height) < 0.5) return;
        const reflow = Math.abs(box.width - width) >= 0.5;
        width = box.width; height = box.height;
        if (reflow && this.track && this.progressive()) this.refresh();
        else outlineCaptions(layer);
      }).observe(layer);
    }
    document.fonts?.ready?.then(() => { if (this.track) this.refresh(); else outlineCaptions(layer); });
    for (const type of ["seeking", "seeked", "timeupdate", "play", "pause", "ratechange", "loadedmetadata"]) media.addEventListener(type, () => this.schedule());
    this.schedule();
  }
  setTrack(track) {
    this.track = track?.cues?.length ? { ...track, cues: [...track.cues].sort((a, b) => a.start - b.start) } : null;
    let latestEnd = 0;
    this.indexedTrack = this.track;
    this.cueEnds = this.track?.cues.map(cue => (latestEnd = Math.max(latestEnd, cue.end))) || [];
    this.signature = null;
    this.lines = [];
    this.render();
    this.schedule();
  }
  schedule() {
    if (this.pending) return;
    this.pending = true;
    const next = () => { this.pending = false; this.render(); if (!this.media.paused && this.track) this.schedule(); };
    requestAnimationFrame(next);
  }
  progressive() { return this.track?.renderMode === "progressive" || !this.track?.renderMode && this.track?.kind === "auto"; }
  // The cues to show at time t, and how much of each
  visible(t) {
    const track = this.track;
    if (!track) return [];
    const progressive = this.progressive();
    const speech = [], tags = [];
    let latestSpeech = -1;
    let first = 0;
    if (track === this.indexedTrack) {
      let last = this.cueEnds.length;
      const cutoff = t - (progressive ? progressiveHold : 0);
      while (first < last) {
        const middle = Math.floor((first + last) / 2);
        if (this.cueEnds[middle] <= cutoff) first = middle + 1;
        else last = middle;
      }
    }
    for (let index = first; index < track.cues.length; index++) {
      const cue = track.cues[index];
      if (cue.start > t) break;
      const tag = cue.event || isTag(cue.text);
      const hold = progressive && !tag ? progressiveHold : 0;
      if (t >= cue.end + hold) continue;
      if (progressive && tag) { tags.push({ cue, text: cue.text }); continue; }
      if (!progressive) { speech.push({ cue, text: cue.text }); continue; }
      const words = cue.words?.length ? cue.words : estimatedWords(cue);
      let text = "";
      for (const word of words) {
        if (!Number.isFinite(word.start) || word.start > t) continue;
        text += (text && !joinsPrevious(word.text) ? " " : "") + word.text;
      }
      if (text) { speech.push({ cue, text }); latestSpeech = index; }
    }
    if (progressive && latestSpeech >= 0) {
      speech.length = 0;
      let nextStart = null;
      for (let index = latestSpeech; index >= 0 && speech.length < 3; index--) {
        const cue = track.cues[index];
        if (cue.event || isTag(cue.text)) continue;
        if (nextStart !== null && cue.end + progressiveHold < nextStart) break;
        let text = "";
        for (const word of cue.words?.length ? cue.words : estimatedWords(cue)) {
          if (!Number.isFinite(word.start) || word.start > t) continue;
          text += (text && !joinsPrevious(word.text) ? " " : "") + word.text;
        }
        if (!text) continue;
        speech.unshift({ cue, text });
        nextStart = cue.start;
      }
    }
    if (!tags.length) return speech;
    // Every sound at this moment shows together on one tag line (each tag once), however many there are
    const text = [...new Set(tags.flatMap(item => item.text.trim().match(/\[[^[\]]+\]/g) || [item.text.trim()]))].join(" ");
    return [{ cue: tags[0].cue, text, tag: true }, ...speech];
  }
  rollup(items, limit = 3) {
    const layer = this.layer;
    const probe = document.createElement("span");
    probe.className = "svp-cap-measure";
    layer.append(probe);
    const styles = getComputedStyle(layer);
    const size = parseFloat(styles.fontSize) || 18;
    const pad = parseFloat(styles.getPropertyValue("--svp-cap-pad")) || 0;
    const width = Math.max(1, layer.clientWidth * (parseFloat(styles.getPropertyValue("--svp-cap-max")) || 80) / 100 - pad * size * 2 - 8);
    const fits = text => { probe.textContent = text; return probe.getBoundingClientRect().width <= width; };
    const lines = [];
    for (const { cue, text, tag } of items) {
      let line = "";
      let lineIndex = 0;
      const push = () => { if (line) lines.push({ cue, text: line, tag, lineIndex: lineIndex++ }); line = ""; };
      for (const word of text.trim().split(/\s+/u)) {
        const joined = line ? line + " " + word : word;
        if (fits(joined)) { line = joined; continue; }
        push();
        if (fits(word)) { line = word; continue; }
        const letters = typeof Intl.Segmenter === "function"
          ? Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(word), item => item.segment)
          : Array.from(word);
        for (const letter of letters) {
          if (line && !fits(line + letter)) push();
          line += letter;
        }
      }
      push();
    }
    probe.remove();
    return lines.slice(-limit);
  }
  refresh() { this.signature = null; this.lines = []; this.render(); }
  render() {
    const t = this.media.currentTime - this.delay;
    let items = this.visible(t);
    if (!items.length && this.sample) items = [{ cue: this.sampleCue ||= { start: 0, end: 0 }, text: this.sample }];
    const signature = items.map(item => item.cue.start + ":" + item.text).join("|");
    if (signature === this.signature) return;
    this.signature = signature;
    const progressive = this.progressive();
    this.layer.dataset.mode = progressive ? "progressive" : "instant";
    if (!items.length) { this.layer.replaceChildren(); this.layer.hidden = true; this.lines = []; this.rows = []; this.groups = new Map(); return; }
    this.layer.hidden = false;
    // Speech rolls up to three lines; sound tags are never rolled off, so no sound is hidden by speech
    if (progressive) items = [...this.rollup(items.filter(item => item.tag), Infinity), ...this.rollup(items.filter(item => !item.tag))];
    const lines = items.filter(item => !item.tag).map(item => item.text);
    const rolls = progressive && !this.media.seeking && this.lines?.length >= 2 && lines.length === this.lines.length &&
      !lines[0].startsWith(this.lines[0]);
    const speechStart = items.findIndex(item => !item.tag);
    this.lines = lines;
    const groups = new Map();
    const rows = [];
    const previousRows = this.rows || [];
    for (const item of items) {
      // Auto and edited auto captions: always left-aligned, wherever the container sits
      const cue = item.cue;
      const custom = !progressive && this.layer.dataset.override !== "true" && (cue.position || cue.align || Number.isFinite(cue.x));
      const key = custom ? [cue.position || "bottom", cue.align || "center", cue.x ?? "", cue.y ?? ""].join("/") : "default";
      if (!groups.has(key)) {
        const box = this.groups?.get(key) || document.createElement("div");
        box.className = "svp-cap-box";
        if (custom) {
          box.classList.add("is-positioned");
          box.dataset.position = cue.position || "bottom";
          box.style.textAlign = cue.align || "center";
          if (cue.position === "custom" && Number.isFinite(cue.y)) box.style.setProperty("--y", cue.y + "%");
          if (cue.position === "custom" && Number.isFinite(cue.x)) box.style.setProperty("--x", cue.x + "%");
        } else box.style.textAlign = progressive ? "left" : "center";
        groups.set(key, box);
      }
      const tag = Boolean(item.tag || cue.event || isTag(cue.text));
      const index = item.lineIndex || 0;
      const line = previousRows.find(row => row.cue === cue && row.index === index && row.tag === tag)?.node || document.createElement("div");
      line.className = "svp-cap-line";
      if (tag) line.classList.add("is-tag");
      const span = line.firstElementChild || document.createElement("span");
      span.dir = "auto";
      span.lang = this.track?.language || "";
      const text = (cue.speaker && !progressive ? cue.speaker + ": " : "") + item.text;
      if (span.textContent !== text) span.textContent = text;
      if (!span.parentNode) line.append(span);
      groups.get(key).append(line);
      rows.push({ cue, index, tag, node: line });
    }
    for (const row of previousRows) if (!rows.some(item => item.node === row.node)) row.node.remove();
    for (const [key, box] of this.groups || []) if (!groups.has(key)) box.remove();
    this.groups = groups;
    this.rows = rows;
    let position = 0;
    for (const box of groups.values()) {
      const current = this.layer.children[position++];
      if (current !== box) this.layer.insertBefore(box, current || null);
    }
    outlineCaptions(this.layer);
    // The page can keep the boxes inside the video (the player does), measured before any roll-up animation
    this.onRender?.();
    if (rolls && !window.SVPSettings.calm()) {
      // Only the speech lines roll; the sound tag line above them stays put
      const lineNodes = [...(this.layer.firstElementChild?.querySelectorAll(".svp-cap-line") || [])].slice(Math.max(0, speechStart));
      for (const node of lineNodes) node.animate([{ transform: "translateY(0.8lh)", opacity: 0.7 }, { transform: "translateY(0)", opacity: 1 }], { duration: 170, easing: "ease-out" });
    }
  }
}
