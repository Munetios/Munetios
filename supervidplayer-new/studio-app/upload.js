/*!
 * New SuperVidPlayer Studio uploads (upload.js): a resumable upload engine on /api/supervidplayer/uploads, and Studio's
 * upload steps: Details, Elements, Checks and Visibility, with the video, its file info and the work on this device (upload,
 * processing, resolutions, content check) on the right.
 * An upload keeps running while the creator moves around Studio (the tray shows it), and it stays tied to the channel
 * it started on. Upload is the file being ready on this device; Processing makes the resolutions here. Thumbnails come
 * from the local file as soon as it's ready. A video can be told to publish before processing is done: it's published
 * the moment it's ready. Unfinished uploads can be resumed after a reload by choosing the same file again.
 *
 * Any number of files can be added at once: they're processed one after another, and each can be paused, resumed or canceled
 * while its details are filled in. Details can be kept as templates or used for every upload.
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt, api, errorText } = S;
  const mu = window.MunetiosUI;

  // ------------------------------------------------------------------ shared lists (also used by the editor and settings)
  const LANGS = ["ar", "bn", "co", "cs", "da", "de", "el", "en", "es", "fa", "fi", "fil", "fr", "he", "hi", "hu", "id", "it", "ja", "ko", "ms", "nl", "no", "pl", "pt", "ro", "ru", "sv", "sw", "ta", "th", "tr", "uk", "ur", "vi", "zh-Hans", "zh-Hant"];
  function languageItems(list = LANGS, { none = true } = {}) {
    let names;
    try { names = new Intl.DisplayNames([S.locale()], { type: "language" }); } catch { names = null; }
    const items = list.map((code) => ({ value: code, label: names?.of(code) || code })).sort((a, b) => a.label.localeCompare(b.label, S.locale()));
    return none ? [{ value: "", key: "stNotSet" }, ...items] : items;
  }
  const CATEGORIES = ["standard", "film", "autos", "music", "pets", "sports", "travel", "gaming", "people", "comedy", "entertainment", "news", "howto", "education", "science", "nonprofits", "podcasts"];
  const categoryItems = () => CATEGORIES.map((value) => ({ value, key: "stCat_" + value }));
  const licenseItems = () => ["standard", "cc-by", "cc0", "public-domain"].map((value) => ({ value, key: "stLicense_" + value.replace(/-/g, "_") }));
  const ratingItems = () => ["general", "teen", "mature"].map((value) => ({ value, key: "stRating_" + value }));
  const moderationItems = () => ["allow_all", "hold_potentially_inappropriate", "strict", "hold_all", "disabled"].map((value) => ({ value, key: "stMod_" + value }));
  Object.assign(S, { LANGS, languageItems, categoryItems, licenseItems, ratingItems, moderationItems });

  // ------------------------------------------------------------------ captions files (WebVTT and SRT)
  function parseTime(value) {
    const match = /^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/.exec(String(value).trim());
    if (!match) return NaN;
    return (Number(match[1] || 0) * 3600) + Number(match[2]) * 60 + Number(match[3]) + Number(match[4].padEnd(3, "0")) / 1000;
  }
  function parseCaptions(source) {
    const blocks = String(source).replace(/\r\n?/g, "\n").replace(/^﻿/, "").split(/\n{2,}/);
    const cues = [];
    for (const block of blocks) {
      const lines = block.split("\n").filter((line) => line.trim() !== "");
      const timing = lines.findIndex((line) => line.includes("-->"));
      if (timing < 0) continue;
      const [from, to] = lines[timing].split("-->").map((part) => part.trim().split(/\s+/)[0]);
      const start = parseTime(from), end = parseTime(to);
      const text = lines.slice(timing + 1).join("\n").replace(/<[^>]*>/g, "").trim();
      if (Number.isFinite(start) && Number.isFinite(end) && end > start && text) cues.push({ start, end, text });
    }
    if (!cues.length) throw new S.StudioError(422, "invalid_captions");
    return cues;
  }
  S.parseCaptions = parseCaptions;

  // ------------------------------------------------------------------ hashing
  const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
  async function sha256(data) { return hex(await crypto.subtle.digest("SHA-256", data)); }
  // A stable fingerprint without reading the whole file: name, size, date, and the first and last MiB
  async function fingerprint(file) {
    const mib = 1024 * 1024;
    const head = await file.slice(0, mib).arrayBuffer();
    const tail = await file.slice(Math.max(0, file.size - mib)).arrayBuffer();
    const meta = new TextEncoder().encode(file.name + "|" + file.size + "|" + file.lastModified);
    const all = new Uint8Array(meta.length + head.byteLength + tail.byteLength);
    all.set(meta, 0); all.set(new Uint8Array(head), meta.length); all.set(new Uint8Array(tail), meta.length + head.byteLength);
    return sha256(all);
  }

  // ------------------------------------------------------------------ upload engine
  const sessions = new Map();
  let tray = null;
  let seq = 0;
  const notify = () => S.emit("uploads", [...sessions.values()]);
  function ensureTray() {
    tray ||= mu.uploadTray({ title: t("stUploads"), collapseLabel: t("stCollapse"), expandLabel: t("stExpand"), closeLabel: t("stClose"), cancelLabel: t("stCancel"), pauseLabel: t("stPause"), resumeLabel: t("stResume"), retryLabel: t("stTryAgain") });
    return tray;
  }
  function paintTray(session) {
    if (!session.item) {
      session.item = ensureTray().add({ name: session.file?.name || session.fileName, icon: "film", meta: session.channelName });
      session.item.onCancel = () => cancel(session);
    }
    const item = session.item;
    if (session.state === "uploading" && session.mode === "browser") {
      item.progress(session.progress, t("svpProcessingOnDevice") + " · " + new Intl.NumberFormat(document.documentElement.lang || undefined, { style: "percent" }).format(session.progress || 0));
    } else if (session.state === "uploading" || session.state === "preparing") item.progress(session.progress, [t("stUploadedOf", { done: fmt.bytes(session.sent), total: fmt.bytes(session.size) }), pace(session)].filter(Boolean).join(" · "));
    else if (session.state === "processing") item.progress(1, t("stProcessingShort"));
    else if (session.state === "ready") item.done(t("stUploadDone"));
    else if (session.state === "queued") item.progress(session.progress, t("svpStQueued"));
    else if (session.state === "paused") item.progress(session.progress, t("svpStPaused"));
    else if (session.state === "failed") item.fail(session.error, () => retry(session));
    else if (session.state === "cancelled") item.fail(t("stUploadCancelled"));
  }
  function update(session, changes) {
    Object.assign(session, changes);
    if (session.state === "uploading") measure(session);
    if (session.source >= 1 && !session.frames && session.file) void localFrames(session);
    paintTray(session);
    notify();
  }
  // How fast it goes, over about the last half minute
  function measure(session) {
    const now = Date.now(), samples = session.samples ||= [];
    if (samples.length && now - samples.at(-1).at < 500) return;
    samples.push({ at: now, progress: session.progress, sent: session.sent });
    while (samples.length > 2 && now - samples[0].at > 30000) samples.shift();
    const first = samples[0], took = (now - first.at) / 1000, moved = session.progress - first.progress;
    if (took < 3 || moved <= 0) return;
    session.secondsLeft = Math.round((1 - session.progress) / (moved / took));
    session.speed = session.mode === "browser" ? 0 : (session.sent - first.sent) / took;
  }
  const pace = (session) => [session.speed ? t("svpStSpeed", { size: fmt.bytes(session.speed) }) : "", session.secondsLeft ? t("svpStTimeLeft", { time: fmt.duration(session.secondsLeft) }) : ""].filter(Boolean).join(" · ");
  // One file is sent at a time, the others wait in line. Making the resolutions on this device needs all of it too
  function send(session) {
    Object.assign(session, { controller: new AbortController(), samples: [], secondsLeft: 0, speed: 0 });
    void (session.mode === "browser" ? runBrowser(session) : run(session)).finally(sendNext);
  }
  function lineUp(session) {
    if ([...sessions.values()].some((other) => other !== session && other.state === "uploading")) {
      update(session, { state: "queued", error: "" });
      // It's already kept on this device while it waits, so its thumbnails are there right away
      if (session.mode === "browser") void window.SVPBrowserProcess.saveSource(session.uploadId, session.file, (value) => { if (session.state !== "cancelled") update(session, { source: Math.max(session.source, value) }); });
    }
    else send(session);
  }
  function sendNext() {
    const list = [...sessions.values()];
    if (list.some((item) => item.state === "uploading")) return;
    const next = list.find((item) => item.state === "queued");
    if (next) send(next);
  }
  function pause(session) {
    if (!["uploading", "queued"].includes(session.state)) return;
    const sending = session.state === "uploading";
    if (sending) session.controller.abort();
    update(session, { state: "paused" });
    if (!sending) sendNext();
  }
  const unpause = (session) => { if (session.state === "paused") lineUp(session); };
  // Thumbnails from the file on this device, the moment it's ready: the same moments the saved ones are made at
  async function localFrames(session) {
    session.frames = [];
    try {
      const file = await S.media.open(session.file), length = file.duration;
      session.info ||= { duration: length, width: file.width, height: file.height };
      file.close();
      await S.media.frames(session.file, [length / 4, length / 2, length * 3 / 4], { width: 640, onFrame: async (canvas, index) => {
        if (!canvas) return;
        const copy = document.createElement("canvas");
        copy.width = canvas.width; copy.height = canvas.height;
        copy.getContext("2d").drawImage(canvas, 0, 0);
        session.frames[index] = URL.createObjectURL(await S.media.toBlob(copy, 0.85));
        notify();
      } });
    } catch { /* The saved thumbnails appear after processing */ }
    session.framesDone = true;
    notify();
  }
  // Publishing asked for before the file was ready (kept through a reload; the upload continues by itself then)
  const publishKey = (videoId) => "svp-studio-publish:" + videoId;
  function queuePublish(session, values) {
    session.publishValues = values;
    try { if (values) localStorage.setItem(publishKey(session.videoId), JSON.stringify(values)); else localStorage.removeItem(publishKey(session.videoId)); } catch { /* only until a reload then */ }
  }
  // What was picked while the video was processing: the thumbnail, then publishing
  async function applyWaiting(session) {
    const thumbnailChoice = session.thumbnailChoice;
    session.thumbnailChoice = "";
    try {
      if (thumbnailChoice && (session.video?.autoThumbnails || []).length) { session.video = (await api("videos", { method: "PATCH", body: { id: session.videoId, thumbnailChoice } })).video; S.emit("video-changed", session.video); }
    } catch (error) { S.toast(errorText(error, "stErrThumb"), "error"); }
    let values = session.publishValues;
    if (!values) try { values = JSON.parse(localStorage.getItem(publishKey(session.videoId))); } catch { /* nothing kept */ }
    if (!values) return;
    queuePublish(session, null);
    try {
      session.video = (await api("videos", { method: "PATCH", body: { id: session.videoId, ...values } })).video;
      S.emit("video-changed", session.video);
      S.toast(t(values.visibility === "scheduled" ? "stScheduledToast" : "stPublishedToast"), "success");
    } catch (error) { S.toast(errorText(error, values.visibility === "scheduled" ? "stErrSchedule" : "stErrPublish"), "error"); }
    notify();
  }
  async function begin(file, channelId, { allowDuplicate = false, clip = null, publish = null } = {}) {
    const channel = (S.state.channels || []).find((item) => item.id === channelId) || S.channel();
    const session = {
      key: "u" + (++seq), file, fileName: file.name, size: file.size, channelId, channelName: channel?.name || "", state: "preparing", progress: 0, sent: 0,
      source: 0, steps: {}, uploadId: null, videoId: null, chunkSize: 8 * 1024 * 1024, received: 0, chunks: new Set(), video: null, error: "", controller: new AbortController(),
    };
    sessions.set(session.key, session);
    update(session, {});
    try {
      const fp = await fingerprint(file);
      const created = await api("uploads", { method: "POST", body: { action: "create", channelId, fileName: file.name, size: file.size, contentType: file.type || "video/mp4", fingerprint: fp, allowDuplicate, ...(clip ? { clip } : {}), ...(window.SVPBrowserProcess?.supported() ? { processing: "browser" } : {}) } });
      if (created.duplicate) {
        sessions.delete(session.key);
        session.item?.fail(t("stUploadDuplicateShort"));
        notify();
        return { duplicate: created };
      }
      session.uploadId = created.uploadId || created.id;
      session.videoId = created.videoId;
      session.chunkSize = created.chunkSize || session.chunkSize;
      session.received = created.received || 0;
      session.chunks = new Set(created.chunks || []);
      session.resumed = Boolean(created.resumed);
      if (publish) queuePublish(session, publish);
      session.mode = created.mode || null;
      lineUp(session);
      return { session };
    } catch (error) {
      update(session, { state: "failed", error: errorText(error, "stErrUploadStart") });
      return { session };
    }
  }
  async function run(session) {
    const size = session.chunkSize, total = Math.ceil(session.size / size);
    const done = new Set(session.chunks);
    for (let index = 0; index < Math.ceil(session.received / size); index++) done.add(index);
    const queue = [];
    for (let index = 0; index < total; index++) if (!done.has(index)) queue.push(index);
    const countSent = () => Math.min(session.size, [...done].reduce((sum, index) => sum + Math.min(size, session.size - index * size), 0));
    update(session, { state: "uploading", error: "", sent: countSent(), progress: session.size ? countSent() / session.size : 1, source: session.size ? countSent() / session.size : 1 });
    const signal = session.controller.signal;
    let failed = null;
    async function worker() {
      while (queue.length && !failed && !signal.aborted) {
        const index = queue.shift();
        const blob = session.file.slice(index * size, Math.min(session.size, (index + 1) * size));
        const bytes = await blob.arrayBuffer();
        const digest = await sha256(bytes);
        for (let attempt = 0; ; attempt++) {
          try {
            const response = await fetch("/api/supervidplayer/uploads?" + new URLSearchParams({ uploadId: session.uploadId, offset: String(index * size) }), {
              method: "PUT", credentials: "same-origin", body: bytes, signal, headers: { "Content-Type": "application/octet-stream", "x-chunk-sha256": digest },
            });
            if (!response.ok) {
              let code = "http_" + response.status;
              try { code = (await response.json()).error || code; } catch { /* not JSON */ }
              throw new S.StudioError(response.status, code);
            }
            done.add(index);
            session.chunks = done; // so a pause goes on from here
            const sent = countSent();
            update(session, { sent, progress: sent / session.size, source: sent / session.size });
            break;
          } catch (error) {
            if (signal.aborted) return;
            // Network hiccups and integrity mismatches retry on their own with a growing pause; anything else stops
            const transient = error.code === "network" || error instanceof TypeError || error.code === "chunk_integrity" || error.status >= 500 || error.status === 429;
            if (!transient || attempt >= 4) { failed = error; return; }
            await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
          }
        }
      }
    }
    await Promise.all([worker(), worker(), worker()]);
    if (signal.aborted) return;
    if (failed) { update(session, { state: "failed", error: errorText(failed, "stErrUploadChunk") }); return; }
    try {
      const result = await api("uploads", { method: "POST", body: { action: "complete", uploadId: session.uploadId } });
      update(session, { state: "processing", video: result.video, progress: 1, source: 1 });
      S.emit("video-changed", result.video);
      void watch(session);
    } catch (error) {
      update(session, { state: "failed", error: errorText(error, "stErrUploadFinish") });
    }
  }
  // Browser processing (svp-browser-process.js): this device makes every quality, the original-quality file,
  // thumbnails and the storyboard, and sends each file as it's made. The video plays once its first quality is up.
  async function runBrowser(session) {
    update(session, { state: "uploading", error: "", progress: 0, steps: {}, detail: null });
    const { signal } = session.controller;
    // Progress comes with every few frames of the video; it's painted at most ten times a second
    let painting = 0;
    const paintSoon = () => { painting ||= setTimeout(() => { painting = 0; if (session.state === "uploading" && !signal.aborted) update(session, {}); }, 100); };
    try {
      const result = await window.SVPBrowserProcess.run({
        file: session.file, uploadId: session.uploadId, videoId: session.videoId, signal,
        onSourceProgress: (value) => update(session, { source: Math.max(session.source, value) }),
        onInfo: (info) => update(session, { info }),
        onProgress: (overall, data) => { session.steps[data.step] = data.progress; if (data.step === "resolutions" && data.detail) session.detail = data.detail; session.progress = Math.max(session.progress, Math.min(1, overall)); paintSoon(); },
        onRung: (quality, video) => { if (video) { session.video = video; S.emit("video-changed", video); } },
      });
      session.video = result.video;
      update(session, { state: "ready", progress: 1, source: 1, sent: session.size });
      S.emit("video-changed", result.video);
      await applyWaiting(session);
      void watch(session);
    } catch (error) {
      if (error.code === "cancelled" || signal.aborted) return;
      const unsupported = error.code === "browser_unsupported" || error.code === "encode_unsupported";
      update(session, { state: "failed", error: unsupported ? t("errBrowserProcess") : errorText(error, "stErrProcessing") });
    }
  }
  // Follows processing until the video is ready (or failed)
  async function watch(session) {
    const pendingChecks = () => false; // not part of the public source (see supervidplayer-server/README.md)
    const watching = () => session.state === "processing" || session.state === "ready" && pendingChecks();
    while (watching()) {
      await new Promise((resolve) => setTimeout(resolve, 4000));
      if (!watching()) return;
      try {
        const { video } = await api("videos", { query: { id: session.videoId } });
        session.video = video;
        const finished = session.state === "processing" && video.status === "ready";
        if (video.status === "ready" || video.status === "failed") update(session, { state: video.status === "ready" ? "ready" : "failed", error: video.status === "failed" ? t("stErrProcessing") : "" });
        else notify();
        S.emit("video-changed", video);
        if (finished) await applyWaiting(session);
      } catch (error) {
        if (error.status === 404) { update(session, { state: "cancelled" }); return; }
      }
    }
  }
  function retry(session) {
    if (session.state !== "failed") return;
    if (!session.uploadId) { sessions.delete(session.key); void begin(session.file, session.channelId); return; }
    if (session.video && session.video.status === "failed" && session.mode !== "browser") {
      api("videos", { method: "POST", body: { id: session.videoId, action: "retry-processing" } })
        .then((result) => { update(session, { state: "processing", video: result.video, error: "" }); void watch(session); })
        .catch((error) => update(session, { state: "failed", error: errorText(error, "stErrRetryProcessing") }));
      return;
    }
    lineUp(session);
  }
  async function cancel(session) {
    if (!["uploading", "preparing", "queued", "paused", "failed"].includes(session.state) || !session.uploadId) return;
    session.controller.abort();
    try {
      await api("uploads", { method: "POST", body: { action: "cancel", uploadId: session.uploadId } });
      if (session.mode === "browser") void window.SVPBrowserProcess.clearSource(session.uploadId);
      queuePublish(session, null);
      update(session, { state: "cancelled" });
      sendNext();
      S.emit("video-changed", { id: session.videoId, removed: true });
    } catch (error) {
      update(session, { state: "failed", error: errorText(error, "stErrUploadCancel") });
    }
  }
  const forVideo = (videoId) => [...sessions.values()].find((session) => String(session.videoId) === String(videoId));
  async function recoverBrowserUploads() {
    if (!S.state.account || !window.SVPBrowserProcess?.supported()) return;
    try {
      const { uploads = [] } = await api("uploads", { query: { mine: 1 } });
      for (const record of uploads) {
        if (record.mode !== "browser" || forVideo(record.videoId)) continue;
        const file = await window.SVPBrowserProcess.restoreSource(record.id, { name: record.fileName, size: record.size });
        if (!file) continue;
        const channel = (S.state.channels || []).find(item => item.id === record.channelId);
        const session = { ...record, key: "u" + (++seq), uploadId: record.id, file, channelName: channel?.name || "", state: "preparing", progress: 0, source: 0, steps: {}, sent: 0, error: "", controller: new AbortController() };
        sessions.set(session.key, session);
        lineUp(session);
      }
    } catch { /* A creator can still resume by choosing the file. */ }
  }
  S.on("ready", () => { void recoverBrowserUploads(); });

  // ------------------------------------------------------------------ details kept for later uploads, on this device
  const KEPT = ["description", "tags", "category", "language", "license", "madeForKids", "ageRestricted", "rating", "paidPromotion", "syntheticContent", "autoCaptions", "defaultCaptions", "autoChapters", "endScreensEnabled"];
  const templatesKey = (channelId) => "svp-studio-templates:" + channelId;
  function templates(channelId) { try { const list = JSON.parse(localStorage.getItem(templatesKey(channelId))); return Array.isArray(list) ? list : []; } catch { return []; } }
  const saveTemplates = (channelId, list) => localStorage.setItem(templatesKey(channelId), JSON.stringify(list));

  // ------------------------------------------------------------------ wizard
  const STATE = { preparing: "stUploadPreparing", queued: "svpStQueued", paused: "svpStPaused", uploading: "stUploadUploading", processing: "stUploadProcessing", ready: "stUploadReady", failed: "stUploadFailed", cancelled: "stUploadCancelled" };
  const waitingStates = ["preparing", "queued", "paused", "uploading"];
  const STEPS = [
    { key: "stStepDetails", icon: "type" },
    { key: "stStepElements", icon: "layout-grid" },
    { key: "stStepChecks", icon: "shield-check" },
    { key: "stStepVisibility", icon: "globe" },
  ];
  function defaultsFrom(settings) {
    const s = settings?.settings || {};
    const pick = (page, fields) => Object.fromEntries(fields.map((field) => [field, s[page]?.[field]]).filter(([, value]) => value !== undefined));
    const values = {
      ...pick("upload", ["description", "tags", "category", "license"]),
      ...pick("audience", ["madeForKids", "ageRestricted", "paidPromotion", "syntheticContent"]),
      ...pick("comments", ["commentsEnabled", "commentModeration", "showCounts"]),
      ...pick("captions", ["autoCaptions", "defaultCaptions"]),
      ...pick("playback", ["allowEmbedding", "allowDownload", "allowClips"]),
      ...pick("publishing", ["notifyFollowers", "autoChapters", "endScreensEnabled"]),
    };
    if (s.upload?.language) values.language = s.upload.language;
    if (s.captions?.captionLanguage && !values.language) values.language = s.captions.captionLanguage;
    if (s.upload?.title) values.title = s.upload.title;
    return { values, visibility: s.upload?.visibility || "private" };
  }
  // A progress row: a name, a number, a bar and a line under it. set() changes only what's different, so nothing blinks
  function meter(key, iconName) {
    const value = h("span", { class: "st-meter-value" }), bar = h("div", { class: "st-progressbar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-label": t(key) }), note = h("p", { class: "st-meter-note" });
    const node = h("div", { class: "st-meter" }, [h("div", { class: "st-meter-head" }, [icon(iconName), h("span", { i18n: key }), value]), bar, note]);
    const write = (target, text) => { if (target.textContent !== text) target.textContent = text; };
    node.set = ({ progress = 0, text, detail = "", tone = "" }) => {
      const percent = Math.floor(Math.max(0, Math.min(1, progress)) * 100);
      bar.style.setProperty("--value", percent + "%");
      bar.setAttribute("aria-valuenow", String(percent));
      write(value, text ?? fmt.percent(percent / 100));
      write(note, detail);
      note.hidden = !detail;
      node.dataset.tone = tone;
    };
    return node;
  }
  // Where the copyright and Community Guidelines checks are: not part of the public source (see supervidplayer-server/README.md)
  function checkState() {
    return ["stCheckWaiting", ""];
  }
  // The resolutions of an upload: [{ label, state: "done" | "making" | "waiting" }]
  function resolutionsOf(session) {
    const detail = session.detail || {}, video = session.video || {};
    const done = new Set([...(detail.done || []), ...(video.qualities || []).map((item) => item.label || item.height + "p")]);
    const height = session.info?.height || Number(video.height) || 0;
    const all = detail.all || (height ? [144, 240, 360, 480, 720, 1080, 1440, 2160].filter((value) => value <= height).map((value) => value + "p") : [...done]);
    return all.map((label) => ({ label, state: done.has(label) || session.state === "ready" ? "done" : (detail.making || []).includes(label) ? "making" : "waiting" }));
  }

  function open(sessionKey, { kind = "", files = [] } = {}) {
    let channelId = S.state.channelId;
    if (!S.can("upload")) { S.toast(t("stErrForbidden"), "error"); return; }
    // Moderators: private, unlisted or a draft
    const limited = !S.can("publish");
    // step -1 chooses the file; then Details, Elements, Checks, Visibility
    const w = { step: -1, element: "", session: sessionKey ? sessions.get(sessionKey) : null, draft: {}, dirty: new Set(), saving: null, visibility: "private", publishAt: "", scheduledVisibility: "public", premiere: false, defaults: null, open: true };
    const channelName = w.session?.channelName || S.channel()?.name || "";
    // Expressive UI's Steps, each with a button in it so it can be opened
    const steps = h("ol", { class: "mx-steps" }), stepper = h("nav", { class: "st-steps", "aria-label": t("stUploadSteps") }, [steps]);
    const main = h("div", { class: "st-up-main" });
    const side = h("aside", { class: "st-up-side", "aria-label": t("stUploadProgress") });
    const body = h("div", { class: "st-wizard" }, [main, side]);
    const strip = h("div", { class: "st-files", role: "group", "aria-label": t("stUploads"), hidden: true });
    const status = h("span", { class: "st-save-status", role: "status" });
    const back = h("button", { type: "button", class: "mx-btn mx-btn-glass" }, [icon("arrow-left"), h("span", { i18n: "stBack" })]);
    const next = h("button", { type: "button", class: "mx-btn mx-btn-filled" });
    const d = S.dialog({ title: kind === "short" ? "svpCreateShort" : "stUploadVideo", sub: t("stUploadingTo", { channel: channelName }), icon: "upload", narrow: false, className: "st-upload-dialog", body: [strip, body], foot: [status, h("div", { class: "st-row" }, [back, next])], onClose: () => {
      if (!w.open) return;
      w.open = false;
      off(); offVideo(); offChannel(); clearTimeout(w.timer);
      leaveView(); panel?.destroy();
      if (w.session && w.dirty.size) void save();
    } });
    d.box.insertBefore(stepper, d.body);
    // Closing with captions that aren't saved asks first
    const reallyClose = d.close;
    d.close = async () => { if (await leaveOk()) reallyClose(); };
    d.box.querySelector(".st-dialog-head [data-mu-close]").addEventListener("click", (event) => { if (tool?.dirty?.()) { event.preventDefault(); event.stopImmediatePropagation(); void d.close(); } }, true);
    d.modal.addEventListener("keydown", (event) => { if (event.key === "Escape" && tool?.dirty?.()) { event.preventDefault(); event.stopPropagation(); void d.close(); } }, true);

    // Every upload to this channel, to go from one's details to another's
    function paintFiles() {
      const list = [...sessions.values()].filter((item) => item.channelId === w.session?.channelId && item.videoId && item.state !== "cancelled");
      strip.hidden = list.length < 2;
      if (strip.hidden) return;
      const sign = list.map((item) => [item.key, item.state, item.video?.title, Math.round(item.progress * 100), item === w.session].join()).join("|");
      if (strip.sign === sign) return;
      const focused = strip.contains(document.activeElement) && document.activeElement.value;
      strip.sign = sign;
      strip.replaceChildren(...list.map((item) => h("button", { type: "button", class: "st-file" + (item === w.session ? " is-on" : ""), value: item.key, "aria-pressed": String(item === w.session), onClick: () => void turnTo(item) }, [
        icon({ ready: "circle-check", failed: "circle-alert", paused: "circle-pause", queued: "clock" }[item.state] || "upload"),
        h("span", { class: "st-list-text" }, [h("bdi", { class: "st-list-title", dir: "auto", text: item === w.session ? video().title || item.fileName : item.video?.title || item.fileName }), h("span", { class: "st-list-sub", text: item.state === "uploading" ? fmt.percent(Math.round(item.progress * 100) / 100) : t(STATE[item.state] || "stUploadReady") })]),
      ])));
      if (focused) [...strip.children].find((button) => button.value === focused)?.focus();
    }
    async function turnTo(item) {
      if (item === w.session || !(await leaveOk()) || !(await save())) return;
      leaveView();
      panel?.destroy(); panel = null;
      Object.assign(w, { session: item, draft: {}, step: 0, element: "", premiere: false, publishAt: "", scheduledVisibility: "public", visibility: startVisibility() });
      w.dirty.clear();
      status.textContent = "";
      takeWaiting();
      paint();
      strip.querySelector(".is-on")?.focus();
    }
    const off = S.on("uploads", () => { if (w.session) { panel?.paint(); checks?.paint(); thumbs?.paint(); paintNext(); paintFiles(); } });
    const offVideo = S.on("video-changed", (value) => { if (w.session && String(value?.id) === String(w.session.videoId) && !value.removed) { w.session.video = value; panel?.paint(); checks?.paint(); thumbs?.paint(); } });
    const offChannel = S.on("channel", (id) => {
      if (w.session || w.starting) return;
      channelId = id;
      w.defaults = null;
      const text = t("stUploadingTo", { channel: S.channel()?.name || "" });
      const subtitle = d.box.querySelector(".st-dialog-head p");
      if (subtitle) subtitle.textContent = text;
      body.querySelectorAll("[data-upload-channel-name]").forEach((node) => { node.textContent = text; });
    });

    async function loadDefaults() {
      if (w.defaults) return w.defaults;
      try { w.defaults = defaultsFrom(await api("studio/settings", { query: { channelId: w.session?.channelId || channelId } })); }
      catch { w.defaults = { values: {}, visibility: "private" }; }
      w.visibility = startVisibility();
      return w.defaults;
    }
    const startVisibility = () => { const value = w.defaults?.visibility || "private"; return limited && !["draft", "private", "unlisted"].includes(value) ? "private" : value; };
    // What was chosen before, for a video that's published once it's ready
    function takeWaiting() {
      const waiting = w.session.publishValues;
      if (waiting) Object.assign(w, { visibility: waiting.visibility, premiere: Boolean(waiting.premiere), publishAt: waiting.publishAt ? S.localDateTime(waiting.publishAt) : "", scheduledVisibility: waiting.scheduledVisibility || "public" });
    }
    // What the video looks like now: the server's copy, then what was found in the file, then unsaved changes
    const video = () => { const s = w.session, info = s?.info || {}; return { ...(info.duration ? { durationSeconds: info.duration, width: info.width, height: info.height, kind: info.height > info.width ? "short" : "video" } : {}), ...Object.fromEntries(Object.entries(s?.video || {}).filter(([, value]) => value !== null && value !== undefined)), id: s?.videoId, ...w.draft }; };
    // Changes save on their own a moment after the last one
    function change(values) {
      Object.assign(w.draft, values);
      for (const key of Object.keys(values)) w.dirty.add(key);
      status.textContent = t("stUnsaved");
      status.classList.remove("is-error");
      clearTimeout(w.timer);
      w.timer = setTimeout(() => { if (String(video().title || "").trim()) void save(); }, 1200);
    }
    async function save() {
      clearTimeout(w.timer);
      while (w.saving) await w.saving;
      if (!w.session?.videoId || !w.dirty.size) return true;
      const fields = [...w.dirty], values = Object.fromEntries(fields.map((key) => [key, w.draft[key]]));
      // An automatic thumbnail picked before processing is done is kept, and set once the saved ones exist
      if (/^auto-/.test(values.thumbnailChoice || "") && !(w.session.video?.autoThumbnails || []).length) { w.session.thumbnailChoice = values.thumbnailChoice; delete values.thumbnailChoice; w.dirty.delete("thumbnailChoice"); }
      if (!Object.keys(values).length) { status.textContent = t("stSaved"); return true; }
      status.textContent = t("stSaving");
      const work = (async () => {
        try {
          const result = await api("videos", { method: "PATCH", body: { id: w.session.videoId, ...values } });
          w.session.video = result.video;
          for (const key of Object.keys(values)) if (w.draft[key] === values[key]) w.dirty.delete(key);
          status.textContent = t(w.dirty.size ? "stUnsaved" : "stSaved");
          status.classList.remove("is-error");
          S.emit("video-changed", result.video);
          return true;
        } catch (error) {
          status.textContent = errorText(error, "stErrSaveDraft");
          status.classList.add("is-error");
          return false;
        } finally { w.saving = null; }
      })();
      w.saving = work;
      return work;
    }

    // ---- steps along the top
    const ready = () => w.session && !waitingStates.includes(w.session.state) && !(w.session.state === "failed" && !w.session.video);
    function paintStepper() {
      stepper.hidden = w.step < 0;
      const focused = steps.contains(document.activeElement);
      steps.replaceChildren(...STEPS.map((step, index) => h("li", { class: "mx-step" + (index < w.step ? " is-done" : index === w.step ? " is-current" : "") }, [
        h("button", { type: "button", class: "st-step-open", "aria-current": index === w.step ? "step" : null, onClick: () => void go(index) }, [
          h("span", { class: "mx-step-node", "aria-hidden": "true" }, [index < w.step ? icon("check") : h("span", {}, [fmt.number(index + 1)])]), h("span", { i18n: step.key }),
        ]),
      ])));
      const current = steps.children[w.step];
      if (current) {
        if (focused) current.firstChild.focus({ preventScroll: true });
        // On a narrow screen the row scrolls: the current step goes to the middle
        const row = steps.getBoundingClientRect(), box = current.getBoundingClientRect();
        steps.scrollBy({ left: box.left + box.width / 2 - row.left - row.width / 2, behavior: "instant" });
      }
      d.foot.hidden = w.step < 0;
      back.hidden = w.step <= 0;
      paintNext();
    }
    function paintNext() {
      const last = w.step === STEPS.length - 1, waits = last && !ready() && w.visibility !== "draft" && w.session?.state !== "failed";
      const key = !last ? "stNext" : waits ? "stPublishWhenReady" : w.visibility === "scheduled" ? "stSchedule" : w.visibility === "draft" ? "stSaveDraft" : "stPublish";
      if (next.dataset.key === key) return;
      next.dataset.key = key;
      next.replaceChildren(...(last ? [icon(w.visibility === "draft" ? "save" : waits ? "clock" : "send"), h("span", { i18n: key })] : [h("span", { i18n: key }), icon("arrow-right")]));
    }
    const leaveOk = async () => !tool?.dirty?.() || S.confirm({ title: t("stUnsavedTitle"), body: t("stUnsavedBody"), confirmLabel: t("stDiscard"), danger: true });
    async function go(index) {
      if (index === w.step && !w.element) return;
      if (w.step === 0 && index > 0 && !String(video().title || "").trim()) { S.toast(t("stErrTitleRequired"), "error"); main.querySelector("input")?.focus(); return; }
      if (!(await leaveOk())) return;
      if (w.session && w.dirty.size) await save();
      w.step = index; w.element = "";
      paint({ focus: true });
    }
    back.addEventListener("click", () => void go(w.element ? w.step : Math.max(0, w.step - 1)));
    next.addEventListener("click", () => void (w.step === STEPS.length - 1 ? finish() : go(w.step + 1)));

    // ---- right side: the video, file info, and what this device is doing
    let panel = null;
    function buildPanel() {
      const s = w.session;
      s.url ||= URL.createObjectURL(s.file);
      const preview = S.player({ ...video(), id: s.videoId }, { src: s.url, compact: true });
      const name = h("bdi", { class: "st-up-title" });
      const short = h("p", { class: "st-note", hidden: true }, [icon("info"), h("span", { i18n: "svpStShortTall" })]);
      const upload = meter("stCheckUpload", "upload"), work = meter("stCheckProcessing", "cpu");
      const sizes = h("ul", { class: "st-up-sizes", "aria-label": t("stResolutions") });
      const row = (key, iconName) => { const badge = h("span", { class: "st-status" }); const node = h("li", {}, [icon(iconName), h("span", { i18n: key }), badge]); node.set = ([label, tone]) => { if (badge.dataset.mxI18n !== label) { badge.dataset.mxI18n = label; badge.textContent = t(label); } badge.className = "st-status" + (tone ? " is-" + tone : ""); }; return node; };
      const rights = row("stCopyright", "copyright"), rules = row("stGuidelines", "shield-check");
      const facts = h("dl", { class: "st-facts" }), problem = h("div", { hidden: true }), foot = h("div", { class: "st-row" });
      const link = h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick: async () => { try { await navigator.clipboard.writeText(location.origin + S.SITE + "watch?v=" + s.videoId); S.toast(t("stLinkCopied"), "success"); } catch { S.toast(t("stErrCopy"), "error"); } } }, [icon("copy"), h("span", { i18n: "stCopyLink" })]);
      const note = h("p", { class: "st-note" }, [icon("info"), h("span")]);
      side.replaceChildren(
        h("section", { class: "st-card st-up-card", "aria-label": t("stPreview") }, [preview.node, name, short]),
        h("section", { class: "st-card st-up-card" }, [h("h3", { i18n: "stFileInfo" }), facts, h("div", { class: "st-row" }, [link])]),
        h("section", { class: "st-card st-up-card" }, [h("h3", { i18n: "stCheckProcessing" }), upload, work, h("h4", { i18n: "stResolutions" }), sizes, h("h4", { i18n: "stCheckContent" }), h("ul", { class: "st-up-checks" }, [rights, rules]), problem, note, foot]),
      );
      let shown = "", factsShown = "", failed = null;
      function paint() {
        const v = video(), browser = s.mode === "browser";
        const title = v.title || s.fileName;
        if (name.textContent !== title) name.textContent = title;
        const uploaded = s.state === "ready" || s.state === "processing" ? 1 : s.source || 0;
        upload.set({ progress: uploaded, detail: uploaded >= 1 ? t(browser ? "stUploadFileReady" : "stUploadDone") : t("stUploadedOf", { done: fmt.bytes(uploaded * s.size), total: fmt.bytes(s.size) }) + (browser || !s.speed ? "" : " · " + t("svpStSpeed", { size: fmt.bytes(s.speed) })), tone: uploaded >= 1 ? "ok" : "" });
        const made = s.state === "ready" ? 1 : browser ? s.progress || 0 : Number(v.processing?.progress) || 0;
        const left = s.state === "uploading" ? s.secondsLeft : 0;
        short.hidden = kind !== "short" || !v.width || v.height > v.width;
        work.set({ progress: made, detail: s.state === "failed" ? t("stUploadFailed") : made >= 1 ? t("stCheckDone") : ["queued", "paused"].includes(s.state) ? t(STATE[s.state]) : left ? t("stTimeLeft", { time: fmt.duration(left) }) : browser ? t("svpProcessingOnDevice") : t("stUploadProcessing"), tone: s.state === "failed" ? "bad" : made >= 1 ? "ok" : "" });
        const list = resolutionsOf(s), key = JSON.stringify(list);
        if (key !== shown) { shown = key; sizes.replaceChildren(...list.map((item) => h("li", { class: "is-" + item.state, "aria-label": item.label + ", " + t({ done: "stUploadReady", making: "stCheckRunning", waiting: "stCheckWaiting" }[item.state]) }, [item.state === "done" ? icon("check") : item.state === "making" ? h("span", { class: "st-up-spin", "aria-hidden": "true" }) : null, h("span", { text: item.label })]))); sizes.hidden = sizes.previousElementSibling.hidden = !list.length; }
        rights.set(checkState(s.video, "copyright")); rules.set(checkState(s.video, "guidelines"));
        const info = [["stFileName", s.fileName], ["stFileSize", fmt.bytes(s.size)], ["stDuration", v.durationSeconds ? fmt.duration(v.durationSeconds) : "—"], ["stResolution", v.width ? v.width + " × " + v.height : "—"], ["svpStBitrate", v.durationSeconds ? t("svpStMbps", { n: fmt.decimal((s.size * 8) / v.durationSeconds / 1e6) }) : "—"], ["stFrameRate", s.info?.frameRate ? fmt.number(Math.round(s.info.frameRate * 100) / 100) : "—"], ["stChannel", s.channelName]], infoKey = JSON.stringify(info);
        if (infoKey !== factsShown) { factsShown = infoKey; facts.replaceChildren(...info.map(([label, text]) => h("div", {}, [h("dt", { i18n: label }), h("dd", { dir: "auto", text })]))); }
        const nowFailed = s.state === "failed" ? s.error || t("stUploadFailed") : "";
        if (nowFailed !== failed) { failed = nowFailed; problem.hidden = !failed; problem.replaceChildren(...(failed ? [h("div", { class: "st-inline-error", role: "alert" }, [icon("circle-alert"), h("span", { text: failed }), S.actionButton("stTryAgain", "refresh-cw", () => retry(s), false)])] : [])); }
        const text = s.state === "ready" ? "stUploadAllSet" : s.publishValues ? "svpStPublishesWhenDone" : browser ? "svpBrowserBackgroundHelp" : "stUploadKeepsRunning", label = note.lastChild;
        if (label.dataset.mxI18n !== text) { label.dataset.mxI18n = text; label.textContent = t(text); }
        // Pause, resume and cancel, drawn again only when they change, so they keep their focus
        const acts = [s.state === "paused" ? "resume" : ["uploading", "queued"].includes(s.state) ? "pause" : "", [...waitingStates, "failed"].includes(s.state) && s.uploadId ? "cancel" : ""].filter(Boolean);
        if (foot.dataset.acts === acts.join()) return;
        const focused = foot.contains(document.activeElement);
        foot.dataset.acts = acts.join();
        foot.replaceChildren(...acts.map((act) => (act === "cancel"
          ? h("button", { type: "button", class: "mx-btn mx-btn-text", onClick: async () => { if (await S.confirm({ title: t("stCancelUploadTitle"), body: t("stCancelUploadBody"), confirmLabel: t("stCancelUpload"), danger: true })) { await cancel(s); reallyClose(); } } }, [icon("x"), h("span", { i18n: "stCancelUpload" })])
          : h("button", { type: "button", class: "mx-btn " + (act === "resume" ? "mx-btn-filled" : "mx-btn-glass"), "data-act": "go", onClick: () => (act === "resume" ? unpause(s) : pause(s)) }, [icon(act === "resume" ? "play" : "pause"), h("span", { i18n: act === "resume" ? "stResume" : "stPause" })]))));
        if (focused) foot.querySelector("[data-act]")?.focus();
      }
      paint();
      window.MunetiosExpressive.enhance(side);
      return { paint, pause: () => preview.video?.pause(), destroy: () => preview.destroy() };
    }

    // ---- choosing the file
    function stepFile() {
      const input = h("input", { type: "file", accept: "video/*,.mkv,.mov,.avi,.mpeg,.mpg,.m4v,.webm", multiple: true, hidden: true });
      const zone = h("div", { class: "st-file-drop" }, [
        h("span", { class: "mx-shape mx-shape-sunny", "aria-hidden": "true" }, [icon("upload")]),
        h("h3", { i18n: "stDropVideo", tabindex: "-1" }),
        h("p", { class: "st-muted", i18n: "stDropVideoHelp" }),
        h("p", { class: "st-muted", i18n: kind === "short" ? "svpStShortTall" : "svpStManyFiles" }),
        h("p", { class: "st-muted", i18n: "stUploadLimits" }),
        h("button", { type: "button", class: "mx-btn mx-btn-filled mx-btn-lg", onClick: () => input.click() }, [icon("file-up"), h("span", { i18n: "stSelectFile" })]),
        input,
        h("div", { class: "mx-alert svp-upload-tip", role: "note" }, [h("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [icon("info")]), h("div", { class: "mx-alert-body" }, [h("span", { class: "mx-alert-title", i18n: "svpUploadTipTitle" }), h("p", { i18n: "svpUploadTipBody" })])]),
      ]);
      const error = h("div", { class: "st-inline-error", role: "alert", hidden: true });
      const say = (...nodes) => { error.hidden = false; error.replaceChildren(icon("circle-alert"), ...nodes); };
      zone.addEventListener("dragover", (event) => { event.preventDefault(); zone.classList.add("is-over"); });
      zone.addEventListener("dragleave", () => zone.classList.remove("is-over"));
      zone.addEventListener("drop", (event) => { event.preventDefault(); zone.classList.remove("is-over"); void pickAll([...event.dataTransfer.files]); });
      input.addEventListener("change", () => { const chosen = [...input.files]; input.value = ""; void pickAll(chosen); });
      // The first one's details open; the others wait in line with the channel's defaults
      async function pickAll(chosen) {
        if (!chosen.length || w.starting) return;
        await pick(chosen[0]);
        for (const file of chosen.slice(1)) await addAlso(file);
      }
      async function addAlso(file) {
        const problem = !/\.(mp4|webm|mov|mkv|avi|mpeg|mpg|m4v)$/i.test(file.name) ? "stErrVideoFile" : await window.SVPUploadLimits?.check(file) ? "stErrVideoTooLarge" : "";
        if (problem) return void S.toast(file.name + ": " + t(problem), "error");
        await loadDefaults();
        const { session, duplicate } = await begin(file, channelId);
        if (duplicate) return void S.toast(file.name + ": " + t("stUploadDuplicateShort"), "error");
        if (!session.videoId) return; // it says why in the tray, with Try again
        const { values } = w.defaults;
        try { session.video = (await api("videos", { method: "PATCH", body: { id: session.videoId, ...values, title: values.title || file.name.replace(/\.[^.]+$/, "").slice(0, 100) } })).video; notify(); }
        catch (failure) { S.toast(errorText(failure, "stErrSaveDraft"), "error"); }
      }
      if (files.length) { const given = files; files = []; queueMicrotask(() => void pickAll(given)); }
      async function pick(file, allowDuplicate = false) {
        error.hidden = true;
        if (!/\.(mp4|webm|mov|mkv|avi|mpeg|mpg|m4v)$/i.test(file.name)) { say(h("span", { text: t("stErrVideoFile") })); return; }
        // Up to 10 GB, any length (the server checks too)
        if (await window.SVPUploadLimits?.check(file)) { say(h("span", { text: t("stErrVideoTooLarge") })); return; }
        if (w.starting) return;
        w.starting = true;
        zone.classList.add("is-busy");
        let result;
        try { result = await Promise.all([begin(file, channelId, { allowDuplicate }), loadDefaults()]); }
        finally { w.starting = false; zone.classList.remove("is-busy"); }
        const [{ session, duplicate }] = result;
        if (duplicate) {
          const again = await S.confirm({ title: t("stDuplicateTitle"), body: t("stDuplicateBody", { title: duplicate.title || "" }) + " " + t("stDuplicateDeleteNote"), confirmLabel: t("stUploadAnyway") });
          if (again) await pick(file, true);
          return;
        }
        if (session.state === "failed" && !session.videoId) { say(h("span", { text: session.error }), S.actionButton("stTryAgain", "refresh-cw", () => { sessions.delete(session.key); void pick(file, allowDuplicate); }, false)); return; }
        w.session = session;
        // Resuming an unfinished upload keeps the details it already has
        const kept = session.resumed ? (await api("videos", { query: { id: session.videoId } }).catch(() => null))?.video : null;
        if (kept) session.video = kept;
        else { const defaults = w.defaults.values; change({ ...defaults, title: defaults.title || file.name.replace(/\.[^.]+$/, "").slice(0, 100) }); await save(); }
        if (!w.open) return;
        w.step = 0;
        paint({ focus: true });
      }
      return h("div", { class: "st-stack st-up-start" }, [zone, error, h("p", { class: "st-muted", "data-upload-channel-name": "", text: t("stUploadingTo", { channel: S.channel()?.name || channelName }) })]);
    }

    // ---- 1: Details (with the audience)
    let thumbs = null;
    const heading = (key, sub) => h("div", { class: "st-up-heading" }, [h("h3", { i18n: key, tabindex: "-1" }), sub ? h("p", { class: "st-muted", i18n: sub }) : null]);
    // Details used again: a template kept on this device, or the same ones for every upload in line
    function templateRow() {
      const list = templates(w.session.channelId), others = [...sessions.values()].filter((item) => item !== w.session && item.channelId === w.session.channelId && item.videoId && item.state !== "cancelled");
      const pickOne = list.length ? S.select("svpStTemplate", { value: "", items: [{ value: "", key: "stNotSet" }, ...list.map((item) => ({ value: item.id, label: item.name }))], onChange: (value) => {
        const found = list.find((item) => item.id === value);
        if (!found) return;
        change(structuredClone(found.values));
        paint();
        S.toast(t("svpStTemplateUsed", { name: found.name }), "success");
      } }) : null;
      const again = () => { paint(); main.querySelector("[data-act=templates]")?.focus(); };
      const keep = S.actionButton("svpStTemplateSave", "save", () => {
        const name = S.textInput("svpStTemplateName", { required: true, value: video().title || "" });
        const done = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [icon("check"), h("span", { i18n: "stSave" })]);
        const ask = S.dialog({ title: "svpStTemplateSave", icon: "save", body: [h("p", { class: "st-muted", style: "margin:0", i18n: "svpStTemplateHelp" }), name, ...(list.length ? [h("ul", { class: "st-list" }, list.map((item) => {
          const row = h("li", { class: "st-list-item" }, [icon("file-text"), h("bdi", { class: "st-list-text", text: item.name }), h("button", { type: "button", class: "mx-icon-btn", "aria-label": t("svpStTemplateDelete", { name: item.name }), onClick: () => { try { saveTemplates(w.session.channelId, templates(w.session.channelId).filter(({ id }) => id !== item.id)); row.remove(); } catch (error) { S.toast(errorText(error, "stErrSaveDraft"), "error"); } } }, [icon("trash-2")])]);
          return row;
        }))] : [])], foot: [done], onClose: again });
        done.addEventListener("click", () => {
          const words = name.input.value.trim();
          if (!words) return void name.setError(t("stErrTitleRequired"));
          const now = video(), values = Object.fromEntries(KEPT.filter((key) => now[key] !== undefined).map((key) => [key, now[key]]));
          try { saveTemplates(w.session.channelId, [...templates(w.session.channelId), { id: crypto.randomUUID(), name: words, values }]); } catch (error) { return void name.setError(errorText(error, "stErrSaveDraft")); }
          ask.close();
          S.toast(t("svpStTemplateSaved", { name: words }), "success");
        });
        ask.open();
      }, false);
      keep.dataset.act = "templates";
      const all = others.length ? S.actionButton("svpStUseForAll", "copy-check", async () => {
        if (!(await save())) return;
        const now = video(), values = Object.fromEntries(KEPT.filter((key) => now[key] !== undefined).map((key) => [key, now[key]]));
        all.disabled = true;
        let missed = 0;
        for (const item of others) {
          try { item.video = (await api("videos", { method: "PATCH", body: { id: item.videoId, ...values } })).video; }
          catch (error) { missed++; console.error("SuperVidPlayer Studio could not use the details for an upload", error); }
        }
        all.disabled = false;
        notify();
        if (missed) S.toast(t("svpErrStDetailsAll", { n: fmt.number(missed) }), "error"); else S.toast(t("svpStUsedForAll", { n: fmt.number(others.length) }), "success");
      }, false) : null;
      return h("div", { class: "st-stack st-templates" }, [pickOne, h("div", { class: "st-row" }, [keep, all])]);
    }
    function stepDetails() {
      const v = video();
      const gamePicker = S.gamePicker(v, (patch) => change(patch));
      thumbs = S.thumbnailPicker({ video, file: w.session.file, frames: () => w.session.frames || [], preparing: () => !w.session.framesDone, choice: () => w.draft.thumbnailChoice || w.session.thumbnailChoice || w.session.video?.thumbnailChoice, onChoose: (value) => change({ thumbnailChoice: value }), onVideo: (value) => { w.session.video = value; delete w.draft.thumbnailChoice; w.dirty.delete("thumbnailChoice"); w.session.thumbnailChoice = ""; } });
      const title = S.textInput("stTitle", { value: v.title || "", max: 100, required: true, onInput: (value) => { change({ title: value }); title.setError(value.trim() ? "" : t("stErrTitleRequired")); } });
      const age = S.switchRow("stAgeRestricted", { sub: "stAgeRestrictedHelp", checked: Boolean(v.ageRestricted), disabled: Boolean(v.madeForKids), onChange: (value) => change({ ageRestricted: value }) });
      return h("div", { class: "st-form" }, [
        heading("stStepDetails", "stDetailsHelp"),
        templateRow(),
        title,
        S.textInput("stDescription", { value: v.description || "", max: 5000, multiline: true, rows: 6, onInput: (value) => change({ description: value }) }),
        S.field("stThumbnail", thumbs, { labelId: S.id("th"), help: "stThumbHelp" }),
        h("section", { class: "st-up-section" }, [
          h("h4", { i18n: "stStepAudience" }),
          S.radios("stMadeForKidsQuestion", { name: S.id("kids"), value: v.madeForKids ? "yes" : "no", items: [{ value: "yes", key: "stMadeForKidsYes", sub: "stMadeForKidsYesHelp" }, { value: "no", key: "stMadeForKidsNo" }], onChange: (value) => { change({ madeForKids: value === "yes", ...(value === "yes" ? { ageRestricted: false } : {}) }); age.input.disabled = value === "yes"; if (value === "yes") age.input.checked = false; } }),
          age,
          S.select("stRating", { value: v.rating || "general", items: ratingItems(), onChange: (value) => change({ rating: value }) }),
        ]),
        h("details", { class: "mx-accordion st-up-more" }, [h("summary", {}, [icon("sliders-horizontal"), h("span", { i18n: "stMoreDetails" })]), h("div", { class: "st-form" }, [
          S.tagsInput("stTags", { value: v.tags || [], help: "stTagsHelp", onChange: (tags) => change({ tags }) }),
          h("div", { class: "st-field-row" }, [
            h("div", { class: "st-stack", "data-game-category-field": "" }, [S.select("stCategory", { value: v.category || "standard", items: categoryItems(), onChange: (value) => { change({ category: value }); gamePicker.setCategory(value); } }), gamePicker]),
            S.select("stVideoLanguage", { value: v.language || "", items: languageItems(), onChange: (value) => change({ language: value }) }),
          ]),
          h("div", { class: "st-field-row" }, [
            S.picker("stRecordingDate", { kind: "date", value: v.recordingDate || "", clearable: true, onChange: (value) => change({ recordingDate: value || null }) }),
            S.select("stLicense", { value: v.license || "standard", items: licenseItems(), onChange: (value) => change({ license: value }) }),
          ]),
          S.switchRow("stPaidPromotion", { sub: "stPaidPromotionHelp", checked: Boolean(v.paidPromotion), onChange: (value) => change({ paidPromotion: value }) }),
          S.switchRow("stSynthetic", { sub: "stSyntheticHelp", checked: Boolean(v.syntheticContent), onChange: (value) => change({ syntheticContent: value }) }),
          S.multipleReactionsRow({ saved: () => w.session?.video, checked: Boolean(v.multipleReactions), onChange: (value) => change({ multipleReactions: value }) }),
        ])]),
      ]);
    }

    // ---- 2: Elements: cards, and an editor for each that takes the whole step
    let tool = null;
    const videoForTool = () => { const v = video(); return { ...v, captions: w.session.video?.captions || [] }; };
    function stepElements() {
      const v = video(), ends = v.endScreens || [], chapters = v.chapters || [], tracks = w.session.video?.captions || [];
      if (w.element) {
        const file = w.session.file;
        if (w.element === "endscreen") tool = S.endScreenEditor.mount({ video: videoForTool(), file, items: ends, channelId: w.session.channelId, enabled: v.endScreensEnabled !== false, onChange: (items) => change({ endScreens: items }), onEnabled: (on) => change({ endScreensEnabled: on }) });
        else if (w.element === "captions") tool = S.captionEditor.mount({ video: videoForTool(), file, onSaved: (value) => { w.session.video = { ...w.session.video, captions: value.captions, revision: value.revision }; } });
        else tool = S.chapterEditor.mount({ video: videoForTool(), file, items: chapters, auto: v.autoChapters !== false, onAuto: (on) => change({ autoChapters: on }), onChange: (items) => { if (items.every((item) => item.title.trim())) change({ chapters: items }); } });
        return h("div", { class: "st-stack st-up-tool" }, [
          h("div", { class: "st-row" }, [h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick: async () => { if (!(await leaveOk())) return; if (w.dirty.size) await save(); w.element = ""; paint({ focus: true }); } }, [icon("arrow-left"), h("span", { i18n: "stBackToElements" })]), h("h3", { tabindex: "-1", i18n: { endscreen: "stEndScreens", captions: "stCaptions", chapters: "stChapters" }[w.element] })]),
          tool.element,
        ]);
      }
      const card = (name, iconName, key, help, state, added) => h("section", { class: "st-up-element" + (added ? " is-added" : "") }, [
        h("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [icon(iconName)]),
        h("div", { class: "st-list-text" }, [h("h4", { i18n: key }), h("p", { class: "st-muted", i18n: help }), state ? h("p", { class: "st-up-state" }, [icon("circle-check"), h("span", { text: state })]) : null]),
        h("button", { type: "button", class: "mx-btn " + (added ? "mx-btn-glass" : "mx-btn-filled"), "aria-label": t(added ? "stEdit" : "stAdd") + ": " + t(key), onClick: () => { w.element = name; paint({ focus: true }); } }, [icon(added ? "pencil" : "plus"), h("span", { i18n: added ? "stEdit" : "stAdd" })]),
      ]);
      const names = languageItems(LANGS, { none: false });
      return h("div", { class: "st-form" }, [
        heading("stStepElements", "stElementsHelp"),
        card("endscreen", "layout-template", "stEndScreens", "stEndScreensHelp", ends.length ? t("stElementsN", { n: fmt.number(ends.length) }) : "", ends.length > 0),
        card("captions", "captions", "stCaptions", "stCaptionsCardHelp", tracks.length ? tracks.map((track) => names.find((item) => item.value === track.language)?.label || track.language).join(", ") : "", tracks.length > 0),
        card("chapters", "list-ordered", "stChapters", "stChaptersCardHelp", chapters.length ? t("stChaptersN", { n: fmt.number(chapters.length) }) : "", chapters.length > 0),
        h("section", { class: "st-up-section" }, [
          h("h4", { i18n: "stAutomatic" }),
          S.switchRow("stAutoCaptions", { sub: "stAutoCaptionsHelp", checked: v.autoCaptions !== false, onChange: (value) => change({ autoCaptions: value }) }),
          S.switchRow("stDefaultCaptions", { sub: "stDefaultCaptionsHelp", checked: Boolean(v.defaultCaptions), onChange: (value) => change({ defaultCaptions: value }) }),
          S.switchRow("stAutoChapters", { sub: "stAutoChaptersHelp", checked: v.autoChapters !== false, onChange: (value) => change({ autoChapters: value }) }),
          S.switchRow("stEndScreens", { sub: "stEndScreensOnHelp", checked: v.endScreensEnabled !== false, onChange: (value) => change({ endScreensEnabled: value }) }),
        ]),
      ]);
    }

    // ---- 3: Checks
    let checks = null;
    function stepChecks() {
      const s = w.session, list = h("ul", { class: "st-up-steps" });
      const content = S.contentChecks.mount({ ...(s.video || {}), id: s.videoId }, {});
      let shown = "";
      const paint = () => {
        const v = s.video || {}, steps = s.steps || {}, browser = s.mode === "browser", ready_ = s.state === "ready";
        content.update({ ...v, id: s.videoId });
        const state = (value) => (ready_ || value >= 1 ? ["stCheckDone", "ok"] : s.state === "failed" ? ["stCheckFailed", "bad"] : value > 0 ? ["stCheckRunning", "info"] : ["stCheckWaiting", ""]);
        const captions = v.captionJob?.state;
        const rows = [["stCheckUpload", "upload", s.state === "processing" ? 1 : s.source || 0]];
        if (browser) rows.push(["stResolutions", "scaling", steps.resolutions || 0], ["stSound", "audio-lines", steps.sound || 0], ["stThumbsAndPreviews", "images", steps.pictures || 0], ["stOriginalQuality", "file-video", steps.original || 0]);
        else rows.push(["stCheckProcessing", "cpu", v.status === "ready" ? 1 : Number(v.processing?.progress) || 0]);
        const items = rows.map(([key, name, value]) => ({ key, name, value: ready_ ? 1 : value, state: state(value) }));
        items.push({ key: "stCheckCaptions", name: "captions", value: (v.captions || []).length || captions === "completed" ? 1 : 0, state: captions === "failed" ? ["stCheckFailed", "bad"] : captions === "no_speech" ? ["stCheckNoSpeech", ""] : (v.captions || []).length || captions === "completed" ? ["stCheckDone", "ok"] : captions ? ["stCheckRunning", "info"] : ["stCheckWaiting", ""] });
        const key = JSON.stringify(items.map((item) => [item.key, Math.floor(item.value * 100), item.state]));
        if (key === shown) return;
        shown = key;
        list.replaceChildren(...items.map((item) => h("li", { class: "is-" + (item.state[1] || "wait") }, [h("span", { class: "mx-avatar mx-avatar-sm", "aria-hidden": "true" }, [icon(item.name)]), h("span", { i18n: item.key }), item.value > 0 && item.value < 1 ? h("span", { class: "st-muted", text: fmt.percent(Math.floor(item.value * 100) / 100) }) : null, S.status(...item.state)])));
      };
      checks = { paint, destroy: () => content.destroy() };
      paint();
      return h("div", { class: "st-form" }, [
        heading("stStepChecks", "stChecksHelp"),
        h("section", { class: "st-up-section" }, [h("h4", { i18n: "stCheckProcessing" }), list]),
        h("section", { class: "st-up-section" }, [content.element]),
      ]);
    }

    // ---- 4: Visibility
    function stepVisibility() {
      const v = video();
      const schedule = h("div", { class: "st-stack", hidden: w.visibility !== "scheduled" });
      const when = S.picker("stPublishAt", { kind: "datetime", value: w.publishAt, onChange: (value) => { w.publishAt = value; when.setError(""); } });
      schedule.append(when, S.select("stScheduledVisibility", { value: w.scheduledVisibility, items: [{ value: "public", key: "stVisPublic" }, { value: "unlisted", key: "stVisUnlisted" }, { value: "followers_only", key: "stVisFollowers" }], onChange: (value) => { w.scheduledVisibility = value; } }));
      const premiere = S.switchRow("stPremiere", { sub: "stPremiereHelp", checked: w.premiere, onChange: (value) => { w.premiere = value; } });
      premiere.hidden = ["draft", "private"].includes(w.visibility);
      const items = [
        { value: "draft", key: "stVisDraft", sub: "stVisDraftHelp", icon: "file-pen" },
        { value: "private", key: "stVisPrivate", sub: "stVisPrivateHelp", icon: "lock" },
        { value: "unlisted", key: "stVisUnlisted", sub: "stVisUnlistedHelp", icon: "link" },
        { value: "followers_only", key: "stVisFollowers", sub: "stVisFollowersHelp", icon: "users" },
        { value: "public", key: "stVisPublic", sub: "stVisPublicHelp", icon: "globe" },
        { value: "scheduled", key: "stVisScheduled", sub: "stVisScheduledHelp", icon: "calendar-clock" },
      ].filter((item) => !limited || ["draft", "private", "unlisted"].includes(item.value));
      w.scheduleField = when;
      return h("div", { class: "st-form" }, [
        heading("stStepVisibility", "stVisibilityHelp"),
        S.radios("stVisibility", { name: S.id("vis"), value: w.visibility, items, onChange: (value) => { w.visibility = value; schedule.hidden = value !== "scheduled"; premiere.hidden = value === "draft" || value === "private"; paintNext(); } }),
        limited ? h("p", { class: "st-muted", i18n: "stLimitedVisibility" }) : schedule,
        limited ? null : premiere,
        ready() ? null : h("p", { class: "st-note" }, [icon("clock"), h("span", { i18n: "svpStPublishWhenDone" })]),
        v.status === "processing" ? h("p", { class: "st-muted", i18n: "stPublishWhileProcessing" }) : null,
      ]);
    }
    async function finish() {
      const s = w.session;
      if (!s || w.finishing) return;
      if (s.state === "failed" && !s.video && w.visibility !== "draft") { S.toast(s.error || t("stUploadFailed"), "error"); return; }
      const values = {};
      if (w.visibility === "scheduled") {
        const at = S.fromLocalDateTime(w.publishAt);
        if (!at || Date.parse(at) <= Date.now()) { w.scheduleField?.setError(t("stErrPublishDate")); w.scheduleField?.button?.focus(); return; }
        Object.assign(values, { visibility: "scheduled", publishAt: at, scheduledVisibility: w.scheduledVisibility, premiere: w.premiere });
      } else if (w.visibility === "draft") Object.assign(values, { visibility: "draft" });
      else Object.assign(values, { visibility: w.visibility, publish: true, premiere: w.premiere && ["public", "unlisted", "followers_only"].includes(w.visibility) });
      w.finishing = true;
      next.disabled = true;
      try {
        if (!(await save())) return;
        // Still working on the file: it's published the moment it's ready
        if (w.visibility !== "draft" && !ready()) {
          queuePublish(s, values);
          S.toast(t("stPublishQueued"), "success");
          reallyClose();
          return;
        }
        queuePublish(s, null);
        status.textContent = t("stSaving");
        const result = await api("videos", { method: "PATCH", body: { id: s.videoId, ...values } });
        s.video = result.video;
        S.emit("video-changed", result.video);
        S.toast(t(w.visibility === "scheduled" ? "stScheduledToast" : w.visibility === "draft" ? "stDraftSavedToast" : "stPublishedToast"), "success");
        reallyClose();
      } catch (error) {
        status.textContent = errorText(error, w.visibility === "scheduled" ? "stErrSchedule" : "stErrPublish");
        status.classList.add("is-error");
      } finally { w.finishing = false; next.disabled = false; }
    }

    function leaveView() { tool?.destroy(); tool = null; checks?.destroy(); checks = null; thumbs = null; }
    function paint({ focus = false } = {}) {
      leaveView();
      paintStepper();
      const content = w.step < 0 ? stepFile() : [stepDetails, stepElements, stepChecks, stepVisibility][w.step]();
      if (w.step >= 0) panel ||= buildPanel();
      if (w.element) panel?.pause();
      side.hidden = w.step < 0 || Boolean(w.element);
      body.classList.toggle("is-single", side.hidden);
      main.replaceChildren(content);
      window.MunetiosExpressive.enhance(main);
      d.body.scrollTop = 0;
      if (focus) main.querySelector("h3")?.focus({ preventScroll: true });
      paintFiles();
    }
    if (w.session) {
      w.step = 0;
      void loadDefaults().then(async () => {
        if (!w.session.video && w.session.videoId) w.session.video = (await api("videos", { query: { id: w.session.videoId } }).catch(() => null))?.video || null;
        takeWaiting();
        if (w.open) paint();
      });
      main.append(S.skeleton(6));
      side.hidden = true;
    } else paint();
    d.open();
    return d;
  }

  // Resume an upload that was cut off (the server keeps what arrived; choosing the same file continues it)
  function resume(record) {
    const input = h("input", { type: "file", accept: "video/*,.mkv,.mov,.avi,.mpeg,.mpg,.m4v,.webm", hidden: true });
    document.body.append(input);
    input.addEventListener("change", async () => {
      const file = input.files[0];
      input.remove();
      if (!file) return;
      if (file.name !== record.fileName || file.size !== record.size) { S.toast(t("stResumeMismatch", { name: record.fileName }), "error"); return; }
      const { session } = await begin(file, record.channelId);
      if (session) open(session.key);
    }, { once: true });
    input.click();
  }

  // Closing the tab mid-upload: the browser asks first, until sending and processing are done
  const unfinished = () => [...sessions.values()].some((session) => [...waitingStates, "processing"].includes(session.state));
  addEventListener("beforeunload", (event) => { if (unfinished()) { event.preventDefault(); event.returnValue = ""; } });

  // Files dropped anywhere in Studio
  const cover = h("div", { class: "st-drop-cover", hidden: true }, [h("div", { class: "st-card" }, [h("span", { class: "mx-shape mx-shape-sunny", "aria-hidden": "true" }, [icon("upload")]), h("p", { i18n: "svpStDropAnywhere" })])]);
  document.body.append(cover);
  let over = 0;
  const welcome = (event) => event.dataTransfer?.types.includes("Files") && window.SVPPages.page() === "studio" && S.state.access && S.can("upload") && !document.querySelector(".mu-modal:not([hidden])");
  addEventListener("dragenter", (event) => { if (!welcome(event)) return; event.preventDefault(); over++; cover.hidden = false; });
  addEventListener("dragover", (event) => { if (!cover.hidden) event.preventDefault(); });
  addEventListener("dragleave", () => { if (!cover.hidden && --over <= 0) { over = 0; cover.hidden = true; } });
  addEventListener("drop", (event) => {
    if (cover.hidden) return;
    event.preventDefault();
    over = 0;
    cover.hidden = true;
    const files = [...event.dataTransfer.files];
    if (files.length) open(null, { files });
  });

  S.upload = { open, begin, resume, pause, unpause, pace, STATE, fingerprint, tray: ensureTray, sessions: () => [...sessions.values()], forVideo, retry, cancel, unfinished };
})();
