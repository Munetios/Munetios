/*!
 * New SuperVidPlayer Studio end screen builder (endscreens.js), used by the upload steps and a video's Details.
 * Elements are drawn on the video where viewers will see them: drag to move, pull a corner to resize, with guides that
 * line them up, layouts to start from, a timeline for when each one shows, and lists of the channel's own videos and
 * playlists to choose from. Positions and sizes are percentages of the picture.
 *   S.endScreenEditor.mount({ video, file, items, channelId, enabled, onChange(items), onEnabled(on) }) → { element, setItems(items), destroy() }
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt, api, errorText, clamp, clock } = S;
  const TYPES = {
    video: { key: "stEsVideo", icon: "square-play", size: [34, 34] }, latest: { key: "stEsLatest", icon: "clock", size: [34, 34] },
    recommended: { key: "stEsRecommended", icon: "sparkles", size: [34, 34] }, playlist: { key: "stEsPlaylist", icon: "list-video", size: [34, 34] },
    follow: { key: "stEsFollow", icon: "user-plus", size: [15, 26] }, channel: { key: "stEsChannel", icon: "square-user", size: [15, 26] }, link: { key: "stEsLink", icon: "link", size: [28, 16] },
  };
  const LAYOUTS = [
    { key: "stLayoutVideoFollow", items: [["recommended", 8, 28, 44, 44], ["follow", 66, 34, 18, 32]] },
    { key: "stLayoutTwoVideos", items: [["latest", 6, 30, 42, 42], ["recommended", 52, 30, 42, 42]] },
    { key: "stLayoutVideosFollow", items: [["latest", 5, 12, 38, 38], ["recommended", 5, 54, 38, 38], ["follow", 66, 34, 18, 32]] },
    { key: "stLayoutPlaylist", items: [["latest", 5, 26, 36, 36], ["playlist", 45, 26, 36, 36], ["follow", 84, 58, 13, 24]] },
    { key: "stLayoutCenter", items: [["recommended", 26, 22, 48, 48]] },
  ];
  const round = (value) => Math.round(value * 10) / 10;
  const idFrom = (value, param) => { const text = String(value || "").trim(); try { const url = new URL(text, location.origin); return url.searchParams.get(param) || (text.includes("/") ? url.pathname.split("/").filter(Boolean).pop() || "" : text); } catch { return text; } };

  // Choosing from the channel's own videos or playlists, or by link
  function choose({ kind, channelId, videoId, current, onPick }) {
    const search = S.textInput("stSearchOrLink", { type: "search", help: kind === "playlist" ? "stPickPlaylistHelp" : "stPickVideoHelp" });
    const list = h("div", { class: "st-pick-grid", role: "listbox", "aria-label": t(kind === "playlist" ? "stTabPlaylists" : "stTabVideos") }, [S.skeleton(4)]);
    let entries = [];
    const link = S.actionButton("stUseLink", "link", () => { const value = idFrom(search.input.value, kind === "playlist" ? "list" : "v"); if (value) { onPick({ target: value, label: "" }); d.close(); } }, false);
    function paint() {
      const needle = search.input.value.trim().toLocaleLowerCase(), isLink = /[/=]/.test(needle);
      link.hidden = !isLink;
      const shown = isLink ? [] : entries.filter((item) => (item.title || "").toLocaleLowerCase().includes(needle));
      list.replaceChildren(...shown.map((item) => h("button", { type: "button", role: "option", class: "st-pick", "aria-selected": String(String(item.id) === String(current)), onClick: () => { onPick({ target: String(item.id), label: item.title || "", thumbnail: item.thumbnail }); d.close(); } }, [
        h("span", { class: "st-thumb" }, [item.thumbnail ? h("img", { src: item.thumbnail, alt: "", loading: "lazy" }) : icon(kind === "playlist" ? "list-video" : "film")]),
        h("bdi", { class: "st-pick-title", text: item.title || t("stUntitled") }),
      ])));
      if (!shown.length && !isLink) list.append(h("p", { class: "st-muted", i18n: "stNothingFound" }));
    }
    search.input.addEventListener("input", paint);
    const d = S.dialog({ title: kind === "playlist" ? "stPickPlaylist" : "stPickVideo", icon: TYPES[kind].icon, narrow: false, body: [h("div", { class: "st-stack" }, [search, link, list])] });
    link.hidden = true;
    d.open();
    async function load() {
      try {
        if (kind === "playlist") entries = (await S.playlists.all(channelId)).filter((item) => ["public", "unlisted"].includes(item.visibility));
        else entries = ((await api("videos", { query: { channelId } })).videos || []).filter((item) => String(item.id) !== String(videoId) && item.published && ["public", "unlisted", "followers_only"].includes(item.visibility) && item.status === "ready").sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)));
        paint();
      } catch (error) { S.failure(list, error, kind === "playlist" ? "stErrLoadPlaylists" : "stErrLoadVideos", load); }
    }
    void load();
  }

  function mount({ video, file, items: first = [], channelId, enabled = true, onChange, onEnabled }) {
    const url = file ? URL.createObjectURL(file) : "";
    let seq = 0, alive = true;
    const newId = () => "es" + Date.now().toString(36) + (++seq);
    let items = first.map((item) => ({ ...item, id: item.id || newId() })), chosen = null;
    const preview = S.player(video, { src: url || undefined, onTime: (time) => { line.setTime(time); paintShown(); } });
    const total = () => preview.duration() || Number(video.durationSeconds) || 0;
    const from = () => Math.max(0, total() - 20);
    const start = (item) => (Number.isFinite(item.start) ? item.start : from()), end = (item) => (Number.isFinite(item.end) ? Math.min(item.end, total() || item.end) : total());
    const past = S.history(() => items, (state) => { items = state; if (!items.some((item) => item.id === chosen)) chosen = null; refresh(); onChange?.(clean()); });
    const clean = () => items.map(({ id, type, target, x, y, w, h: tall, start: a, end: b, label }) => ({ id, type, target: target || "", x, y, w, h: tall, start: a, end: b, label: label || "" }));
    const done = () => { past.commit(); refresh(); onChange?.(clean()); };
    const make = (type, x, y, w, tall) => ({ id: newId(), type, target: type === "follow" ? String(channelId || "") : "", label: "", x, y, w: w || TYPES[type].size[0], h: tall || TYPES[type].size[1], start: from(), end: total() || null });
    const need = (item) => ["video", "playlist", "channel", "link"].includes(item.type) && !item.target;

    // ------------------------------------------------------------------ on the video
    const stage = h("div", { class: "st-es-stage" });
    preview.layer.append(stage);
    const nodes = new Map();
    const nameOf = (item) => item.label || t(TYPES[item.type]?.key || "stEsVideo");
    function paintItem(item) {
      let node = nodes.get(item.id);
      if (!node) {
        node = h("div", { class: "st-es-item", tabindex: "0", role: "button" }, [h("span", { class: "st-es-face" }), ...["ne", "nw", "se", "sw"].map((corner) => h("span", { class: "st-es-corner is-" + corner, "data-corner": corner, "aria-hidden": "true" }))]);
        node.addEventListener("pointerdown", (event) => drag(event, item.id));
        node.addEventListener("focus", () => select(item.id));
        node.addEventListener("dblclick", () => pickFor(items.find((entry) => entry.id === item.id)));
        node.addEventListener("keydown", (event) => keys(event, item.id));
        nodes.set(item.id, node);
        stage.append(node);
      }
      node.className = "st-es-item is-" + item.type + (item.id === chosen ? " is-selected" : "") + (need(item) || item.draft ? " needs-target" : "");
      node.style.cssText = "inset-inline-start:" + item.x + "%;top:" + item.y + "%;width:" + item.w + "%;height:" + item.h + "%";
      node.setAttribute("aria-label", t(TYPES[item.type].key) + (item.label ? ": " + item.label : ""));
      node.setAttribute("aria-pressed", String(item.id === chosen));
      const face = node.firstChild, key = [item.type, item.label, item.thumbnail, item.avatar, item.target].join("|");
      if (face._key !== key) {
        face._key = key;
        const channel = S.channel();
        face.replaceChildren(...(["follow", "channel"].includes(item.type)
          ? [item.type === "follow" ? S.avatar(channel?.name, channel?.profilePictureUrl, "md") : S.avatar(item.label, item.avatar, "md"), h("span", { text: item.type === "follow" ? t("stFollow") : item.label || t("stEsChannel") })]
          : [item.thumbnail ? h("img", { src: item.thumbnail, alt: "" }) : icon(TYPES[item.type].icon), h("bdi", { text: nameOf(item) })]));
      }
      return node;
    }
    const guides = h("div", { class: "st-es-guides", "aria-hidden": "true" });
    stage.append(guides);
    // Elements away from their time are faint, so they can still be moved
    function paintShown() { const time = preview.video?.currentTime ?? total(); for (const item of items) nodes.get(item.id)?.classList.toggle("is-away", Boolean(preview.video && !preview.video.paused) && !(time >= start(item) - 0.05 && time <= end(item) + 0.05)); }
    function drag(event, id) {
      if (event.button !== 0) return;
      const item = items.find((entry) => entry.id === id), corner = event.target.dataset.corner, node = nodes.get(id);
      event.preventDefault();
      node.focus({ preventScroll: true });
      select(id);
      const area = stage.getBoundingClientRect(), rtl = getComputedStyle(stage).direction === "rtl" ? -1 : 1, origin = { px: event.clientX, py: event.clientY, x: item.x, y: item.y, w: item.w, h: item.h };
      node.setPointerCapture(event.pointerId);
      const others = items.filter((entry) => entry.id !== id);
      const linesX = [5, 50, 95, ...others.flatMap((other) => [other.x, other.x + other.w / 2, other.x + other.w])], linesY = [5, 50, 95, ...others.flatMap((other) => [other.y, other.y + other.h / 2, other.y + other.h])];
      const stick = (lines, edges) => { for (const [edge, value] of edges) { const found = lines.find((at) => Math.abs(at - value) < 1.2); if (found !== undefined) return { edge, by: found - value, at: found }; } return null; };
      const move = (moveEvent) => {
        const dx = (moveEvent.clientX - origin.px) / area.width * 100 * rtl, dy = (moveEvent.clientY - origin.py) / area.height * 100, shown = [];
        if (!corner) {
          item.x = origin.x + dx; item.y = origin.y + dy;
          const a = moveEvent.altKey ? null : stick(linesX, [["start", item.x], ["middle", item.x + item.w / 2], ["end", item.x + item.w]]), b = moveEvent.altKey ? null : stick(linesY, [["start", item.y], ["middle", item.y + item.h / 2], ["end", item.y + item.h]]);
          if (a) { item.x += a.by; shown.push(["x", a.at]); }
          if (b) { item.y += b.by; shown.push(["y", b.at]); }
          item.x = clamp(item.x, 0, 100 - item.w); item.y = clamp(item.y, 0, 100 - item.h);
        } else {
          const east = corner.includes("e"), south = corner.includes("s"), right = origin.x + origin.w, bottom = origin.y + origin.h;
          let w = clamp(origin.w + (east ? dx : -dx), 8, east ? 100 - origin.x : right), tall = clamp(origin.h + (south ? dy : -dy), 8, south ? 100 - origin.y : bottom);
          // Videos and playlists keep their shape unless Shift is held
          if (!moveEvent.shiftKey && ["video", "latest", "recommended", "playlist"].includes(item.type)) { const ratio = origin.h / origin.w; tall = w * ratio; const most = south ? 100 - origin.y : bottom; if (tall > most) { tall = most; w = tall / ratio; } }
          Object.assign(item, { w, h: tall, x: east ? origin.x : right - w, y: south ? origin.y : bottom - tall });
        }
        guides.replaceChildren(...shown.map(([axis, at]) => h("span", { class: "is-" + axis, style: (axis === "x" ? "inset-inline-start:" : "top:") + at + "%" })));
        paintItem(item);
      };
      const up = () => {
        node.removeEventListener("pointermove", move); node.removeEventListener("pointerup", up); node.removeEventListener("pointercancel", up);
        guides.replaceChildren();
        for (const field of ["x", "y", "w", "h"]) item[field] = round(item[field]);
        done();
      };
      node.addEventListener("pointermove", move); node.addEventListener("pointerup", up); node.addEventListener("pointercancel", up);
    }
    function keys(event, id) {
      const item = items.find((entry) => entry.id === id), by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); event.stopPropagation(); remove(id); return; }
      if (!by || !item) return;
      event.preventDefault(); event.stopPropagation();
      const x = by[0] * (getComputedStyle(stage).direction === "rtl" ? -1 : 1), y = by[1];
      if (event.shiftKey) { item.w = clamp(item.w + x, 8, 100 - item.x); item.h = clamp(item.h + y, 8, 100 - item.y); } else { item.x = clamp(item.x + x, 0, 100 - item.w); item.y = clamp(item.y + y, 0, 100 - item.h); }
      done();
    }
    function select(id) {
      if (chosen === id) return;
      chosen = id;
      for (const item of items) paintItem(item);
      paintPanel(); line.paint();
    }
    function remove(id) { items = items.filter((item) => item.id !== id); chosen = items.at(-1)?.id || null; done(); nodes.get(chosen)?.focus({ preventScroll: true }); }
    function pickFor(item) {
      if (!item || !["video", "playlist"].includes(item.type)) return;
      choose({ kind: item.type, channelId, videoId: video.id, current: item.target, onPick: (value) => { Object.assign(item, value, { draft: false }); done(); } });
    }
    function add(type) {
      const taken = (x, y) => items.some((item) => Math.abs(item.x - x) < 6 && Math.abs(item.y - y) < 6), spot = [[6, 30], [54, 30], [6, 64], [54, 64], [40, 8]].find(([x, y]) => !taken(x, y)) || [10 + items.length * 3 % 40, 10 + items.length * 3 % 40];
      const item = make(type, spot[0], spot[1]);
      item.y = Math.min(item.y, 100 - item.h);
      items.push(item);
      chosen = item.id;
      showEnd();
      done();
      nodes.get(item.id)?.focus({ preventScroll: true });
      if (["video", "playlist"].includes(type)) pickFor(item);
    }
    const showEnd = () => { if (preview.video && preview.video.currentTime < from()) preview.seek(from() + 0.1); };

    // ------------------------------------------------------------------ the chosen element
    const panel = h("section", { class: "st-es-panel", "aria-live": "off" });
    let bound = null;
    function paintPanel() {
      const item = items.find((entry) => entry.id === chosen);
      if (!item) { bound = null; panel.replaceChildren(h("p", { class: "st-muted", i18n: items.length ? "stEsChooseOne" : "stEsNone" })); return; }
      const shape = [item.id, item.type, item.target, item.label, item.draft].join("|");
      if (bound?.shape === shape) { bound.sync(); return; }
      const change = (values) => { Object.assign(item, values); done(); };
      const type = S.select("stEsType", { value: item.type, items: Object.entries(TYPES).map(([value, info]) => ({ value, key: info.key, icon: info.icon })), onChange: (value) => { Object.assign(item, { type: value, target: value === "follow" ? String(channelId || "") : "", label: "", thumbnail: null, avatar: null, draft: false }); done(); pickFor(item); } });
      let target = null;
      if (["video", "playlist"].includes(item.type)) target = h("div", { class: "st-field" }, [h("span", { class: "st-field-label", i18n: item.type === "video" ? "stEsVideo" : "stEsPlaylist" }), h("button", { type: "button", class: "mx-btn mx-btn-glass st-es-target", onClick: () => pickFor(item) }, [icon(TYPES[item.type].icon), h("bdi", { text: item.label || item.target || t(item.type === "video" ? "stPickVideo" : "stPickPlaylist") })])]);
      else if (item.type === "link") {
        target = S.textInput("stEsUrl", { value: item.target || "", max: 2048, type: "url", dir: "ltr", help: "stEsUrlHelp" });
        target.input.addEventListener("change", () => { let ok = false; try { ok = new URL(target.input.value.trim()).protocol === "https:"; } catch { /* not an address */ } target.setError(ok ? "" : t("stErrLink")); if (ok) { item.target = target.input.value.trim(); done(); } });
      } else if (item.type === "channel") {
        target = S.textInput("stEsChannelId", { value: item.label || item.target || "", max: 200, dir: "ltr" });
        target.input.addEventListener("change", async () => {
          const value = target.input.value.trim().replace(/^@/, "");
          if (!value) return;
          try { const { channel } = await api("channel", { query: { key: "@" + value } }); if (!alive) return; change({ target: String(channel.id), label: channel.name || channel.username, avatar: channel.profilePictureUrl || "", draft: false }); }
          catch (error) { target.setError(error.status === 404 ? t("stErrCollaboratorMissing") : errorText(error, "stErrChannel")); }
        });
      }
      const appears = S.number("stEsAppears", { kind: "time", value: start(item), min: 0, step: 1, onChange: (value) => change({ start: Math.min(value, end(item) - 1) }) });
      const leaves = S.number("stDisappears", { kind: "time", value: end(item), min: 0, step: 1, onChange: (value) => change({ end: clamp(value, start(item) + 1, total() || value) }) });
      const width = S.slider("stSize", { min: 8, max: 100, step: 1, value: item.w, format: (value) => fmt.percent(value / 100), onInput: (value) => { const ratio = item.h / item.w; item.w = Math.min(value, 100 - item.x); item.h = clamp(item.w * ratio, 8, 100 - item.y); paintItem(item); }, onChange: done });
      const align = h("div", { class: "st-row st-tight", role: "group", "aria-label": t("stLineUp") }, [["align-horizontal-justify-start", "stAlignStart", () => ({ x: 5 })], ["align-horizontal-justify-center", "stAlignCenter", () => ({ x: round(50 - item.w / 2) })], ["align-horizontal-justify-end", "stAlignEnd", () => ({ x: round(95 - item.w) })], ["align-vertical-justify-center", "stAlignMiddle", () => ({ y: round(50 - item.h / 2) })]].map(([name, key, value]) => S.iconButton(name, key, () => change(value()))));
      panel.replaceChildren(...[
        type, target,
        item.draft ? h("p", { class: "st-inline-error", i18n: "stEsUnavailable" }) : null,
        h("div", { class: "st-field-row" }, [appears, leaves]), width, align,
        h("div", { class: "st-row" }, [
          h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick: () => { const copy = { ...item, id: newId(), x: Math.min(100 - item.w, item.x + 4), y: Math.min(100 - item.h, item.y + 4) }; items.push(copy); chosen = copy.id; done(); } }, [icon("copy"), h("span", { i18n: "stDuplicate" })]),
          h("button", { type: "button", class: "mx-btn mx-btn-text is-danger", onClick: () => remove(item.id) }, [icon("trash-2"), h("span", { i18n: "stDelete" })]),
        ]),
      ].filter(Boolean));
      window.MunetiosExpressive.enhance(panel);
      bound = { shape, sync() { appears.set(start(item)); leaves.set(end(item)); width.set(item.w); } };
    }

    // ------------------------------------------------------------------ timeline, layouts, adding
    const line = S.timeline({
      label: t("stEsTimeline"), duration: () => total() || 1, selected: () => (chosen ? [chosen] : []), onSeek: (time) => preview.seek(time),
      rows: () => (items.length ? items.map((item, index) => ({ id: item.id, label: fmt.number(index + 1), icon: TYPES[item.type].icon, height: 50, items: [{ id: item.id, start: start(item), end: end(item), label: nameOf(item), tone: need(item) ? "warn" : "element" }] })) : [{ id: "none", label: "", height: 50, items: [] }]),
      onSelect: (id) => { if (id) select(id); },
      onChange: (entry, change, phase) => {
        const item = items.find((value) => value.id === entry.id), most = total();
        let a = change.start, b = change.end;
        if (change.mode === "move" && b > most) { a -= b - most; b = most; }
        a = Math.max(0, a); b = Math.min(most, b);
        if (b - a < 1) { if (change.mode === "start") a = Math.max(0, b - 1); else b = Math.min(most, a + 1); }
        Object.assign(item, { start: Math.round(a * 100) / 100, end: Math.round(b * 100) / 100 });
        if (phase === "end") done(); else bound?.sync();
        return { start: a, end: b };
      },
    });
    const adders = h("div", { class: "st-es-adders", role: "group", "aria-label": t("stAddElement") }, Object.entries(TYPES).map(([type, info]) => h("button", { type: "button", class: "st-es-add", onClick: () => add(type) }, [icon(info.icon), h("span", { i18n: info.key })])));
    const layouts = h("div", { class: "st-es-layouts", role: "group", "aria-label": t("stLayouts") }, LAYOUTS.map((layout) => h("button", { type: "button", class: "st-es-layout", onClick: async () => {
      if (items.length && !(await S.confirm({ title: t("stUseLayoutTitle"), body: t("stUseLayoutBody"), confirmLabel: t("stUseLayout"), icon: "layout-template" }))) return;
      items = layout.items.map((entry) => make(...entry)); chosen = items[0].id; showEnd(); done();
    } }, [h("span", { class: "st-es-mini", "aria-hidden": "true" }, layout.items.map(([type, x, y, w, tall]) => h("span", { class: "is-" + type, style: "inset-inline-start:" + x + "%;top:" + y + "%;width:" + w + "%;height:" + tall + "%" }))), h("span", { i18n: layout.key })])));
    const undo = S.iconButton("undo-2", "stUndo", () => past.undo()), redo = S.iconButton("redo-2", "stRedo", () => past.redo());
    const watch = h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick: () => { preview.seek(Math.max(0, Math.min(...items.map(start), from()) - 2)); void preview.video?.play().catch(() => {}); } }, [icon("play"), h("span", { i18n: "stPreviewEnd" })]);
    const toggle = S.switchRow("stEndScreens", { sub: "stEndScreensHelp", checked: enabled, onChange: (on) => { enabled = on; onEnabled?.(on); refresh(); } });
    const short = h("p", { class: "st-note", hidden: true }, [icon("info"), h("span", { i18n: "stEsTooShort" })]);
    const element = h("div", { class: "st-es" }, [
      toggle, short,
      h("div", { class: "st-es-body" }, [
        h("div", { class: "st-field" }, [h("span", { class: "st-field-label", i18n: "stLayouts" }), layouts]),
        h("div", { class: "st-field" }, [h("span", { class: "st-field-label", i18n: "stAddElement" }), adders]),
        h("div", { class: "st-es-main" }, [h("div", { class: "st-es-view" }, [preview.node]), panel]),
        h("div", { class: "st-cap-time-area" }, [h("div", { class: "st-row-between" }, [h("div", { class: "st-row st-tight" }, [undo, redo, watch]), S.zoomButtons(line)]), line.element]),
      ]),
    ]);
    function refresh() {
      const ids = new Set(items.map((item) => item.id));
      for (const [id, node] of nodes) if (!ids.has(id)) { node.remove(); nodes.delete(id); }
      items.forEach(paintItem);
      const tooShort = total() > 0 && total() < 25;
      short.hidden = !tooShort;
      element.classList.toggle("is-off", !enabled);
      element.querySelector(".st-es-body").inert = !enabled;
      for (const node of [...adders.children, ...layouts.children]) node.disabled = tooShort;
      undo.disabled = !past.canUndo; redo.disabled = !past.canRedo; watch.disabled = !items.length || !preview.video;
      paintPanel(); paintShown(); line.paint();
    }
    const opened = () => { if (total() > 20) { preview.seek(Math.min(...items.map(start), from()) + 0.5); line.show(Math.max(0, total() - 40), total()); } refresh(); };
    if (preview.video) preview.video.addEventListener("loadedmetadata", opened, { once: true });
    refresh();
    window.MunetiosExpressive.enhance(element);
    return { element, setItems(next) { items = next.map((item) => ({ ...item, id: item.id || newId() })); past.reset(); refresh(); }, missing: () => items.filter(need).length, destroy() { alive = false; preview.destroy(); line.destroy(); if (url) URL.revokeObjectURL(url); } };
  }
  S.endScreenEditor = { mount, choose };
})();
