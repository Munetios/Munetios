/*!
 * SuperVidPlayer Studio Editor tab (studio-video-edit.js): trim the start and end, cut out sections, and blur parts
 * of the picture after upload. Everything happens on the original upload's timeline (the server keeps the original
 * after the first edit), so edits can change again later or go back to the original. Saving reprocesses the video.
 * Blur areas are drawn on the preview: drag to move, drag the corner to resize, or use the arrow keys
 * (Shift + arrows resizes). The server renders the real blur; the preview shows where it goes.
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, api, errorText } = S;
  const round = (value) => Math.round(value * 100) / 100;

  // m:ss.s (h:mm:ss.s past an hour)
  function clock(seconds) {
    const value = Math.max(0, Number(seconds) || 0);
    const tenths = Math.round(value * 10) / 10;
    const whole = Math.floor(tenths), fraction = Math.round((tenths - whole) * 10);
    const hours = Math.floor(whole / 3600), minutes = Math.floor((whole % 3600) / 60), secs = whole % 60;
    const tail = String(secs).padStart(2, "0") + (fraction ? "." + fraction : "");
    return hours ? hours + ":" + String(minutes).padStart(2, "0") + ":" + tail : minutes + ":" + tail;
  }
  // The parts of the original that stay (same rules as svp-edits.js on the server)
  function keepRanges(edits, duration) {
    let ranges = [[edits.trimStart, edits.trimEnd]];
    for (const cut of [...edits.cuts].sort((a, b) => a.start - b.start)) {
      ranges = ranges.flatMap(([a, b]) => (cut.end <= a || cut.start >= b ? [[a, b]] : [[a, Math.min(b, cut.start)], [Math.max(a, cut.end), b]])).filter(([a, b]) => b - a > 0.05);
    }
    return ranges.filter(([a, b]) => b - a > 0.05 && a < duration);
  }

  function render({ ctx, video, onApplied }) {
    const duration = Number(video.originalDuration) || Number(video.durationSeconds) || 0;
    const fresh = () => ({ trimStart: 0, trimEnd: duration, cuts: [], blurs: [] });
    const fromVideo = () => {
      const saved = video.edits;
      if (!saved) return fresh();
      return { trimStart: saved.trimStart ?? 0, trimEnd: saved.trimEnd ?? duration, cuts: (saved.cuts || []).map((cut) => ({ ...cut })), blurs: (saved.blurs || []).map((blur) => ({ ...blur })) };
    };
    let edits = fromVideo();
    let saved = JSON.stringify(edits);
    let selected = -1;
    const dirty = () => JSON.stringify(edits) !== saved;

    if (video.status !== "ready" || !duration) {
      return { nodes: [S.stateView({ icon: "scissors", title: "stEditorUnavailable", body: "stEditorUnavailableBody", headingLevel: "h2" })], dirty: () => false, destroy() {} };
    }

    // Preview of the original (the kept original after the first edit, else the upload as it is)
    const source = video.originalSrc || "/api/supervidplayer/media/" + encodeURIComponent(video.id) + "/download.mp4";
    const preview = S.player({ ...video, previewSrc: source, durationSeconds: duration }, { onTime: () => { paintLayer(); paintPlayhead(); } });
    const media = preview.video;
    const box = preview.node.querySelector(".st-player");
    const layer = h("div", { class: "st-blur-layer" });
    box?.append(layer);
    const now = () => round(media?.currentTime || 0);
    const seek = (time) => { if (media) media.currentTime = Math.max(0, Math.min(duration, time)); };

    // The picture's area inside the player (the video keeps its shape, so there can be bars around it)
    function placeLayer() {
      if (!box || !media) return;
      const bw = box.clientWidth, bh = box.clientHeight, vw = media.videoWidth || 16, vh = media.videoHeight || 9;
      const scale = Math.min(bw / vw, bh / vh), w = vw * scale, hh = vh * scale;
      Object.assign(layer.style, { left: (bw - w) / 2 + "px", top: (bh - hh) / 2 + "px", width: w + "px", height: hh + "px" });
    }
    media?.addEventListener("loadedmetadata", placeLayer);
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(placeLayer) : null;
    if (box) resize?.observe(box);

    // ------------------------------------------------------------------ blur areas on the preview
    function paintLayer() {
      const time = media?.currentTime || 0;
      layer.replaceChildren(...edits.blurs.map((blur, index) => {
        const active = time >= blur.start && time <= blur.end;
        const node = h("div", { class: "st-blur-box" + (index === selected ? " is-selected" : "") + (active ? "" : " is-inactive"), tabindex: "0", role: "button", "aria-label": t("stBlurArea", { n: index + 1 }), style: `left:${blur.x}%;top:${blur.y}%;width:${blur.w}%;height:${blur.h}%` }, [
          h("span", { class: "st-blur-number", text: String(index + 1) }),
          h("span", { class: "st-blur-handle", "aria-hidden": "true" }),
        ]);
        node.addEventListener("pointerdown", (event) => startDrag(event, index, event.target.classList.contains("st-blur-handle") ? "resize" : "move"));
        node.addEventListener("keydown", (event) => keyMove(event, index));
        node.addEventListener("focus", () => select(index));
        return node;
      }));
    }
    // Selecting only changes classes: rebuilding the boxes here would drop the one being dragged
    function select(index) {
      selected = index;
      [...layer.children].forEach((node, at) => node.classList.toggle("is-selected", at === index));
      [...blursHost.children].forEach((node, at) => node.classList.toggle("is-selected", at === index));
    }
    function startDrag(event, index, mode) {
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.focus({ preventScroll: true });
      select(index);
      const blur = edits.blurs[index], rect = layer.getBoundingClientRect();
      const start = { x: event.clientX, y: event.clientY, blur: { ...blur } };
      const target = event.currentTarget;
      target.setPointerCapture?.(event.pointerId);
      const move = (next) => {
        const dx = ((next.clientX - start.x) / rect.width) * 100, dy = ((next.clientY - start.y) / rect.height) * 100;
        if (mode === "move") {
          blur.x = round(Math.min(100 - blur.w, Math.max(0, start.blur.x + dx)));
          blur.y = round(Math.min(100 - blur.h, Math.max(0, start.blur.y + dy)));
        } else {
          blur.w = round(Math.min(100 - blur.x, Math.max(2, start.blur.w + dx)));
          blur.h = round(Math.min(100 - blur.y, Math.max(2, start.blur.h + dy)));
        }
        Object.assign(target.style, { left: blur.x + "%", top: blur.y + "%", width: blur.w + "%", height: blur.h + "%" });
      };
      const up = () => { target.removeEventListener("pointermove", move); target.removeEventListener("pointerup", up); target.removeEventListener("pointercancel", up); changed(); };
      target.addEventListener("pointermove", move);
      target.addEventListener("pointerup", up);
      target.addEventListener("pointercancel", up);
    }
    function keyMove(event, index) {
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (!step) return;
      event.preventDefault();
      const blur = edits.blurs[index];
      if (event.shiftKey) {
        blur.w = round(Math.min(100 - blur.x, Math.max(2, blur.w + step[0])));
        blur.h = round(Math.min(100 - blur.y, Math.max(2, blur.h + step[1])));
      } else {
        blur.x = round(Math.min(100 - blur.w, Math.max(0, blur.x + step[0])));
        blur.y = round(Math.min(100 - blur.h, Math.max(0, blur.y + step[1])));
      }
      changed();
      layer.children[index]?.focus();
    }

    // ------------------------------------------------------------------ timeline
    const playhead = h("span", { class: "st-edit-playhead" });
    const timeline = h("div", { class: "st-edit-timeline", "aria-hidden": "true" });
    timeline.addEventListener("click", (event) => { const rect = timeline.getBoundingClientRect(); seek(((event.clientX - rect.left) / rect.width) * duration); });
    function paintPlayhead() { playhead.style.insetInlineStart = ((media?.currentTime || 0) / duration) * 100 + "%"; }
    function paintTimeline() {
      const removed = [];
      let at = 0;
      for (const [a, b] of keepRanges(edits, duration)) { if (a > at) removed.push([at, a]); at = b; }
      if (at < duration) removed.push([at, duration]);
      timeline.replaceChildren(
        ...removed.map(([a, b]) => h("span", { class: "st-edit-removed", style: `inset-inline-start:${(a / duration) * 100}%;inline-size:${((b - a) / duration) * 100}%` })),
        ...edits.blurs.map((blur) => h("span", { class: "st-edit-blurspan", style: `inset-inline-start:${(blur.start / duration) * 100}%;inline-size:${((blur.end - blur.start) / duration) * 100}%` })),
        playhead,
      );
      paintPlayhead();
    }

    // ------------------------------------------------------------------ fields
    function timeField(labelKey, value, onChange) {
      const field = S.textInput(labelKey, { value: clock(value) });
      field.input.inputMode = "decimal";
      field.input.addEventListener("change", () => {
        const parsed = S.parseClock(field.input.value);
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > duration + 0.05) { field.setError(t("stErrEditTime", { max: clock(duration) })); return; }
        field.setError("");
        onChange(round(Math.min(duration, parsed)));
        field.input.value = clock(Math.min(duration, parsed));
      });
      const use = h("button", { type: "button", class: "mx-btn mx-btn-glass st-edit-now" }, [icon("locate-fixed"), h("span", { i18n: "stUseCurrentTime" })]);
      use.addEventListener("click", () => { const time = now(); field.input.value = clock(time); field.setError(""); onChange(time); });
      return h("div", { class: "st-edit-time" }, [field, use]);
    }
    const trimHost = h("div", { class: "st-field-row" });
    const cutsHost = h("div", { class: "st-stack" });
    const blursHost = h("div", { class: "st-stack" });
    const summary = h("p", { class: "st-edit-summary", role: "status" });
    function paintTrim() {
      trimHost.replaceChildren(
        timeField("stTrimStart", edits.trimStart, (value) => { edits.trimStart = value; changed(false); }),
        timeField("stTrimEnd", edits.trimEnd, (value) => { edits.trimEnd = value; changed(false); }),
      );
    }
    function paintCuts() {
      cutsHost.replaceChildren(...edits.cuts.map((cut, index) => h("div", { class: "st-edit-item" }, [
        h("div", { class: "st-row st-row-between" }, [h("h4", { text: t("stCutNumber", { n: index + 1 }) }), h("button", { type: "button", class: "mx-icon-btn", "aria-label": t("stRemoveCut", { n: index + 1 }), onClick: () => { edits.cuts.splice(index, 1); paintCuts(); changed(false); } }, [icon("trash-2")])]),
        h("div", { class: "st-field-row" }, [
          timeField("stFrom", cut.start, (value) => { cut.start = value; changed(false); }),
          timeField("stTo", cut.end, (value) => { cut.end = value; changed(false); }),
        ]),
      ])));
    }
    function paintBlurs() {
      blursHost.replaceChildren(...edits.blurs.map((blur, index) => h("div", { class: "st-edit-item" + (index === selected ? " is-selected" : "") }, [
        h("div", { class: "st-row st-row-between" }, [
          h("h4", { text: t("stBlurArea", { n: index + 1 }) }),
          h("div", { class: "st-row" }, [
            h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick: () => { seek(blur.start); select(index); paintLayer(); layer.children[index]?.focus(); } }, [icon("square-dashed-mouse-pointer"), h("span", { i18n: "stShowOnPreview" })]),
            h("button", { type: "button", class: "mx-icon-btn", "aria-label": t("stRemoveBlur", { n: index + 1 }), onClick: () => { edits.blurs.splice(index, 1); selected = -1; paintBlurs(); changed(false); } }, [icon("trash-2")]),
          ]),
        ]),
        h("div", { class: "st-field-row" }, [
          timeField("stFrom", blur.start, (value) => { blur.start = value; changed(false); }),
          timeField("stTo", blur.end, (value) => { blur.end = value; changed(false); }),
        ]),
      ])));
      window.MunetiosExpressive.translate?.(blursHost);
    }
    function problem() {
      if (edits.trimEnd - edits.trimStart < 1) return t("stErrEditTooShort");
      if (edits.cuts.some((cut) => !(cut.end > cut.start))) return t("stErrCutOrder");
      if (edits.blurs.some((blur) => !(blur.end > blur.start))) return t("stErrBlurOrder");
      const kept = keepRanges(edits, duration).reduce((sum, [a, b]) => sum + b - a, 0);
      if (kept < 1) return t("stErrEditTooShort");
      return "";
    }
    const apply = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [icon("save"), h("span", { i18n: "stSaveEdits" })]);
    const reset = h("button", { type: "button", class: "mx-btn mx-btn-glass" }, [h("span", { i18n: "stDiscard" })]);
    const revert = video.originalSrc ? h("button", { type: "button", class: "mx-btn mx-btn-glass" }, [icon("undo-2"), h("span", { i18n: "stRevertOriginal" })]) : null;
    function changed(repaintFields = true) {
      const kept = keepRanges(edits, duration).reduce((sum, [a, b]) => sum + b - a, 0);
      const issue = problem();
      summary.classList.toggle("is-error", Boolean(issue));
      summary.textContent = issue || t("stEditNewLength", { length: clock(kept), original: clock(duration) });
      apply.disabled = !dirty() || Boolean(issue);
      reset.disabled = !dirty();
      paintTimeline();
      paintLayer();
      if (repaintFields) paintBlurs();
    }

    const addCut = h("button", { type: "button", class: "mx-btn mx-btn-glass" }, [icon("scissors"), h("span", { i18n: "stAddCut" })]);
    addCut.addEventListener("click", () => {
      const start = Math.min(now(), Math.max(0, duration - 1));
      edits.cuts.push({ start, end: round(Math.min(duration, start + 5)) });
      paintCuts();
      changed(false);
    });
    const addBlur = h("button", { type: "button", class: "mx-btn mx-btn-glass" }, [icon("square-dashed"), h("span", { i18n: "stAddBlur" })]);
    addBlur.addEventListener("click", () => {
      edits.blurs.push({ x: 35, y: 30, w: 30, h: 40, start: 0, end: duration });
      selected = edits.blurs.length - 1;
      changed();
      layer.children[selected]?.focus();
    });
    reset.addEventListener("click", () => { edits = fromVideo(); selected = -1; paintTrim(); paintCuts(); changed(); });
    apply.addEventListener("click", async () => {
      const issue = problem();
      if (issue) return;
      if (!(await S.confirm({ title: t("stSaveEditsTitle"), body: t("stSaveEditsBody"), confirmLabel: t("stSaveEdits"), icon: "scissors" }))) return;
      apply.disabled = true;
      try {
        const result = await api("videos", { method: "POST", body: { id: video.id, action: "apply-edits", baseRevision: video.revision || 0, edits } });
        saved = JSON.stringify(edits);
        S.toast(t("stEditsSaving"), "success");
        onApplied?.(result.video);
      } catch (error) { S.toast(errorText(error, "stErrSaveEdits"), "error"); changed(false); }
    });
    revert?.addEventListener("click", async () => {
      if (!(await S.confirm({ title: t("stRevertOriginalTitle"), body: t("stRevertOriginalBody"), confirmLabel: t("stRevertOriginal"), danger: true, icon: "undo-2" }))) return;
      revert.disabled = true;
      try {
        const result = await api("videos", { method: "POST", body: { id: video.id, action: "revert-edits", baseRevision: video.revision || 0 } });
        edits = fresh(); saved = JSON.stringify(edits);
        S.toast(t("stEditsSaving"), "success");
        onApplied?.(result.video);
      } catch (error) { S.toast(errorText(error, "stErrSaveEdits"), "error"); revert.disabled = false; }
    });

    paintTrim();
    paintCuts();
    changed();
    const nodes = [
      h("p", { class: "st-muted", style: "margin:0", i18n: video.originalSrc ? "stEditorIntroEdited" : "stEditorIntro" }),
      video.editError ? h("div", { class: "st-inline-error", role: "alert" }, [icon("circle-alert"), h("span", { i18n: "stErrEditFailed" })]) : null,
      preview.node,
      timeline,
      h("h3", { class: "st-edit-heading", i18n: "stTrim" }),
      h("p", { class: "st-muted", style: "margin:0", i18n: "stTrimHelp" }),
      trimHost,
      h("div", { class: "st-row st-row-between" }, [h("h3", { class: "st-edit-heading", i18n: "stCuts" }), addCut]),
      h("p", { class: "st-muted", style: "margin:0", i18n: "stCutsHelp" }),
      cutsHost,
      h("div", { class: "st-row st-row-between" }, [h("h3", { class: "st-edit-heading", i18n: "stBlurs" }), addBlur]),
      h("p", { class: "st-muted", style: "margin:0", i18n: "stBlursHelp" }),
      blursHost,
      summary,
      h("div", { class: "st-row st-edit-actions" }, [revert, reset, apply].filter(Boolean)),
    ].filter(Boolean);
    return { nodes, dirty, destroy() { resize?.disconnect(); media?.pause(); } };
  }

  S.videoEdit = { render, clock };
})();
