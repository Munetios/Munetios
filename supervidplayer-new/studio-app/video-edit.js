/*!
 * New SuperVidPlayer Studio › Editor (video-edit.js): a full video editor that works on this device.
 * Clips on a magnetic track (split, trim, reorder, speed, fades, transitions, looks, zoom, turn, keyframes), layers on top
 * (text, emoji, pictures, video in video, green screen, shapes, blur), sound (files, Studio's audio library, voice recording),
 * silence removal, captions on the picture, undo, and a draft that stays in this browser.
 *   compose.js draws a frame, editor-stage.js plays and lets elements be moved, render-worker.js makes the
 *   new file. Save hands that file to the video-file replacement (replace.js), so the link, views and comments stay and
 *   the earlier file is still under Video file. Afterwards captions and chapters move to their new times.
 *   S.videoEdit.render({ ctx, video, onApplied }) → { nodes, dirty(), destroy() }
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt, api, errorText, clamp, clock } = S;
  const C = window.StudioCompose;
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const even = (value) => Math.max(2, Math.round(value / 2) * 2);
  const percentOf = (value) => fmt.percent(value / 100);
  const seconds = (value) => t("stSecondsN", { n: fmt.number(Math.round(value * 100) / 100) });

  // ------------------------------------------------------------------ saving (goes on while the creator uses other pages)
  const RETIME = "svp-studio-retime:";
  const jobs = new Map(); // by video id: { state: "rendering"|"handoff"|"failed", progress, worker, name, item, error }
  const supported = () => typeof VideoEncoder === "function" && typeof OffscreenCanvas === "function" && Boolean(navigator.storage?.getDirectory);
  const removeFile = async (name) => { try { await (await navigator.storage.getDirectory()).removeEntry(name); } catch { /* already gone */ } };
  // Files left behind by a tab that was closed in the middle
  void (async () => { try { const root = await navigator.storage.getDirectory(); for await (const name of root.keys()) { const at = /^svp-edit-(\d+)-/.exec(name); if (at && Date.now() - Number(at[1]) > 86400000) await removeFile(name); } } catch { /* no private storage */ } })();
  function tell(job, changes) {
    Object.assign(job, changes);
    if (!job.item) { job.item = S.upload.tray().add({ name: job.title, icon: "scissors", meta: t("stTabEditor") }); job.item.onCancel = () => stopJob(job.videoId); }
    if (job.state === "rendering") job.item.progress(job.progress, t("stEdMaking", { percent: fmt.percent(Math.floor(job.progress * 100) / 100) }));
    else if (job.state === "handoff") job.item.done(t("stEdMade"));
    else if (job.state === "failed") job.item.fail(job.error);
    else if (job.state === "cancelled") job.item.fail(t("stEdStopped"));
    S.emit("video-edit-job", job);
  }
  function stopJob(videoId) { const job = jobs.get(videoId); if (!job || job.state !== "rendering") return; job.worker.postMessage({ type: "cancel" }); setTimeout(() => job.worker.terminate(), 1500); jobs.delete(videoId); tell(job, { state: "cancelled" }); setTimeout(() => void removeFile(job.name), 2000); }
  addEventListener("beforeunload", (event) => { if ([...jobs.values()].some((job) => job.state === "rendering")) { event.preventDefault(); event.returnValue = ""; } });
  const newWorker = () => ({ name: "svp-edit-" + Date.now() + "-" + uid() + ".mp4", worker: new Worker(new URL("/supervidplayer-new/studio-app/render-worker.js", location.origin), { type: "module" }) });
  // Part of a video as its own file (Clips): { from, to, onProgress, signal } → { file, done() }
  function renderPart({ video, from, to, title, onProgress, signal }) {
    const { name, worker } = newWorker(), width = even(video.width || 1920), height = even(video.height || 1080);
    const project = { width, height, fps: clamp(video.metadata?.technical?.frameRate || 30, 10, 120), background: "#000000", overlays: [], audio: [], clips: [{ id: "clip", src: "main", kind: "video", in: from, out: to, speed: 1, volume: 100, transition: { type: "none" }, filter: "none", adjust: {}, fit: "contain", zoom: 100, keys: [] }] };
    return new Promise((resolve, reject) => {
      const fail = (code) => { worker.terminate(); void removeFile(name); reject(Object.assign(new Error(code), { code })); };
      signal?.addEventListener("abort", () => fail("cancelled"), { once: true });
      worker.onerror = () => fail("render_failed");
      worker.onmessage = async ({ data }) => {
        if (data.type === "progress") onProgress?.(data.progress);
        if (data.type === "error") fail(data.code);
        if (data.type !== "done") return;
        worker.terminate();
        const made = await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile();
        resolve({ file: new File([made], title.replace(/[\\/:*?"<>|]+/g, " ").trim() + ".mp4", { type: "video/mp4" }), done: () => removeFile(name) });
      };
      worker.postMessage({ type: "start", project, media: { main: new URL(S.media.originalUrl(video), location.href).href }, bitmaps: {}, name });
    });
  }
  // Part of a file backward, as its own file: { source, from, to, picture, onProgress, signal } → { file, done() }
  function reversePart({ source, from, to, picture, title, onProgress, signal }) {
    const { name, worker } = newWorker();
    return new Promise((resolve, reject) => {
      const fail = (code) => { worker.terminate(); void removeFile(name); reject(Object.assign(new Error(code), { code })); };
      signal.addEventListener("abort", () => fail("cancelled"), { once: true });
      worker.onerror = () => fail("render_failed");
      worker.onmessage = async ({ data }) => {
        if (data.type === "progress") onProgress(data.progress);
        if (data.type === "error") fail(data.code);
        if (data.type !== "done") return;
        worker.terminate();
        try { const made = await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile(); resolve({ file: new File([made], title + (picture ? ".mp4" : ".m4a"), { type: data.mime }), done: () => removeFile(name) }); } catch { fail("render_failed"); }
      };
      worker.postMessage({ type: "reverse", source, from, to, picture, name });
    });
  }
  const makeErrorKey = (code) => (code === "no_space" ? "stErrEdSpace" : code === "encode_unsupported" ? "stErrEdEncode" : "stErrEdMake");
  async function makeVideo(video, project, media) {
    const videoId = String(video.id), sources = {}, bitmaps = {};
    for (const [id, item] of media) sources[id] = item.blob || new URL(item.url, location.href).href;
    for (const clip of project.clips) if (clip.kind === "image") bitmaps[clip.src] ||= await createImageBitmap(media.get(clip.src).blob);
    await document.fonts?.ready;
    for (const overlay of project.overlays) {
      if (overlay.type === "text" || overlay.type === "emoji") {
        const widest = { ...overlay, w: Math.max(overlay.w, ...(overlay.keys || []).map((key) => key.w ?? 0)) };
        try { await document.fonts.load('40px "' + (overlay.type === "text" ? overlay.font : "Noto Color Emoji") + '"', overlay.text); } catch { /* the UI font, or the device's emojis, are used */ }
        bitmaps[overlay.id] = await createImageBitmap(S.editorStage.textPicture(overlay.keys?.length ? overlay : widest, project.width, project.height));
      } else if (overlay.type === "image") bitmaps[overlay.src] ||= await createImageBitmap(media.get(overlay.src).blob);
    }
    const { name, worker } = newWorker();
    const job = { videoId, title: video.title || t("stUntitled"), state: "rendering", progress: 0, worker, name, error: "" };
    jobs.set(videoId, job);
    tell(job, {});
    const fail = (error) => { worker.terminate(); if (jobs.get(videoId) !== job) return; tell(job, { state: "failed", error }); jobs.delete(videoId); void removeFile(name); };
    worker.onerror = () => fail(t("stErrEdMake"));
    worker.onmessage = async ({ data }) => {
      if (jobs.get(videoId) !== job) return;
      if (data.type === "progress") { tell(job, { progress: data.progress }); return; }
      if (data.type === "error") { if (data.code !== "cancelled") fail(t(makeErrorKey(data.code))); return; }
      if (data.type !== "done") return;
      worker.terminate();
      try {
        const made = await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile();
        const base = (video.metadata?.fileName || video.title || "video").replace(/\.[a-z0-9]{2,4}$/i, "").replace(/[\\/:*?"<>|]+/g, " ").trim() || "video";
        const file = new File([made], base + " (" + t("stEdEdited") + ").mp4", { type: "video/mp4" });
        const plan = await retimePlan(video, project, data.duration);
        try { localStorage.setItem(RETIME + videoId, JSON.stringify(plan)); } catch { /* captions keep their old times */ }
        await S.videoFile.start(video, file);
        const watch = S.on("video-replacement", (session) => { if (String(session.videoId) !== videoId || !["done", "cancelled"].includes(session.state)) return; watch(); void removeFile(name); });
        jobs.delete(videoId);
        tell(job, { state: "handoff", progress: 1 });
      } catch (error) { localStorage.removeItem(RETIME + videoId); fail(error.code === "browser_unsupported" ? t("errBrowserProcess") : errorText(error, "stErrReplace")); }
    };
    worker.postMessage({ type: "start", project, media: sources, bitmaps, name }, Object.values(bitmaps));
    return job;
  }
  // Captions written by hand and chapters, at the times they'll have in the new file
  async function retimePlan(video, project, duration) {
    const parts = C.kept(project), plan = { duration, captions: [], chapters: null };
    const same = parts.length === 1 && !parts[0].at && !parts[0].from && parts[0].speed === 1 && Math.abs(duration - (Number(video.durationSeconds) || 0)) < 0.2;
    if (same) return plan;
    for (const track of (video.captions || []).filter((item) => item.kind !== "auto")) {
      const data = await api("videos", { query: { id: video.id, captions: track.language, kind: track.kind } });
      plan.captions.push({ language: track.language, kind: track.kind, publish: track.status !== "draft", cues: C.moveCues(data.cues || [], parts) });
    }
    if (video.chapters?.length) plan.chapters = C.moveChapters(video.chapters.map(({ start, title }) => ({ start, title })), parts, duration, t("stChapterIntro"));
    return plan;
  }
  async function applyRetime(video) {
    const key = RETIME + video.id;
    let plan = null;
    try { plan = JSON.parse(localStorage.getItem(key)); } catch { /* nothing to do */ }
    if (!plan) return;
    // Another file was chosen meanwhile
    if (Math.abs((Number(video.durationSeconds) || 0) - plan.duration) > 1) { localStorage.removeItem(key); return; }
    try {
      while (plan.captions.length) {
        const track = plan.captions[0];
        if (track.cues.length) await api("videos", { method: "POST", body: { id: video.id, action: "captions", language: track.language, kind: track.kind, cues: track.cues, publish: track.publish } });
        else await api("videos", { method: "POST", body: { id: video.id, action: "remove-captions", language: track.language, kind: track.kind } });
        plan.captions.shift();
        localStorage.setItem(key, JSON.stringify(plan));
      }
      if (plan.chapters) { const { video: fresh } = await api("videos", { query: { id: video.id } }); await api("videos", { method: "PATCH", body: { id: video.id, baseRevision: fresh.revision || 0, chapters: plan.chapters } }); }
      localStorage.removeItem(key);
      const { video: latest } = await api("videos", { query: { id: video.id } });
      S.emit("video-changed", latest);
    } catch { S.toast(t("stErrEdRetime"), "error"); }
  }
  // Once the new file is in place, its draft has done its job
  const clearing = new Map();
  S.on("video-replacement", ({ videoId, state }) => {
    if (!localStorage.getItem(RETIME + videoId)) return;
    if (state === "cancelled") localStorage.removeItem(RETIME + videoId);
    if (state === "done") { clearing.set(videoId, S.editorStore.clear(videoId).catch(() => {})); S.emit("video-edit-done", videoId); }
  });
  S.on("video-file", (video) => { void applyRetime(video); });

  // ------------------------------------------------------------------ choices
  const RATIOS = [["original", 0], ["16:9", 16 / 9], ["9:16", 9 / 16], ["1:1", 1], ["4:5", 4 / 5], ["4:3", 4 / 3], ["21:9", 21 / 9]];
  const TEXTS = [
    { key: "stEdTextTitle", icon: "heading", values: { size: 11, w: 80, animIn: "slideUp", animOut: "fade" } },
    { key: "stEdTextPlain", icon: "type", values: { size: 6, w: 60 } },
    { key: "stEdTextLower", icon: "panel-bottom", values: { size: 5, w: 44, x: 27, y: 84, align: "left", background: 45, backgroundColor: "#7a2cff", animIn: "slideRight", animOut: "fade" } },
    { key: "stEdTextCaption", icon: "captions", values: { size: 5.2, w: 76, y: 88, background: 50, backgroundColor: "#000000" } },
    { key: "stEdTextQuote", icon: "quote", values: { size: 7, w: 66, font: "Playfair Display", animIn: "fade", animOut: "fade", shadow: 60 } },
    { key: "stEdTextNeon", icon: "sparkles", values: { size: 10, w: 80, font: "Bebas Neue", color: "#ff7be5", outline: 12, outlineColor: "#5b14c9", shadow: 80, animIn: "pop" } },
  ];
  const EMOJI = ["😀", "😂", "😍", "🥳", "😎", "🤔", "😮", "😭", "🔥", "✨", "💯", "🎉", "❤️", "💜", "👍", "👎", "👏", "🙌", "👀", "💡", "⭐", "✅", "❌", "⚠️", "❓", "❗", "➡️", "⬇️", "🎮", "🎵", "🎬", "📌", "🏆", "🚀", "🌈", "☀️"];
  const SHAPE_ICONS = { rectangle: "square", rounded: "squircle", ellipse: "circle", line: "minus", arrow: "arrow-right", triangle: "triangle", star: "star", heart: "heart", bubble: "message-square" };
  const TYPE_ICONS = { text: "type", emoji: "smile", image: "image", video: "picture-in-picture-2", shape: "shapes", blur: "droplet" };
  const ADJUST = [["brightness", 0, 200, percentOf], ["contrast", 0, 200, percentOf], ["saturation", 0, 200, percentOf], ["warmth", -100, 100], ["blur", 0, 40], ["vignette", 0, 100, percentOf]];
  const TOOLS = [["media", "stEdMedia", "folder-plus"], ["cut", "stEdCut", "scissors"], ["speed", "stEdSpeed", "gauge"], ["text", "stEdText", "type"], ["shapes", "stEdShapes", "shapes"], ["audio", "stEdAudio", "music"], ["looks", "stEdLooks", "palette"], ["smart", "stEdSmart", "wand-sparkles"]];

  // The editor needs the room: the Studio menu shows icons only while one is on screen, and the menu button still opens it
  const onScreen = new Set();
  let narrowed = false;
  function needRoom(editor, on) {
    const menu = document.getElementById("svpStudioSidebar");
    if (on) onScreen.add(editor); else onScreen.delete(editor);
    if (!menu) return;
    if (onScreen.size && !narrowed && !menu.classList.contains("is-collapsed")) { narrowed = true; menu.classList.add("is-collapsed"); }
    else if (!onScreen.size && narrowed) { narrowed = false; menu.classList.remove("is-collapsed"); }
  }

  function render({ ctx, video, onApplied }) {
    const videoId = String(video.id);
    const notice = (key, tone = "") => h("div", { class: tone === "bad" ? "st-inline-error" : "st-note", role: tone === "bad" ? "alert" : null }, [icon(tone === "bad" ? "circle-alert" : "info"), h("span", { i18n: key })]);
    if (video.status !== "ready") return { nodes: [S.stateView({ icon: "scissors", title: "stTabEditor", body: "stEdNotReady", headingLevel: "h2" })], dirty: () => false, destroy() {} };

    const media = new Map(); // id → { id, kind, name, url, blob, duration, width, height }
    const waves = new Map(), strips = new Map(), abort = new AbortController();
    const mainLength = Math.max(0.1, Number(video.durationSeconds) || 0.1), mainWidth = even(video.width || 1920), mainHeight = even(video.height || 1080);
    media.set("main", { id: "main", kind: "video", name: video.title || t("stVideo"), url: S.media.originalUrl(video), duration: mainLength, width: mainWidth, height: mainHeight });
    const newClip = (src, values = {}) => { const item = media.get(src); return { id: uid(), src, kind: item.kind === "image" ? "image" : "video", in: 0, out: item.kind === "image" ? 4 : item.duration, speed: 1, volume: 100, muted: false, fadeIn: 0, fadeOut: 0, transition: { type: "none", duration: 0.6 }, filter: "none", adjust: { ...C.NEUTRAL }, fit: "contain", zoom: 100, panX: 0, panY: 0, rotate: 0, flipX: false, flipY: false, keys: [], ...values }; };
    const fps = clamp(Math.round((video.metadata?.technical?.frameRate || 30) * 100) / 100, 10, 120);
    const fresh = () => ({ version: 1, ratio: "original", width: mainWidth, height: mainHeight, fps, background: "#000000", clips: [newClip("main")], overlays: [], audio: [] });
    let project = fresh(), outdated = false, selection = null, tool = "media", inspectorTab = "main", alive = true, ready = false, muted = false, copied = null, saveTimer = 0, recording = null;
    const start = JSON.stringify({ ...project, clips: project.clips.map(({ id, ...clip }) => clip) });
    const changed = () => JSON.stringify({ ...project, clips: project.clips.map(({ id, ...clip }) => clip) }) !== start;
    const total = () => C.length(project);
    const log = S.history(() => project, (value) => { project = value; });
    const find = (id = selection) => { for (const [type, list] of [["clip", project.clips], ["overlay", project.overlays], ["sound", project.audio]]) { const item = list.find((entry) => entry.id === id); if (item) return { type, list, item, index: list.indexOf(item) }; } return null; };
    const placedOf = (id) => C.layout(project).find((entry) => entry.clip.id === id);
    const soundEnd = (sound) => sound.start + (sound.out - sound.in) / (sound.speed || 1);

    // ---------------------------------------------------------------- the draft in this browser
    const draftStatus = h("span", { class: "st-save-status", role: "status" });
    const showDraft = (key, name) => { draftStatus.replaceChildren(icon(name), h("span", { i18n: key })); };
    const store = (work) => work().catch(() => { if (alive) showDraft("stEdDraftOff", "circle-alert"); });
    function saveDraft(now = false) {
      clearTimeout(saveTimer);
      const write = () => void store(async () => { if (outdated) return; await S.editorStore.save(videoId, { project, savedAt: Date.now() }); if (alive) showDraft(changed() ? "stEdDraftSaved" : "stEdNoChanges", changed() ? "circle-check" : "circle-dot"); });
      if (now) write(); else saveTimer = setTimeout(write, 500);
    }
    async function loadDraft() {
      try {
        await clearing.get(videoId);
        const [saved, files] = await Promise.all([S.editorStore.load(videoId), S.editorStore.media(videoId)]);
        for (const item of files || []) media.set(item.id, { ...item, url: URL.createObjectURL(item.blob) });
        if (saved?.project?.version === 1) {
          const value = saved.project, known = (item) => !item.src || media.has(item.src);
          value.clips = value.clips.filter(known); value.overlays = value.overlays.filter(known); value.audio = value.audio.filter(known);
          // The video's file may have been replaced since
          for (const item of [...value.clips, ...value.audio]) if (item.src === "main") { item.out = Math.min(item.out, mainLength); item.in = Math.min(item.in, Math.max(0, item.out - 0.1)); }
          if (value.clips.length) project = value;
        }
      } catch { showDraft("stEdDraftOff", "circle-alert"); }
      if (!alive) return;
      ready = true;
      log.reset();
      for (const item of media.values()) prepare(item);
      paintAll();
      if (!draftStatus.childElementCount) showDraft(changed() ? "stEdDraftSaved" : "stEdNoChanges", changed() ? "circle-check" : "circle-dot");
    }

    // ---------------------------------------------------------------- stage
    const stage = S.editorStage({
      project: () => project, media, selected: () => selection, muteAll: () => muted,
      onTime(time) { line.setTime(time, { follow: stage?.playing }); showTime(time); if (!stage?.playing) refresh(); },
      onSelect: (id) => select(id), onState(playing) { playButton.replaceChildren(icon(playing ? "pause" : "play")); playButton.setAttribute("aria-label", t(playing ? "stPause" : "stPlay")); if (!playing) refresh(); },
      onEdit(values, done) { const found = find(); if (found && Object.keys(values).length) setValues(found, values); refresh(); if (done) commit(); },
    });
    const playButton = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-filled", "aria-label": t("stPlay"), onClick: () => stage.toggle() }, [icon("play")]);
    const timeText = h("span", { class: "st-player-time", dir: "ltr" });
    const showTime = (time) => { timeText.textContent = clock(Math.min(time, total()), 2) + " / " + clock(total(), 2); };
    const frameStep = (by) => { stage.pause(); stage.seek(stage.time + by / project.fps); };
    const muteButton = S.iconButton("volume-2", "stMute", () => { muted = !muted; muteButton.setAttribute("aria-pressed", String(muted)); muteButton.replaceChildren(icon(muted ? "volume-x" : "volume-2")); stage.redraw(); }, { pressed: false });

    // ---------------------------------------------------------------- changing the project
    // Values at the playhead: with keyframes, moving or resizing sets the keyframe there
    function setValues({ type, item }, values) {
      const fields = type === "clip" ? C.CLIP_KEYS : type === "overlay" ? C.OVERLAY_KEYS : [], moved = Object.keys(values).filter((key) => fields.includes(key));
      if (item.keys?.length && moved.length) {
        const at = keyTime(type, item), now = type === "clip" ? C.clipAt(item, at) : C.overlayAt(item, item.start + at);
        let key = item.keys.find((entry) => Math.abs(entry.t - at) < 0.04);
        if (!key) { key = { t: at }; for (const field of fields) key[field] = now[field] ?? item[field] ?? 0; item.keys.push(key); item.keys.sort((a, b) => a.t - b.t); }
        for (const field of moved) key[field] = values[field];
      }
      Object.assign(item, values);
      if (item.type === "text") S.editorStage.sizeText(item, project);
    }
    const keyTime = (type, item) => { const from = type === "clip" ? placedOf(item.id)?.start || 0 : item.start, length = type === "clip" ? C.clipLength(item) : item.end - item.start; return Math.round(clamp(stage.time - from, 0, length) * 1000) / 1000; };
    function commit() { if (log.commit()) saveDraft(); showTime(stage.time); paintBar(); line.paint(); stage.redraw(); }
    function edit(values) { const found = find(); if (!found) return; setValues(found, values); stage.redraw(); line.paint(); }
    function after({ reselect } = {}) { if (reselect !== undefined) selection = reselect; if (selection && !find()) selection = null; commit(); paintInspector(); if (stage.time > total()) stage.seek(total()); }
    // Where a cut would be, while the Trim & cut tool is open
    let range = null;
    /** Splits at the playhead of the chosen thing, or the clip under it: what's cut off there goes away. */
    function trimTo(side) {
      const time = stage.time, chosen = find();
      if (chosen && chosen.type !== "clip") {
        const { item, type } = chosen, end = type === "sound" ? soundEnd(item) : item.end, by = time - item.start;
        if (by <= 0.05 || time >= end - 0.05) { S.toast(t("stErrEdTrim"), "error"); return; }
        stage.pause();
        if (type === "sound") { if (side === "start") { item.in += by * (item.speed || 1); item.start = time; } else item.out = item.in + by * (item.speed || 1); }
        else {
          const rest = { keys: [] };
          splitKeys(item, rest, by);
          if (side === "end") item.end = time;
          else { if (item.type === "video") item.in = (item.in || 0) + by * (item.speed || 1); item.start = time; item.keys = rest.keys; }
        }
        after();
        return;
      }
      const inside = (entry) => time > entry.start + 0.05 && time < entry.end - 0.05, placed = [chosen && placedOf(chosen.item.id), ...C.layout(project).reverse()].find((entry) => entry && inside(entry));
      if (!placed) { S.toast(t("stErrEdTrim"), "error"); return; }
      stage.pause();
      const { clip, start } = placed;
      ripple(() => Object.assign(clip, side === "start" ? partOf(clip, time - start, C.clipLength(clip)) : partOf(clip, 0, time - start), { id: clip.id, transition: clip.transition }));
      after({ reselect: clip.id });
      if (side === "start") stage.seek(placedOf(clip.id).start);
    }
    /** A clip from one moment to another, counted from its start on the timeline. */
    function partOf(clip, from, to) {
      const part = { ...structuredClone(clip), id: uid() }, speed = clip.speed || 1, length = C.clipLength(clip);
      if (to < length - 0.001) { splitKeys(part, { keys: [] }, to); part.fadeOut = 0; }
      if (from > 0.001) { const rest = { keys: [] }; splitKeys(part, rest, from); part.keys = rest.keys; part.fadeIn = 0; part.transition = { type: "none", duration: 0.6 }; }
      if (clip.kind === "image") { part.in = 0; part.out = (to - from) * speed; } else { part.in = clip.in + from * speed; part.out = clip.in + to * speed; }
      return part;
    }
    /** Takes a stretch out. What's after it moves up; layers go with the picture, and added sounds go on playing. */
    function cutOut(from, to) {
      const next = [];
      for (const { clip, start, end } of C.layout(project)) {
        const parts = [[start, Math.min(end, from)], [Math.max(start, to), end]].filter(([a, b]) => b - a > 0.04);
        if (parts.length && (end <= from || start >= to)) { next.push(clip); continue; }
        parts.forEach(([a, b], index) => { const part = partOf(clip, a - start, b - start); if (!index) part.id = clip.id; next.push(part); });
      }
      if (!next.length) return false;
      const moved = (time) => (time <= from ? time : time < to ? from : time - (to - from));
      project.clips = next;
      project.overlays = project.overlays.filter((item) => {
        const { start, end } = item, off = to - start;
        if (start >= from && start < to && end > to) { const rest = { keys: [] }; splitKeys(item, rest, off); item.keys = rest.keys; if (item.type === "video") item.in = (item.in || 0) + off * (item.speed || 1); }
        item.start = moved(start); item.end = moved(end);
        return item.end - item.start > 0.05;
      });
      for (const sound of project.audio) sound.start = moved(sound.start);
      return true;
    }
    function cutRange(keep) {
      const from = clamp(Math.min(range.from, range.to), 0, total()), to = clamp(Math.max(range.from, range.to), 0, total());
      if (to - from < 0.05) { S.toast(t("stErrEdRange"), "error"); return; }
      if (!keep && from < 0.05 && to > total() - 0.05) { S.toast(t("stErrEdLastClip"), "error"); return; }
      stage.pause();
      if (keep) { if (to < total() - 0.04) cutOut(to, total() + 1); if (from > 0.04) cutOut(0, from); range = { from: 0, to: total() }; }
      else { cutOut(from, to); range = { from, to: Math.min(total(), from + 2) }; }
      after({ reselect: null });
      stage.seek(keep ? 0 : Math.min(from, total()));
    }
    // ---------------------------------------------------------------- backward
    // Browsers can't play a video backward, so the part is made backward as a file of its own, on this device
    const reversing = new Map(); // item id → { progress, stop }
    const canReverse = (found) => Boolean(found) && (found.type === "sound" || found.item.kind === "video" || found.item.type === "video");
    const lengthOf = ({ type, item }) => (type === "clip" ? C.clipLength(item) : type === "sound" ? soundEnd(item) - item.start : item.end - item.start);
    /** Shows the same moments from the other file: `to` is where the backward file begins in the forward one. */
    function turnAround(found, src, to, reversed) {
      const { item } = found, long = lengthOf(found), speed = item.speed || 1, from = item.in || 0, until = from + long * speed;
      item.in = Math.max(0, to - until);
      if (found.type !== "overlay") item.out = Math.min(media.get(src).duration, to - from);
      item.src = src;
      if (reversed) item.reversed = reversed; else delete item.reversed;
      if (item.keys?.length) item.keys = item.keys.map((key) => ({ ...key, t: Math.max(0, long - key.t) })).sort((a, b) => a.t - b.t);
    }
    async function reverse(id) {
      const found = find(id);
      if (!canReverse(found) || reversing.has(id)) return;
      stage.pause();
      const { item, type } = found;
      if (item.reversed) { turnAround(found, item.reversed.src, item.reversed.to, null); after(); return; }
      const src = item.src, from = item.in || 0, to = Math.min(media.get(src).duration, from + lengthOf(found) * (item.speed || 1)), picture = type !== "sound";
      let made = [...media.values()].find(({ reverseOf }) => reverseOf && reverseOf.src === src && reverseOf.picture === picture && reverseOf.from <= from + 0.002 && reverseOf.to >= to - 0.002);
      if (!made) {
        const control = new AbortController(), state = { progress: 0, stop: () => control.abort() };
        reversing.set(id, state);
        paintInspector();
        try {
          const source = media.get(src), { file, done } = await reversePart({ source: source.blob || new URL(source.url, location.href).href, from, to, picture, title: t("stEdReversed", { name: source.name }).replace(/[\\/:*?"<>|]+/g, " ").trim(), signal: AbortSignal.any([control.signal, abort.signal]), onProgress(value) { state.progress = value; state.paint?.(); } });
          if (!alive) { void done(); return; }
          // In the draft it's a copy of its own, so the made file can go
          const kept = new File([await file.arrayBuffer()], file.name, { type: file.type });
          void done();
          made = await keep(kept, picture ? "video" : "audio", t("stEdReversed", { name: source.name }), { reverseOf: { src, from, to, picture } });
        } catch (error) { if (alive && error.code !== "cancelled") S.toast(t(error.code === "no_space" ? "stErrEdSpace" : "stErrEdReverse"), "error"); }
        finally { reversing.delete(id); if (alive) paintInspector(); }
        if (!made || !alive) return;
      }
      // It may have been changed, or removed, meanwhile
      const now = find(id);
      if (!now || now.item.src !== src) return;
      stage.pause();
      turnAround(now, made.id, made.reverseOf.to, { src, to: made.reverseOf.to });
      after();
    }
    function step(way) { stage.pause(); if (!log[way]()) return; if (selection && !find()) selection = null; saveDraft(); paintAll(); }
    function select(id) { if (id === selection) return; selection = id; inspectorTab = "main"; paintInspector(); inspector.scrollTop = 0; line.paint(); stage.redraw(); }

    function addOverlay(type, values = {}) {
      const at = Math.min(stage.time, Math.max(0, total() - 0.5)), length = values.length || 4;
      const item = { id: uid(), type, start: at, end: Math.min(at + length, Math.max(total(), at + 0.5)), x: 50, y: 50, w: 30, h: 30, rotation: 0, opacity: 100, animIn: "none", animOut: "none", animTime: 0.5, keys: [], ...values };
      delete item.length;
      if (type === "text") S.editorStage.sizeText(item, project);
      project.overlays.push(item);
      stage.pause();
      after({ reselect: item.id });
      return item;
    }
    const square = (w) => ({ w, h: w * project.width / project.height });
    const addText = (values = {}, text) => addOverlay("text", { text: text ?? t("stEdYourText"), font: S.editorStage.FONTS[0], size: 7, color: "#ffffff", align: "center", leading: 1.2, spacing: 0, upper: false, background: 0, backgroundColor: "#000000", outline: 0, outlineColor: "#000000", shadow: 40, w: 60, ...values });
    const addShape = (shape) => addOverlay("shape", { shape, fill: "#a74cff", stroke: 0, strokeColor: "#ffffff", ...(shape === "line" ? { w: 40, h: 1 } : shape === "arrow" ? { w: 24, h: 14 } : shape === "rectangle" || shape === "rounded" || shape === "bubble" ? { w: 34, h: 24 } : square(18)) });
    function addClip(src, index = project.clips.length, values) {
      const clip = newClip(src, values);
      project.clips.splice(index, 0, clip);
      after({ reselect: clip.id });
      return clip;
    }
    function addSound(src, values = {}) {
      const item = media.get(src), sound = { id: uid(), src, name: item.name, start: Math.min(stage.time, Math.max(0, total() - 0.1)), in: 0, out: item.duration, speed: 1, volume: 100, fadeIn: 0, fadeOut: 0, muted: false, ...values };
      // Sound that goes on past the picture isn't heard
      if (soundEnd(sound) > total() && !values.out) sound.out = Math.max(0.1, sound.in + (total() - sound.start) * sound.speed);
      project.audio.push(sound);
      after({ reselect: sound.id });
      return sound;
    }
    function split() {
      const time = stage.time, found = find();
      if (found && found.type !== "clip") {
        const { item, list, index, type } = found, end = type === "sound" ? soundEnd(item) : item.end;
        if (time <= item.start + 0.05 || time >= end - 0.05) { S.toast(t("stErrEdSplit"), "error"); return; }
        const second = { ...structuredClone(item), id: uid() };
        if (type === "sound") { const middle = item.in + (time - item.start) * (item.speed || 1); second.in = middle; second.start = time; second.fadeIn = 0; item.out = middle; item.fadeOut = 0; }
        else { if (item.type === "video") second.in = (item.in || 0) + (time - item.start) * (item.speed || 1); splitKeys(item, second, time - item.start); second.start = time; item.end = time; second.animIn = "none"; item.animOut = "none"; }
        list.splice(index + 1, 0, second);
        after({ reselect: second.id });
        return;
      }
      const placed = C.layout(project).filter((entry) => time > entry.start + 0.05 && time < entry.end - 0.05).at(-1);
      if (!placed) { S.toast(t("stErrEdSplit"), "error"); return; }
      const { clip, index } = placed, middle = clip.in + (time - placed.start) * (clip.speed || 1), second = { ...structuredClone(clip), id: uid(), in: middle, fadeIn: 0, transition: { type: "none", duration: 0.6 } };
      splitKeys(clip, second, time - placed.start);
      clip.out = middle; clip.fadeOut = 0;
      project.clips.splice(index + 1, 0, second);
      after({ reselect: second.id });
    }
    function splitKeys(first, second, at) {
      if (!first.keys?.length) return;
      const clip = !("type" in first), now = clip ? C.clipAt(first, at) : C.overlayAt(first, first.start + at), key = {};
      for (const field of clip ? C.CLIP_KEYS : C.OVERLAY_KEYS) key[field] = now[field];
      second.keys = [{ t: 0, ...key }, ...first.keys.filter((entry) => entry.t > at).map((entry) => ({ ...entry, t: entry.t - at }))];
      first.keys = [...first.keys.filter((entry) => entry.t < at), { t: at, ...key }];
    }
    // Overlays and sounds keep their place on the pictures they were put on when time before them changes
    function ripple(change) {
      const before = C.layout(project).map(({ clip, start, end }) => ({ clip, start, end, from: clip.in, speed: clip.speed || 1 })), anchors = [...project.overlays, ...project.audio].map((item) => { const at = before.find((entry) => item.start >= entry.start && item.start < entry.end); return { item, clip: at?.clip.id, source: at ? at.from + (item.start - at.start) * at.speed : 0, length: item.end - item.start }; });
      change();
      const next = C.layout(project);
      for (const { item, clip, source, length } of anchors) { const at = next.find((entry) => entry.clip.id === clip); if (!at) continue; item.start = Math.max(0, at.start + clamp((source - at.clip.in) / (at.clip.speed || 1), 0, at.end - at.start)); if (Number.isFinite(length)) item.end = item.start + length; }
    }
    function remove() {
      const found = find();
      if (!found) return;
      if (found.type === "clip" && project.clips.length === 1) { S.toast(t("stErrEdLastClip"), "error"); return; }
      stage.pause();
      if (found.type === "clip") ripple(() => found.list.splice(found.index, 1)); else found.list.splice(found.index, 1);
      after({ reselect: null });
    }
    function duplicate() {
      const found = find();
      if (!found) return;
      const copy = { ...structuredClone(found.item), id: uid() };
      if (found.type === "overlay") { copy.x = Math.min(100, copy.x + 3); copy.y = Math.min(100, copy.y + 3); for (const key of copy.keys) { key.x += 3; key.y += 3; } }
      if (found.type === "sound") copy.start = soundEnd(found.item);
      if (found.type === "clip") ripple(() => found.list.splice(found.index + 1, 0, copy)); else found.list.splice(found.index + 1, 0, copy);
      after({ reselect: copy.id });
    }
    function paste() {
      if (!copied) return;
      const copy = { ...structuredClone(copied.item), id: uid() };
      if (copied.type === "clip") { const at = C.layout(project).find((entry) => stage.time < entry.end)?.index ?? project.clips.length - 1; ripple(() => project.clips.splice(at + 1, 0, copy)); }
      else if (copied.type === "overlay") { const length = copy.end - copy.start; copy.start = stage.time; copy.end = stage.time + length; project.overlays.push(copy); }
      else { copy.start = stage.time; project.audio.push(copy); }
      after({ reselect: copy.id });
    }
    function detach(item) { const placed = placedOf(item.id); item.muted = true; addSound(item.src, { start: placed.start, in: item.in, out: item.out, speed: item.speed, pitch: Boolean(item.pitch), volume: item.volume, name: t("stEdSoundOf", { name: media.get(item.src).name }) }); }
    async function freeze(item) {
      const placed = placedOf(item.id), time = clamp(stage.time, placed.start, placed.end - 0.01), at = C.sourceTime(item, time - placed.start);
      const [canvas] = await S.media.frames(media.get(item.src).blob || media.get(item.src).url, [at], { width: 3840 });
      if (!canvas || !alive) throw new Error("no_picture");
      const entry = await keep(new File([await S.media.toBlob(canvas, 0.95)], t("stEdFreeze") + ".jpg", { type: "image/jpeg" }), "image");
      const { id, src, kind, keys, transition, ...look } = structuredClone(item), still = newClip(entry.id, { ...look, ...C.CLIP_KEYS.reduce((all, field) => ({ ...all, [field]: C.clipAt(item, time - placed.start)[field] }), {}), in: 0, out: 2, speed: 1, fadeIn: 0, fadeOut: 0 });
      ripple(() => {
        const index = project.clips.indexOf(item);
        if (at <= item.in + 0.05) { project.clips.splice(index, 0, still); return; }
        if (at >= item.out - 0.05) { project.clips.splice(index + 1, 0, still); return; }
        const second = { ...structuredClone(item), id: uid(), in: at, fadeIn: 0, transition: { type: "none", duration: 0.6 } };
        splitKeys(item, second, time - placed.start);
        item.out = at; item.fadeOut = 0;
        project.clips.splice(index + 1, 0, still, second);
      });
      after({ reselect: still.id });
    }

    // ---------------------------------------------------------------- added files
    async function keep(file, kind, name = file.name, more = {}) {
      const entry = { ...more, id: uid(), videoId, kind, name, blob: file, duration: 0, width: 0, height: 0 };
      if (kind === "image") { const image = await createImageBitmap(file); entry.width = image.width; entry.height = image.height; image.close(); }
      else {
        const info = await S.media.open(file);
        try {
          const track = kind === "video" ? info.video : info.audio;
          if (!track || !(await track.canDecode())) throw new Error("unreadable");
          Object.assign(entry, { duration: info.duration, width: info.width, height: info.height });
        } finally { info.close(); }
      }
      await store(() => S.editorStore.keep(entry));
      const item = { ...entry, url: URL.createObjectURL(file) };
      media.set(entry.id, item);
      prepare(item);
      return item;
    }
    async function addFiles(files, how = "") {
      for (const file of files) {
        const kind = file.type.startsWith("image/") ? "image" : file.type.startsWith("audio/") || /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac)$/i.test(file.name) ? "audio" : "video";
        try {
          const item = await keep(file, kind);
          if (!alive) return;
          if (kind === "audio") addSound(item.id); else if (how === "layer") addLayer(item); else addClip(item.id);
        } catch { S.toast(t("stErrEdFile", { name: file.name }), "error"); }
      }
      paintTool();
    }
    function addLayer(item) {
      const w = 34, tall = w * project.width / project.height * item.height / item.width;
      addOverlay(item.kind, { src: item.id, name: item.name, w, h: tall, x: 78, y: Math.max(tall / 2 + 5, 24), corner: 8, ...(item.kind === "video" ? { in: 0, speed: 1, volume: 100, length: item.duration } : {}) });
    }
    // Pictures along the clips, and the shape of the sound
    function prepare(item) {
      const source = item.blob || item.url;
      if (item.kind !== "image" && !waves.has(item.id)) {
        waves.set(item.id, null);
        const show = (wave) => { if (alive) { waves.set(item.id, wave); line.paint(); } };
        (item.id === "main" ? S.media.waveform({ video, signal: abort.signal, onProgress: (values) => show({ rate: 20, values }) }) : S.media.peaks(source, { signal: abort.signal, onProgress: (values) => show({ rate: 20, values }) })).then(show, () => {});
      }
      if (item.kind === "video" && !strips.has(item.id)) {
        const every = Math.max(1, item.duration / 90), strip = { every, frames: [] };
        strips.set(item.id, strip);
        S.media.frames(source, Array.from({ length: Math.ceil(item.duration / every) }, (_, index) => Math.min(index * every + every / 2, item.duration - 0.05)), { width: 160, signal: abort.signal, onFrame(canvas, index) { if (!canvas || !alive) return; const copy = C.makeCanvas(canvas.width, canvas.height); copy.getContext("2d").drawImage(canvas, 0, 0); strip.frames[index] = copy; line.paint(); } }).catch(() => {});
      }
      if (item.kind === "image" && !strips.has(item.id)) createImageBitmap(item.blob).then((image) => { strips.set(item.id, { every: Infinity, frames: [image] }); line.paint(); }, () => {});
    }

    // ---------------------------------------------------------------- timeline
    function lanes(items, end) { const rows = []; for (const item of [...items].sort((a, b) => a.start - b.start)) { const row = rows.find((list) => end(list.at(-1)) <= item.start + 0.001); if (row) row.push(item); else rows.push([item]); } return rows; }
    const nameOf = (item) => (item.type === "text" || item.type === "emoji" ? item.text.trim().replace(/\s+/g, " ") || t("stEdText") : item.name || (item.type === "shape" ? t("stEdShape_" + item.shape) : t("stEdType_" + item.type)));
    function drawClips(context, view) {
      for (const { clip, start, end } of C.layout(project)) {
        const left = view.x(start) + 2, right = view.x(end) - 2;
        if (right < 0 || left > view.width || right - left < 4) continue;
        const strip = strips.get(clip.src), wave = waves.get(clip.src), tall = clip.kind === "video" ? view.height - 34 : view.height - 6;
        context.save();
        context.beginPath(); context.roundRect(left, 3, right - left, view.height - 6, 14); context.clip();
        const any = strip?.frames.find(Boolean);
        if (any) {
          const wide = Math.max(24, tall * any.width / any.height);
          for (let x = left; x < right; x += wide) { if (x + wide < 0 || x > view.width) continue; const at = clip.in + (x + wide / 2 - left) / view.scale * (clip.speed || 1), index = strip.every === Infinity ? 0 : Math.floor(at / strip.every), picture = strip.frames[index] || strip.frames[index - 1] || strip.frames[index + 1]; if (picture) context.drawImage(picture, x, 3, wide, tall); }
        }
        if (clip.kind === "video" && !clip.muted && wave) { const x0 = Math.max(left, 0); context.translate(x0, 0); S.media.drawWave(context, wave, { from: (x0 - left) / view.scale, scale: view.scale, width: Math.min(right, view.width) - x0, height: 26, top: view.height - 30, offset: clip.in, speed: clip.speed || 1, gain: clip.volume / 100 }); }
        context.restore();
      }
      // The stretch that would be cut out
      if (tool === "cut" && range) {
        const left = view.x(Math.min(range.from, range.to)), right = view.x(Math.max(range.from, range.to));
        context.fillStyle = "rgba(255, 45, 120, 0.42)"; context.fillRect(left, 0, right - left, view.height);
        context.fillStyle = "#ff2d78"; context.fillRect(left - 1, 0, 3, view.height); context.fillRect(right - 2, 0, 3, view.height);
      }
    }
    function rows() {
      const result = lanes(project.overlays, (item) => item.end).map((list, index) => ({ id: "layer" + index, kind: "overlay", label: t("stEdLayers"), icon: "layers", height: 48, items: list.map((item) => ({ id: item.id, start: item.start, end: item.end, label: nameOf(item), tone: "element" })) })).reverse();
      result.push({ id: "clips", kind: "clip", label: t("stEdVideoTrack"), icon: "film", height: 92, draw: drawClips, items: C.layout(project).map(({ clip, start, end, index }) => ({ id: clip.id, start, end, tone: "clip", label: [clip.reversed ? "◀◀" : "", clip.speed !== 1 ? fmt.number(clip.speed) + "×" : "", clip.transition.type !== "none" && index ? "⧓" : ""].filter(Boolean).join(" "), name: media.get(clip.src)?.name })) });
      lanes(project.audio, soundEnd).forEach((list, index) => result.push({
        id: "sound" + index, kind: "sound", label: t("stSound"), icon: "audio-lines", height: 54, items: list.map((item) => ({ id: item.id, start: item.start, end: soundEnd(item), label: item.name, tone: "sound" })),
        draw(context, view) { for (const item of list) { const left = Math.max(0, view.x(item.start)), right = Math.min(view.width, view.x(soundEnd(item))); if (right <= left) continue; context.save(); context.translate(left, 0); S.media.drawWave(context, waves.get(item.src), { from: (left - view.x(item.start)) / view.scale, scale: view.scale, width: right - left, height: view.height, offset: item.in, speed: item.speed || 1, gain: item.volume / 100, color: "rgba(60, 190, 160, 0.75)" }); context.restore(); } },
      }));
      return result;
    }
    const line = S.timeline({
      label: t("stEdTimeline"), rows, duration: total, tail: 2, selected: () => (selection ? [selection] : []),
      onSeek(time) { stage.pause(); stage.seek(time); }, onSelect: (id) => select(id),
      onChange(block, change, phase) {
        const found = find(block.id);
        if (!found) return null;
        const { type, item, index } = found, { mode } = change, end = phase === "end";
        let { start, end: stop } = change;
        if (type === "clip") {
          const placed = placedOf(item.id), speed = item.speed || 1, source = media.get(item.src), most = item.kind === "image" ? Infinity : source.duration;
          if (mode === "move") {
            if (!end) return { start, end: stop };
            let to;
            if (change.keyboard) to = clamp(index + change.keyboard, 0, project.clips.length - 1);
            else { const middle = (start + stop) / 2; to = C.layout(project).filter((entry) => entry.clip !== item && (entry.start + entry.end) / 2 < middle).length; }
            if (to !== index) { ripple(() => { project.clips.splice(index, 1); project.clips.splice(to, 0, item); }); after(); line.focus(item.id); }
            return null;
          }
          if (mode === "start") { const value = clamp(item.in + (start - placed.start) * speed, item.kind === "image" ? item.out - 3600 : 0, item.out - 0.1 * speed); if (end) { ripple(() => { if (item.kind === "image") { item.out -= value - item.in; item.in = 0; } else item.in = value; }); after(); } return { start: placed.start + (value - item.in) / speed, end: placed.end }; }
          const value = clamp(item.in + (stop - placed.start) * speed, item.in + 0.1 * speed, most);
          if (end) { ripple(() => { item.out = value; }); after(); }
          return { start: placed.start, end: placed.start + (value - item.in) / speed };
        }
        if (type === "sound") {
          const speed = item.speed || 1, source = media.get(item.src);
          if (mode === "start") { start = Math.max(start, item.start - item.in / speed, 0); if (end) { item.in += (start - item.start) * speed; item.start = start; } }
          else if (mode === "end") { stop = Math.min(stop, item.start + (source.duration - item.in) / speed); if (end) item.out = item.in + (stop - item.start) * speed; }
          else if (end) item.start = start;
        } else if (item.type === "video") {
          const speed = item.speed || 1, source = media.get(item.src);
          if (mode === "start") start = Math.max(start, item.start - (item.in || 0) / speed);
          if (mode === "end") stop = Math.min(stop, item.start + (source.duration - (item.in || 0)) / speed);
          if (end) { if (mode === "start") item.in = (item.in || 0) + (start - item.start) * speed; item.start = start; item.end = stop; }
        } else if (end) { item.start = start; item.end = stop; }
        if (end) after();
        return { start, end: stop };
      },
    });

    // ---------------------------------------------------------------- the panel of the chosen thing
    const inspector = h("section", { class: "st-ed-inspector st-stack", "aria-label": t("stEdOptions") });
    let fields = [], toolFields = [];
    const refresh = () => { for (const field of [...fields, ...toolFields]) field(); };
    const slide = (key, { read, write, ...options }) => { const node = S.slider(key, { ...options, value: read(), onInput: (value) => { write(value); stage.redraw(); line.paint(); }, onChange: () => commit() }); fields.push(() => { if (document.activeElement !== node.input || !node.input.matches(":active")) node.set(read()); }); return node; };
    const numberOf = (key, { read, write, ...options }) => { const node = S.number(key, { ...options, value: read(), onChange: (value) => { write(value); commit(); refresh(); } }); fields.push(() => node.set(read())); return node; };
    const choose = (key, items, value, write) => S.select(key, { value, items, onChange: (next) => { write(next); commit(); refresh(); } });
    const toggleRow = (key, checked, write, sub) => S.switchRow(key, { sub, checked, onChange: (next) => { write(next); commit(); } });
    const action = (key, name, run) => h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick: run }, [icon(name), h("span", { i18n: key })]);
    function colorField(key, read, write) {
      const labelId = S.id("cl"), dot = h("span", { class: "st-ed-dot", "aria-hidden": "true" }), code = h("span", { dir: "ltr" });
      const paint = () => { dot.style.background = read(); code.textContent = read().toUpperCase(); };
      const button = h("button", { type: "button", class: "mu-picker-field", "aria-labelledby": labelId, "aria-haspopup": "dialog", onClick: () => window.MunetiosUI.pickColor({
        anchor: button, value: read(), locale: S.locale(), swatchNames: t("svpPickNames").split("|"),
        labels: { color: t(key), hex: t("svpPickHex"), hue: t("svpPickHue"), area: t("svpPickArea"), eyedropper: t("svpPickScreen") },
        onPick: (value) => { write(value); paint(); commit(); } }) }, [dot, code]);
      paint(); fields.push(paint);
      return S.field(key, button, { labelId });
    }
    const heading = (key) => h("h3", { i18n: key });
    const inspectorTabs = (items) => h("div", { class: "mx-chips st-ed-tabs", role: "group", "aria-label": t("stEdOptions") }, items.map(([value, key, name]) => h("button", { type: "button", class: "mx-chip", "aria-pressed": String(value === inspectorTab), onClick: () => { inspectorTab = value; paintInspector(); inspector.scrollTop = 0; inspector.querySelector('.st-ed-tabs [aria-pressed="true"]')?.focus({ preventScroll: true }); } }, [icon(name), h("span", { i18n: key })])));
    const looks = (item) => h("div", { class: "st-ed-looks", role: "group", "aria-label": t("stEdFilter") }, Object.keys(C.FILTERS).map((name) => {
      const canvas = h("canvas", { width: 128, height: 80, "aria-hidden": "true" }), strip = strips.get(item.src), picture = strip?.frames[Math.floor((item.in || 0) / strip.every) || 0] || strip?.frames.find(Boolean);
      if (picture) C.drawPicture(canvas.getContext("2d"), { width: picture.width, height: picture.height, draw: (target, ...box) => target.drawImage(picture, ...box) }, { filter: name, fit: "cover" }, 128, 80, 0.1);
      return h("button", { type: "button", "aria-pressed": String((item.filter || "none") === name), onClick: (event) => { edit({ filter: name }); commit(); for (const button of event.currentTarget.parentNode.children) button.setAttribute("aria-pressed", String(button === event.currentTarget)); } }, [canvas, h("span", { i18n: "stEdFilter_" + name })]);
    }));
    const adjustments = (item) => { item.adjust = { ...C.NEUTRAL, ...item.adjust }; return ADJUST.map(([name, min, max, format]) => slide("stEdAdjust_" + name, { min, max, format, read: () => find()?.item.adjust?.[name] ?? C.NEUTRAL[name], write: (value) => { find().item.adjust[name] = value; } })); };
    function keyframes(type, item) {
      const box = h("div", { class: "st-stack" });
      const paint = () => {
        const list = item.keys || [], at = keyTime(type, item), here = list.find((key) => Math.abs(key.t - at) < 0.04), from = type === "clip" ? placedOf(item.id)?.start || 0 : item.start;
        const go = (key) => { stage.pause(); stage.seek(from + key.t + 0.0005); };
        box.replaceChildren(h("p", { class: "st-muted", i18n: "stEdKeyHelp" }), h("div", { class: "st-row" }, [
          action(here ? "stEdKeyRemove" : "stEdKeyAdd", here ? "diamond-minus" : "diamond-plus", () => {
            if (here) item.keys = list.filter((key) => key !== here);
            else { const now = type === "clip" ? C.clipAt(item, at) : C.overlayAt(item, stage.time), key = { t: at }; for (const field of type === "clip" ? C.CLIP_KEYS : C.OVERLAY_KEYS) key[field] = now[field] ?? 0; item.keys = [...list, key].sort((a, b) => a.t - b.t); }
            commit(); paint();
          }),
        ]), list.length ? h("div", { class: "st-ed-keys" }, list.map((key) => h("button", { type: "button", class: "mx-chip", "aria-pressed": String(key === here), onClick: () => go(key) }, [icon("diamond"), h("span", { dir: "ltr", text: clock(from + key.t, 1) })]))) : "");
      };
      paint(); fields.push(paint);
      return box;
    }
    const soundFields = () => [
      slide("stEdVolume", { min: 0, max: 200, format: percentOf, read: () => find()?.item.volume ?? 100, write: (value) => { find().item.volume = value; } }),
      ...["fadeIn", "fadeOut"].map((name) => slide(name === "fadeIn" ? "stEdFadeIn" : "stEdFadeOut", { min: 0, max: 10, step: 0.1, format: seconds, read: () => find()?.item[name] || 0, write: (value) => { find().item[name] = value; } })),
    ];
    function setSpeed(value) { const found = find(); if (!found) return; if (found.type === "clip") ripple(() => { const factor = (found.item.speed || 1) / value; for (const key of found.item.keys || []) key.t *= factor; found.item.speed = value; }); else if (found.type === "overlay") { const source = (found.item.end - found.item.start) * (found.item.speed || 1); found.item.speed = value; found.item.end = found.item.start + source / value; } else found.item.speed = value; }
    const speedField = () => { const node = slide("stEdSpeed", { min: -2, max: 3, step: 0.05, format: (value) => fmt.number(Math.round(2 ** value * 100) / 100) + "×", read: () => Math.log2(find()?.item.speed || 1), write: (value) => setSpeed(Math.abs(value) < 0.04 ? 1 : Math.round(2 ** value * 100) / 100) }); return node; };
    // Speed, whether the pitch goes along, and backward: for clips, videos on top and sounds
    function speedFields() {
      const id = selection, presets = h("div", { class: "mx-chips st-ed-speeds", role: "group", "aria-label": t("stEdSpeed") }), backward = h("div", { class: "st-stack" });
      const paint = () => {
        const found = find(id), job = reversing.get(id);
        if (!found) return;
        const speed = found.item.speed || 1, state = [speed, Boolean(found.item.reversed), Boolean(job)].join();
        if (paint.state === state) return;
        paint.state = state;
        const focus = [...presets.children].indexOf(document.activeElement);
        presets.replaceChildren(...[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4].map((value) => h("button", { type: "button", class: "mx-chip", "aria-pressed": String(value === speed), onClick: () => { setSpeed(value); after(); } }, [h("span", { dir: "ltr", text: fmt.number(value) + "×" })])));
        presets.children[focus]?.focus({ preventScroll: true });
        if (job) {
          const text = h("p", { class: "st-ed-reversing", role: "status" });
          job.paint = () => { text.textContent = t("stEdReversing", { percent: fmt.percent(Math.floor(job.progress * 100) / 100) }); };
          job.paint();
          backward.replaceChildren(text, h("div", { class: "st-row" }, [action("stCancel", "x", job.stop)]));
        } else backward.replaceChildren(h("div", { class: "st-row" }, [h("button", { type: "button", class: "mx-btn mx-btn-glass", "data-ed-reverse": "", onClick: () => void reverse(id) }, [icon(found.item.reversed ? "redo-2" : "rewind"), h("span", { i18n: found.item.reversed ? "stEdForwardAgain" : "stEdReverse" })])]), h("p", { class: "st-muted", i18n: "stEdReverseHelp" }));
      };
      const pitch = toggleRow("stEdPitch", Boolean(find(id).item.pitch), (next) => { find(id).item.pitch = next; stage.redraw(); refresh(); }, "stEdPitchHelp"), pitchInput = pitch.querySelector("input");
      // It's on both sides while the Speed tool is open
      fields.push(() => { pitchInput.checked = Boolean(find(id)?.item.pitch); });
      paint(); fields.push(paint);
      return [speedField(), presets, pitch, backward];
    }
    function clipPanel({ item, index }) {
      const isVideo = item.kind === "video";
      if (inspectorTab === "look") return [looks(item), ...adjustments(item)];
      if (inspectorTab === "frame") return [
        S.segment("stEdFit", { value: item.fit, items: [{ value: "contain", key: "stEdFit_contain", icon: "minimize" }, { value: "cover", key: "stEdFit_cover", icon: "maximize" }, { value: "blur", key: "stEdFit_blur", icon: "blend" }], onChange: (value) => { edit({ fit: value }); commit(); } }),
        slide("stEdZoom", { min: 10, max: 500, format: percentOf, read: () => now(item).zoom, write: (value) => edit({ zoom: value }) }),
        slide("stEdMoveX", { min: -100, max: 100, read: () => now(item).panX, write: (value) => edit({ panX: value }) }), slide("stEdMoveY", { min: -100, max: 100, read: () => now(item).panY, write: (value) => edit({ panY: value }) }),
        slide("stEdTurn", { min: -180, max: 180, format: (value) => fmt.number(value) + "°", read: () => find()?.item.rotate || 0, write: (value) => edit({ rotate: value }) }),
        h("div", { class: "st-row" }, [action("stEdTurnRight", "rotate-cw", () => { edit({ rotate: ((item.rotate || 0) + 270) % 360 - 180 }); commit(); refresh(); }), action("stEdFlipX", "flip-horizontal-2", () => { edit({ flipX: !item.flipX }); commit(); }), action("stEdFlipY", "flip-vertical-2", () => { edit({ flipY: !item.flipY }); commit(); })]),
        heading("stEdMotion"), h("div", { class: "st-row" }, [["stEdZoomIn", "zoom-in", 100, 125], ["stEdZoomOut", "zoom-out", 125, 100]].map(([key, name, from, to]) => action(key, name, () => { item.keys = [{ t: 0, zoom: from, panX: item.panX, panY: item.panY }, { t: C.clipLength(item), zoom: to, panX: item.panX, panY: item.panY }]; commit(); refresh(); }))), keyframes("clip", item),
      ];
      if (inspectorTab === "sound" && isVideo) return [toggleRow("stEdMuteClip", item.muted, (next) => { find().item.muted = next; }), ...soundFields(), action("stEdDetach", "unlink", () => detach(item))];
      return [
        ...(isVideo ? speedFields() : []),
        index ? choose("stEdTransition", C.TRANSITIONS.map((value) => ({ value, key: "stEdTrans_" + value })), item.transition.type, (value) => { find().item.transition.type = value; }) : null,
        index ? slide("stEdTransitionTime", { min: 0.1, max: 5, step: 0.1, format: seconds, read: () => find()?.item.transition.duration || 0.6, write: (value) => { find().item.transition.duration = value; } }) : null,
        isVideo ? numberOf("stTrimStart", { kind: "time", digits: 2, step: 0.1, min: 0, max: item.out - 0.1, read: () => find()?.item.in || 0, write: (value) => ripple(() => { find().item.in = value; }) }) : null,
        isVideo ? numberOf("stTrimEnd", { kind: "time", digits: 2, step: 0.1, min: item.in + 0.1, max: media.get(item.src).duration, read: () => find()?.item.out || 0, write: (value) => ripple(() => { find().item.out = value; }) })
          : numberOf("stDuration", { kind: "time", step: 0.5, min: 0.1, read: () => C.clipLength(item), write: (value) => ripple(() => { find().item.out = item.in + value; }) }),
        h("div", { class: "st-row" }, [
          isVideo ? action("stEdFreeze", "snowflake", async (event) => { const button = event.currentTarget; button.disabled = true; try { await freeze(item); } catch { S.toast(t("stErrFrame"), "error"); } button.disabled = false; }) : null,
          project.clips.length > 1 ? action("stEdToLayer", "picture-in-picture-2", () => { const placed = placedOf(item.id), source = media.get(item.src), w = 34; ripple(() => project.clips.splice(index, 1)); addOverlay(item.kind, { src: item.src, name: source.name, w, h: w * project.width / project.height * source.height / source.width, x: 78, y: 24, corner: 8, start: Math.min(placed.start, Math.max(0, total() - 0.5)), end: Math.min(placed.start, Math.max(0, total() - 0.5)) + C.clipLength(item), ...(isVideo ? { in: item.in, speed: item.speed, pitch: Boolean(item.pitch), volume: item.volume, ...(item.reversed ? { reversed: item.reversed } : {}) } : {}) }); }) : null,
        ]),
      ];
    }
    const now = (item) => { const found = find() || { type: "clip", item }; return found.type === "clip" ? C.clipAt(found.item, keyTime("clip", found.item)) : C.overlayAt(found.item, clamp(stage.time, found.item.start, found.item.end)); };
    function overlayPanel({ item, index }) {
      const set = (name) => (value) => edit({ [name]: value }), read = (name, other = 0) => () => find()?.item[name] ?? other;
      const animations = C.ANIMATIONS.map((value) => ({ value, key: "stEdAnim_" + value }));
      if (inspectorTab === "motion") return [
        choose("stEdAnimIn", animations, item.animIn, set("animIn")), choose("stEdAnimOut", animations, item.animOut, set("animOut")),
        slide("stEdAnimTime", { min: 0.1, max: 3, step: 0.1, format: seconds, read: read("animTime", 0.5), write: set("animTime") }), heading("stEdMotion"), keyframes("overlay", item),
      ];
      if (inspectorTab === "frame") return [
        slide("stEdMoveX", { min: -20, max: 120, step: 0.1, format: percentOf, read: () => now(item).x, write: set("x") }), slide("stEdMoveY", { min: -20, max: 120, step: 0.1, format: percentOf, read: () => now(item).y, write: set("y") }),
        slide("stEdWidth", { min: 1, max: 150, step: 0.1, format: percentOf, read: () => now(item).w, write: (value) => { const at = now(item); edit(["image", "video", "emoji"].includes(item.type) ? { w: value, h: at.h * value / at.w } : { w: value }); } }),
        item.type === "shape" || item.type === "blur" ? slide("stEdHeight", { min: 0.2, max: 150, step: 0.1, format: percentOf, read: () => now(item).h, write: set("h") }) : null,
        slide("stEdTurn", { min: -180, max: 180, format: (value) => fmt.number(value) + "°", read: () => now(item).rotation, write: set("rotation") }),
        h("div", { class: "st-row" }, [action("stEdForward", "bring-to-front", () => { project.overlays.splice(index, 1); project.overlays.push(item); after(); }), action("stEdBackward", "send-to-back", () => { project.overlays.splice(index, 1); project.overlays.unshift(item); after(); })]),
      ];
      if (inspectorTab === "sound" && item.type === "video") return soundFields();
      if (inspectorTab === "look" && ["image", "video"].includes(item.type)) return [
        toggleRow("stEdKey", Boolean(item.keyOn), (next) => { find().item.keyOn = next; find().item.keyColor ||= "#00C853"; stage.redraw(); paintInspector(); }, "stEdKeyHelpGreen"),
        item.keyOn ? colorField("stEdKeyColor", read("keyColor", "#00C853"), set("keyColor")) : null,
        item.keyOn ? slide("stEdStrength", { min: 0, max: 100, format: percentOf, read: read("keyAmount", 40), write: set("keyAmount") }) : null,
        slide("stEdCorners", { min: 0, max: 50, format: percentOf, read: read("corner"), write: set("corner") }), looks(item), ...adjustments(item),
      ];
      const common = [slide("stEdOpacity", { min: 0, max: 100, format: percentOf, read: () => now(item).opacity ?? 100, write: set("opacity") }), choose("stEdBlend", ["normal", "multiply", "screen", "overlay", "lighten", "darken", "difference"].map((value) => ({ value, key: "stEdBlend_" + value })), item.blend || "normal", set("blend"))];
      const times = [numberOf("stEdStartsAt", { kind: "time", digits: 2, step: 0.1, min: 0, read: read("start"), write: (value) => { const own = find().item, length = own.end - own.start; own.start = value; own.end = value + length; } }), numberOf("stEdEndsAt", { kind: "time", digits: 2, step: 0.1, min: 0.1, read: read("end"), write: (value) => { const own = find().item; own.end = Math.max(own.start + 0.05, item.type === "video" ? Math.min(value, own.start + (media.get(item.src).duration - own.in) / own.speed) : value); } })];
      if (item.type === "text") {
        const text = S.textInput("stEdText", { value: item.text, multiline: true, rows: 3, onInput: (value) => edit({ text: value }) });
        text.input.addEventListener("change", () => commit());
        fields.push(() => { const value = find()?.item.text; if (document.activeElement !== text.input && value !== undefined) text.input.value = value; });
        return [
          text, choose("stEdFont", S.editorStage.FONTS.map((value) => ({ value, label: value })), item.font, (value) => { edit({ font: value }); void document.fonts.load('40px "' + value + '"').then(() => { stage.forgetText(); edit({}); }, () => {}); }),
          slide("stEdTextSize", { min: 1, max: 40, step: 0.1, format: (value) => fmt.number(value), read: read("size", 7), write: set("size") }), colorField("stEdColor", read("color", "#FFFFFF"), set("color")),
          S.segment("stEdAlign", { value: item.align, iconOnly: true, items: [{ value: "left", key: "stAlign_left", icon: "align-left" }, { value: "center", key: "stAlign_center", icon: "align-center" }, { value: "right", key: "stAlign_right", icon: "align-right" }], onChange: (value) => { edit({ align: value }); commit(); } }),
          toggleRow("stEdUpper", item.upper, (next) => edit({ upper: next })),
          slide("stEdBackground", { min: 0, max: 100, format: percentOf, read: read("background"), write: set("background") }), colorField("stEdBackgroundColor", read("backgroundColor", "#000000"), set("backgroundColor")),
          slide("stEdOutline", { min: 0, max: 50, read: read("outline"), write: set("outline") }), colorField("stEdOutlineColor", read("outlineColor", "#000000"), set("outlineColor")),
          slide("stEdShadow", { min: 0, max: 100, format: percentOf, read: read("shadow"), write: set("shadow") }),
          slide("stEdLetters", { min: -10, max: 60, read: read("spacing"), write: set("spacing") }), slide("stEdLeading", { min: 0.8, max: 2.5, step: 0.05, read: read("leading", 1.2), write: set("leading") }), ...common, ...times,
        ];
      }
      if (item.type === "emoji") { const text = S.textInput("stEdEmoji", { value: item.text, onInput: (value) => { if (value.trim()) edit({ text: value.trim() }); } }); text.input.addEventListener("change", () => commit()); return [text, ...common, ...times]; }
      if (item.type === "shape") return [
        choose("stEdShape", C.SHAPES.map((value) => ({ value, key: "stEdShape_" + value })), item.shape, set("shape")), colorField("stEdColor", read("fill", "#A74CFF"), set("fill")),
        slide("stEdOutline", { min: 0, max: 10, step: 0.1, read: read("stroke"), write: set("stroke") }), colorField("stEdOutlineColor", read("strokeColor", "#FFFFFF"), set("strokeColor")), ...common, ...times,
      ];
      if (item.type === "blur") return [
        S.segment("stEdBlurStyle", { value: item.style, items: [{ value: "soft", key: "stEdBlur_soft", icon: "droplet" }, { value: "pixels", key: "stEdBlur_pixels", icon: "grid-3x3" }], onChange: (value) => { edit({ style: value }); commit(); } }),
        S.segment("stEdShape", { value: item.shape, items: [{ value: "rectangle", key: "stEdShape_rectangle", icon: "square" }, { value: "ellipse", key: "stEdShape_ellipse", icon: "circle" }], onChange: (value) => { edit({ shape: value }); commit(); } }),
        slide("stEdStrength", { min: 0, max: 100, format: percentOf, read: read("strength", 60), write: set("strength") }), h("p", { class: "st-muted", i18n: "stEdBlurHelp" }), ...times,
      ];
      return [...(item.type === "video" ? speedFields() : []), ...common, ...times];
    }
    function projectPanel() {
      const facts = h("dl", { class: "st-facts" });
      const paint = () => facts.replaceChildren(...[["stDuration", clock(total(), 1)], ["stResolution", project.width + " × " + project.height], ["stFrameRate", fmt.number(project.fps)]].map(([key, text]) => h("div", {}, [h("dt", { i18n: key }), h("dd", { dir: "ltr", text })])));
      paint(); fields.push(paint);
      return [
        heading("stEdProject"), facts,
        S.select("stEdRatio", { value: project.ratio, items: RATIOS.map(([value]) => (value === "original" ? { value, key: "stEdRatioOriginal" } : { value, label: value })), onChange: (value) => {
          const ratio = RATIOS.find(([name]) => name === value)[1], small = Math.min(mainWidth, mainHeight);
          Object.assign(project, { ratio: value, width: !ratio ? mainWidth : even(ratio >= 1 ? small * ratio : small), height: !ratio ? mainHeight : even(ratio >= 1 ? small : small / ratio) });
          for (const item of project.overlays) { if (item.type === "text") S.editorStage.sizeText(item, project); }
          commit(); paint();
        } }),
        S.select("stFrameRate", { value: String(project.fps), items: [...new Set([fps, 24, 25, 30, 50, 60])].sort((a, b) => a - b).map((value) => ({ value: String(value), label: fmt.number(value) })), onChange: (value) => { project.fps = Number(value); commit(); paint(); } }),
        colorField("stEdBackdrop", () => project.background, (value) => { project.background = value.toUpperCase(); }),
        heading("stEdShortcuts"),
        h("dl", { class: "st-ed-shortcuts" }, [[t("stEdKeySpace"), "stEdKeyPlay"], ["S", "stEdSplit"], [t("stEdKeyDelete"), "stDelete"], ["Ctrl D", "stDuplicate"], ["Ctrl C, Ctrl V", "stEdKeyCopy"], ["Ctrl Z, Ctrl Y", "stEdKeyUndo"], ["← →", "stEdKeyFrame"], ["J, L", "stEdKeyJump"]].map(([keys, key]) => h("div", {}, [h("dt", {}, [h("kbd", { dir: "ltr", text: keys })]), h("dd", { i18n: key })]))),
      ];
    }
    const nameOfFound = ({ type, item }) => (type === "overlay" ? nameOf(item) : type === "sound" ? item.name : media.get(item.src)?.name || "");
    function paintInspector() {
      fields = [];
      const found = find();
      let nodes;
      if (!found) nodes = projectPanel();
      else {
        const { type, item } = found, name = nameOfFound(found), movie = item.type === "video" || item.kind === "video";
        const tabs = type === "clip" ? [["main", "stEdTabMain", "sliders-horizontal"], ["look", "stEdLooks", "palette"], ["frame", "stEdTabFrame", "crop"], ...(movie ? [["sound", "stSound", "volume-2"]] : [])]
          : type === "overlay" ? [["main", "stEdTabMain", "sliders-horizontal"], ...(["image", "video"].includes(item.type) ? [["look", "stEdLooks", "palette"]] : []), ["frame", "stEdTabFrame", "move"], ["motion", "stEdMotion", "sparkles"], ...(movie ? [["sound", "stSound", "volume-2"]] : [])] : [];
        if (tabs.length && !tabs.some(([value]) => value === inspectorTab)) inspectorTab = "main";
        const body = type === "clip" ? clipPanel(found) : type === "overlay" ? overlayPanel(found) : [...soundFields(), ...speedFields(), numberOf("stEdStartsAt", { kind: "time", digits: 2, step: 0.1, min: 0, read: () => find()?.item.start || 0, write: (value) => { find().item.start = value; } })];
        nodes = [h("div", { class: "st-ed-inspector-head" }, [icon(type === "clip" ? "film" : type === "sound" ? "audio-lines" : TYPE_ICONS[item.type]), h("bdi", { class: "st-list-title", text: name }), S.iconButton("x", "stEdUnselect", () => select(null))]), tabs.length ? inspectorTabs(tabs) : null, ...body];
      }
      inspector.replaceChildren(...nodes.filter(Boolean));
      window.MunetiosExpressive.enhance(inspector);
      if (tool === "speed") paintTool();
    }

    // ---------------------------------------------------------------- tools
    const toolPanel = h("section", { class: "st-ed-tools st-stack", "aria-live": "off" });
    const rail = h("div", { class: "st-ed-rail", role: "group", "aria-label": t("stEdTools") }, TOOLS.map(([value, key, name]) => h("button", { type: "button", "data-tool": value, "aria-pressed": "false", onClick: () => openTool(value) }, [icon(name), h("span", { i18n: key })])));
    function openTool(value) {
      tool = value;
      if (value === "cut" && !range) { const from = stage.time > total() - 0.2 ? 0 : stage.time; range = { from, to: Math.min(total(), from + 2) }; }
      // Speed is for one thing: the clip under the playhead when nothing is chosen
      if (value === "speed" && !find()) { const clip = C.layout(project).filter((entry) => stage.time >= entry.start && stage.time <= entry.end).at(-1)?.clip; if (clip) { selection = clip.id; inspectorTab = "main"; paintInspector(); stage.redraw(); } }
      paintTool();
      toolPanel.scrollTop = 0;
      paintBar(); line.paint();
    }
    const filePicker = (accept, how) => { const input = h("input", { type: "file", accept, multiple: true, hidden: true }); input.addEventListener("change", () => { const files = [...input.files]; input.value = ""; void addFiles(files, how); }); return input; };
    const tile = (key, name, run, label) => h("button", { type: "button", class: "st-ed-tile", onClick: run }, [icon(name), label ? h("bdi", { text: label }) : h("span", { i18n: key })]);
    const busyWhile = (button, run) => async () => { button.disabled = true; button.classList.add("is-busy"); try { await run(); } finally { button.disabled = false; button.classList.remove("is-busy"); } };
    let previewSound = null;
    const stopPreview = () => { if (previewSound) { previewSound.audio.pause(); URL.revokeObjectURL(previewSound.audio.src); previewSound.button.replaceChildren(icon("play")); previewSound = null; } };
    const toolViews = {
      media() {
        const clips = filePicker("video/*,image/*", ""), layers = filePicker("video/*,image/*", "layer"), files = [...media.values()].filter((item) => item.kind !== "audio" && !item.reverseOf);
        const drop = h("div", { class: "st-ed-drop" }, [h("div", { class: "st-ed-tiles" }, [tile("stEdAddClip", "file-video", () => clips.click()), tile("stEdAddLayer", "picture-in-picture-2", () => layers.click())]), h("p", { class: "st-muted", i18n: "stEdDropHelp" }), clips, layers]);
        drop.addEventListener("dragover", (event) => { event.preventDefault(); drop.classList.add("is-over"); });
        drop.addEventListener("dragleave", () => drop.classList.remove("is-over"));
        drop.addEventListener("drop", (event) => { event.preventDefault(); drop.classList.remove("is-over"); void addFiles([...event.dataTransfer.files]); });
        return [drop, h("ul", { class: "st-list" }, files.map((item) => h("li", { class: "st-list-item" }, [icon(item.kind === "image" ? "image" : "film"), h("span", { class: "st-list-text" }, [h("bdi", { class: "st-list-title", text: item.name }), item.duration ? h("span", { class: "st-list-sub", dir: "ltr", text: clock(item.duration, 0) }) : null]), S.iconButton("plus", "stEdAddClip", () => addClip(item.id)), S.iconButton("picture-in-picture-2", "stEdAddLayer", () => addLayer(item))])))];
      },
      cut() {
        const field = (key, name) => numberOf(key, { kind: "time", digits: 2, step: 0.1, min: 0, read: () => range[name], write: (value) => { range[name] = Math.min(value, total()); line.paint(); } });
        const mark = (key, sign, name) => action(key, sign, () => { range[name] = stage.time; if (range.from > range.to) range[name === "from" ? "to" : "from"] = stage.time; refresh(); line.paint(); });
        return [
          h("p", { class: "st-muted", i18n: "stEdTrimHelp" }),
          h("div", { class: "st-ed-tiles" }, [tile("stEdTrimStartHere", "arrow-right-to-line", () => trimTo("start")), tile("stEdTrimEndHere", "arrow-left-to-line", () => trimTo("end")), tile("stEdSplit", "scissors", split), tile("stDelete", "trash-2", remove)]),
          heading("stEdCutSection"), field("stEdCutFrom", "from"), field("stEdCutTo", "to"),
          h("div", { class: "st-row" }, [mark("stEdCutFromHere", "flag-triangle-right", "from"), mark("stEdCutToHere", "flag-triangle-left", "to")]),
          h("div", { class: "st-row" }, [h("button", { type: "button", class: "mx-btn mx-btn-filled", "data-ed-cut": "", onClick: () => cutRange(false) }, [icon("scissors-line-dashed"), h("span", { i18n: "stEdCutOut" })]), action("stEdCutKeep", "fold-horizontal", () => cutRange(true))]),
          h("p", { class: "st-muted", i18n: "stEdCutHelp" }),
        ];
      },
      speed() { return canReverse(find()) ? [h("bdi", { class: "st-ed-chosen", text: nameOfFound(find()) }), ...speedFields()] : [h("p", { class: "st-muted", i18n: "stEdSpeedChoose" })]; },
      text: () => [h("div", { class: "st-ed-tiles" }, TEXTS.map((preset) => tile(preset.key, preset.icon, () => { addText(preset.values); inspector.querySelector("textarea")?.select(); })))],
      shapes: () => [
        h("div", { class: "st-ed-tiles" }, C.SHAPES.map((shape) => tile("stEdShape_" + shape, SHAPE_ICONS[shape], () => addShape(shape)))),
        heading("stEdHide"), h("div", { class: "st-ed-tiles" }, [tile("stEdBlur_soft", "droplet", () => addOverlay("blur", { style: "soft", shape: "rectangle", strength: 60, w: 26, h: 26, length: total() })), tile("stEdBlur_pixels", "grid-3x3", () => addOverlay("blur", { style: "pixels", shape: "rectangle", strength: 60, w: 26, h: 26, length: total() }))]),
        heading("stEdEmoji"), h("div", { class: "st-ed-emoji" }, EMOJI.map((text) => h("button", { type: "button", "aria-label": text, onClick: () => addOverlay("emoji", { text, ...square(14), animIn: "pop" }) }, [h("span", { text })]))),
      ],
      audio() {
        const input = filePicker("audio/*,.mp3,.wav,.m4a,.aac,.ogg,.flac", ""), record = h("button", { type: "button", class: "st-ed-tile" + (recording ? " is-recording" : ""), "aria-pressed": String(Boolean(recording)) }, [icon(recording ? "square" : "mic"), h("span", { i18n: recording ? "stEdRecordStop" : "stEdRecord" })]);
        record.addEventListener("click", () => void toggleRecording());
        const list = h("ul", { class: "st-list" }), search = S.textInput("stSearchAudio", { type: "search", onInput: () => paintTracks() });
        function paintTracks() {
          const words = search.input.value.trim().toLocaleLowerCase();
          list.replaceChildren(...S.audioLibrary.tracks.filter((track) => S.audioLibrary.matches(track, words)).map((track) => {
            const play = S.iconButton("play", "stPlay", () => void busyWhile(play, async () => { const again = previewSound?.button === play; stopPreview(); if (again) return; stage.pause(); const audio = new Audio(track.file || URL.createObjectURL(await S.audioLibrary.fileFor(track))); previewSound = { audio, button: play }; play.replaceChildren(icon("pause")); audio.onended = stopPreview; await audio.play().catch(stopPreview); })());
            const add = S.iconButton("plus", "stEdAddSound", () => void busyWhile(add, async () => { stopPreview(); try { let item = [...media.values()].find((entry) => entry.track === track.id); if (!item) { item = await keep(await S.audioLibrary.fileFor(track), "audio", track.name); item.track = track.id; } if (alive) addSound(item.id, { volume: 40, fadeOut: 1.5 }); } catch { S.toast(t("stErrAudioRender"), "error"); } })());
            return h("li", { class: "st-list-item" }, [play, h("span", { class: "st-list-text" }, [h("span", { class: "st-list-title", text: track.name }), h("span", { class: "st-list-sub", text: [...S.audioLibrary.about(track), fmt.duration(track.seconds)].join(" · ") })]), add]);
          }));
        }
        paintTracks();
        return [h("div", { class: "st-ed-tiles" }, [tile("stEdAddSoundFile", "file-audio", () => input.click()), record]), input, heading("stAudioLibrary"), search, list];
      },
      looks() {
        const clip = find()?.type === "clip" ? find().item : C.layout(project).filter((entry) => stage.time >= entry.start && stage.time <= entry.end).at(-1)?.clip;
        const all = (run) => { for (const item of project.clips) run(item); commit(); refresh(); };
        return [
          clip ? action("stEdLookClip", "palette", () => { selection = clip.id; inspectorTab = "look"; paintInspector(); line.paint(); }) : null,
          heading("stEdAllClips"),
          S.select("stEdFilter", { value: project.clips.every((item) => item.filter === project.clips[0].filter) ? project.clips[0].filter : "", items: Object.keys(C.FILTERS).map((value) => ({ value, key: "stEdFilter_" + value })), onChange: (value) => all((item) => { item.filter = value; }) }),
          S.select("stEdTransitions", { value: project.clips[1]?.transition.type || "none", items: C.TRANSITIONS.map((value) => ({ value, key: "stEdTrans_" + value })), onChange: (value) => all((item) => { item.transition.type = value; }), help: "stEdTransitionsHelp" }),
        ];
      },
      smart() {
        const state = { level: 6, gap: 0.6, pad: 0.12 }, result = h("p", { class: "st-muted", role: "status" }), cut = action("stEdSilenceCut", "scissors", () => { const quiet = silences(state); if (!quiet.length) return; stage.pause(); ripple(() => { project.clips = cutQuiet(quiet); }); after({ reselect: null }); S.toast(t("stEdSilenceDone", { time: clock(quiet.reduce((sum, item) => sum + item.length, 0), 1) }), "success"); count(); });
        const count = () => { const quiet = silences(state), some = project.clips.some((clip) => clip.kind === "video" && !clip.muted && waves.get(clip.src)); result.textContent = !some ? t("stEdSilenceWait") : quiet.length ? t("stEdSilenceFound", { n: fmt.number(quiet.length), time: clock(quiet.reduce((sum, item) => sum + item.length, 0), 1) }) : t("stEdSilenceNone"); cut.disabled = !quiet.length; };
        const tracks = (video.captions || []).filter((track) => track.status !== "draft" || track.kind !== "auto");
        const language = tracks.length ? S.select("stCaptionLanguage", { value: tracks[0].language + "|" + tracks[0].kind, items: tracks.map((track) => ({ value: track.language + "|" + track.kind, label: new Intl.DisplayNames([S.locale()], { type: "language" }).of(track.language) + (track.kind === "auto" ? " (" + t("stCaptionAuto") + ")" : "") })) }) : null;
        const burn = action("stEdBurn", "captions", () => void busyWhile(burn, async () => {
          try {
            const [code, kind] = language.box.value.split("|"), { cues = [] } = await api("videos", { query: { id: video.id, captions: code, kind }, signal: ctx.signal });
            const lines = C.moveCues(cues, C.kept(project));
            for (const cue of lines) { const item = { id: uid(), type: "text", caption: true, start: cue.start, end: cue.end, x: 50, y: 88, w: 80, h: 10, rotation: 0, opacity: 100, animIn: "none", animOut: "none", animTime: 0.2, keys: [], text: cue.text, font: S.editorStage.FONTS[0], size: 5.2, color: "#ffffff", align: "center", leading: 1.2, spacing: 0, upper: false, background: 50, backgroundColor: "#000000", outline: 0, outlineColor: "#000000", shadow: 0 }; project.overlays.push(S.editorStage.sizeText(item, project)); }
            after(); S.toast(t("stEdBurned", { n: fmt.number(lines.length) }), "success");
          } catch (error) { if (!S.aborted(error)) S.toast(errorText(error, "stErrEdBurn"), "error"); }
        })());
        count();
        return [
          heading("stEdSilence"), h("p", { class: "st-muted", i18n: "stEdSilenceHelp" }), S.slider("stEdSilenceLevel", { min: 1, max: 30, value: state.level, format: percentOf, onInput: (value) => { state.level = value; count(); } }), S.slider("stEdSilenceGap", { min: 0.3, max: 3, step: 0.1, value: state.gap, format: seconds, onInput: (value) => { state.gap = value; count(); } }), result, h("div", { class: "st-row" }, [cut]),
          heading("stEdBurnTitle"), h("p", { class: "st-muted", i18n: tracks.length ? "stEdBurnHelp" : "stEdBurnNone" }), language, language ? h("div", { class: "st-row" }, [burn]) : null,
          heading("stEdStill"), h("div", { class: "st-row" }, [action("stEdStillSave", "camera", () => { stage.canvas.toBlob((blob) => S.saveFile((video.title || "video") + " " + clock(stage.time, 0).replace(/:/g, "-") + ".png", blob), "image/png"); })]),
        ];
      },
    };
    function paintTool() {
      stopPreview();
      for (const button of rail.children) button.setAttribute("aria-pressed", String(button.dataset.tool === tool));
      toolPanel.setAttribute("aria-label", t(TOOLS.find(([value]) => value === tool)[1]));
      // Its fields follow the playhead and undo like the ones on the other side
      const others = fields, focused = [...toolPanel.querySelectorAll("button")].indexOf(document.activeElement), top = toolPanel.scrollTop;
      fields = [];
      const nodes = toolViews[tool]().filter(Boolean);
      toolFields = fields; fields = others;
      toolPanel.replaceChildren(heading(TOOLS.find(([value]) => value === tool)[1]), ...nodes);
      toolPanel.scrollTop = top;
      if (focused >= 0) toolPanel.querySelectorAll("button")[focused]?.focus({ preventScroll: true });
      window.MunetiosExpressive.enhance(toolPanel);
    }
    // Quiet stretches of the clips: [{ clip, from, to (in the file), length (on the timeline) }]
    function silences({ level, gap, pad }) {
      const found = [];
      for (const clip of project.clips) {
        const wave = clip.kind === "video" && !clip.muted && waves.get(clip.src);
        if (!wave?.values.length) continue;
        const first = Math.floor(clip.in * wave.rate), last = Math.min(wave.values.length, Math.ceil(clip.out * wave.rate));
        for (let i = first, from = -1; i <= last; i++) {
          if (i < last && wave.values[i] < level / 100) { if (from < 0) from = i; continue; }
          if (from >= 0) { const a = from === first ? clip.in : from / wave.rate + pad, b = i >= last ? clip.out : i / wave.rate - pad; if (b - a >= gap) found.push({ clip, from: a, to: b, length: (b - a) / (clip.speed || 1) }); from = -1; }
        }
      }
      return found;
    }
    function cutQuiet(quiet) {
      const next = project.clips.flatMap((clip) => {
        let at = clip.in, first = true;
        const parts = [], add = (from, to) => { if (to - from < 0.08) return; const part = first ? clip : { ...structuredClone(clip), id: uid(), transition: { type: "none", duration: 0.6 } }; parts.push({ part, from, to }); first = false; };
        const own = quiet.filter((item) => item.clip === clip);
        if (!own.length) return [clip];
        for (const item of own) { add(at, item.from); at = item.to; }
        add(at, clip.out);
        return parts.map(({ part, from, to }) => Object.assign(part, { in: from, out: to }));
      });
      return next.length ? next : project.clips;
    }
    async function toggleRecording() {
      if (recording) { recording.recorder.stop(); return; }
      let stream;
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { S.toast(t("stErrEdMic"), "error"); return; }
      if (!alive) { stream.getTracks().forEach((track) => track.stop()); return; }
      const recorder = new MediaRecorder(stream), chunks = [], from = stage.time >= total() - 0.1 ? 0 : stage.time;
      recording = { recorder, stream };
      recorder.ondataavailable = (event) => chunks.push(event.data);
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        recording = null; stage.pause();
        if (!alive) return;
        try { const type = recorder.mimeType || "audio/webm", item = await keep(new File([new Blob(chunks, { type })], t("stEdVoice") + (/mp4/.test(type) ? ".m4a" : ".webm"), { type: type.split(";")[0] }), "audio", t("stEdVoice")); addSound(item.id, { start: from }); } catch { S.toast(t("stErrEdMic"), "error"); }
        paintTool();
      };
      // The video plays without sound meanwhile, so it isn't recorded too
      muted = false; muteButton.click();
      stage.seek(from); recorder.start(); stage.play();
      paintTool();
    }

    // ---------------------------------------------------------------- bars and saving
    const undo = S.iconButton("undo-2", "stUndo", () => step("undo")), redo = S.iconButton("redo-2", "stRedo", () => step("redo"));
    const barButton = (name, key, run) => h("button", { type: "button", class: "mx-btn mx-btn-text st-ed-act", title: t(key), onClick: run }, [icon(name), h("span", { i18n: key })]);
    const splitButton = barButton("scissors", "stEdSplit", split), duplicateButton = barButton("copy", "stDuplicate", duplicate), deleteButton = barButton("trash-2", "stDelete", remove);
    const reset = action("stEdStartOver", "rotate-ccw", async () => { if (!(await S.confirm({ title: t("stEdStartOver"), body: t("stEdStartOverBody"), confirmLabel: t("stEdStartOver"), danger: true, icon: "rotate-ccw" })) || !alive) return; stage.pause(); project = fresh(); selection = null; log.commit(); saveDraft(); paintAll(); });
    const saveButton = h("button", { type: "button", class: "mx-btn mx-btn-filled", "data-ed-save": "", onClick: () => void save() }, [icon("save"), h("span", { i18n: "stEdSave" })]);
    const revert = video.originalSrc || video.editOriginal ? action("stRevertOriginal", "undo-2", async () => {
      if (!(await S.confirm({ title: t("stRevertOriginalTitle"), body: t("stRevertOriginalBody"), confirmLabel: t("stRevertOriginal"), danger: true, icon: "undo-2" }))) return;
      try { const result = await api("videos", { method: "POST", body: { id: video.id, action: "revert-edits", baseRevision: video.revision || 0 } }); S.toast(t("stEditsSaving"), "success"); onApplied?.(result.video); } catch (error) { S.toast(errorText(error, "stErrSaveEdits"), "error"); }
    }) : null;
    const jobBox = h("div", { class: "st-ed-job", hidden: true, role: "status" });
    let replacing = null, jobKey = "";
    function paintBar() {
      const job = jobs.get(videoId), busy = Boolean(job) || Boolean(replacing), found = find();
      undo.disabled = !log.canUndo; redo.disabled = !log.canRedo;
      duplicateButton.disabled = deleteButton.disabled = !found;
      reset.disabled = !changed();
      saveButton.disabled = !ready || !changed() || busy || !supported();
      const key = job ? "make" : replacing ? "send" : "";
      jobBox.hidden = !key;
      if (key !== jobKey) {
        jobKey = key;
        if (key) jobBox.replaceChildren(h("span", { class: "st-ed-job-text" }), h("div", { class: "st-progressbar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-label": t("stEdSave") }), h("p", { class: "st-muted", i18n: "stReplaceKeepOpen" }), key === "make" ? h("div", { class: "st-row" }, [action("stCancel", "x", () => stopJob(videoId))]) : "");
      }
      if (key) { const value = key === "make" ? job.progress : replacing.progress; jobBox.firstChild.textContent = t(key === "make" ? "stEdMaking" : "stReplacing", { percent: fmt.percent(Math.floor(value * 100) / 100) }); jobBox.children[1].style.setProperty("--value", Math.round(value * 100) + "%"); jobBox.children[1].setAttribute("aria-valuenow", String(Math.round(value * 100))); }
    }
    async function save() {
      stage.pause();
      if (!changed() || jobs.has(videoId)) return;
      if (total() < 1) { S.toast(t("stErrEditTooShort"), "error"); return; }
      if (!(await S.confirm({ title: t("stEdSaveTitle"), body: t("stEdSaveBody"), confirmLabel: t("stEdSave"), icon: "save" })) || !alive) return;
      saveDraft(true);
      saveButton.disabled = true;
      try { await makeVideo(video, structuredClone(project), media); } catch { S.toast(t("stErrEdMake"), "error"); }
      if (alive) paintBar();
    }
    replacing = S.videoFile.session(videoId);
    const offs = [
      S.on("video-edit-done", (id) => { if (id === videoId) outdated = true; }),
      S.on("video-edit-job", (job) => { if (job.videoId !== videoId || !alive) return; if (job.state === "failed") { S.toast(job.error, "error"); queueMicrotask(() => { if (alive) paintBar(); }); } paintBar(); }),
      S.on("video-replacement", (session) => { if (String(session.videoId) !== videoId || !alive) return; replacing = ["preparing", "working"].includes(session.state) ? session : null; paintBar(); }),
    ];
    function onKey(event) {
      if (!alive || event.defaultPrevented || S.idle(root) || document.querySelector("dialog[open], .mx-dialog-overlay:not([hidden])") || event.target.closest?.('input:not([type="range"]), textarea, [role="listbox"], [role="combobox"], [role="menu"], [contenteditable]')) return;
      const command = event.ctrlKey || event.metaKey, key = event.key.toLowerCase();
      let run = null;
      if (command) run = { z: () => step(event.shiftKey ? "redo" : "undo"), y: () => step("redo"), d: duplicate, c: () => { if (find() && !String(getSelection())) copied = structuredClone(find()); }, v: paste }[key];
      else if (event.altKey) return;
      else if (key === " ") { if (event.target.closest?.("button, a, summary, input")) return; run = () => stage.toggle(); }
      else if (event.target.matches?.('input[type="range"]') && /^arrow|^home|^end/.test(key)) return;
      else run = { k: () => stage.toggle(), s: split, delete: remove, backspace: remove, j: () => stage.seek(stage.time - 5), l: () => stage.seek(stage.time + 5), arrowleft: () => frameStep(-1), arrowright: () => frameStep(1), escape: () => select(null) }[key];
      if (!run || (command && key === "c" && !find())) return;
      event.preventDefault();
      run();
    }
    document.addEventListener("keydown", onKey);

    const paintAll = () => { paintBar(); paintTool(); paintInspector(); line.paint(); stage.seek(Math.min(stage.time, total())); };
    const root = h("div", { class: "st-ed" }, [
      h("div", { class: "st-ed-bar" }, [h("div", { class: "st-row st-tight" }, [undo, redo, h("span", { class: "st-ed-gap", "aria-hidden": "true" }), splitButton, duplicateButton, deleteButton, h("span", { class: "st-ed-gap", "aria-hidden": "true" }), S.zoomButtons(line)]), draftStatus, h("div", { class: "st-row st-end" }, [revert, reset, saveButton])]),
      jobBox,
      h("div", { class: "st-ed-main" }, [rail, toolPanel, h("div", { class: "st-ed-center" }, [stage.element, h("div", { class: "st-ed-transport" }, [S.iconButton("step-back", "stPreviousFrame", () => frameStep(-1)), playButton, S.iconButton("step-forward", "stNextFrame", () => frameStep(1)), timeText, muteButton])]), inspector]),
      line.element,
    ]);
    paintBar(); paintInspector(); paintTool();
    needRoom(root, true);
    void loadDraft();
    return {
      nodes: [video.editError ? notice("stErrEditFailed", "bad") : null, supported() ? null : notice("stErrEdEncode", "bad"), root].filter(Boolean),
      // The draft is kept as you go, so leaving loses nothing
      dirty: () => false,
      get project() { return project; },
      // Its page is kept, hidden, when someone goes somewhere else
      busy: () => ready && !outdated && changed(),
      hide() { stage.pause(); stopPreview(); recording?.recorder.stop(); if (ready) saveDraft(true); needRoom(root, false); },
      show() { needRoom(root, true); line.paint(); },
      destroy() {
        if (!alive) return;
        if (ready) saveDraft(true);
        alive = false; abort.abort(); stopPreview(); recording?.recorder.stop();
        document.removeEventListener("keydown", onKey);
        needRoom(root, false);
        for (const off of offs) off();
        stage.destroy(); line.destroy();
        for (const item of media.values()) if (item.blob && !jobs.has(videoId)) URL.revokeObjectURL(item.url);
      },
    };
  }
  S.videoEdit = { render, renderPart, makeErrorKey, supported, clock: (value) => clock(value, 1), job: (videoId) => jobs.get(String(videoId)) || null };
})();
