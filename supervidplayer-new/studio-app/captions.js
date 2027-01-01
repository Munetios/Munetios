/*!
 * New SuperVidPlayer Studio caption editor (captions.js), used by the upload steps, a video's Subtitles section and
 * the Subtitles page. One track at a time (a language, uploaded or automatic):
 *   - type your own: write a line and press Enter; it's timed for reading and the next one starts where it ends
 *   - paste a whole transcript, or import .vtt, .srt, .ass and .json files; download any of them
 *   - every line on a timeline over the sound: drag it, pull its ends, split, merge, move them all, find and replace
 *   - where a line sits on the video (nine places, or drag it on the preview), who's speaking, undo and redo
 *   - warnings for lines that overlap or go by too fast, and earlier saved versions to go back to
 *   S.captionEditor.mount({ video, file, signal, language, kind, onSaved(video) }) → { element, dirty(), store(publish), destroy() }
 * file is the upload on this device, so captions can be written while the video still processes.
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt, api, errorText, clamp, clock } = S;
  const Formats = window.SVPCaptions;
  const langName = (code) => { try { return new Intl.DisplayNames([window.MunetiosExpressive.locale], { type: "language" }).of(code) || code; } catch { return code; } };
  // Time to read a line: about 15 characters a second, never under 1.2 s or over 7 s
  const readingTime = (text) => clamp(Array.from(text).length / 15, 1.2, 7);
  const PLACES = [["top", "left"], ["top", "center"], ["top", "right"], ["middle", "left"], ["middle", "center"], ["middle", "right"], ["bottom", "left"], ["bottom", "center"], ["bottom", "right"]];

  // A transcript as lines: its own line breaks, then sentences, then at most about 80 characters
  function splitTranscript(text) {
    const lines = [];
    for (const paragraph of String(text).split(/\n+/)) {
      const sentences = paragraph.trim().match(/[^.!?。！？।؟]+[.!?。！？।؟]*["”’)]*\s*/gu) || [];
      for (const sentence of sentences) {
        const words = sentence.trim().split(/\s+/);
        let line = "";
        for (const word of words) { if (line && line.length + word.length > 78) { lines.push(line); line = ""; } line += (line ? " " : "") + word; }
        if (line) lines.push(line);
      }
    }
    return lines;
  }

  function mount({ video, file, signal, language: firstLanguage, kind: firstKind, onSaved }) {
    let alive = true, seq = 0;
    let tracks = [...(video.captions || [])];
    let language = firstLanguage || tracks[0]?.language || video.language || "en";
    let kind = firstKind || tracks.find((track) => track.language === language)?.kind || "manual";
    let cues = [], chosen = null, saved = "[]", saving = false, wave = null, current = null;
    const url = file ? URL.createObjectURL(file) : "";
    const plain = () => cues.map(({ id, ...cue }) => cue);
    const dirty = () => JSON.stringify(plain()) !== saved;
    const byId = (id) => cues.find((cue) => cue.id === id);
    const withId = (cue) => ({ ...cue, id: "c" + (++seq) });
    const past = S.history(() => cues, (state) => { cues = state; if (!byId(chosen)) chosen = null; refresh(); });

    const preview = S.player(video, { src: url || undefined, onTime: (time) => {
      line.setTime(time, { follow: !preview.video?.paused });
      const cue = cues.find((item) => time >= item.start && time < item.end) || null;
      preview.setCue(cue);
      if (cue?.id !== current) {
        rows.get(current)?.node.classList.remove("is-current");
        current = cue?.id || null;
        const node = rows.get(current)?.node;
        node?.classList.add("is-current");
        if (node && preview.video && !preview.video.paused) keepInView(node);
      }
    } });
    const now = () => preview.video?.currentTime || 0;
    const total = () => preview.duration() || cues.at(-1)?.end || 60;

    // ------------------------------------------------------------------ track bar
    const status = h("span", { class: "st-save-status", role: "status" });
    const trackItems = () => {
      const items = tracks.map((track) => ({ value: track.language + ":" + track.kind, label: langName(track.language) + " · " + t(track.kind === "auto" ? "stCaptionAuto" : "stCaptionManual") }));
      if (!items.some((item) => item.value === language + ":" + kind)) items.unshift({ value: language + ":" + kind, label: langName(language) + " · " + t("stNewTrack") });
      return items;
    };
    const discardOk = async () => !dirty() || S.confirm({ title: t("stUnsavedTitle"), body: t("stUnsavedBody"), confirmLabel: t("stDiscard"), danger: true });
    const trackSelect = S.select("stTrack", { value: language + ":" + kind, items: trackItems(), onChange: async (next) => {
      if (!(await discardOk())) { trackSelect.box.value = language + ":" + kind; return; }
      [language, kind] = next.split(":");
      await loadTrack();
    } });
    const languageItems = () => [{ value: "", key: "stChooseLanguage" }, ...S.languageItems(S.LANGS, { none: false }).filter((item) => !tracks.some((track) => track.language === item.value && track.kind === "manual"))];
    const newLanguage = S.select("stAddLanguage", { value: "", items: languageItems(), onChange: async (next) => {
      if (!next) return;
      if (!(await discardOk())) { newLanguage.box.value = ""; return; }
      language = next; kind = "manual";
      newLanguage.box.value = "";
      paintTracks();
      setCues([]);
      typeBox.focus();
    } });
    function paintTracks() { trackSelect.setItems(trackItems()); trackSelect.box.value = language + ":" + kind; newLanguage.setItems(languageItems()); removeTrack.hidden = !tracks.some((track) => track.language === language && track.kind === kind); }
    const fileInput = h("input", { type: "file", accept: ".vtt,.srt,.ass,.ssa,.json,text/vtt", hidden: true });
    fileInput.addEventListener("change", async () => {
      const picked = fileInput.files[0];
      fileInput.value = "";
      if (!picked) return;
      try {
        const found = Formats.parse(picked.name, await picked.text()).cues;
        cues = found.map((cue) => withId(cue));
        done();
        paintStatus(t("stImportedCues", { n: fmt.number(cues.length) }));
      } catch { paintStatus(t("stErrCaptionsFile"), true); }
    });
    const removeTrack = h("button", { type: "button", class: "mx-btn mx-btn-text is-danger", onClick: async () => {
      const name = langName(language);
      if (!(await S.confirm({ title: t("stRemoveTrackTitle"), body: t("stRemoveTrackBody", { language: name }), confirmLabel: t("stRemove"), danger: true, icon: "trash-2" }))) return;
      try {
        const result = await api("videos", { method: "POST", body: { id: video.id, action: "remove-captions", language, kind } });
        took(result.video);
        S.toast(t("stTrackRemoved"), "success");
        if (tracks[0]) { language = tracks[0].language; kind = tracks[0].kind; }
        await loadTrack();
      } catch (error) { S.toast(errorText(error, "stErrRemoveTrack"), "error"); }
    } }, [icon("trash-2"), h("span", { i18n: "stRemove" })]);
    const generate = h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick: async () => {
      generate.disabled = true;
      try { const result = await api("videos", { method: "POST", body: { id: video.id, action: "auto-captions", language } }); video.captionJob = result.captionJob; paintStatus(t("stCaptionsQueued")); }
      catch (error) { generate.disabled = false; paintStatus(errorText(error, "stErrGenerateCaptions"), true); }
    } }, [icon("sparkles"), h("span", { i18n: "stGenerateCaptions" })]);
    const button = (name, key, onClick) => h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick }, [icon(name), h("span", { i18n: key })]);

    // ------------------------------------------------------------------ dialogs
    function transcript() {
      const text = S.textInput("stTranscript", { multiline: true, rows: 10, help: "stTranscriptHelp" });
      const add = S.actionButton("stAddLines", "plus", () => {
        const lines = splitTranscript(text.input.value);
        if (!lines.length) { text.setError(t("stErrRequired")); return; }
        // Spread over the rest of the video by length, but never slower than it takes to read
        const from = cues.length ? cues.at(-1).end : now(), room = Math.max(0, total() - from), need = lines.reduce((sum, value) => sum + readingTime(value), 0), factor = room > 1 ? Math.min(1, room / need) : 1;
        let at = from;
        for (const value of lines) { const length = Math.max(0.5, readingTime(value) * factor); cues.push(withId({ start: round(at), end: round(at + length), text: value })); at += length; }
        d.close();
        done();
        paintStatus(t("stCaptionAdded", { n: fmt.number(lines.length) }));
      });
      const d = S.dialog({ title: "stPasteTranscript", icon: "clipboard-paste", narrow: false, body: [text], foot: [h("div", { class: "st-row" }, [cancelButton(() => d.close()), add])] });
      d.open();
    }
    const cancelButton = (onClick) => h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick }, [h("span", { i18n: "stCancel" })]);
    function findReplace() {
      const find = S.textInput("stFind"), next = S.textInput("stReplaceWith");
      const count = h("p", { class: "st-muted", role: "status", style: "margin:0" });
      const matches = () => { const needle = find.input.value.toLocaleLowerCase(); return needle ? cues.reduce((sum, cue) => sum + cue.text.toLocaleLowerCase().split(needle).length - 1, 0) : 0; };
      const paint = () => { count.textContent = find.input.value ? t("stMatchesN", { n: fmt.number(matches()) }) : ""; };
      find.input.addEventListener("input", paint);
      const run = S.actionButton("stReplaceAll", "replace-all", () => {
        const n = matches();
        if (!n) { paint(); return; }
        const pattern = new RegExp(find.input.value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
        for (const cue of cues) { const text = cue.text.replace(pattern, () => next.input.value); if (text !== cue.text) setText(cue, text); }
        d.close();
        done();
        paintStatus(t("stReplacedN", { n: fmt.number(n) }));
      });
      const d = S.dialog({ title: "stFindReplace", icon: "search", body: [find, next, count], foot: [h("div", { class: "st-row" }, [cancelButton(() => d.close()), run])] });
      d.open();
    }
    function shift() {
      let by = 0, stretch = 100;
      const amount = S.number("stMoveSeconds", { value: 0, step: 0.1, onChange: (value) => { by = value; } });
      const speed = S.number("stStretchPercent", { value: 100, min: 10, max: 1000, step: 1, onChange: (value) => { stretch = value; } });
      const run = S.actionButton("stApply", "check", () => {
        cues = cues.map((cue) => moved(cue, Math.max(0, cue.start * stretch / 100 + by), Math.max(0.1, cue.end * stretch / 100 + by)));
        d.close();
        done();
      });
      const d = S.dialog({ title: "stShiftAll", sub: "stShiftAllHelp", icon: "timer", body: [amount, speed], foot: [h("div", { class: "st-row" }, [cancelButton(() => d.close()), run])] });
      d.open();
    }
    function download() {
      const list = h("div", { class: "st-choices" }, ["vtt", "srt", "ass", "json"].map((format) => h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick: () => { S.saveFile((video.title || "captions").replace(/[\\/:*?"<>|]/g, " ") + "." + language + "." + format, Formats.serialize(format, plain(), { language })); d.close(); } }, [icon("download"), h("span", { text: "." + format })])));
      const d = S.dialog({ title: "stDownloadCaptions", icon: "download", body: [list] });
      d.open();
    }
    async function versions() {
      const list = h("div", { class: "st-stack" }, [S.skeleton(3)]);
      const d = S.dialog({ title: "stEarlierVersions", sub: "stEarlierVersionsHelp", icon: "history", body: [list] });
      d.open();
      async function load() {
        try {
          const data = await api("videos", { query: { id: video.id, captionVersions: language + ":" + kind } });
          list.replaceChildren(...(data.versions.length ? [h("ul", { class: "st-list" }, data.versions.map((item) => h("li", { class: "st-list-item" }, [
            h("span", { class: "st-list-text" }, [h("span", { class: "st-list-title", text: fmt.dateTime(item.savedAt) }), h("span", { class: "st-list-sub", text: t("stLinesN", { n: fmt.number(item.cueCount) }) })]),
            button("rotate-ccw", "stGoBack", async () => {
              try { const result = await api("videos", { method: "POST", body: { id: video.id, action: "restore-caption-version", versionId: item.id } }); took(result.video); d.close(); await loadTrack(); S.toast(t("stSubtitlesPublished"), "success"); }
              catch (error) { S.toast(errorText(error, "stErrCaptionsSave"), "error"); }
            }),
          ])))] : [h("p", { class: "st-muted", i18n: "stNoVersions" })]));
        } catch (error) { S.failure(list, error, "stErrLoadCaptions", load); }
      }
      await load();
    }

    // ------------------------------------------------------------------ changing lines
    const round = (value) => Math.round(value * 1000) / 1000;
    // Word times move with their line
    function moved(cue, start, end) {
      const next = { ...cue, start: round(start), end: round(end) };
      if (cue.words) { const k = (end - start) / Math.max(0.001, cue.end - cue.start); next.words = Formats.clampWords(next, cue.words.map((word) => ({ ...word, start: start + (word.start - cue.start) * k, end: start + (word.end - cue.start) * k }))); }
      return next;
    }
    function setText(cue, text) { if (cue.words) cue.words = Formats.realignWords(cue, text); cue.text = text; }
    function update(id, changes) { const index = cues.findIndex((cue) => cue.id === id); if (index >= 0) cues[index] = { ...cues[index], ...changes }; }
    // After a change that's finished
    function done() { cues.sort((a, b) => a.start - b.start); past.commit(); refresh(); }
    function add(text = "", at = now()) {
      const before = cues.filter((cue) => cue.start <= at).at(-1);
      const start = before && before.end > at ? before.end : at;
      const cue = withId({ start: round(start), end: round(start + readingTime(text)), text });
      cues.push(cue);
      chosen = cue.id;
      done();
      return cue;
    }
    function remove(id) {
      const index = cues.findIndex((cue) => cue.id === id);
      if (index < 0) return;
      cues.splice(index, 1);
      chosen = (cues[index] || cues[index - 1])?.id || null;
      done();
      rows.get(chosen)?.text.focus();
    }
    function split(id) {
      const cue = byId(id);
      if (!cue) return;
      const text = rows.get(id)?.text, caret = text && document.activeElement === text && text.selectionStart > 0 && text.selectionStart < cue.text.length ? text.selectionStart : 0;
      const at = now() > cue.start + 0.1 && now() < cue.end - 0.1 ? now() : cue.start + (cue.end - cue.start) * (caret ? caret / cue.text.length : 0.5);
      const share = (at - cue.start) / (cue.end - cue.start), middle = Math.round(cue.text.length * share);
      const spaces = [...cue.text.matchAll(/\s+/g)].map((match) => match.index), cut = caret || spaces.sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0] || middle;
      const { words, ...rest } = cue;
      const second = withId({ ...rest, start: round(at), text: cue.text.slice(cut).trim() }), first = { ...rest, end: round(at), text: cue.text.slice(0, cut).trim() };
      cues.splice(cues.indexOf(cue), 1, first, second);
      chosen = second.id;
      done();
    }
    function merge(id) {
      const index = cues.findIndex((cue) => cue.id === id), next = cues[index + 1];
      if (index < 0 || !next) return;
      const cue = cues[index];
      cues.splice(index, 2, { ...cue, end: Math.max(cue.end, next.end), text: (cue.text + " " + next.text).trim(), ...(cue.words && next.words ? { words: [...cue.words, ...next.words] } : { words: undefined }) });
      if (!cues[index].words) delete cues[index].words;
      done();
    }

    // ------------------------------------------------------------------ the list
    const rows = new Map(); // id → { node, start, end, text, note }
    const list = h("ol", { class: "st-cap-list" });
    const empty = h("div", { class: "st-cap-empty" }, [icon("captions"), h("p", { i18n: "stNoCuesYet" })]);
    function keepInView(node) {
      const box = list.getBoundingClientRect(), at = node.getBoundingClientRect();
      if (at.top < box.top || at.bottom > box.bottom) list.scrollTop += at.top - box.top - box.height / 3;
    }
    function buildRow(id) {
      const timeInput = (field) => {
        const input = h("input", { class: "st-input st-cap-time", type: "text", autocomplete: "off", dir: "ltr" });
        input.addEventListener("change", () => {
          const cue = byId(id), value = S.parseClock(input.value);
          const ok = Number.isFinite(value);
          input.setAttribute("aria-invalid", String(!ok));
          if (!ok || !cue) return;
          // Moving the start past the end keeps the line's length
          if (field === "start") Object.assign(cue, moved(cue, value, value < cue.end ? cue.end : value + cue.end - cue.start)); else Object.assign(cue, moved(cue, cue.start, Math.max(cue.start + 0.1, value)));
          done();
        });
        return input;
      };
      const start = timeInput("start"), end = timeInput("end"), number = h("span", { class: "st-cap-number", "aria-hidden": "true" }), note = h("p", { class: "st-cap-note" });
      const text = h("textarea", { class: "st-textarea st-cap-text", rows: 1, dir: "auto", maxlength: 1000 });
      const grow = () => { text.style.height = "auto"; text.style.height = text.scrollHeight + 2 + "px"; };
      text.addEventListener("input", () => { const cue = byId(id); if (cue) { setText(cue, text.value); grow(); line.paint(); paintStatus(); preview.setCue(current === id ? cue : null); } });
      text.addEventListener("change", () => { past.commit(); paintButtons(); paintNotes(); });
      text.addEventListener("focus", () => choose(id, { from: "list" }));
      text.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); past.commit(); const cue = byId(id), next = cues[cues.indexOf(cue) + 1]; if (next && next.start < cue.end + 0.3) rows.get(next.id)?.text.focus(); else { const added = add("", cue.end); rows.get(added.id)?.text.focus(); } }
        else if (event.key === "Backspace" && !text.value) { event.preventDefault(); remove(id); }
      });
      const tools = h("div", { class: "st-cap-tools" }, [
        S.iconButton("play", "stPlayLine", () => { const cue = byId(id); preview.seek(cue.start); void preview.video?.play().catch(() => {}); }),
        S.iconButton("square-split-horizontal", "stSplitLine", () => split(id)),
        S.iconButton("merge", "stMergeNext", () => merge(id)),
        S.iconButton("trash-2", "stDeleteLine", () => remove(id)),
      ]);
      const node = h("li", { class: "st-cap-row", "data-cue": id }, [number, h("div", { class: "st-cap-times" }, [start, h("span", { "aria-hidden": "true", text: "–" }), end]), text, tools, note]);
      node.addEventListener("click", (event) => { if (!event.target.closest("button, input, textarea")) choose(id, { seek: true }); });
      const row = { node, start, end, text, note, number, grow };
      rows.set(id, row);
      return row;
    }
    function paintRows() {
      const ids = new Set(cues.map((cue) => cue.id));
      for (const [id, row] of rows) if (!ids.has(id)) { row.node.remove(); rows.delete(id); }
      let before = null;
      cues.forEach((cue, index) => {
        const row = rows.get(cue.id) || buildRow(cue.id), n = fmt.number(index + 1);
        row.number.textContent = n;
        for (const field of ["start", "end"]) if (document.activeElement !== row[field]) { row[field].value = clock(cue[field], 2); row[field].removeAttribute("aria-invalid"); }
        row.start.setAttribute("aria-label", t("stCueStartN", { n })); row.end.setAttribute("aria-label", t("stCueEndN", { n })); row.text.setAttribute("aria-label", t("stCueTextN", { n }));
        if (row.text.value !== cue.text) row.text.value = cue.text;
        row.node.classList.toggle("is-selected", cue.id === chosen);
        const place = before ? before.nextSibling : list.firstChild;
        if (place !== row.node) list.insertBefore(row.node, place);
        before = row.node;
      });
      empty.hidden = cues.length > 0;
      list.hidden = !cues.length;
      requestAnimationFrame(() => { for (const cue of cues.length < 400 ? cues : cues.filter((item) => item.id === chosen)) rows.get(cue.id)?.grow(); });
    }
    function paintNotes() {
      const notes = new Map();
      for (const { index, type } of Formats.validate(cues, preview.video?.duration || Infinity)) if (["timing", "pastEnd", "unreadable", "overlap"].includes(type) && !notes.has(index)) notes.set(index, type);
      cues.forEach((cue, index) => {
        const row = rows.get(cue.id), type = cue.text.trim() ? notes.get(index) : "";
        if (!row) return;
        const text = type ? t("stCueNote_" + type) : "";
        if (row.note.textContent !== text) row.note.replaceChildren(...(text ? [icon("triangle-alert"), text] : []));
      });
    }

    // ------------------------------------------------------------------ the chosen line: place, side, speaker
    const placeGrid = h("div", { class: "st-cap-places", role: "group" }, PLACES.map(([position, align]) => h("button", { type: "button", class: "st-cap-place", "aria-label": t("stPlace_" + position) + ", " + t("stAlign_" + align), title: t("stPlace_" + position) + ", " + t("stAlign_" + align), "data-place": position + ":" + align, onClick: () => { if (!chosen) return; update(chosen, { position, align, x: undefined, y: undefined }); done(); showChosen(); } }, [h("span", { style: "text-align:" + align })])));
    const speaker = S.textInput("stSpeaker", { max: 60, onInput: (value) => { if (chosen) { update(chosen, { speaker: value || undefined }); paintStatus(); preview.setCue(byId(chosen)); } } });
    speaker.input.addEventListener("change", () => { past.commit(); paintButtons(); });
    const look = h("fieldset", { class: "st-cap-look" }, [h("div", { class: "st-field" }, [h("span", { class: "st-field-label", i18n: "stPlaceOnVideo" }), placeGrid, h("span", { class: "st-field-help", i18n: "stPlaceHelp" })]), speaker]);
    function paintLook() {
      const cue = byId(chosen);
      look.hidden = kind !== "manual" || !cue;
      if (!cue) return;
      const place = cue.position === "custom" ? "" : (cue.position || "bottom") + ":" + (cue.align || "center");
      placeGrid.querySelectorAll("button").forEach((node) => node.setAttribute("aria-pressed", String(node.dataset.place === place)));
      if (document.activeElement !== speaker.input) speaker.input.value = cue.speaker || "";
    }
    // Dragging the caption on the preview puts it anywhere
    preview.cue.addEventListener("pointerdown", (event) => {
      const cue = byId(current);
      if (kind !== "manual" || !cue || event.button !== 0) return;
      event.preventDefault();
      preview.video?.pause();
      choose(cue.id);
      const area = preview.layer.getBoundingClientRect(), box = preview.cue.getBoundingClientRect(), dx = box.left + box.width / 2 - event.clientX, dy = box.top + box.height / 2 - event.clientY;
      preview.cue.setPointerCapture(event.pointerId);
      const move = (moveEvent) => {
        let x = clamp((moveEvent.clientX + dx - area.left) / area.width * 100, 2, 98), y = clamp((moveEvent.clientY + dy - area.top) / area.height * 100, 3, 97);
        if (Math.abs(x - 50) < 2) x = 50;
        update(cue.id, { position: "custom", align: cue.align || "center", x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
        preview.setCue(byId(cue.id));
      };
      const up = () => { preview.cue.removeEventListener("pointermove", move); preview.cue.removeEventListener("pointerup", up); done(); };
      preview.cue.addEventListener("pointermove", move);
      preview.cue.addEventListener("pointerup", up);
    });
    function showChosen() { const cue = byId(chosen); if (cue && preview.video && !(now() >= cue.start && now() < cue.end)) preview.seek(cue.start + 0.01); else if (cue) preview.setCue(cue); }
    function choose(id, { seek = false, from } = {}) {
      if (chosen !== id) { rows.get(chosen)?.node.classList.remove("is-selected"); chosen = id; rows.get(id)?.node.classList.add("is-selected"); line.paint(); paintLook(); }
      if (id && from !== "list" && rows.get(id)) keepInView(rows.get(id).node);
      if (seek || from === "list" && preview.video?.paused) showChosen();
    }

    // ------------------------------------------------------------------ timeline
    const line = S.timeline({
      label: t("stCaptionTimeline"), duration: total, selected: () => (chosen ? [chosen] : []),
      rows: () => [
        ...(wave?.values.length ? [{ id: "sound", label: t("stSound"), icon: "audio-lines", height: 52, items: [], draw: (context, view) => S.media.drawWave(context, wave, { from: view.from, scale: view.scale, width: view.width, height: view.height }) }] : []),
        { id: "lines", label: t("stLines"), icon: "captions", height: 58, items: cues.map((cue) => ({ id: cue.id, start: cue.start, end: cue.end, label: cue.text, tone: "caption" })) },
      ],
      onSeek: (time) => preview.seek(time),
      onSelect: (id) => { if (id) choose(id); },
      onChange: (item, { start, end }, phase) => {
        const index = cues.findIndex((cue) => cue.id === item.id);
        if (index < 0) return undefined;
        cues[index] = moved(cues[index], start, end);
        const row = rows.get(item.id);
        if (row) { row.start.value = clock(start, 2); row.end.value = clock(end, 2); }
        if (phase === "end") done(); else paintStatus();
        return { start, end };
      },
    });

    // ------------------------------------------------------------------ type your own
    const typeBox = h("textarea", { class: "st-textarea st-cap-type", rows: 1, dir: "auto", maxlength: 1000, i18nPlaceholder: "stTypeLine", i18nLabel: "stTypeLine" });
    let typedAt = null;
    typeBox.addEventListener("input", () => { if (typedAt === null && typeBox.value) { typedAt = now(); if (pauseWhileTyping.input.checked) preview.video?.pause(); } if (!typeBox.value) typedAt = null; });
    typeBox.addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); commitTyped(); } });
    const pauseWhileTyping = S.check({ checked: true, text: [h("span", { i18n: "stPauseWhileTyping" })] });
    function commitTyped() {
      const text = typeBox.value.trim();
      if (!text) { typeBox.focus(); return; }
      const cue = add(text, typedAt ?? now());
      typeBox.value = "";
      typedAt = null;
      // Ready for the next line where this one ends
      if (preview.video?.paused) preview.seek(cue.end);
      keepInView(rows.get(cue.id).node);
      typeBox.focus();
    }

    // ------------------------------------------------------------------ status, saving
    const undo = S.iconButton("undo-2", "stUndo", () => past.undo()), redo = S.iconButton("redo-2", "stRedo", () => past.redo());
    const draftButton = button("save", "stSaveDraft", () => void store(false)), publishButton = h("button", { type: "button", class: "mx-btn mx-btn-filled", onClick: () => void store(true) }, [icon("send"), h("span", { i18n: "stPublishCaptions" })]);
    function paintButtons() { undo.disabled = !past.canUndo; redo.disabled = !past.canRedo; draftButton.disabled = publishButton.disabled = saving || !dirty() && !draftTrack(); }
    const draftTrack = () => tracks.some((track) => track.language === language && track.kind === kind && track.status === "draft");
    function paintStatus(message, isError = false) {
      status.classList.toggle("is-error", isError);
      status.textContent = message || t(saving ? "stSaving" : dirty() ? "stUnsavedChanges" : "stAllSaved");
      paintButtons();
    }
    function refresh() { paintRows(); paintNotes(); paintLook(); line.paint(); paintStatus(); preview.setCue(cues.find((cue) => now() >= cue.start && now() < cue.end) || null); }
    function setCues(next) { cues = next.map(withId); chosen = null; saved = JSON.stringify(plain()); past.reset(); refresh(); }
    function took(next) { Object.assign(video, { captions: next.captions, revision: next.revision, captionJob: next.captionJob }); tracks = [...(next.captions || [])]; paintTracks(); onSaved?.(next); }
    async function loadTrack() {
      paintTracks();
      if (!tracks.some((track) => track.language === language && track.kind === kind)) { setCues([]); return; }
      list.hidden = false; empty.hidden = true;
      rows.clear();
      list.replaceChildren(S.skeleton(4));
      try {
        const data = await api("videos", { query: { id: video.id, captions: language, kind }, signal });
        if (!alive) return;
        list.replaceChildren();
        setCues(data.cues || []);
      } catch (error) { if (!S.aborted(error) && alive) S.failure(list, error, "stErrLoadCaptions", loadTrack); }
    }
    function problem() {
      for (const [index, cue] of cues.entries()) {
        if (!(cue.end > cue.start) || cue.start < 0) return { cue, text: t("stErrCueTime", { n: fmt.number(index + 1) }) };
        if (!cue.text.trim()) return { cue, text: t("stErrCueText", { n: fmt.number(index + 1) }) };
      }
      return null;
    }
    async function store(publish) {
      if (typeBox.value.trim()) commitTyped();
      const wrong = problem();
      if (wrong) { choose(wrong.cue.id); rows.get(wrong.cue.id)?.text.focus(); paintStatus(wrong.text, true); return false; }
      if (saving) return false;
      saving = true;
      paintStatus();
      const body = plain(), at = { language, kind };
      try {
        const result = await api("videos", { method: "POST", body: { id: video.id, action: "captions", ...at, cues: body, publish } });
        saving = false;
        if (!alive) return true;
        if (at.language === language && at.kind === kind) saved = JSON.stringify(body);
        took(result.video);
        paintStatus();
        S.toast(t(publish ? "stSubtitlesPublished" : "stSubtitlesDraftSaved"), "success");
        return true;
      } catch (error) { saving = false; if (alive) paintStatus(errorText(error, "stErrCaptionsSave") + " " + t("stEditsKept"), true); return false; }
    }

    const more = h("details", { class: "mx-accordion st-cap-more" }, [h("summary", {}, [icon("wrench"), h("span", { i18n: "stCaptionTools" })]), h("div", { class: "st-row" }, [
      button("search", "stFindReplace", findReplace), button("timer", "stShiftAll", shift), button("download", "stDownload", download), button("history", "stEarlierVersions", () => void versions()), removeTrack,
    ])]);
    const element = h("div", { class: "st-cap" }, [
      h("div", { class: "st-cap-bar" }, [trackSelect, newLanguage, h("div", { class: "st-row st-cap-actions" }, [button("clipboard-paste", "stPasteTranscript", transcript), button("file-up", "stImportFile", () => fileInput.click()), generate, fileInput])]),
      h("div", { class: "st-cap-main" }, [
        h("section", { class: "st-cap-side", "aria-label": t("stLines") }, [
          h("div", { class: "st-cap-new" }, [h("div", { class: "st-cap-typerow" }, [typeBox, h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-filled", i18nLabel: "stAddLine", onClick: commitTyped }, [icon("corner-down-left")])]), pauseWhileTyping]),
          list, empty, more,
        ]),
        h("section", { class: "st-cap-stage", "aria-label": t("stPreview") }, [preview.node, look]),
      ]),
      h("div", { class: "st-cap-time-area" }, [h("div", { class: "st-row-between" }, [h("div", { class: "st-row st-tight" }, [undo, redo, S.iconButton("square-split-horizontal", "stSplitLine", () => { const cue = byId(chosen) || cues.find((item) => now() >= item.start && now() < item.end); if (cue) split(cue.id); })]), S.zoomButtons(line)]), line.element]),
      h("div", { class: "st-savebar" }, [status, h("div", { class: "st-row" }, [draftButton, publishButton])]),
    ]);
    // Shortcuts: Space plays, Ctrl+Z / Ctrl+Y, Ctrl+S, Ctrl+Enter splits, Delete removes the chosen line
    element.addEventListener("keydown", (event) => {
      const typing = event.target.matches("input, textarea"), command = event.ctrlKey || event.metaKey, key = event.key.toLowerCase();
      if (command && key === "s") { event.preventDefault(); void store(true); }
      else if (command && event.key === "Enter" && chosen) { event.preventDefault(); split(chosen); }
      else if (command && key === "z" && !typing) { event.preventDefault(); if (event.shiftKey) past.redo(); else past.undo(); }
      else if (command && key === "y" && !typing) { event.preventDefault(); past.redo(); }
      else if (!typing && event.key === " " && !event.target.closest("button, [role=button], summary")) { event.preventDefault(); preview.toggle?.(); }
      else if (!typing && event.key === "Delete" && chosen) { event.preventDefault(); remove(chosen); }
    });
    const abort = new AbortController();
    S.media.waveform({ video, file, signal: abort.signal, onProgress: (values) => { wave = { rate: 20, values }; line.paint(); } }).then((value) => { if (alive) { wave = value; line.paint(); } }).catch(() => { /* the timeline works without it */ });
    generate.hidden = video.status !== "ready";
    generate.disabled = ["queued", "processing"].includes(video.captionJob?.state);
    preview.video?.addEventListener("loadedmetadata", () => line.paint());
    void loadTrack();
    window.MunetiosExpressive.enhance(element);
    return {
      element, dirty, store,
      destroy() { alive = false; abort.abort(); preview.destroy(); line.destroy(); if (url) URL.revokeObjectURL(url); },
    };
  }
  // "English, Spanish (Automatic)"
  S.languageNames = (tracks) => tracks.map((track) => langName(track.language) + (track.kind === "auto" ? " (" + t("stCaptionAuto") + ")" : "")).join(", ");
  S.captionEditor = { mount, splitTranscript, readingTime };
})();
