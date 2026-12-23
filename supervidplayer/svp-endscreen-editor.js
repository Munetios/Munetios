/*!
 * SuperVidPlayer end screen editor (svp-endscreen-editor.js), used by step 4 (End screens & comments) of the upload and edit dialog.
 *   SVPEndScreenEditor.mount(host, { video, request, save(items) })
 * Elements: specific video, latest upload, recommended video, playlist, follow button, channel link, https link.
 * Positions and sizes are percentages of the frame; times follow the video's own clock in the player.
 */
(function () {
  "use strict";
  if (window.SVPEndScreenEditor) return;
  const ui = window.MunetiosExpressive;
  const { h } = window.SVPPosts;
  const types = ["video", "latest", "recommended", "playlist", "follow", "channel", "link"];
  const icons = { video: "square-play", latest: "clock", recommended: "sparkles", playlist: "list-video", follow: "user-plus", channel: "square-user", link: "link" };
  const sizes = { follow: [14, 24], channel: [14, 24], link: [26, 14] };

  function mount(host, { video, request, save, previewSource = video.previewSrc || "/api/supervidplayer/media/" + encodeURIComponent(video.id) + "/download.mp4" }) {
    const duration = Number(video.durationSeconds) || 0;
    let items = (video.endScreens || []).map(item => ({ ...item }));
    let selected = items[0]?.id || null;
    const history = [], future = [];
    const snapshot = () => { history.push(JSON.stringify(items)); future.length = 0; };
    const media = h("video", { src: previewSource, muted: true, playsinline: true, preload: "metadata" });
    const canvas = h("div", { class: "svp-es-canvas" }, [media, h("div", { class: "svp-es-safe", "aria-hidden": "true" })]);
    const timeline = h("div", { class: "svp-es-timeline", "aria-hidden": "true" });
    const panel = h("div", { class: "svp-editor-main" });
    const status = h("span", { class: "svp-autosave", role: "status" });
    const button = (key, icon, handler, classes = "mx-btn mx-btn-tonal") => { const node = h("button", { type: "button", class: classes, label: key && !icon ? null : null }, [ui.icon(icon), key ? h("span", { i18n: key }) : null]); node.addEventListener("click", handler); return node; };
    const defaults = type => {
      const [w, h_] = sizes[type] || [30, 30];
      return { id: crypto.randomUUID(), type, target: type === "follow" ? video.channelId : "", x: 8, y: 20, w, h: h_, start: Math.max(0, duration - 20), end: duration };
    };
    const templates = {
      esTemplateVideoFollow: () => [{ ...defaults("recommended"), x: 10, y: 25, w: 40, h: 40 }, { ...defaults("follow"), x: 62, y: 30, w: 16, h: 28 }],
      esTemplateTwoVideos: () => [{ ...defaults("latest"), x: 8, y: 25, w: 40, h: 40 }, { ...defaults("recommended"), x: 52, y: 25, w: 40, h: 40 }],
      esTemplateFull: () => [{ ...defaults("latest"), x: 6, y: 22, w: 36, h: 36 }, { ...defaults("playlist"), x: 46, y: 22, w: 36, h: 36 }, { ...defaults("follow"), x: 84, y: 60, w: 12, h: 22 }],
    };
    const addMenu = h("div", { class: "mx-menu liquid-glass", id: "svpEsAddMenu", role: "menu", hidden: true }, types.map(type => h("button", { type: "button", class: "mx-menu-item", "data-value": type }, [ui.icon(icons[type]), h("span", { i18n: "esType_" + type })])));
    addMenu.addEventListener("mx-select", event => { snapshot(); const item = defaults(event.detail.value); items.push(item); selected = item.id; render(); });
    const templateMenu = h("div", { class: "mx-menu liquid-glass", id: "svpEsTemplateMenu", role: "menu", hidden: true }, Object.keys(templates).map(key => h("button", { type: "button", class: "mx-menu-item", "data-value": key }, [ui.icon("layout-template"), h("span", { i18n: key })])));
    templateMenu.addEventListener("mx-select", event => { snapshot(); items = templates[event.detail.value](); selected = items[0].id; render(); });
    const toolbar = h("div", { class: "svp-toolbar" }, [
      h("div", { class: "mx-menu-anchor" }, [h("button", { type: "button", class: "mx-btn mx-btn-filled", "data-mx-menu": "svpEsAddMenu", "aria-controls": "svpEsAddMenu" }, [ui.icon("plus"), h("span", { i18n: "esAdd" })]), addMenu]),
      h("div", { class: "mx-menu-anchor" }, [h("button", { type: "button", class: "mx-btn mx-btn-tonal", "data-mx-menu": "svpEsTemplateMenu", "aria-controls": "svpEsTemplateMenu" }, [ui.icon("layout-template"), h("span", { i18n: "esTemplates" })]), templateMenu]),
      button(null, "undo-2", () => { if (!history.length) return; future.push(JSON.stringify(items)); items = JSON.parse(history.pop()); render(); }, "mx-icon-btn"),
      button(null, "redo-2", () => { if (!future.length) return; history.push(JSON.stringify(items)); items = JSON.parse(future.pop()); render(); }, "mx-icon-btn"),
      button("esPreview", "play", () => { media.currentTime = Math.max(0, duration - 20); media.play().catch(() => {}); }),
      button("save", "save", async () => { status.textContent = ui.t("autosaveSaving"); const ok = await save(items.map(clean)); status.textContent = ui.t(ok ? "autosaveSaved" : "errSaveChanges"); }, "mx-btn mx-btn-filled"),
      status,
    ]);
    toolbar.querySelectorAll(".mx-icon-btn")[0].dataset.mxI18nLabel = "undo";
    toolbar.querySelectorAll(".mx-icon-btn")[1].dataset.mxI18nLabel = "editorRedo";
    host.replaceChildren(h("h2", { i18n: "studioTab_endscreens" }), h("p", { class: "mu-muted", i18n: video.endScreensEnabled === false ? "esDisabledNote" : "esHelp" }), toolbar, h("div", { class: "svp-cap-editor-top" }, [h("div", { class: "svp-editor-main" }, [canvas, timeline]), panel]));
    const clean = item => { const { id, type, target, x, y, w, h: height, start, end, label } = item; return { id, type, target, x, y, w, h: height, start, end, label }; };

    // Alignment guides: snap to the frame's center and other elements' edges/centers
    function snap(item, others) {
      const guides = [];
      const lines = { x: [50, 5, 95, ...others.flatMap(other => [other.x, other.x + other.w, other.x + other.w / 2])], y: [50, 5, 95, ...others.flatMap(other => [other.y, other.y + other.h, other.y + other.h / 2])] };
      for (const axis of ["x", "y"]) {
        const size = axis === "x" ? item.w : item.h;
        for (const [edge, offset] of [["start", 0], ["center", size / 2], ["end", size]]) {
          const line = lines[axis].find(value => Math.abs(item[axis] + offset - value) < 1.5);
          if (line !== undefined) { item[axis] = line - offset; guides.push({ axis, value: line }); void edge; break; }
        }
      }
      return guides;
    }
    function render() {
      canvas.querySelectorAll(".svp-es-item, .svp-es-guide").forEach(node => node.remove());
      for (const item of items) {
        const node = h("div", { class: "svp-es-item" + (item.id === selected ? " is-selected" : "") + (item.draft ? " is-draft" : ""), tabindex: "0", style: `inset-inline-start:${item.x}%;inset-block-start:${item.y}%;inline-size:${item.w}%;block-size:${item.h}%`, label: "esType_" + item.type },
          [h("span", {}, [ui.icon(icons[item.type]), h("span", { text: " " + (item.label || ui.t("esType_" + item.type)) })]), h("span", { class: "svp-es-resize", "aria-hidden": "true" })]);
        node.addEventListener("pointerdown", event => drag(event, item, event.target.classList.contains("svp-es-resize")));
        node.addEventListener("focus", () => { if (selected !== item.id) { selected = item.id; renderPanel(); canvas.querySelectorAll(".svp-es-item").forEach(el => el.classList.toggle("is-selected", el === node)); } });
        node.addEventListener("keydown", event => {
          const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
          if (!delta) return;
          event.preventDefault();
          snapshot();
          if (event.shiftKey) { item.w = Math.max(8, Math.min(100 - item.x, item.w + delta[0])); item.h = Math.max(8, Math.min(100 - item.y, item.h + delta[1])); }
          else { item.x = Math.max(0, Math.min(100 - item.w, item.x + delta[0])); item.y = Math.max(0, Math.min(100 - item.h, item.y + delta[1])); }
          render();
          canvas.querySelector(".svp-es-item.is-selected")?.focus();
        });
        canvas.append(node);
      }
      timeline.replaceChildren(...items.map((item, index) => h("span", { class: "svp-es-bar", style: `inset-inline-start:${duration ? (item.start ?? duration - 20) / duration * 100 : 0}%;inline-size:${duration ? Math.max(1, ((item.end ?? duration) - (item.start ?? duration - 20)) / duration * 100) : 100}%;inset-block-start:${4 + (index % 3) * 16}px;block-size:12px` })));
      renderPanel();
      ui.translate(canvas); ui.enhance(canvas);
    }
    function drag(event, item, resize) {
      event.preventDefault();
      selected = item.id;
      snapshot();
      const node = event.currentTarget, rect = canvas.getBoundingClientRect(), origin = { x: event.clientX, y: event.clientY, item: { ...item } };
      node.setPointerCapture(event.pointerId);
      const others = items.filter(other => other.id !== item.id);
      const move = moveEvent => {
        const dx = (moveEvent.clientX - origin.x) / rect.width * 100 * (getComputedStyle(canvas).direction === "rtl" ? -1 : 1), dy = (moveEvent.clientY - origin.y) / rect.height * 100;
        if (resize) { item.w = Math.max(8, Math.min(100 - item.x, origin.item.w + dx)); item.h = Math.max(8, Math.min(100 - item.y, origin.item.h + dy)); }
        else { item.x = Math.max(0, Math.min(100 - item.w, origin.item.x + dx)); item.y = Math.max(0, Math.min(100 - item.h, origin.item.y + dy)); }
        canvas.querySelectorAll(".svp-es-guide").forEach(guide => guide.remove());
        if (!resize) for (const guide of snap(item, others)) canvas.append(h("span", { class: "svp-es-guide is-" + guide.axis, style: (guide.axis === "x" ? "inset-inline-start:" : "inset-block-start:") + guide.value + "%" }));
        Object.assign(node.style, { insetInlineStart: item.x + "%", insetBlockStart: item.y + "%", inlineSize: item.w + "%", blockSize: item.h + "%" });
      };
      const up = () => { node.removeEventListener("pointermove", move); node.removeEventListener("pointerup", up); item.x = Math.round(item.x * 10) / 10; item.y = Math.round(item.y * 10) / 10; item.w = Math.round(item.w * 10) / 10; item.h = Math.round(item.h * 10) / 10; render(); };
      node.addEventListener("pointermove", move);
      node.addEventListener("pointerup", up);
    }
    function renderPanel() {
      const item = items.find(entry => entry.id === selected);
      if (!item) { panel.replaceChildren(h("p", { class: "mu-muted", i18n: items.length ? "esSelect" : "esEmpty" })); ui.translate(panel); return; }
      const input = (key, value, onChange, attrs = {}) => { const node = h("input", { class: "svp-style-input", value: value ?? "", "aria-label": ui.t(key), placeholder: ui.t(key), ...attrs }); node.addEventListener("change", () => { snapshot(); onChange(node.value); render(); }); return h("label", { class: "svp-style-field" }, [h("span", { class: "svp-style-label", i18n: key }), node]); };
      const clock = window.SVPPlayerTools.clock;
      const parse = value => { const parts = String(value).split(":").map(Number); return parts.some(Number.isNaN) ? NaN : parts.reduce((total, part) => total * 60 + part, 0); };
      const fields = [h("h3", { i18n: "esType_" + item.type })];
      if (item.type === "video") fields.push(input("esVideoId", item.target, value => { item.target = value.replace(/^.*[?&]v=/, "").trim(); item.draft = false; }));
      if (item.type === "playlist") fields.push(input("esPlaylistId", item.target, value => { item.target = value.replace(/^.*[?&]list=/, "").trim(); item.draft = false; }));
      if (item.type === "link") fields.push(input("esLinkUrl", item.target, value => { item.target = value.trim(); }, { type: "url", inputmode: "url" }), h("p", { class: "mu-muted", i18n: "esLinkNote" }));
      if (item.type === "channel") fields.push(input("esChannelHandle", item.label ? "@" + item.label : "", async value => {
        try { const found = (await request("request", "/channel?" + new URLSearchParams({ key: "@" + value.replace(/^@/, "") }))).channel; item.target = found.id; item.label = found.username; render(); }
        catch (error) { ui.toast(window.SVPErrors.text(error), { type: "error" }); }
      }));
      fields.push(h("div", { class: "svp-field-row" }, [
        input("esStart", clock(item.start ?? duration - 20), value => { const seconds = parse(value); if (Number.isFinite(seconds)) item.start = Math.max(0, Math.min(duration, seconds)); }),
        input("esEnd", clock(item.end ?? duration), value => { const seconds = parse(value); if (Number.isFinite(seconds)) item.end = Math.max(item.start ?? 0, Math.min(duration, seconds)); }),
      ]));
      if (item.draft) fields.push(h("p", { class: "svp-cue-warnings", i18n: "esDraftNote" }));
      fields.push(h("div", { class: "svp-toolbar" }, [
        button("esDuplicate", "copy", () => { snapshot(); const copy = { ...item, id: crypto.randomUUID(), x: Math.min(100 - item.w, item.x + 4), y: Math.min(100 - item.h, item.y + 4) }; items.push(copy); selected = copy.id; render(); }),
        button("delete", "trash-2", () => { snapshot(); items = items.filter(entry => entry.id !== item.id); selected = items[0]?.id || null; render(); }, "mu-btn mu-btn-danger"),
      ]));
      panel.replaceChildren(...fields);
      ui.translate(panel); ui.enhance(panel);
    }
    media.addEventListener("loadedmetadata", () => { if (duration > 20) media.currentTime = duration - 10; });
    render();
  }
  window.SVPEndScreenEditor = Object.freeze({ mount });
})();
