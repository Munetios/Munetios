/*!
 * SuperVidPlayer captions (svp-captions.js): formats, validation and rendering.
 *
 * Track types (rendering mode is stored apart from the Auto-generated label):
 *   automatic          renderMode "progressive", autoLabel true   left-aligned, words appear as spoken
 *   edited automatic   renderMode "progressive", autoLabel false  same rendering, no Auto-generated label
 *   user-created       renderMode "instant"                       whole cue at its start, any alignment/position
 * Sound tags ([Music], [Applause]...) always appear whole, at once.
 * Everything follows the media element's currentTime, so seeking and any playback speed stay in sync.
 */
(function (root) {
  "use strict";

  // ------------------------------------------------------------------ time
  function parseTime(value) {
    const match = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(String(value).trim());
    if (!match) return NaN;
    return (Number(match[1]) || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number((match[4] || "0").padEnd(3, "0")) / 1000;
  }
  function formatTime(seconds, separator = ".", hours = true) {
    const ms = Math.max(0, Math.round(seconds * 1000));
    const parts = [Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60].map(n => String(n).padStart(2, "0"));
    const h = Math.floor(ms / 3600000);
    return (hours || h ? String(h).padStart(2, "0") + ":" : "") + parts.join(":") + separator + String(ms % 1000).padStart(3, "0");
  }
  const strip = value => String(value).replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ");
  const isTag = text => /^\[[^\]]{1,40}\]$/.test(String(text).trim());

  // ------------------------------------------------------------------ import
  function parseSrt(text) {
    const cues = [];
    for (const block of String(text).replace(/\r/g, "").split(/\n{2,}/)) {
      const lines = block.trim().split("\n");
      const timing = lines.findIndex(line => line.includes("-->"));
      if (timing < 0) continue;
      const [start, end] = lines[timing].split("-->").map(part => parseTime(part.trim().split(/\s+/)[0]));
      const body = lines.slice(timing + 1).join("\n");
      const cue = { start, end, text: strip(body.replace(/\{\\an\d\}/g, "")).trim() };
      const align = /\{\\an(\d)\}/.exec(body);
      if (align) Object.assign(cue, anPosition(Number(align[1])));
      if (Number.isFinite(start) && end > start && cue.text.trim()) cues.push(cue);
    }
    return cues;
  }
  function parseVtt(text) {
    const cues = [];
    const blocks = String(text).replace(/\r/g, "").replace(/^\uFEFF/, "").split(/\n{2,}/);
    for (const block of blocks) {
      const lines = block.trim().split("\n");
      const timing = lines.findIndex(line => line.includes("-->"));
      if (timing < 0 || /^(?:NOTE|STYLE|REGION)\b/.test(lines[0])) continue;
      const [startText, rest] = lines[timing].split("-->");
      const [endText, ...settings] = rest.trim().split(/\s+/);
      const cue = { start: parseTime(startText), end: parseTime(endText), text: strip(lines.slice(timing + 1).join("\n")) };
      const speaker = /<v(?:\.[^\s>]+)?\s+([^>]+)>/.exec(lines.slice(timing + 1).join("\n"));
      if (speaker) cue.speaker = speaker[1].trim();
      for (const setting of settings) {
        const [name, value] = setting.split(":");
        if (name === "align" && ["left", "start"].includes(value)) cue.align = "left";
        else if (name === "align" && ["right", "end"].includes(value)) cue.align = "right";
        else if (name === "align" && ["center", "middle"].includes(value)) cue.align = "center";
        else if (name === "line" && value.endsWith("%")) { cue.y = Number.parseFloat(value); cue.position = "custom"; }
        else if (name === "position" && value.includes("%")) { cue.x = Number.parseFloat(value); cue.position = "custom"; }
      }
      // Karaoke-style timestamps (<00:00:01.400>) become word timings
      const raw = lines.slice(timing + 1).join(" ");
      if (/<\d{2}:\d{2}[:.]/.test(raw)) {
        const words = [];
        let at = cue.start;
        for (const part of raw.split(/(<\d[\d:.]*>)/)) {
          const stamp = /^<([\d:.]+)>$/.exec(part);
          if (stamp) { at = parseTime(stamp[1]); continue; }
          for (const word of strip(part).split(/\s+/).filter(Boolean)) words.push({ start: at, end: cue.end, text: word });
        }
        words.forEach((word, index) => { word.end = words[index + 1]?.start ?? cue.end; });
        if (words.length) cue.words = words;
      }
      if (Number.isFinite(cue.start) && cue.end > cue.start && cue.text.trim()) cues.push(cue);
    }
    return cues;
  }
  function anPosition(an) {
    const column = (an - 1) % 3, row = Math.floor((an - 1) / 3);
    return { align: ["left", "center", "right"][column], position: ["bottom", "middle", "top"][row] };
  }
  function parseAss(text) {
    const cues = [];
    let format = null;
    let width = 384, height = 288;
    for (const line of String(text).replace(/\r/g, "").split("\n")) {
      if (/^PlayResX:/i.test(line)) width = Number(line.split(":")[1]) || width;
      if (/^PlayResY:/i.test(line)) height = Number(line.split(":")[1]) || height;
      if (/^Format:/i.test(line) && !format) { const fields = line.slice(7).split(",").map(item => item.trim().toLowerCase()); if (fields.includes("text")) format = fields; continue; }
      if (!/^Dialogue:/i.test(line)) continue;
      const fields = format || ["layer", "start", "end", "style", "name", "marginl", "marginr", "marginv", "effect", "text"];
      const values = line.slice(9).split(",");
      const item = {};
      fields.forEach((field, index) => { item[field] = index === fields.length - 1 ? values.slice(index).join(",") : values[index]?.trim(); });
      const body = item.text || "";
      const cue = { start: parseTime(item.start), end: parseTime(item.end), text: body.replace(/\{[^}]*\}/g, "").replace(/\\N/gi, "\n").replace(/\\h/g, " ").trim() };
      if (item.name) cue.speaker = item.name;
      const an = /\\an(\d)/.exec(body);
      if (an) Object.assign(cue, anPosition(Number(an[1])));
      const pos = /\\pos\(([\d.]+),([\d.]+)\)/.exec(body);
      if (pos) Object.assign(cue, { position: "custom", x: Math.min(100, Number(pos[1]) / width * 100), y: Math.min(100, Number(pos[2]) / height * 100) });
      if (Number.isFinite(cue.start) && cue.end > cue.start && cue.text) cues.push(cue);
    }
    return cues;
  }
  function parseJson(text) {
    const data = JSON.parse(text);
    const list = Array.isArray(data) ? data : data.cues;
    if (!Array.isArray(list)) throw new Error("invalid");
    return list.map(cue => ({ ...cue, start: Number(cue.start), end: Number(cue.end), text: String(cue.text || "") })).filter(cue => Number.isFinite(cue.start) && cue.end > cue.start);
  }
  function detect(name, text) {
    const extension = String(name).split(".").pop().toLowerCase();
    if (["ass", "ssa"].includes(extension)) return "ass";
    if (["json", "vtt", "srt"].includes(extension)) return extension;
    if (/^\uFEFF?WEBVTT/.test(text)) return "vtt";
    if (/^\s*\[Script Info\]/m.test(text)) return "ass";
    if (/^\s*[[{]/.test(text)) return "json";
    return "srt";
  }
  function parse(name, text) {
    const format = detect(name, text);
    const cues = { json: parseJson, vtt: parseVtt, ass: parseAss, srt: parseSrt }[format](text);
    if (!cues.length) throw new Error("empty");
    return { format, cues: cues.sort((a, b) => a.start - b.start) };
  }

  // ------------------------------------------------------------------ export
  function toVtt(cues) {
    return "WEBVTT\n\n" + cues.map((cue, index) => {
      const settings = [];
      if (cue.align) settings.push("align:" + ({ left: "start", right: "end", center: "center" })[cue.align]);
      if (cue.position === "custom" && Number.isFinite(cue.y)) settings.push("line:" + cue.y.toFixed(1) + "%");
      if (cue.position === "custom" && Number.isFinite(cue.x)) settings.push("position:" + cue.x.toFixed(1) + "%");
      if (cue.position === "top") settings.push("line:5%");
      if (cue.position === "middle") settings.push("line:50%");
      let body = cue.speaker ? "<v " + cue.speaker + ">" + cue.text : cue.text;
      if (cue.words?.length) body = cue.words.map((word, i) => (i ? "<" + formatTime(word.start) + ">" : "") + word.text).join(" ");
      return (index + 1) + "\n" + formatTime(cue.start) + " --> " + formatTime(cue.end) + (settings.length ? " " + settings.join(" ") : "") + "\n" + body.replace(/-->/g, "→");
    }).join("\n\n") + "\n";
  }
  function toSrt(cues) {
    const an = cue => { const row = { top: 2, middle: 1 }[cue.position] ?? 0, column = { left: 0, right: 2 }[cue.align] ?? 1; return row || column !== 1 ? "{\\an" + (row * 3 + column + 1) + "}" : ""; };
    return cues.map((cue, index) => (index + 1) + "\n" + formatTime(cue.start, ",") + " --> " + formatTime(cue.end, ",") + "\n" + an(cue) + cue.text).join("\n\n") + "\n";
  }
  function toAss(cues) {
    const time = seconds => { const cs = Math.round(seconds * 100); return Math.floor(cs / 360000) + ":" + String(Math.floor(cs / 6000) % 60).padStart(2, "0") + ":" + String(Math.floor(cs / 100) % 60).padStart(2, "0") + "." + String(cs % 100).padStart(2, "0"); };
    const header = "[Script Info]\nScriptType: v4.00+\nPlayResX: 1920\nPlayResY: 1080\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, Italic, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV\nStyle: Default,Munetios UI v4 Font,64,&H00FFFFFF,&H00000000,&H80000000,0,0,3,2,0,2,60,60,50\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n";
    return header + cues.map(cue => {
      let tags = "";
      if (cue.position === "custom" && Number.isFinite(cue.x) && Number.isFinite(cue.y)) tags = "{\\pos(" + Math.round(cue.x * 19.2) + "," + Math.round(cue.y * 10.8) + ")}";
      else if (cue.align || cue.position) { const row = { top: 2, middle: 1 }[cue.position] ?? 0, column = { left: 0, right: 2 }[cue.align] ?? 1; tags = "{\\an" + (row * 3 + column + 1) + "}"; }
      return "Dialogue: 0," + time(cue.start) + "," + time(cue.end) + ",Default," + (cue.speaker || "") + ",0,0,0,," + tags + cue.text.replace(/\n/g, "\\N");
    }).join("\n") + "\n";
  }
  function toJson(cues, meta = {}) {
    return JSON.stringify({ format: "supervidplayer-captions", version: 1, ...meta, cues }, null, 2);
  }
  function serialize(format, cues, meta) {
    return { vtt: toVtt, srt: toSrt, ass: toAss, json: c => toJson(c, meta) }[format](cues);
  }

  // ------------------------------------------------------------------ validation (warnings for the editor)
  function validate(cues, duration = Infinity) {
    const warnings = [];
    cues.forEach((cue, index) => {
      if (!(cue.end > cue.start) || cue.start < 0) warnings.push({ index, type: "timing" });
      else if (cue.end > duration + 0.05) warnings.push({ index, type: "pastEnd" });
      const length = cue.end - cue.start, characters = String(cue.text).replace(/\s+/g, "").length;
      if (!cue.event && (length < 0.7 || characters / Math.max(0.1, length) > 25)) warnings.push({ index, type: "unreadable" });
      if (/<[a-z/][^>]*>|\{\\/i.test(cue.text)) warnings.push({ index, type: "formatting" });
      const previous = cues[index - 1];
      if (previous && cue.start < previous.end - 0.01 && !cue.event && !previous.event && cue.position === previous.position && cue.y === previous.y) warnings.push({ index, type: "overlap" });
      for (const word of cue.words || []) if (word.start < cue.start - 0.01 || word.end > cue.end + 0.01 || word.end < word.start) { warnings.push({ index, type: "wordTiming" }); break; }
    });
    return warnings;
  }

  // Edited automatic text: keep existing word timings where words match, spread changed words over the gaps
  function realignWords(cue, text) {
    const old = cue.words || [];
    const words = String(text).trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const result = [];
    let cursor = 0;
    for (const [index, word] of words.entries()) {
      const match = old.findIndex((item, i) => i >= cursor && item.text === word);
      if (match >= 0 && match - cursor < 3) { result.push({ ...old[match] }); cursor = match + 1; }
      else result.push({ text: word, start: NaN, end: NaN, index });
    }
    // Fill unknown timings between known neighbors
    for (let i = 0; i < result.length; i++) {
      if (Number.isFinite(result[i].start)) continue;
      let j = i;
      while (j < result.length && !Number.isFinite(result[j].start)) j++;
      const from = i ? result[i - 1].end : cue.start, to = j < result.length ? result[j].start : cue.end;
      const step = Math.max(0.05, (to - from) / (j - i));
      for (let k = i; k < j; k++) { result[k].start = from + step * (k - i); result[k].end = Math.min(cue.end, from + step * (k - i + 1)); delete result[k].index; }
      i = j - 1;
    }
    return result.map(word => ({ start: Math.max(cue.start, word.start), end: Math.min(cue.end, Math.max(word.start, word.end)), text: word.text }));
  }

  // ------------------------------------------------------------------ rendering
  const fonts = {
    munetios: '"Munetios UI v4 Font", system-ui, sans-serif', system: "system-ui, sans-serif", sans: "Arial, Helvetica, sans-serif",
    serif: "Georgia, 'Times New Roman', serif", mono: "ui-monospace, Menlo, Consolas, monospace", rounded: 'ui-rounded, "SF Pro Rounded", "Munetios UI v4 Font", sans-serif',
    casual: '"Comic Sans MS", "Chalkboard SE", "Comic Neue", cursive', accessible: '"Atkinson Hyperlegible", Verdana, Tahoma, sans-serif',
  };
  const variableFonts = new Set(["munetios"]);
  function rgba(hex, alpha) {
    const value = /^#([0-9a-f]{6})$/i.exec(hex || "") ? hex.slice(1) : "000000";
    return "rgba(" + [0, 2, 4].map(i => parseInt(value.slice(i, i + 2), 16)).join(",") + "," + Math.max(0, Math.min(1, alpha)) + ")";
  }
  // Viewer appearance -> CSS custom properties on the caption layer
  function applyStyle(element, style) {
    const s = style?.preset === "classic" && style.font === "sans" ? { ...style, font: "munetios" } : style || {};
    const set = (name, value) => element.style.setProperty(name, value);
    set("--svp-cap-font", s.font === "custom" && s.customFont ? '"' + String(s.customFont).replace(/["\\]/g, "") + '", system-ui, sans-serif' : fonts[s.font] || fonts.munetios);
    set("--svp-cap-scale", String((s.size || 100) / 100));
    set("--svp-cap-weight", String(variableFonts.has(s.font || "munetios") ? s.weight ?? 380 : Math.round((s.weight ?? 400) / 100) * 100));
    set("--svp-cap-spacing", (s.letterSpacing || 0) / 100 + "em");
    set("--svp-cap-line", String((s.lineHeight || 135) / 100));
    set("--svp-cap-color", rgba(s.color || "#FFFFFF", (s.opacity ?? 100) / 100));
    const shadow = s.shadow ? "0 0.06em 0.18em " + rgba("#000000", (s.shadowIntensity ?? 60) / 100) : "none";
    set("--svp-cap-shadow", shadow);
    set("--svp-cap-stroke", s.outline ? (s.outlineWidth ?? 2) / 16 + "em " + (s.outlineColor || "#000000") : "0 transparent");
    const appearance = s.appearance || "solid";
    let background = "transparent", filter = "none", border = "none";
    if (appearance === "transparent") background = rgba(s.background, 0.2);
    if (appearance === "solid") background = rgba(s.background, (s.backgroundOpacity ?? 50) / 100);
    if (appearance === "liquid" || appearance === "frosted") {
      const alpha = Math.min(0.5, Math.max(0.01, (s.glassOpacity ?? 30) / 100 + (appearance === "frosted" ? 0.12 : 0)));
      background = appearance === "frosted" ? "linear-gradient(" + rgba("#FFFFFF", Math.min(0.5, alpha * 0.6)) + "," + rgba(s.glassTint, alpha) + ")" : rgba(s.glassTint, alpha);
      filter = "blur(" + Math.min(2, s.glassBlur ?? 2) + "px) saturate(" + (s.glassSaturation ?? 180) + "%) brightness(" + (s.glassBrightness ?? 100) / 100 + ")";
      border = "1px solid " + rgba("#FFFFFF", appearance === "frosted" ? 0.32 : 0.22);
    }
    if ((s.borderWidth || 0) > 0 && (s.borderOpacity || 0) > 0) border = s.borderWidth + "px solid " + rgba(s.borderColor, s.borderOpacity / 100);
    set("--svp-cap-bg", background);
    set("--svp-cap-backdrop", filter);
    set("--svp-cap-border", border);
    set("--svp-cap-pad", appearance === "none" ? "0" : (s.padding ?? 8) / 16 + "em");
    set("--svp-cap-radius", (s.radius ?? 14) + "px");
    set("--svp-cap-max", (s.maxWidth || 80) + "%");
    set("--svp-cap-margin", (s.safeMargin ?? 5) + "%");
    set("--svp-cap-dx", (s.offsetX || 0) + "%");
    set("--svp-cap-dy", (s.offsetY || 0) + "%");
    element.dataset.placement = s.placement || "bottom";
    element.dataset.width = s.backgroundWidth || "line";
    element.dataset.override = String(Boolean(s.override));
  }

  // Cues without word timings still reveal word by word: each word gets a share of the cue by its length
  const wordCache = new WeakMap();
  function estimatedWords(cue) {
    if (wordCache.has(cue)) return wordCache.get(cue);
    const parts = String(cue.text || "").trim().split(/\s+/u).filter(Boolean);
    const total = parts.reduce((sum, word) => sum + word.length + 1, 0) || 1;
    const span = Math.max(0.1, (cue.end - cue.start) * 0.85);
    let at = cue.start;
    const words = parts.map(word => { const item = { start: at, end: at + span * (word.length + 1) / total, text: word }; at = item.end; return item; });
    wordCache.set(cue, words);
    return words;
  }

  class CaptionRenderer {
    constructor(layer, media) {
      this.layer = layer; this.media = media; this.track = null; this.signature = "";
      this.frame = this.frame.bind(this);
      for (const type of ["seeked", "timeupdate", "play", "ratechange", "loadedmetadata"]) media.addEventListener(type, () => this.schedule());
      this.schedule();
    }
    setTrack(track) { this.track = track && track.cues?.length ? track : null; this.signature = null; this.lines = []; this.render(); }
    schedule() {
      if (this.pending) return;
      this.pending = true;
      const next = () => { this.pending = false; this.render(); if (!this.media.paused && this.track) this.schedule(); };
      if (this.media.requestVideoFrameCallback && !this.media.paused) this.media.requestVideoFrameCallback(next);
      else requestAnimationFrame(next);
    }
    frame() { this.render(); }
    progressive() { return this.track?.renderMode === "progressive" || !this.track?.renderMode && this.track?.kind === "auto"; }
    // The cues to show at time t, and how much of each
    visible(t) {
      const track = this.track;
      if (!track) return [];
      const progressive = this.progressive();
      const shown = [];
      for (const cue of track.cues) {
        if (cue.start > t) break;
        // Progressive cues stay up a little after their last word, until the next line starts
        const hold = progressive && !cue.event ? 0.8 : 0;
        if (t >= cue.end + hold) continue;
        if (cue.event || isTag(cue.text) || !progressive) { shown.push({ cue, text: cue.text }); continue; }
        const words = cue.words?.length ? cue.words : estimatedWords(cue);
        const text = words.filter(word => word.start <= t).map(word => word.text).join(" ").replace(/\s+([,.!?;:%)\]}…'’])/g, "$1");
        if (text) shown.push({ cue, text });
      }
      return shown;
    }
    rollup(items) {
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
      for (const { cue, text } of items) {
        let line = "";
        const push = () => { if (line) lines.push({ cue, text: line }); line = ""; };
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
      return lines.slice(-2);
    }
    refresh() { this.signature = null; this.lines = []; this.render(); }
    render() {
      const t = this.media.currentTime;
      let items = this.visible(t);
      const signature = items.map(item => item.cue.start + ":" + item.text).join("|");
      if (signature === this.signature) return;
      this.signature = signature;
      const progressive = this.progressive();
      this.layer.dataset.mode = progressive ? "progressive" : "instant";
      this.layer.replaceChildren();
      if (!items.length) { this.layer.hidden = true; this.lines = []; return; }
      this.layer.hidden = false;
      if (progressive) items = this.rollup(items);
      const lines = items.map(item => item.text);
      const rolls = progressive && !this.media.seeking && this.lines?.length === 2 && lines.length === 2 &&
        !lines[0].startsWith(this.lines[0]);
      this.lines = lines;
      const groups = new Map();
      for (const item of items) {
        // Auto and edited auto captions: always left-aligned, wherever the container sits
        const cue = item.cue;
        const custom = !progressive && this.layer.dataset.override !== "true" && (cue.position || cue.align || Number.isFinite(cue.x));
        const key = custom ? [cue.position || "bottom", cue.align || "center", cue.x ?? "", cue.y ?? ""].join("/") : "default";
        if (!groups.has(key)) {
          const box = document.createElement("div");
          box.className = "svp-cap-box";
          if (this.layer.classList.contains("is-draggable")) box.title = root.MunetiosExpressive?.t?.("svpCapDragHint") || "";
          if (custom) {
            box.classList.add("is-positioned");
            box.dataset.position = cue.position || "bottom";
            box.style.textAlign = cue.align || "center";
            if (cue.position === "custom" && Number.isFinite(cue.y)) box.style.setProperty("--y", cue.y + "%");
            if (cue.position === "custom" && Number.isFinite(cue.x)) box.style.setProperty("--x", cue.x + "%");
          } else box.style.textAlign = progressive ? "left" : "center";
          groups.set(key, box);
        }
        const line = document.createElement("div");
        line.className = "svp-cap-line";
        if (cue.event || isTag(cue.text)) line.classList.add("is-tag");
        const span = document.createElement("span");
        span.textContent = (cue.speaker && !progressive ? cue.speaker + ": " : "") + item.text;
        line.append(span);
        groups.get(key).append(line);
      }
      this.layer.append(...groups.values());
      if (rolls && !matchMedia("(prefers-reduced-motion: reduce)").matches && !document.documentElement.hasAttribute("data-svp-reduce-motion")) {
        this.layer.firstElementChild?.animate([{ transform: "translateY(0.8lh)", opacity: 0.7 }, { transform: "translateY(0)", opacity: 1 }], { duration: 170, easing: "ease-out" });
      }
    }
  }

  const api = { parseTime, formatTime, parse, detect, serialize, toVtt, toSrt, toAss, toJson, validate, realignWords, applyStyle, CaptionRenderer, isTag, fonts, variableFonts };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.SVPCaptions = api;
})(globalThis);
