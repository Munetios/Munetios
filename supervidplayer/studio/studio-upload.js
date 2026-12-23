/*!
 * SuperVidPlayer Studio uploads (studio-upload.js): a resumable chunked upload engine on /api/supervidplayer/uploads,
 * and Studio's upload wizard: file, details and thumbnail, audience, captions and video elements, checks, visibility.
 * An upload keeps running while the creator moves around Studio (the tray shows it), and it stays tied to the channel
 * it started on. Unfinished uploads can be resumed after a reload by choosing the same file again.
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
    try { names = new Intl.DisplayNames([window.MunetiosExpressive.locale], { type: "language" }); } catch { names = null; }
    const items = list.map((code) => ({ value: code, label: names?.of(code) || code })).sort((a, b) => a.label.localeCompare(b.label, window.MunetiosExpressive.locale));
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
    tray ||= mu.uploadTray({ title: t("stUploads"), collapseLabel: t("stCollapse"), expandLabel: t("stExpand"), closeLabel: t("stClose") });
    return tray;
  }
  function paintTray(session) {
    if (!session.item) {
      session.item = ensureTray().add({ name: session.file?.name || session.fileName, icon: "movie", meta: session.channelName });
      session.item.onCancel = () => cancel(session);
    }
    const item = session.item;
    if (session.state === "uploading" && session.mode === "browser") {
      item.progress(session.progress, t("svpProcessingOnDevice") + " · " + new Intl.NumberFormat(document.documentElement.lang || undefined, { style: "percent" }).format(session.progress || 0));
    } else if (session.state === "uploading" || session.state === "preparing") item.progress(session.progress, t("stUploadedOf", { done: fmt.bytes(session.sent), total: fmt.bytes(session.size) }));
    else if (session.state === "processing") item.progress(1, t("stProcessingShort"));
    else if (session.state === "ready") item.done(t("stUploadDone"));
    else if (session.state === "failed") item.fail(session.error, () => retry(session));
    else if (session.state === "cancelled") item.fail(t("stUploadCancelled"));
  }
  function update(session, changes) {
    Object.assign(session, changes);
    paintTray(session);
    notify();
  }
  async function begin(file, channelId, { allowDuplicate = false } = {}) {
    const channel = (S.state.channels || []).find((item) => item.id === channelId) || S.channel();
    const session = {
      key: "u" + (++seq), file, fileName: file.name, size: file.size, channelId, channelName: channel?.name || "", state: "preparing", progress: 0, sent: 0,
      uploadId: null, videoId: null, chunkSize: 8 * 1024 * 1024, received: 0, chunks: new Set(), video: null, error: "", controller: new AbortController(),
    };
    sessions.set(session.key, session);
    update(session, {});
    try {
      const fp = await fingerprint(file);
      const created = await api("uploads", { method: "POST", body: { action: "create", channelId, fileName: file.name, size: file.size, contentType: file.type || "video/mp4", fingerprint: fp, allowDuplicate, ...(window.SVPBrowserProcess?.supported() ? { processing: "browser" } : {}) } });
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
      session.mode = created.mode || null;
      void (session.mode === "browser" ? runBrowser(session) : run(session));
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
    update(session, { state: "uploading", error: "", sent: countSent(), progress: session.size ? countSent() / session.size : 1 });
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
            const sent = countSent();
            update(session, { sent, progress: sent / session.size });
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
      update(session, { state: "processing", video: result.video, progress: 1 });
      S.emit("video-changed", result.video);
      void watch(session);
    } catch (error) {
      update(session, { state: "failed", error: errorText(error, "stErrUploadFinish") });
    }
  }
  // Browser processing (svp-browser-process.js): this device makes every quality, the original-quality file,
  // thumbnails and the storyboard, and sends each file as it's made. The video plays once its first quality is up.
  async function runBrowser(session) {
    update(session, { state: "uploading", error: "", progress: 0 });
    try {
      const result = await window.SVPBrowserProcess.run({
        file: session.file, uploadId: session.uploadId, videoId: session.videoId, signal: session.controller.signal,
        onProgress: (overall) => update(session, { progress: Math.max(0, Math.min(1, overall)) }),
        onRung: (quality, video) => { if (video) { session.video = video; S.emit("video-changed", video); } },
      });
      session.video = result.video;
      update(session, { state: "ready", progress: 1, sent: session.size });
      S.emit("video-changed", result.video);
      void watch(session);
    } catch (error) {
      if (error.code === "cancelled" || session.controller.signal.aborted) return;
      const unsupported = error.code === "browser_unsupported" || error.code === "encode_unsupported";
      update(session, { state: "failed", error: unsupported ? t("errBrowserProcess") : errorText(error, "stErrProcessing") });
    }
  }
  // Follows processing until the video is ready (or failed)
  async function watch(session) {
    const pendingChecks = () => ["pending", "scanning"].includes(session.video?.safety?.state) || ["pending", "scanning"].includes(session.video?.copyright?.state) || ["queued", "processing"].includes(session.video?.captionJob?.state);
    const watching = () => session.state === "processing" || session.state === "ready" && pendingChecks();
    while (watching()) {
      await new Promise((resolve) => setTimeout(resolve, 4000));
      if (!watching()) return;
      try {
        const { video } = await api("videos", { query: { id: session.videoId } });
        session.video = video;
        if (video.status === "ready" || video.status === "failed") update(session, { state: video.status === "ready" ? "ready" : "failed", error: video.status === "failed" ? t("stErrProcessing") : "" });
        else notify();
        S.emit("video-changed", video);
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
    session.controller = new AbortController();
    void (session.mode === "browser" ? runBrowser(session) : run(session));
  }
  async function cancel(session) {
    if (!["uploading", "preparing", "failed"].includes(session.state) || !session.uploadId) return;
    session.controller.abort();
    try {
      await api("uploads", { method: "POST", body: { action: "cancel", uploadId: session.uploadId } });
      if (session.mode === "browser") void window.SVPBrowserProcess.clearSource(session.uploadId);
      update(session, { state: "cancelled" });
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
        const session = { ...record, key: "u" + (++seq), uploadId: record.id, file, channelName: channel?.name || "", state: "preparing", progress: 0, sent: 0, error: "", controller: new AbortController() };
        sessions.set(session.key, session);
        await runBrowser(session);
      }
    } catch { /* A creator can still resume by choosing the file. */ }
  }
  S.on("ready", () => { void recoverBrowserUploads(); });

  // ------------------------------------------------------------------ wizard
  const STEPS = [
    { key: "stStepFile", icon: "file-up" },
    { key: "stStepDetails", icon: "type" },
    { key: "stStepAudience", icon: "users" },
    { key: "stStepElements", icon: "captions" },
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

  function open(sessionKey) {
    let channelId = S.state.channelId;
    if (!S.can("content")) { S.toast(t("stErrForbidden"), "error"); return; }
    const w = { step: 0, session: sessionKey ? sessions.get(sessionKey) : null, draft: {}, dirty: new Set(), saving: false, visibility: "private", publishAt: "", scheduledVisibility: "public", premiere: false, defaults: null, captionFile: null };
    const channelName = w.session?.channelName || S.channel()?.name || "";
    const stepper = h("nav", { class: "st-steps", "aria-label": t("stUploadSteps") });
    const body = h("div", { class: "st-wizard" });
    const status = h("span", { class: "st-save-status", role: "status" });
    const back = h("button", { type: "button", class: "mx-btn mx-btn-glass" }, [icon("arrow-left"), h("span", { i18n: "stBack" })]);
    const next = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [h("span", { i18n: "stNext" }), icon("arrow-right")]);
    const d = S.dialog({ title: "stUploadVideo", sub: t("stUploadingTo", { channel: channelName }), icon: "upload", narrow: false, body: [], foot: [status, h("div", { class: "st-row" }, [back, next])], onClose: () => { off(); offVideo(); offChannel(); contentChecks?.destroy(); if (w.session && w.dirty.size) void save(); } });
    d.box.insertBefore(stepper, d.body);
    d.body.append(body);
    const off = S.on("uploads", () => { if (w.session) { paintSide(); if (w.step === 4) paintChecks(); } });
    const offVideo = S.on("video-changed", (video) => { if (w.session && String(video?.id) === String(w.session.videoId)) { w.session.video = video; if (w.step === 1) paintThumbs(); } });
    const offChannel = S.on("channel", id => {
      if (w.session || w.starting) return;
      channelId = id;
      w.defaults = null;
      const subtitle = d.box.querySelector(".st-dialog-head p");
      if (subtitle) subtitle.textContent = t("stUploadingTo", { channel: S.channel()?.name || "" });
      body.querySelectorAll("[data-upload-channel-name]").forEach(node => { node.textContent = t("stUploadingTo", { channel: S.channel()?.name || "" }); });
    });
    const close = d.close;
    d.close = () => { offVideo(); close(); };

    async function loadDefaults() {
      if (w.defaults) return w.defaults;
      try { w.defaults = defaultsFrom(await api("studio/settings", { query: { channelId: w.session?.channelId || channelId } })); }
      catch { w.defaults = { values: {}, visibility: "private" }; }
      w.visibility = w.defaults.visibility;
      return w.defaults;
    }
    function change(values) {
      Object.assign(w.draft, values);
      for (const key of Object.keys(values)) w.dirty.add(key);
      status.textContent = t("stUnsaved");
      status.classList.remove("is-error");
    }
    const video = () => ({ ...(w.session?.video || {}), ...w.draft });
    async function save() {
      if (!w.session?.videoId || !w.dirty.size || w.saving) return true;
      w.saving = true;
      const fields = [...w.dirty];
      const body = Object.fromEntries(fields.map((key) => [key, w.draft[key]]));
      status.textContent = t("stSaving");
      try {
        const result = await api("videos", { method: "PATCH", body: { id: w.session.videoId, ...body } });
        w.session.video = result.video;
        fields.forEach((key) => { if (w.draft[key] === body[key]) w.dirty.delete(key); });
        status.textContent = t("stSaved");
        S.emit("video-changed", result.video);
        return true;
      } catch (error) {
        status.textContent = errorText(error, "stErrSaveDraft");
        status.classList.add("is-error");
        return false;
      } finally { w.saving = false; }
    }
    function paintStepper() {
      stepper.replaceChildren(...[...STEPS.map((step, index) => {
        const button = h("button", { type: "button", class: "st-step" + (index < w.step ? " is-done" : ""), "aria-current": index === w.step ? "step" : null, disabled: index > 0 && !w.session }, [
          h("span", { class: "st-step-num", "aria-hidden": "true", text: fmt.number(index + 1) }), h("span", { i18n: step.key }),
        ]);
        button.addEventListener("click", () => go(index));
        return button;
      })].filter(Boolean));
      back.hidden = w.step === 0 || !w.session;
      next.hidden = w.step === 0;
      next.replaceChildren(...[...(w.step === STEPS.length - 1 ? [icon(w.visibility === "draft" ? "save" : "send"), h("span", { i18n: w.visibility === "scheduled" ? "stSchedule" : w.visibility === "draft" ? "stSaveDraft" : "stPublish" })] : [h("span", { i18n: "stNext" }), icon("arrow-right")])].filter(Boolean));
    }
    async function go(index) {
      if (index === w.step) return;
      if (w.step === 1 && index > 1 && !String(video().title || "").trim()) { S.toast(t("stErrTitleRequired"), "error"); return; }
      if (w.session && w.dirty.size) await save();
      w.step = index;
      paint();
      body.querySelector("h3")?.focus?.();
    }
    back.addEventListener("click", () => go(Math.max(1, w.step - 1)));
    next.addEventListener("click", () => (w.step === STEPS.length - 1 ? finish() : go(w.step + 1)));

    // ---- side panel: preview, progress and the upload's state
    const side = h("aside", { class: "st-card st-preview", "aria-label": t("stUploadProgress") });
    function paintSide() {
      const s = w.session;
      if (!s) { side.replaceChildren(); return; }
      const v = s.video || {};
      const thumb = v.thumbnail ? h("img", { class: "st-player-poster", src: v.thumbnail, alt: "" }) : null;
      const percent = Math.round((s.progress || 0) * 100);
      const stateKey = { preparing: "stUploadPreparing", uploading: s.mode === "browser" ? "svpProcessingOnDevice" : "stUploadUploading", processing: "stUploadProcessing", ready: "stUploadReady", failed: "stUploadFailed", cancelled: "stUploadCancelled" }[s.state];
      side.replaceChildren(...[
        h("div", { class: "st-player" }, [thumb || h("div", { class: "st-player-empty" }, [h("span", { i18n: s.state === "ready" ? "stUploadReady" : "stPreviewSoon" })])]),
        h("strong", { class: "st-list-title", dir: "auto", text: video().title || s.fileName }),
        h("div", { class: "st-row-between" }, [h("span", { i18n: stateKey }), s.state === "uploading" ? h("span", { class: "st-muted", text: fmt.percent(percent / 100) }) : null]),
        h("div", { class: "st-progressbar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(s.state === "processing" ? Math.round(Number(v.processing?.progress) * 100 || 0) : percent), "aria-label": t(stateKey), style: "--value:" + (s.state === "processing" ? Math.round((Number(v.processing?.progress) || 0) * 100) : percent) + "%" }),
        s.mode === "browser" ? h("p", { class: "st-muted", text: t("svpBrowserFileReady") + " · " + fmt.percent(1) }) : null,
        s.mode === "browser" && s.state === "uploading" ? h("p", { class: "st-muted", i18n: "svpBrowserBackgroundHelp" }) : null,
        h("ul", { class: "st-list" }, [
          checkRow("stCopyrightChecks", v.copyright?.state === "completed" ? "stCheckDone" : v.copyright?.state === "failed" ? "stCheckFailed" : v.copyright?.state === "scanning" ? "stCheckRunning" : "stCheckWaiting", v.copyright?.state === "completed" ? "ok" : v.copyright?.state === "failed" ? "bad" : "info", "copyright"),
          checkRow("stGuidelines", v.safety?.state === "failed" || v.guidelineCheck?.framesUnchecked && v.guidelineCheck?.state === "clear" ? "stCheckFailed" : v.safety?.state === "scanning" ? "stCheckRunning" : v.guidelineCheck && !["pending", "scanning"].includes(v.guidelineCheck.state) ? "stCheckDone" : "stCheckWaiting", v.guidelineCheck?.state === "blocked" ? "bad" : v.guidelineCheck?.state === "limited" ? "warn" : "info", "shield-check", v.safety?.state === "scanning" ? t("stWhere_frames") : ""),
        ]),
        h("dl", { class: "st-facts" }, [
          h("div", {}, [h("dt", { i18n: "stFileName" }), h("dd", { dir: "auto", text: s.fileName })]),
          h("div", {}, [h("dt", { i18n: "stFileSize" }), h("dd", { text: fmt.bytes(s.size) })]),
          h("div", {}, [h("dt", { i18n: "stChannel" }), h("dd", { dir: "auto", text: s.channelName })]),
        ]),
        s.state === "failed" ? h("div", { class: "st-inline-error", role: "alert" }, [icon("circle-alert"), h("span", { text: s.error }), S.actionButton("stTryAgain", "refresh-cw", () => retry(s), false)]) : null,
        ["uploading", "preparing", "failed"].includes(s.state) && s.uploadId ? h("button", { type: "button", class: "mx-btn mx-btn-text", onClick: async () => { if (await S.confirm({ title: t("stCancelUploadTitle"), body: t("stCancelUploadBody"), confirmLabel: t("stCancelUpload"), danger: true })) { await cancel(s); d.close(); } } }, [icon("x"), h("span", { i18n: "stCancelUpload" })]) : null,
        h("p", { class: "st-muted", style: "margin:0", i18n: "stUploadKeepsRunning" }),
      ].filter(Boolean));
    }

    // ---- steps
    function stepFile() {
      const input = h("input", { type: "file", accept: "video/*,.mkv,.mov,.avi,.mpeg,.mpg,.m4v,.webm", hidden: true });
      const zone = h("div", { class: "st-file-drop" }, [
        h("span", { class: "mx-shape mx-shape-sunny", "aria-hidden": "true" }, [icon("upload")]),
        h("h3", { i18n: "stDropVideo", tabindex: "-1", style: "margin:0;font-size:26px" }),
        h("p", { class: "st-muted", style: "margin:0", i18n: "stDropVideoHelp" }),
        h("p", { class: "st-muted", style: "margin:0", i18n: "stUploadLimits" }),
        h("button", { type: "button", class: "mx-btn mx-btn-filled mx-btn-lg", onClick: () => input.click() }, [icon("file-up"), h("span", { i18n: "stSelectFile" })]),
        input,
        h("div", { class: "mx-alert svp-upload-tip", role: "note" }, [h("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [icon("info")]), h("div", { class: "mx-alert-body" }, [h("span", { class: "mx-alert-title", i18n: "svpUploadTipTitle" }), h("p", { i18n: "svpUploadTipBody" })])]),
      ]);
      const error = h("div", { class: "st-inline-error", role: "alert", hidden: true });
      zone.addEventListener("dragover", (event) => { event.preventDefault(); zone.classList.add("is-over"); });
      zone.addEventListener("dragleave", () => zone.classList.remove("is-over"));
      zone.addEventListener("drop", (event) => { event.preventDefault(); zone.classList.remove("is-over"); const file = event.dataTransfer.files[0]; if (file) void pick(file); });
      input.addEventListener("change", () => { const file = input.files[0]; input.value = ""; if (file) void pick(file); });
      async function pick(file, allowDuplicate = false) {
        error.hidden = true;
        if (!/\.(mp4|webm|mov|mkv|avi|mpeg|mpg|m4v)$/i.test(file.name)) { error.hidden = false; error.replaceChildren(icon("circle-alert"), h("span", { text: t("stErrVideoFile") })); return; }
        // Up to 10 GB, any length (the server checks too)
        if (await window.SVPUploadLimits?.check(file)) { error.hidden = false; error.replaceChildren(icon("circle-alert"), h("span", { text: t("stErrVideoTooLarge") })); return; }
        if (w.starting) return;
        w.starting = true;
        let result;
        try { result = await Promise.all([begin(file, channelId, { allowDuplicate }), loadDefaults()]); }
        finally { w.starting = false; }
        const [{ session, duplicate }] = result;
        if (duplicate) {
          const again = await S.confirm({ title: t("stDuplicateTitle"), body: t("stDuplicateBody", { title: duplicate.title || "" }) + " " + t("stDuplicateDeleteNote"), confirmLabel: t("stUploadAnyway") });
          if (again) await pick(file, true);
          return;
        }
        w.session = session;
        if (session.state === "failed") { error.hidden = false; error.replaceChildren(...[icon("circle-alert"), h("span", { text: session.error }), S.actionButton("stTryAgain", "refresh-cw", () => { sessions.delete(session.key); w.session = null; void pick(file, allowDuplicate); }, false)].filter(Boolean)); return; }
        const defaults = w.defaults.values;
        change({ ...defaults, title: defaults.title || file.name.replace(/\.[^.]+$/, "").slice(0, 100) });
        await save();
        w.step = 1;
        paint();
      }
      return h("div", { class: "st-stack", style: "grid-column:1/-1" }, [zone, error, h("p", { class: "st-muted", "data-upload-channel-name": "", style: "margin:0", text: t("stUploadingTo", { channel: S.channel()?.name || channelName }) })]);
    }
    let thumbsHolder = null;
    function paintThumbs() {
      if (!thumbsHolder) return;
      const v = video();
      const choices = (v.autoThumbnails || []).map((src, index) => {
        const value = "auto-" + (index + 1);
        return h("button", { type: "button", class: "st-thumb-choice", "aria-pressed": String((w.draft.thumbnailChoice || v.thumbnailChoice) === value), "aria-label": t("stThumbAuto", { n: fmt.number(index + 1) }), onClick: () => { change({ thumbnailChoice: value }); paintThumbs(); } }, [h("img", { src, alt: "" })]);
      });
      if (v.customThumbnail) choices.push(h("button", { type: "button", class: "st-thumb-choice", "aria-pressed": String((w.draft.thumbnailChoice || v.thumbnailChoice) === "custom"), "aria-label": t("stThumbCustom"), onClick: () => { change({ thumbnailChoice: "custom" }); paintThumbs(); } }, [h("img", { src: v.customThumbnail, alt: "" })]));
      const fileInput = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", hidden: true });
      const upload = h("button", { type: "button", class: "st-thumb-choice is-upload", onClick: () => fileInput.click() }, [icon("image-up"), h("span", { i18n: "stUploadThumb" })]);
      fileInput.addEventListener("change", async () => {
        const file = fileInput.files[0];
        fileInput.value = "";
        if (!file) return;
        try {
          const image = await S.readThumbnail(file);
          const result = await api("videos", { method: "POST", body: { id: w.session.videoId, action: "thumbnail", image } });
          w.session.video = result.video;
          delete w.draft.thumbnailChoice; w.dirty.delete("thumbnailChoice");
          paintThumbs(); paintSide();
          S.toast(t("stThumbSaved"), "success");
        } catch (error) { S.toast(errorText(error, "stErrThumb"), "error"); }
      });
      thumbsHolder.replaceChildren(...[h("div", { class: "st-thumb-choices" }, [...choices, upload]), fileInput, !(v.autoThumbnails || []).length ? h("p", { class: "st-muted", style: "margin:0", i18n: "stThumbsAfterProcessing" }) : null].filter(Boolean));
    }
    function stepDetails() {
      const v = video();
      const gamePicker = window.SVPGames.picker(v, patch => change(patch));
      thumbsHolder = h("div", { class: "st-stack" });
      paintThumbs();
      const title = S.textInput("stTitle", { value: v.title || "", max: 100, required: true, onInput: (value) => { change({ title: value }); title.setError(value.trim() ? "" : t("stErrTitleRequired")); } });
      return h("div", { class: "st-form" }, [
        h("h3", { i18n: "stStepDetails", tabindex: "-1", style: "margin:0;font-size:26px" }),
        title,
        S.textInput("stDescription", { value: v.description || "", max: 5000, multiline: true, rows: 6, onInput: (value) => change({ description: value }) }),
        S.field("stThumbnail", thumbsHolder, { labelId: S.id("th") }),
        S.tagsInput("stTags", { value: v.tags || [], help: "stTagsHelp", onChange: (tags) => change({ tags }) }),
        h("div", { class: "st-field-row" }, [
          h("div", { class: "st-stack", "data-game-category-field": "" }, [S.select("stCategory", { value: v.category || "standard", items: categoryItems(), onChange: (value) => { change({ category: value }); gamePicker.setCategory(value); } }), gamePicker]),
          S.select("stVideoLanguage", { value: v.language || "", items: languageItems(), onChange: (value) => change({ language: value }) }),
        ]),
        h("div", { class: "st-field-row" }, [
          S.picker("stRecordingDate", { kind: "date", value: v.recordingDate || "", clearable: true, onChange: (value) => change({ recordingDate: value || null }) }),
          S.select("stLicense", { value: v.license || "standard", items: licenseItems(), onChange: (value) => change({ license: value }) }),
        ]),
      ]);
    }
    function stepAudience() {
      const v = video();
      const age = S.switchRow("stAgeRestricted", { sub: "stAgeRestrictedHelp", checked: Boolean(v.ageRestricted), disabled: Boolean(v.madeForKids), onChange: (value) => change({ ageRestricted: value }) });
      return h("div", { class: "st-form" }, [
        h("h3", { i18n: "stStepAudience", tabindex: "-1", style: "margin:0;font-size:26px" }),
        S.radios("stMadeForKidsQuestion", { name: S.id("kids"), value: v.madeForKids ? "yes" : "no", items: [{ value: "yes", key: "stMadeForKidsYes", sub: "stMadeForKidsYesHelp" }, { value: "no", key: "stMadeForKidsNo" }], onChange: (value) => { change({ madeForKids: value === "yes", ...(value === "yes" ? { ageRestricted: false } : {}) }); age.input.disabled = value === "yes"; if (value === "yes") age.input.checked = false; } }),
        age,
        S.select("stRating", { value: v.rating || "general", items: ratingItems(), onChange: (value) => change({ rating: value }) }),
        S.switchRow("stPaidPromotion", { sub: "stPaidPromotionHelp", checked: Boolean(v.paidPromotion), onChange: (value) => change({ paidPromotion: value }) }),
        S.switchRow("stSynthetic", { sub: "stSyntheticHelp", checked: Boolean(v.syntheticContent), onChange: (value) => change({ syntheticContent: value }) }),
      ]);
    }
    function stepElements() {
      const v = video();
      const fileInput = h("input", { type: "file", accept: ".vtt,.srt,text/vtt", hidden: true });
      const language = S.select("stCaptionLanguage", { value: v.language || "en", items: languageItems(LANGS, { none: false }) });
      const captionStatus = h("div", { class: "st-muted", role: "status" });
      const addFile = h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick: () => fileInput.click() }, [icon("file-up"), h("span", { i18n: "stUploadCaptionFile" })]);
      fileInput.addEventListener("change", async () => {
        const file = fileInput.files[0];
        fileInput.value = "";
        if (!file) return;
        captionStatus.textContent = t("stSaving");
        try {
          const cues = parseCaptions(await file.text());
          const result = await api("videos", { method: "POST", body: { id: w.session.videoId, action: "captions", language: language.box.value || "en", kind: "manual", cues, publish: true } });
          w.session.video = result.video;
          captionStatus.textContent = t("stCaptionAdded", { n: fmt.number(cues.length) });
        } catch (error) { captionStatus.textContent = errorText(error, "stErrCaptionsSave"); }
      });
      const tracks = (v.captions || []).map((track) => h("li", { class: "st-list-item" }, [icon("captions"), h("span", { class: "st-list-text" }, [h("span", { class: "st-list-title", text: (languageItems(LANGS, { none: false }).find((item) => item.value === track.language)?.label || track.language) }), h("span", { class: "st-list-sub", i18n: track.kind === "auto" ? "stCaptionAuto" : "stCaptionManual" })])]));
      return h("div", { class: "st-form" }, [
        h("h3", { i18n: "stStepElements", tabindex: "-1", style: "margin:0;font-size:26px" }),
        h("section", { class: "st-stack" }, [
          h("h4", { i18n: "stCaptions", style: "margin:0;font-size:22px" }),
          S.switchRow("stAutoCaptions", { sub: "stAutoCaptionsHelp", checked: v.autoCaptions !== false, onChange: (value) => change({ autoCaptions: value }) }),
          S.switchRow("stDefaultCaptions", { sub: "stDefaultCaptionsHelp", checked: Boolean(v.defaultCaptions), onChange: (value) => change({ defaultCaptions: value }) }),
          tracks.length ? h("ul", { class: "st-list" }, tracks) : null,
          h("div", { class: "st-field-row", style: "align-items:end" }, [language, h("div", { class: "st-stack" }, [addFile, fileInput])]),
          captionStatus,
        ]),
        h("section", { class: "st-stack" }, [
          h("h4", { i18n: "stVideoElements", style: "margin:0;font-size:22px" }),
          S.switchRow("stAutoChapters", { sub: "stAutoChaptersHelp", checked: v.autoChapters !== false, onChange: (value) => change({ autoChapters: value }) }),
          S.switchRow("stEndScreens", { sub: "stEndScreensHelp", checked: v.endScreensEnabled !== false, onChange: (value) => change({ endScreensEnabled: value }) }),
          h("p", { class: "st-muted", style: "margin:0", i18n: "stElementsLater" }),
        ]),
      ]);
    }
    let checksHolder = null;
    let contentChecks = null;
    function checkRow(labelKey, stateKey, tone, iconName, detail) {
      return h("li", { class: "st-list-item" }, [h("span", { class: "mx-avatar mx-avatar-sm", "aria-hidden": "true" }, [icon(iconName)]), h("span", { class: "st-list-text" }, [h("span", { class: "st-list-title", i18n: labelKey }), detail ? h("span", { class: "st-list-sub", text: detail }) : null]), S.status(stateKey, tone)]);
    }
    function paintChecks() {
      if (!checksHolder) return;
      const s = w.session, v = s.video || {};
      contentChecks?.update(v);
      const processing = v.processing || {};
      const safety = v.safety?.state;
      const captions = v.captionJob?.state;
      const rows = [
        checkRow("stCheckUpload", s.state === "uploading" || s.state === "preparing" ? "stCheckRunning" : s.state === "failed" && !s.video ? "stCheckFailed" : "stCheckDone", s.state === "uploading" ? "info" : s.state === "failed" && !s.video ? "bad" : "ok", "upload", s.state === "uploading" ? fmt.percent(s.progress) : ""),
        checkRow("stCheckProcessing", v.status === "ready" ? "stCheckDone" : v.status === "failed" ? "stCheckFailed" : s.video ? "stCheckRunning" : "stCheckWaiting", v.status === "ready" ? "ok" : v.status === "failed" ? "bad" : "info", "cpu", v.status === "processing" ? fmt.percent(Number(processing.progress) || 0) : ""),
        checkRow("stCheckContent", safety === "failed" ? "stCheckFailed" : ["passed", "clear", "completed"].includes(safety) ? "stCheckNoIssues" : ["flagged", "restricted", "restricted_standard", "restricted_strict", "manual_review", "failed"].includes(safety) ? "stCheckIssues" : "stCheckWaiting", safety === "failed" ? "bad" : ["passed", "clear", "completed"].includes(safety) ? "ok" : ["flagged", "restricted", "restricted_standard", "restricted_strict", "manual_review", "failed"].includes(safety) ? "warn" : "", "shield-check"),
        checkRow("stCheckCaptions", captions === "completed" || (v.captions || []).length ? "stCheckDone" : captions === "failed" ? "stCheckFailed" : captions === "no_speech" ? "stCheckNoSpeech" : captions ? "stCheckRunning" : "stCheckWaiting", captions === "failed" ? "bad" : (v.captions || []).length ? "ok" : "", "captions"),
      ];
      checksHolder.replaceChildren(...[h("ul", { class: "st-list" }, rows), v.status === "failed" ? h("div", { class: "st-inline-error", role: "alert" }, [icon("circle-alert"), h("span", { i18n: "stErrProcessing" }), S.actionButton("stRetryProcessing", "refresh-cw", () => retry(s), false)]) : null].filter(Boolean));
    }
    function stepChecks() {
      checksHolder = h("div", { class: "st-stack", "aria-live": "polite" });
      paintChecks();
      contentChecks = S.contentChecks.mount(w.session.video || { id: w.session.videoId }, {});
      return h("div", { class: "st-form" }, [h("h3", { i18n: "stStepChecks", tabindex: "-1", style: "margin:0;font-size:26px" }), h("p", { class: "st-muted", style: "margin:0", i18n: "stChecksHelp" }), checksHolder, contentChecks.element]);
    }
    function stepVisibility() {
      const v = video();
      const schedule = h("div", { class: "st-stack", hidden: w.visibility !== "scheduled" });
      const when = S.picker("stPublishAt", { kind: "datetime", value: w.publishAt, onChange: (value) => { w.publishAt = value; when.setError(""); } });
      schedule.append(when, S.select("stScheduledVisibility", { value: w.scheduledVisibility, items: [{ value: "public", key: "stVisPublic" }, { value: "unlisted", key: "stVisUnlisted" }, { value: "followers_only", key: "stVisFollowers" }], onChange: (value) => { w.scheduledVisibility = value; } }));
      const premiere = S.switchRow("stPremiere", { sub: "stPremiereHelp", checked: w.premiere, onChange: (value) => { w.premiere = value; } });
      const items = [
        { value: "draft", key: "stVisDraft", sub: "stVisDraftHelp", icon: "file-pen" },
        { value: "private", key: "stVisPrivate", sub: "stVisPrivateHelp", icon: "lock" },
        { value: "unlisted", key: "stVisUnlisted", sub: "stVisUnlistedHelp", icon: "link" },
        { value: "followers_only", key: "stVisFollowers", sub: "stVisFollowersHelp", icon: "users" },
        { value: "public", key: "stVisPublic", sub: "stVisPublicHelp", icon: "globe" },
        { value: "scheduled", key: "stVisScheduled", sub: "stVisScheduledHelp", icon: "calendar-clock" },
      ];
      const notReady = ["uploading", "preparing"].includes(w.session.state) || w.session.state === "failed" && !w.session.video;
      w.scheduleField = when;
      return h("div", { class: "st-form" }, [
        h("h3", { i18n: "stStepVisibility", tabindex: "-1", style: "margin:0;font-size:26px" }),
        S.radios("stVisibility", { name: S.id("vis"), value: w.visibility, items, onChange: (value) => { w.visibility = value; schedule.hidden = value !== "scheduled"; premiere.hidden = value === "draft" || value === "private"; paintStepper(); } }),
        schedule,
        premiere,
        notReady ? h("p", { class: "st-muted", style: "margin:0", i18n: "stPublishAfterUpload" }) : null,
        v.status === "processing" ? h("p", { class: "st-muted", style: "margin:0", i18n: "stPublishWhileProcessing" }) : null,
      ]);
    }
    async function finish() {
      const s = w.session;
      if (!s) return;
      if (["uploading", "preparing"].includes(s.state) && w.visibility !== "draft") { S.toast(t("stPublishAfterUpload"), "error"); return; }
      const body = { id: s.videoId };
      if (w.visibility === "scheduled") {
        const at = S.fromLocalDateTime(w.publishAt);
        if (!at || Date.parse(at) <= Date.now()) { w.scheduleField?.setError(t("stErrPublishDate")); return; }
        Object.assign(body, { visibility: "scheduled", publishAt: at, scheduledVisibility: w.scheduledVisibility, premiere: w.premiere });
      } else if (w.visibility === "draft") Object.assign(body, { visibility: "draft" });
      else Object.assign(body, { visibility: w.visibility, publish: true, premiere: w.premiere && ["public", "unlisted", "followers_only"].includes(w.visibility) });
      if (!(await save())) return;
      next.disabled = true;
      status.textContent = t("stSaving");
      try {
        const result = await api("videos", { method: "PATCH", body });
        s.video = result.video;
        S.emit("video-changed", result.video);
        S.toast(t(w.visibility === "scheduled" ? "stScheduledToast" : w.visibility === "draft" ? "stDraftSavedToast" : "stPublishedToast"), "success");
        d.close();
      } catch (error) {
        status.textContent = errorText(error, w.visibility === "scheduled" ? "stErrSchedule" : "stErrPublish");
        status.classList.add("is-error");
      } finally { next.disabled = false; }
    }
    function paint() {
      contentChecks?.destroy(); contentChecks = null;
      paintStepper();
      const views = [stepFile, stepDetails, stepAudience, stepElements, stepChecks, stepVisibility];
      checksHolder = w.step === 4 ? checksHolder : null;
      const content = views[w.step]();
      paintSide();
      body.replaceChildren(...[content, w.step > 0 ? side : null].filter(Boolean));
      S.setGuard(null);
    }
    if (w.session) { w.step = 1; void loadDefaults().then(paint); }
    else paint();
    d.open();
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
  const unfinished = () => [...sessions.values()].some((session) => ["preparing", "uploading", "processing"].includes(session.state));
  addEventListener("beforeunload", (event) => { if (unfinished()) { event.preventDefault(); event.returnValue = ""; } });

  S.upload = { open, resume, sessions: () => [...sessions.values()], forVideo, retry, cancel, unfinished };
})();
