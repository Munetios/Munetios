/*!
 * SuperVidPlayer caption editor (svp-caption-editor.js), used by step 3 (Captions & chapters) of the upload and edit dialog.
 *   SVPCaptionEditor.mount(host, { video, track, request, onSaved })  /  unmount()
 * Automatic tracks: word-level text and timing (saving makes them "edited": no Auto-generated label, still progressive).
 * Manual tracks: whole cues, with alignment and drag-to-place positioning on the preview.
 */
(function () {
  "use strict";
  if (window.SVPCaptionEditor) return;
  const ui = window.MunetiosExpressive;
  const { h } = window.SVPPosts;
  const C = window.SVPCaptions;
  let state = null;

  const fmt = seconds => C.formatTime(seconds, ".", false);
  const parse = value => { const text = String(value).trim(); return C.parseTime(text.split(":").length === 2 ? "0:" + text : text.includes(":") ? text : "0:00:" + text); };

  function mount(host, { video, track, request, onSaved, showWaveform = true, previewSource = video.previewSrc || "/api/supervidplayer/media/" + encodeURIComponent(video.id) + "/download.mp4" }) {
    unmount();
    const auto = track.kind === "auto";
    state = { host, video, track, request, onSaved, cues: structuredClone(track.cues || []), selected: 0, history: [], future: [], zoom: 40, dirty: false, controller: new AbortController() };
    const s = state;
    const signal = s.controller.signal;
    // ---------- layout
    const preview = h("div", { class: "svp-cap-preview" });
    const player = new window.SVPPlayer(preview, { editorPreview: true });
    s.player = player;
    const media = player.media;
    const positioner = h("div", { class: "svp-cap-position", hidden: auto });
    preview.append(positioner);
    positioner.addEventListener("click", event => event.stopPropagation(), { signal });
    positioner.addEventListener("dblclick", event => event.stopPropagation(), { signal });
    const previewTrack = { language: track.language, kind: track.kind, renderMode: auto ? "progressive" : "instant", cues: s.cues };
    const status = h("span", { class: "svp-autosave", role: "status" });
    const button = (key, icon, handler, classes = "mx-btn mx-btn-tonal", label) => { const node = h("button", { type: "button", class: classes, label: label || null }, [ui.icon(icon), key ? h("span", { i18n: key }) : null]); node.addEventListener("click", handler); return node; };
    const undo = button(null, "undo-2", () => step(-1), "mx-icon-btn", "undo");
    const redo = button(null, "redo-2", () => step(1), "mx-icon-btn", "editorRedo");
    const findInput = h("input", { type: "search", class: "svp-style-input", placeholder: ui.t("editorFind") });
    const replaceInput = h("input", { type: "text", class: "svp-style-input", placeholder: ui.t("editorReplace") });
    const findCount = h("span", { class: "mu-muted", role: "status" });
    const replaceAll = button("editorReplaceAll", "replace", () => {
      const needle = findInput.value;
      if (!needle) return;
      snapshot();
      const pattern = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
      for (const cue of s.cues) {
        if (!pattern.test(cue.text)) continue;
        cue.text = cue.text.replace(pattern, replaceInput.value);
        if (auto && !cue.event) cue.words = C.realignWords(cue, cue.text);
      }
      changed(true);
    });
    findInput.addEventListener("input", () => { const needle = findInput.value.toLowerCase(); findCount.textContent = needle ? ui.t("editorMatches", { n: s.cues.filter(cue => cue.text.toLowerCase().includes(needle)).length }) : ""; renderList(); });
    const importInput = h("input", { type: "file", accept: ".srt,.vtt,.ass,.ssa,.json", hidden: true });
    importInput.addEventListener("change", async () => {
      const file = importInput.files[0];
      importInput.value = "";
      if (!file) return;
      try { const parsed = C.parse(file.name, await file.text()); snapshot(); s.cues = parsed.cues; s.selected = 0; changed(true); }
      catch { ui.toast(ui.t("errCaptionsImport"), { type: "error" }); }
    });
    const timeline = h("div", { class: "svp-cap-timeline", tabindex: "0", label: "editorTimeline" });
    const inner = h("div", { class: "svp-cap-timeline-inner" });
    const wave = h("canvas", { class: "svp-cap-wave", "aria-hidden": "true" });
    const playhead = h("span", { class: "svp-cap-playhead" });
    inner.append(wave, playhead);
    timeline.append(inner);
    const list = h("ol", { class: "svp-cue-list" });
    const warnings = h("p", { class: "svp-cue-warnings", role: "status" });
    const align = !auto ? h("div", { class: "svp-toolbar" }, [
      ...["left", "center", "right"].map(value => button(null, "align-" + value, () => setCue({ align: value }), "mx-icon-btn", "editorAlign_" + value)),
      ...["top", "middle", "bottom"].map(value => button("editorPosition_" + value, value === "top" ? "arrow-up-to-line" : value === "bottom" ? "arrow-down-to-line" : "move", () => setCue({ position: value, x: undefined, y: undefined }), "mx-btn mx-btn-sm")),
      h("span", { class: "mu-muted", i18n: "editorDragHint" }),
    ]) : null;
    const zoomIn = button(null, "zoom-in", () => { s.zoom = Math.min(400, s.zoom * 1.5); renderTimeline(); }, "mx-icon-btn", "editorZoomIn");
    const zoomOut = button(null, "zoom-out", () => { s.zoom = Math.max(4, s.zoom / 1.5); renderTimeline(); }, "mx-icon-btn", "editorZoomOut");
    const saveDraft = button("captionsSaveDraft", "save", () => save(false));
    const publish = button("captionsPublish", "upload", () => save(true), "mx-btn mx-btn-filled");
    const close = button(null, "x", () => unmount(), "mx-icon-btn", "close");
    host.replaceChildren(h("section", { class: "svp-editor-card mx-card svp-cap-editor" }, [
      h("div", { class: "svp-page-head" }, [h("h2", { text: ui.t("editorTitle", { language: window.SVPPlayerTools.languageName(track.language), type: ui.t(auto ? (track.origin === "edited" ? "captionsTypeEdited" : "captionsTypeAuto") : "captionsTypeManual") }) }), h("div", { class: "svp-toolbar" }, [status, close])]),
      h("div", { class: "svp-toolbar" }, [undo, redo, button("captionsImport", "file-up", () => importInput.click()), importInput, saveDraft, publish]),
      h("div", { class: "svp-cap-editor-top" }, [h("div", { class: "svp-editor-main" }, [preview, align]), h("div", { class: "svp-editor-main" }, [
        h("div", { class: "svp-toolbar" }, [findInput, replaceInput, replaceAll, findCount]),
        h("div", { class: "svp-toolbar" }, [button("editorAddCue", "plus", () => addCue()), button("editorSplit", "split", () => split()), button("editorMerge", "merge", () => merge()), button("delete", "trash-2", () => removeCue(), "mx-btn")]),
        warnings,
      ])]),
      h("div", { class: "svp-toolbar" }, [zoomOut, zoomIn, h("span", { class: "mu-muted", i18n: "editorTimelineHelp" })]),
      timeline, list,
    ]));
    ui.translate(host); ui.enhance(host);
    if (previewSource) void player.load({ video, source: { kind: "progressive", url: previewSource }, tracks: [previewTrack], defaultCaptions: true });
    else player.setTracks([previewTrack], true);

    // ---------- history
    function snapshot() { s.history.push(JSON.stringify(s.cues)); s.future = []; }
    function step(direction) {
      const from = direction < 0 ? s.history : s.future, to = direction < 0 ? s.future : s.history;
      if (!from.length) return;
      to.push(JSON.stringify(s.cues));
      s.cues = JSON.parse(from.pop());
      s.selected = Math.min(s.selected, s.cues.length - 1);
      changed(false);
    }
    function changed(dirty = true) {
      if (dirty) s.dirty = true;
      s.cues.sort((a, b) => a.start - b.start);
      undo.disabled = !s.history.length; redo.disabled = !s.future.length;
      previewTrack.cues = s.cues;
      if (player.captionsOn) player.renderer.setTrack(previewTrack);
      renderList(); renderTimeline(); renderPositioner();
      status.textContent = s.dirty ? ui.t("editorUnsaved") : "";
    }
    function setCue(patch) {
      const cue = s.cues[s.selected];
      if (!cue) return;
      snapshot();
      for (const [key, value] of Object.entries(patch)) { if (value === undefined) delete cue[key]; else cue[key] = value; }
      changed();
    }
    // ---------- cue operations
    function addCue() {
      snapshot();
      const t = media.currentTime || (s.cues.at(-1)?.end ?? 0);
      const cue = { start: t, end: Math.min(t + 2, video.durationSeconds || t + 2), text: auto ? "…" : ui.t("editorNewCue") };
      if (auto) cue.words = [{ start: cue.start, end: cue.end, text: cue.text }];
      s.cues.push(cue);
      s.cues.sort((a, b) => a.start - b.start);
      s.selected = s.cues.indexOf(cue);
      changed();
      list.querySelector(".svp-cue.is-selected textarea")?.focus();
    }
    function split() {
      const cue = s.cues[s.selected];
      if (!cue) return;
      const t = media.currentTime > cue.start && media.currentTime < cue.end ? media.currentTime : (cue.start + cue.end) / 2;
      snapshot();
      let first, second;
      if (auto && cue.words?.length > 1) {
        const before = cue.words.filter(word => word.start < t), after = cue.words.filter(word => word.start >= t);
        if (!before.length || !after.length) { s.history.pop(); return; }
        first = { ...cue, end: before.at(-1).end, words: before, text: before.map(word => word.text).join(" ") };
        second = { ...cue, start: after[0].start, words: after, text: after.map(word => word.text).join(" ") };
      } else {
        const words = cue.text.split(/\s+/), cut = Math.max(1, Math.round(words.length * (t - cue.start) / (cue.end - cue.start)));
        first = { ...cue, end: t, text: words.slice(0, cut).join(" ") || cue.text };
        second = { ...cue, start: t, text: words.slice(cut).join(" ") || "…" };
      }
      s.cues.splice(s.selected, 1, first, second);
      changed();
    }
    function merge() {
      const cue = s.cues[s.selected], next = s.cues[s.selected + 1];
      if (!cue || !next) return;
      snapshot();
      const merged = { ...cue, end: Math.max(cue.end, next.end), text: cue.text + (auto ? " " : "\n") + next.text };
      if (auto) merged.words = [...(cue.words || []), ...(next.words || [])];
      s.cues.splice(s.selected, 2, merged);
      changed();
    }
    function removeCue() {
      if (!s.cues[s.selected]) return;
      snapshot();
      s.cues.splice(s.selected, 1);
      s.selected = Math.max(0, s.selected - 1);
      changed();
    }
    // ---------- list
    function renderList() {
      const problems = C.validate(s.cues, video.durationSeconds || Infinity);
      const byCue = new Map();
      for (const problem of problems) byCue.set(problem.index, [...(byCue.get(problem.index) || []), problem.type]);
      warnings.textContent = problems.length ? ui.t("editorWarningCount", { n: problems.length }) : "";
      const needle = findInput.value.toLowerCase();
      list.replaceChildren(...s.cues.map((cue, index) => {
        if (needle && !cue.text.toLowerCase().includes(needle)) return null;
        const start = h("input", { class: "svp-cue-time", value: fmt(cue.start), "aria-label": ui.t("editorStart") });
        const end = h("input", { class: "svp-cue-time", value: fmt(cue.end), "aria-label": ui.t("editorEnd") });
        const time = (input, key) => input.addEventListener("change", () => {
          const value = parse(input.value);
          if (!Number.isFinite(value)) { input.value = fmt(cue[key]); return; }
          snapshot();
          cue[key] = Math.max(0, value);
          if (auto && cue.words?.length) cue.words = cue.words.map(word => ({ ...word, start: Math.max(cue.start, Math.min(word.start, cue.end)), end: Math.max(cue.start, Math.min(word.end, cue.end)) }));
          changed();
        });
        time(start, "start"); time(end, "end");
        const text = h("textarea", { rows: "2", dir: "auto", "aria-label": ui.t("editorCueText") });
        text.value = cue.text;
        text.addEventListener("change", () => {
          snapshot();
          cue.text = text.value;
          // Changed words are realigned; unchanged ones keep their timestamps
          if (auto && !cue.event && !C.isTag(cue.text)) cue.words = C.realignWords(cue, cue.text);
          changed();
        });
        const seek = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-sm", label: "editorPlayCue" }, [ui.icon("play")]);
        seek.addEventListener("click", () => { media.currentTime = cue.start; media.play().catch(() => {}); });
        const issues = byCue.get(index) || [];
        const node = h("li", { class: "svp-cue" + (index === s.selected ? " is-selected" : "") + (issues.length ? " has-warning" : "") }, [
          h("div", { class: "svp-cue-times" }, [seek, start, h("span", { text: "→" }), end, cue.event || C.isTag(cue.text) ? h("span", { class: "svp-chip-status", i18n: "editorSoundTag" }) : null]),
          text,
          auto && cue.words?.length && !cue.event ? h("div", { class: "svp-cue-words" }, cue.words.map((word, wordIndex) => {
            const input = h("input", { value: fmt(word.start), "aria-label": ui.t("editorWordStart", { word: word.text }) });
            input.addEventListener("change", () => {
              const value = parse(input.value);
              if (!Number.isFinite(value)) { input.value = fmt(word.start); return; }
              snapshot();
              word.start = Math.max(cue.start, Math.min(cue.end, value));
              if (wordIndex > 0) cue.words[wordIndex - 1].end = Math.min(cue.words[wordIndex - 1].end, word.start);
              word.end = Math.max(word.start, Math.min(cue.words[wordIndex + 1]?.start ?? cue.end, word.end));
              changed();
            });
            return h("span", { class: "svp-cue-word" }, [h("bdi", { text: word.text }), input]);
          })) : null,
          issues.length ? h("p", { class: "svp-cue-warnings", text: [...new Set(issues)].map(type => ui.t("editorWarning_" + type)).join(" · ") }) : null,
        ]);
        node.addEventListener("focusin", () => { if (s.selected !== index) { s.selected = index; list.querySelectorAll(".svp-cue").forEach(item => item.classList.remove("is-selected")); node.classList.add("is-selected"); renderTimeline(); renderPositioner(); } });
        return node;
      }).filter(Boolean));
      ui.translate(list); ui.enhance(list);
    }
    // ---------- timeline with waveform and draggable cue blocks
    let peaks = null;
    async function loadWaveform() {
      for (let attempt = 0; attempt < 40 && !signal.aborted; attempt++) {
        try {
          const response = await fetch("/api/supervidplayer/videos?" + new URLSearchParams({ id: video.id, waveform: "1" }), { credentials: "same-origin", signal });
          if (response.status === 202) { await new Promise(resolve => setTimeout(resolve, 3000)); continue; }
          if (response.ok) { peaks = await response.json(); renderTimeline(); }
          return;
        } catch { return; }
      }
    }
    function renderTimeline() {
      const duration = video.durationSeconds || Math.max(10, s.cues.at(-1)?.end || 10);
      const width = Math.max(timeline.clientWidth || 600, duration * s.zoom);
      inner.style.inlineSize = width + "px";
      wave.width = Math.min(16000, Math.round(width)); wave.height = 100;
      const context = wave.getContext("2d");
      context.clearRect(0, 0, wave.width, wave.height);
      if (peaks?.peaks?.length) {
        context.fillStyle = getComputedStyle(timeline).getPropertyValue("--mu-text-muted") || "rgba(200,180,255,0.6)";
        const per = peaks.secondsPerPeak || 0.1, scale = wave.width / width;
        for (let x = 0; x < wave.width; x++) {
          const t = x / scale / s.zoom, value = peaks.peaks[Math.floor(t / per)] || 0;
          const height = Math.max(1, value / 100 * wave.height);
          context.fillRect(x, (wave.height - height) / 2, 1, height);
        }
      }
      inner.querySelectorAll(".svp-cap-block").forEach(node => node.remove());
      s.cues.forEach((cue, index) => {
        const block = h("div", { class: "svp-cap-block" + (index === s.selected ? " is-selected" : ""), style: `inset-inline-start:${cue.start * s.zoom}px;inline-size:${Math.max(6, (cue.end - cue.start) * s.zoom)}px`, title: cue.text, text: cue.text },
          [h("span", { class: "svp-cap-block-edge is-start" }), h("span", { class: "svp-cap-block-edge is-end" })]);
        block.addEventListener("pointerdown", event => drag(event, index, event.target.classList.contains("is-start") ? "start" : event.target.classList.contains("is-end") ? "end" : "move"));
        inner.append(block);
      });
      playhead.style.insetInlineStart = media.currentTime * s.zoom + "px";
    }
    function drag(event, index, mode) {
      event.preventDefault(); event.stopPropagation();
      const cue = s.cues[index], originX = event.clientX, original = { start: cue.start, end: cue.end, words: structuredClone(cue.words || []) };
      s.selected = index;
      snapshot();
      const block = event.currentTarget;
      block.setPointerCapture(event.pointerId);
      const move = moveEvent => {
        const delta = (moveEvent.clientX - originX) / s.zoom * (getComputedStyle(timeline).direction === "rtl" ? -1 : 1);
        if (mode === "move") { cue.start = Math.max(0, original.start + delta); cue.end = cue.start + (original.end - original.start); if (auto) cue.words = original.words.map(word => ({ ...word, start: word.start + (cue.start - original.start), end: word.end + (cue.start - original.start) })); }
        else if (mode === "start") cue.start = Math.max(0, Math.min(original.end - 0.1, original.start + delta));
        else cue.end = Math.max(original.start + 0.1, original.end + delta);
        block.style.insetInlineStart = cue.start * s.zoom + "px";
        block.style.inlineSize = Math.max(6, (cue.end - cue.start) * s.zoom) + "px";
      };
      const up = () => { block.removeEventListener("pointermove", move); block.removeEventListener("pointerup", up); if (auto && mode !== "move" && cue.words?.length) cue.words = cue.words.map(word => ({ ...word, start: Math.max(cue.start, Math.min(word.start, cue.end)), end: Math.max(cue.start, Math.min(word.end, cue.end)) })); changed(); };
      block.addEventListener("pointermove", move);
      block.addEventListener("pointerup", up);
    }
    timeline.addEventListener("click", event => { if (event.target.closest(".svp-cap-block")) return; const rect = inner.getBoundingClientRect(); media.currentTime = Math.max(0, (event.clientX - rect.left) / s.zoom); });
    media.addEventListener("timeupdate", () => { playhead.style.insetInlineStart = media.currentTime * s.zoom + "px"; }, { signal });
    // ---------- manual positioning on the preview
    function renderPositioner() {
      positioner.replaceChildren();
      const cue = s.cues[s.selected];
      if (auto || !cue) return;
      const x = cue.position === "custom" && Number.isFinite(cue.x) ? cue.x : 50, y = cue.position === "custom" && Number.isFinite(cue.y) ? cue.y : cue.position === "top" ? 10 : cue.position === "middle" ? 50 : 88;
      const handle = h("div", { class: "svp-cap-handle", style: `inset-inline-start:${x}%;inset-block-start:${y}%`, tabindex: "0", role: "slider", label: "editorPlaceCue", text: cue.text.split("\n")[0] });
      handle.addEventListener("pointerdown", event => {
        event.preventDefault();
        handle.setPointerCapture(event.pointerId);
        snapshot();
        const rect = positioner.getBoundingClientRect();
        const move = moveEvent => {
          const px = Math.max(0, Math.min(100, (moveEvent.clientX - rect.left) / rect.width * 100)), py = Math.max(0, Math.min(100, (moveEvent.clientY - rect.top) / rect.height * 100));
          Object.assign(cue, { position: "custom", x: Math.round(px * 10) / 10, y: Math.round(py * 10) / 10 });
          handle.style.insetInlineStart = px + "%"; handle.style.insetBlockStart = py + "%";
        };
        const up = () => { handle.removeEventListener("pointermove", move); handle.removeEventListener("pointerup", up); changed(); };
        handle.addEventListener("pointermove", move);
        handle.addEventListener("pointerup", up);
      });
      handle.addEventListener("keydown", event => {
        const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
        if (!delta) return;
        event.preventDefault();
        snapshot();
        Object.assign(cue, { position: "custom", x: Math.max(0, Math.min(100, x + delta[0])), y: Math.max(0, Math.min(100, y + delta[1])) });
        changed();
        positioner.querySelector(".svp-cap-handle")?.focus();
      });
      positioner.append(handle);
      ui.translate(positioner);
    }
    // ---------- save
    async function save(publishNow, { confirmReplace = true } = {}) {
      const problems = C.validate(s.cues, video.durationSeconds || Infinity).filter(problem => problem.type === "timing");
      if (problems.length) { ui.toast(ui.t("editorFixTiming"), { type: "error" }); return false; }
      if (confirmReplace && publishNow && track.status !== "draft" && (video.captions || []).some(item => item.language === track.language && item.kind === track.kind)) {
        if (!await window.SVPVideos.confirm({ title: "captionsReplacePublishedTitle", body: "captionsReplacePublishedBody", action: "captionsPublish", danger: false, icon: "captions" })) return false;
      }
      saveDraft.disabled = publish.disabled = true;
      try {
        const cues = s.cues.map(cue => { const copy = { start: cue.start, end: cue.end, text: cue.text }; for (const key of ["event", "speaker", "align", "position", "x", "y", "words"]) if (cue[key] !== undefined) copy[key] = cue[key]; return copy; });
        const result = await request(publishNow ? "captionsPublish" : "captionsSave", "/videos", { method: "POST", body: { id: video.id, action: "captions", language: track.language, kind: track.kind, cues, publish: publishNow } });
        s.dirty = false;
        track.status = publishNow ? "published" : "draft";
        if (auto) track.origin = "edited";
        status.textContent = ui.t(publishNow ? "captionsPublished" : "captionsDraftSaved");
        onSaved?.(result.video);
        return true;
      } catch (error) { ui.toast(window.SVPErrors.text(error), { type: "error" }); status.textContent = ui.t(publishNow ? "errCaptionsPublish" : "errCaptionsSave"); return false; }
      finally { saveDraft.disabled = publish.disabled = false; }
    }
    // Unsaved edits are saved before the editor goes away (step change, Save, closing the dialog):
    // a published track stays published with the edits, a draft or new track is saved as a draft.
    s.flush = () => s.dirty ? save(track.status === "published" || (track.status === undefined && (video.captions || []).some(item => item.language === track.language && item.kind === track.kind && item.status !== "draft")), { confirmReplace: false }) : Promise.resolve(true);
    host.addEventListener("keydown", event => {
      if (!(event.ctrlKey || event.metaKey) || event.target.matches("textarea, input")) return;
      if (event.key.toLowerCase() === "z") { event.preventDefault(); step(event.shiftKey ? 1 : -1); }
      if (event.key.toLowerCase() === "y") { event.preventDefault(); step(1); }
    }, { signal });
    addEventListener("resize", renderTimeline, { signal });
    changed(false);
    if (showWaveform) loadWaveform();
  }
  function unmount() {
    if (!state) return;
    state.controller.abort();
    state.player.destroy();
    state.host.replaceChildren();
    state = null;
  }
  // Saves unsaved edits (if any) and resolves true when nothing is left unsaved
  const flush = () => state?.flush ? state.flush() : Promise.resolve(true);
  const isDirty = () => Boolean(state?.dirty);
  window.SVPCaptionEditor = Object.freeze({ mount, unmount, flush, isDirty });
})();
