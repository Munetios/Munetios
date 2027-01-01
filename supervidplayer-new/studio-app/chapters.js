/*!
 * New SuperVidPlayer Studio chapters and thumbnails, shared by the upload steps and a video's Details:
 *   S.chapterEditor.mount({ video, file, items, auto, onAuto(on), onChange(items) })  → { element, destroy() }
 *     chapters on a timeline over the video, added at the current moment or read from lines like "1:30 The build"
 *   S.thumbnailPicker({ video(), file, frames(), choice(), onChoose(value), onVideo(video) })  → element with paint()
 *     automatic thumbnails, an image from the device, or any moment of the video. While a video uploads, the pictures
 *     come from the file on this device (frames() gives blob URLs), so nobody waits for processing.
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt, api, errorText, clock } = S;

  // "0:00 Intro", "1:30 - The build" … one a line
  function readTimestamps(text) {
    const found = [];
    for (const line of String(text).split("\n")) {
      const match = /^\s*[([]?((?:\d+:)?\d{1,2}:\d{2})[)\]]?\s*[-–—:.|]?\s*(.+?)\s*$/.exec(line);
      if (match) found.push({ start: S.parseClock(match[1]), title: match[2].slice(0, 100) });
    }
    found.sort((a, b) => a.start - b.start);
    if (found.length && found[0].start > 0) found.unshift({ start: 0, title: t("stChapterIntro") });
    return found;
  }
  function mountChapters({ video, file, items = [], auto = true, onAuto, onChange }) {
    const url = file ? URL.createObjectURL(file) : "";
    let seq = 0, list = items.map((item) => ({ ...item, id: ++seq })), chosen = null;
    const preview = S.player(video, { src: url || undefined, onTime: (time) => line.setTime(time, { follow: !preview.video?.paused }) });
    const total = () => preview.duration() || Number(video.durationSeconds) || Math.max(60, (list.at(-1)?.start || 0) + 30);
    const clean = () => list.map(({ id, ...item }) => item);
    const done = () => { list.sort((a, b) => a.start - b.start); paint(); onChange?.(clean()); };
    const rows = h("ol", { class: "st-chapters" });
    const nodes = new Map();
    const line = S.timeline({
      label: t("stChapters"), duration: total, selected: () => (chosen ? [chosen] : []), onSeek: (time) => preview.seek(time),
      rows: () => [{ id: "chapters", label: t("stChapters"), icon: "list-ordered", height: 58, items: list.map((item, index) => ({ id: item.id, start: item.start, end: list[index + 1]?.start ?? total(), label: item.title || t("stChapterN", { n: fmt.number(index + 1) }), tone: "chapter" })) }],
      onSelect: (id) => { chosen = id; paint(); },
      onChange: (entry, change, phase) => {
        const index = list.findIndex((item) => item.id === entry.id), item = list[index], next = list[index + 1];
        // A chapter is only its start: the end of one is the start of the next
        if (change.mode === "end") { if (next) next.start = Math.round(Math.max(item.start + 1, Math.min(change.end, (list[index + 2]?.start ?? total()) - 1)) * 10) / 10; }
        else if (index > 0) item.start = Math.round(Math.max(list[index - 1].start + 1, Math.min(change.start, (next?.start ?? total()) - 1)) * 10) / 10;
        if (phase === "end") done(); else line.paint();
        return { start: item.start, end: next?.start ?? total() };
      },
    });
    function paint() {
      const ids = new Set(list.map((item) => item.id));
      for (const [id, row] of nodes) if (!ids.has(id)) { row.node.remove(); nodes.delete(id); }
      list.forEach((item, index) => {
        let row = nodes.get(item.id);
        if (!row) {
          const start = h("input", { class: "st-input st-cap-time", type: "text", autocomplete: "off", dir: "ltr" }), title = h("input", { class: "st-input", type: "text", maxlength: 100, dir: "auto", i18nPlaceholder: "stChapterTitle" });
          start.addEventListener("change", () => { const value = S.parseClock(start.value); start.setAttribute("aria-invalid", String(!Number.isFinite(value))); if (Number.isFinite(value)) { item.start = value; done(); } });
          title.addEventListener("input", () => { item.title = title.value; line.paint(); onChange?.(clean()); });
          const node = h("li", { class: "st-chapter" }, [start, title, S.iconButton("play", "stPlay", () => { preview.seek(item.start); void preview.video?.play().catch(() => {}); }), h("button", { type: "button", class: "mx-icon-btn", onClick: () => { list = list.filter((entry) => entry !== item); if (list.length) list[0].start = 0; done(); } }, [icon("trash-2")])]);
          row = { node, start, title };
          nodes.set(item.id, row);
        }
        const n = fmt.number(index + 1);
        row.start.setAttribute("aria-label", t("stChapterStartN", { n })); row.title.setAttribute("aria-label", t("stChapterTitleN", { n })); row.node.lastChild.setAttribute("aria-label", t("stRemoveChapterN", { n }));
        if (document.activeElement !== row.start) row.start.value = clock(item.start, item.start % 1 ? 1 : 0);
        if (row.title.value !== (item.title || "")) row.title.value = item.title || "";
        row.node.classList.toggle("is-selected", item.id === chosen);
        rows.append(row.node);
      });
      line.paint();
    }
    const add = S.actionButton("stAddChapterHere", "plus", () => {
      const at = list.length ? Math.round((preview.video?.currentTime ?? list.at(-1).start + 10) * 10) / 10 : 0;
      const taken = list.find((item) => Math.abs(item.start - at) < 1);
      if (taken) { nodes.get(taken.id).title.focus(); return; }
      const item = { id: ++seq, start: at, title: "" };
      list.push(item); chosen = item.id; done();
      nodes.get(item.id).title.focus();
    });
    const paste = h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick: () => {
      const text = S.textInput("stTimestamps", { multiline: true, rows: 8, help: "stTimestampsHelp", value: readTimestamps(video.description || "").map((item) => fmt.duration(item.start) + " " + item.title).join("\n") });
      const use = S.actionButton("stUseThese", "check", () => { const found = readTimestamps(text.input.value); if (!found.length) { text.setError(t("stErrTimestamps")); return; } list = found.map((item) => ({ ...item, id: ++seq })); d.close(); done(); });
      const d = S.dialog({ title: "stFromTimestamps", icon: "list-ordered", body: [text], foot: [h("div", { class: "st-row" }, [use])] });
      d.open();
    } }, [icon("clipboard-paste"), h("span", { i18n: "stFromTimestamps" })]);
    const element = h("div", { class: "st-chapter-editor" }, [
      S.switchRow("stAutoChapters", { sub: "stAutoChaptersHelp", checked: auto, onChange: onAuto }),
      h("div", { class: "st-es-main" }, [h("div", { class: "st-es-view" }, [preview.node]), h("div", { class: "st-stack" }, [h("div", { class: "st-row" }, [add, paste]), rows, h("p", { class: "st-muted", i18n: "stChaptersHelp" })])]),
      h("div", { class: "st-cap-time-area" }, [h("div", { class: "st-row st-tight st-end" }, [S.zoomButtons(line)]), line.element]),
    ]);
    preview.video?.addEventListener("loadedmetadata", () => line.paint());
    paint();
    window.MunetiosExpressive.enhance(element);
    return { element, destroy() { preview.destroy(); line.destroy(); if (url) URL.revokeObjectURL(url); } };
  }
  S.chapterEditor = { mount: mountChapters, readTimestamps };

  // ------------------------------------------------------------------ thumbnails
  function framePicker({ video, file, onPick }) {
    const url = file ? URL.createObjectURL(file) : "", stop = new AbortController();
    const preview = S.player(video, { src: url || undefined, compact: true });
    const strip = h("div", { class: "st-frames" });
    const use = S.actionButton("stUseFrame", "image", async () => {
      use.disabled = true;
      try { const blob = await S.media.still(file || S.media.originalUrl(video), preview.video?.currentTime || 0); await onPick(blob); d.close(); }
      catch (error) { S.toast(errorText(error, "stErrFrame"), "error"); }
      finally { use.disabled = false; }
    });
    const step = (name, key, by) => S.iconButton(name, key, () => { preview.video?.pause(); preview.seek((preview.video?.currentTime || 0) + by); });
    const d = S.dialog({ title: "stChooseFrame", sub: "stChooseFrameHelp", icon: "image", narrow: false, className: "st-frame-dialog", body: [h("div", { class: "st-stack" }, [preview.node, strip])], foot: [h("div", { class: "st-row st-tight st-foot-start" }, [step("chevron-left", "stPreviousFrame", -1 / 30), step("chevron-right", "stNextFrame", 1 / 30)]), h("div", { class: "st-row" }, [use])], onClose: () => { stop.abort(); preview.destroy(); if (url) URL.revokeObjectURL(url); } });
    d.open();
    const length = Number(video.durationSeconds) || preview.duration();
    const fill = (duration) => {
      if (!duration || strip.childElementCount) return;
      const times = Array.from({ length: 10 }, (_, index) => duration * (index + 0.5) / 10);
      const slots = times.map((time) => h("button", { type: "button", class: "st-frame", "aria-label": t("stFrameAt", { time: fmt.duration(time) }), onClick: () => preview.seek(time) }));
      strip.append(...slots);
      S.media.frames(file || S.media.originalUrl(video), times, { width: 240, signal: stop.signal, onFrame: (canvas, index) => { if (canvas) { const copy = document.createElement("canvas"); copy.width = canvas.width; copy.height = canvas.height; copy.getContext("2d").drawImage(canvas, 0, 0); slots[index]?.replaceChildren(copy); } } }).catch(() => strip.remove());
    };
    if (length) fill(length); else preview.video?.addEventListener("loadedmetadata", () => fill(preview.duration()), { once: true });
  }
  S.thumbnailPicker = function thumbnailPicker({ video, file, frames = () => [], preparing = () => false, choice, onChoose, onVideo }) {
    const input = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", hidden: true });
    const grid = h("div", { class: "st-thumb-choices" }), note = h("p", { class: "st-muted", role: "status" });
    const element = h("div", { class: "st-stack" }, [grid, note, input]);
    let busy = false;
    async function custom(blob) {
      busy = true;
      try {
        const image = await S.readThumbnail(blob);
        const result = await api("videos", { method: "POST", body: { id: video().id, action: "thumbnail", image } });
        onVideo(result.video);
        element.paint();
        S.toast(t("stThumbSaved"), "success");
      } finally { busy = false; }
    }
    input.addEventListener("change", async () => {
      const picked = input.files[0];
      input.value = "";
      if (!picked || busy) return;
      try { await custom(picked); } catch (error) { S.toast(errorText(error, "stErrThumb"), "error"); }
    });
    let painted = "";
    element.paint = () => {
      const value = video(), saved = value.autoThumbnails || [], local = frames(), chosen = choice() || "auto-1";
      // The device's own pictures stay on screen until the saved ones exist (they show the same moments)
      const auto = [0, 1, 2].map((index) => saved[index] || local[index]).filter(Boolean), key = JSON.stringify([auto, value.customThumbnail, chosen, preparing()]);
      if (key === painted) return;
      painted = key;
      const option = (id, src, label) => h("button", { type: "button", class: "st-thumb-choice", "aria-pressed": String(chosen === id), "aria-label": label, onClick: () => { onChoose(id); element.paint(); } }, [h("img", { src, alt: "" }), h("span", { class: "st-thumb-mark", "aria-hidden": "true" }, [icon("check")])]);
      const active = grid.contains(document.activeElement) ? [...grid.children].indexOf(document.activeElement) : -1;
      grid.replaceChildren(...[
        ...auto.map((src, index) => option("auto-" + (index + 1), src, t("stThumbAuto", { n: fmt.number(index + 1) }))),
        ...(!auto.length && preparing() ? [0, 1, 2].map(() => h("span", { class: "st-thumb-choice is-waiting mx-skeleton", "aria-hidden": "true" })) : []),
        value.customThumbnail ? option("custom", value.customThumbnail, t("stThumbCustom")) : null,
        h("button", { type: "button", class: "st-thumb-choice is-upload", onClick: () => input.click() }, [icon("image-up"), h("span", { i18n: "stUploadThumb" })]),
        file || value.status === "ready" ? h("button", { type: "button", class: "st-thumb-choice is-upload", onClick: () => framePicker({ video: value, file, onPick: custom }) }, [icon("film"), h("span", { i18n: "stChooseFrame" })]) : null,
      ].filter(Boolean));
      grid.children[active]?.focus();
      note.hidden = auto.length > 0;
      note.textContent = auto.length ? "" : t(preparing() ? "stThumbsSoon" : "stThumbsAfterProcessing");
    };
    element.paint();
    return element;
  };
})();
