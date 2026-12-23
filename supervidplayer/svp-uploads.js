/*!
 * SuperVidPlayer uploads (svp-uploads.js): one manager for the whole app, so uploads keep going while you move
 * between pages or edit the video in the upload dialog.
 *   SVPUploads.start(file, channelId)  pause(id)  resume(id, file?)  cancel(id)  dismiss(id)  list()  find(videoId)
 * Speed: chunks are sent in parallel (the server accepts them in any order), the chunk size grows with the file
 * (8, 16 or 32 MiB), and the number of parts in flight adapts to the connection: it grows while chunks go through
 * quickly and shrinks after errors. Each chunk carries its SHA-256; a failed chunk is retried alone with backoff.
 * Resume: browser-processed sources are retained in private browser storage when available. Otherwise, choosing
 * the same file (checked by its fingerprint) resumes an unfinished upload.
 */
(function () {
  "use strict";
  if (window.SVPUploads) return;
  const ui = window.MunetiosExpressive;
  const MIB = 1024 * 1024;
  const CHUNK = 8 * MIB;
  const MIN_PARALLEL = 1, START_PARALLEL = 3, MAX_PARALLEL = 6;
  const extensions = ["mp4", "webm", "mov", "mkv", "avi", "mpeg", "mpg", "m4v"];
  const storageKey = "svp-uploads";
  const uploads = new Map();
  let emitQueued = false;
  // Progress events arrive many times per second; listeners are told at most once per frame
  const emit = () => {
    if (emitQueued) return;
    emitQueued = true;
    requestAnimationFrame(() => { emitQueued = false; document.dispatchEvent(new CustomEvent("svp-uploads-change")); });
  };
  const emitNow = () => { emitQueued = false; document.dispatchEvent(new CustomEvent("svp-uploads-change")); };
  const hex = buffer => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, "0")).join("");
  const Op = window.SVPErrors.OperationError;
  const wait = (ms, signal) => new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(timer); reject(new DOMException("Aborted", "AbortError")); }, { once: true });
  });
  // Bigger files get a bigger chunk grid: fewer requests and less overhead per byte
  const chunkSizeFor = size => size > 2048 * MIB ? 32 * MIB : size > 256 * MIB ? 16 * MIB : CHUNK;

  function remember() {
    try {
      localStorage.setItem(storageKey, JSON.stringify([...uploads.values()].filter(item => !["complete", "cancelled"].includes(item.state) && item.id)
        .map(({ id, videoId, channelId, fileName, size, fingerprint, lastModified, mode, state }) => ({ id, videoId, channelId, fileName, size, fingerprint, lastModified, mode, state }))));
    } catch { /* recovery is optional */ }
  }
  // Fingerprint: size, name, modified time, and the first and last 2 MiB (fast even for very large files)
  async function fingerprint(file) {
    const head = await file.slice(0, 2 * MIB).arrayBuffer();
    const tail = await file.slice(Math.max(0, file.size - 2 * MIB)).arrayBuffer();
    const meta = new TextEncoder().encode(file.size + "|" + file.name + "|" + file.lastModified);
    const joined = new Uint8Array(meta.length + head.byteLength + tail.byteLength);
    joined.set(meta, 0); joined.set(new Uint8Array(head), meta.length); joined.set(new Uint8Array(tail), meta.length + head.byteLength);
    return hex(await crypto.subtle.digest("SHA-256", joined));
  }
  function validFile(file) { return file && file.size > 0 && extensions.includes(String(file.name).split(".").pop().toLowerCase()); }

  // Server state: `received` is the contiguous prefix, `chunks` the finished chunk indexes after it
  function applyServer(item, data) {
    item.chunkSize = data.chunkSize || item.chunkSize || CHUNK;
    item.confirmed = Math.max(item.confirmed || 0, Number(data.received) || 0);
    item.done = new Set((data.chunks || []).filter(Number.isSafeInteger));
    for (let index = 0; index * item.chunkSize < item.confirmed; index++) item.done.add(index);
    updateReceived(item);
  }
  const chunkLength = (item, index) => Math.min(item.chunkSize, item.size - index * item.chunkSize);
  function updateReceived(item) {
    let bytes = 0;
    for (const index of item.done || []) bytes += chunkLength(item, index);
    for (const loaded of item.inFlight?.values() || []) bytes += loaded;
    item.received = Math.min(item.size, bytes);
  }

  async function start(file, channelId, { allowDuplicate = false } = {}) {
    if (!validFile(file)) throw new Op("upload", { code: "invalid_file" });
    const local = { localId: crypto.randomUUID(), file, channelId, fileName: file.name, size: file.size, lastModified: file.lastModified, received: 0, state: "preparing", speed: 0, parallel: 0, startedAt: Date.now() };
    uploads.set(local.localId, local);
    emitNow();
    try {
      local.fingerprint = await fingerprint(file);
      const created = await window.SVPApi.request("createDraft", "/uploads", { method: "POST", body: { action: "create", channelId, fileName: file.name, size: file.size, contentType: file.type || "", fingerprint: local.fingerprint, ...(window.SVPBrowserProcess?.supported() ? { processing: "browser" } : {}), lastModified: file.lastModified, allowDuplicate, chunkSize: chunkSizeFor(file.size) } });
      if (created.duplicate) {
        uploads.delete(local.localId);
        emitNow();
        return { duplicate: true, videoId: created.videoId, title: created.title };
      }
      uploads.delete(local.localId);
      const active = uploads.get(created.id);
      if (active?.running) { emitNow(); return { upload: active }; }
      Object.assign(local, { id: created.id, videoId: created.videoId, state: "uploading", resumed: Boolean(created.resumed), mode: created.mode || null });
      applyServer(local, created);
      uploads.set(local.id, local);
      remember();
      emitNow();
      void (local.mode === "browser" ? browserPump(local) : pump(local));
      return { upload: local };
    } catch (error) {
      local.state = "failed";
      local.errorKey = error.status === 401 || error.status === 403 ? "errUpload" : error.messageKey === "errCreateDraft" && error.status ? "errCreateDraft" : "errUpload";
      local.error = error;
      emitNow();
      throw error;
    }
  }

  async function sync(item) {
    const data = await window.SVPApi.request("uploadResume", "/uploads?" + new URLSearchParams({ uploadId: item.id }));
    applyServer(item, data);
    if (data.state !== "uploading") item.state = data.state === "complete" ? "complete" : "failed";
    return data;
  }

  // One PUT with upload progress (XMLHttpRequest reports bytes sent; fetch can't yet)
  function put(item, offset, bytes, digest, signal, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", "/api/supervidplayer/uploads?" + new URLSearchParams({ uploadId: item.id, offset: String(offset) }));
      xhr.withCredentials = true;
      xhr.setRequestHeader("Content-Type", "application/octet-stream");
      xhr.setRequestHeader("X-Chunk-SHA256", digest);
      xhr.upload.onprogress = event => onProgress(event.loaded);
      const abort = () => xhr.abort();
      signal.addEventListener("abort", abort, { once: true });
      const done = () => signal.removeEventListener("abort", abort);
      xhr.onload = () => {
        done();
        let data = null;
        try { data = JSON.parse(xhr.responseText); } catch { /* no body */ }
        if (xhr.status >= 200 && xhr.status < 300) { resolve(data || {}); return; }
        const error = new Op("uploadChunks", { status: xhr.status, code: data?.error || "" });
        error.data = data;
        reject(error);
      };
      xhr.onerror = () => { done(); reject(new Op("uploadChunks", { code: navigator.onLine === false ? "offline" : "network" })); };
      xhr.onabort = () => { done(); reject(new DOMException("Aborted", "AbortError")); };
      xhr.send(bytes);
    });
  }

  async function sendChunk(item, index, signal) {
    const offset = index * item.chunkSize;
    const bytes = await item.file.slice(offset, offset + chunkLength(item, index)).arrayBuffer();
    const digest = hex(await crypto.subtle.digest("SHA-256", bytes));
    let last;
    for (let attempt = 0; attempt < 6; attempt++) {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      try {
        const begun = performance.now();
        const result = await put(item, offset, bytes, digest, signal, loaded => { item.inFlight.set(index, loaded); updateReceived(item); emit(); });
        item.inFlight.delete(index);
        return { result, seconds: (performance.now() - begun) / 1000 };
      } catch (error) {
        item.inFlight.delete(index);
        updateReceived(item);
        if (error.name === "AbortError") throw error;
        last = error;
        if ([401, 403, 404].includes(error.status) || error.code === "invalid_file") throw error;
        if (error.status === 409) {
          const state = await sync(item);
          if (state.state !== "uploading") throw error;
          if (item.done.has(index)) return { result: state, seconds: 0 };
        }
        // Fewer parts at once after an error, then exponential backoff with jitter (0.8 s, 1.6 s, 3.2 s, …)
        item.parallel = Math.max(MIN_PARALLEL, Math.floor(item.parallel / 2));
        await wait(800 * 2 ** attempt + Math.random() * 400, signal);
        if (navigator.onLine === false) await new Promise((resolve, reject) => {
          const back = () => { signal.removeEventListener("abort", stop); resolve(); };
          const stop = () => { removeEventListener("online", back); reject(new DOMException("Aborted", "AbortError")); };
          addEventListener("online", back, { once: true });
          signal.addEventListener("abort", stop, { once: true });
        });
      }
    }
    throw last;
  }

  async function pump(item) {
    if (item.running) return;
    item.running = true;
    item.controller = new AbortController();
    item.inFlight = new Map();
    item.state = "uploading"; item.errorKey = null;
    item.parallel ||= START_PARALLEL;
    emitNow();
    const signal = item.controller.signal;
    const total = Math.ceil(item.size / item.chunkSize);
    const queue = [];
    for (let index = 0; index < total; index++) if (!item.done.has(index)) queue.push(index);
    // Speed: a rolling window over the bytes that went out (including parts still in flight)
    const samples = [{ at: performance.now(), bytes: item.received }];
    const meter = setInterval(() => {
      const now = performance.now();
      samples.push({ at: now, bytes: item.received });
      while (samples.length > 2 && now - samples[0].at > 8000) samples.shift();
      const first = samples[0], seconds = (now - first.at) / 1000;
      if (seconds > 0.6) item.speed = Math.max(0, (item.received - first.bytes) / seconds);
      emit();
    }, 500);
    let failure = null, active = 0;
    try {
      await new Promise(resolve => {
        const launch = () => {
          if (failure || signal.aborted) { if (!active) resolve(); return; }
          // Memory stays bounded: very large chunks run at most 4 at a time
          while (active < Math.min(item.parallel, item.chunkSize >= 32 * MIB ? 4 : MAX_PARALLEL) && queue.length) {
            const index = queue.shift();
            active++;
            sendChunk(item, index, signal).then(({ result, seconds }) => {
              item.done.add(index);
              if (Number.isFinite(result?.received)) item.confirmed = Math.max(item.confirmed || 0, result.received);
              updateReceived(item);
              // Fast chunks mean the connection has room: add a part (adaptive concurrency)
              if (seconds && seconds < 6 && item.parallel < MAX_PARALLEL) item.parallel++;
              else if (seconds > 20 && item.parallel > 2) item.parallel--;
            }).catch(error => { failure ||= error; }).finally(() => {
              active--;
              item.activeParts = active;
              emit();
              if (!queue.length && !active) resolve(); else launch();
            });
          }
          item.activeParts = active;
          if (!queue.length && !active) resolve();
        };
        launch();
      });
      if (signal.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError");
      if (failure) throw failure;
      item.state = "finishing";
      item.speed = 0;
      emitNow();
      const { video } = await window.SVPApi.request("upload", "/uploads", { method: "POST", body: { action: "complete", uploadId: item.id } });
      item.state = "complete";
      item.received = item.size;
      item.video = video;
      item.file = null;
      remember();
      ui.toast(ui.t("uploadDone", { title: video.title }), { icon: "circle-check", type: "success" });
    } catch (error) {
      if (error.name === "AbortError") { if (item.state !== "cancelled") item.state = "paused"; }
      else if (item.state !== "cancelled") {
        item.state = "failed";
        item.error = error;
        // Upload chunks and completion each have their own wording (also for expired sessions)
        item.errorKey = error.code === "file_too_large" ? "errVideoTooLarge" : error.code === "invalid_video" || error.code === "invalid_file" ? "errProcess" : error.operation === "uploadChunks" ? (error.status ? "errUploadChunks" : "errUpload") : "errUpload";
      }
    } finally {
      clearInterval(meter);
      item.running = false;
      item.speed = 0;
      item.activeParts = 0;
      item.inFlight.clear();
      updateReceived(item);
      emitNow();
    }
  }

  // Browser processing (svp-browser-process.js): this device encodes every quality, the original-quality MP4,
  // thumbnails and the storyboard with WebCodecs + Mediabunny, and sends each file as it is made. Progress covers
  // the whole job; pausing stops it and resuming starts the file again (finished files are simply sent again).
  async function browserPump(item) {
    if (item.running) return;
    item.running = true;
    item.controller = new AbortController();
    item.inFlight = new Map();
    item.state = "uploading"; item.errorKey = null; item.processingInBrowser = true;
    item.sourceReady = true; item.processingProgress = 0;
    remember();
    emitNow();
    try {
      const result = await window.SVPBrowserProcess.run({
        file: item.file, uploadId: item.id, videoId: item.videoId, signal: item.controller.signal,
        onProgress: overall => { item.processingProgress = Math.max(0, Math.min(1, overall)); emit(); },
        onSourceSaved: saved => { item.sourceSaved = saved; emit(); },
        onRung: (quality, video) => { item.playable = true; if (video) item.video = video; emit(); },
      });
      item.state = "complete";
      item.processingProgress = 1;
      item.received = item.size;
      item.video = result.video;
      item.file = null;
      remember();
      ui.toast(ui.t("uploadDone", { title: result.video?.title || item.fileName }), { icon: "circle-check", type: "success" });
    } catch (error) {
      if (error.name === "AbortError" || error.code === "cancelled") { if (item.state !== "cancelled") item.state = "paused"; }
      else if (item.state !== "cancelled") {
        item.state = "failed";
        item.error = error;
        item.errorKey = error.code === "browser_unsupported" || error.code === "encode_unsupported" ? "errBrowserProcess" : error.code === "invalid_video" ? "errProcess" : "errUpload";
      }
    } finally {
      item.running = false;
      item.speed = 0;
      item.activeParts = 0;
      remember();
      emitNow();
    }
  }

  function pause(id) { const item = uploads.get(id); if (item?.running) item.controller.abort(); }
  async function resume(id, file) {
    const item = uploads.get(id);
    if (!item || item.running) return;
    if (file) {
      if (!validFile(file) || file.size !== item.size || await fingerprint(file) !== item.fingerprint) throw new Op("uploadResume", { code: "different_file" });
      item.file = file;
    }
    if (!item.file) { item.state = "needs-file"; emitNow(); return; }
    let status;
    try { status = await sync(item); } catch (error) { item.state = "failed"; item.errorKey = "errUploadResume"; emitNow(); throw error; }
    if (status.state === "complete") { item.file = null; remember(); emitNow(); return; }
    if (status.state !== "uploading") { item.errorKey = "errUploadResume"; emitNow(); return; }
    void (item.mode === "browser" ? browserPump(item) : pump(item));
  }
  async function cancel(id) {
    const item = uploads.get(id);
    if (!item || ["finishing", "complete"].includes(item.state)) return;
    const previous = item.state;
    item.state = "cancelled";
    if (item.running) item.controller.abort();
    if (item.id) {
      try { await window.SVPApi.request("upload", "/uploads", { method: "POST", body: { action: "cancel", uploadId: item.id } }); }
      catch (error) { item.state = previous === "uploading" ? "paused" : previous; emitNow(); throw error; }
    }
    uploads.delete(id);
    if (item.mode === "browser") void window.SVPBrowserProcess.clearSource(id);
    remember();
    emitNow();
  }
  function dismiss(id) { uploads.delete(id); remember(); emitNow(); }
  const list = () => [...uploads.values()];
  const find = videoId => list().find(item => item.videoId !== undefined && String(item.videoId) === String(videoId)) || null;
  const active = () => list().some(item => ["preparing", "uploading", "finishing"].includes(item.state));

  // Recovery: unfinished uploads from earlier visits (this browser) that the server still has
  async function recover() {
    let saved = [];
    try { saved = JSON.parse(localStorage.getItem(storageKey)) || []; } catch { saved = []; }
    if (!saved.length || !window.SVPSettings.getAccountId()) return;
    try {
      const { uploads: open } = await window.SVPApi.request("uploadResume", "/uploads?mine=1");
      for (const entry of saved) {
        const server = open.find(item => item.id === entry.id);
        if (!server || uploads.has(entry.id)) continue;
        const file = entry.mode === "browser" ? await window.SVPBrowserProcess?.restoreSource(entry.id, { name: entry.fileName, size: entry.size, lastModified: entry.lastModified }) : null;
        const item = { ...entry, state: file ? "paused" : "needs-file", speed: 0, file, autoResume: file && entry.state === "uploading" };
        applyServer(item, server);
        uploads.set(entry.id, item);
      }
      remember();
      emitNow();
      for (const item of uploads.values()) if (item.autoResume && !item.running && item.state === "paused") { item.autoResume = false; await browserPump(item); }
    } catch { /* the upload dialog offers recovery again later */ }
  }
  window.SVPSettings?.ready?.then(recover);
  // Accidental closure: the browser asks before leaving while an upload is running (progress is kept either way)
  addEventListener("beforeunload", event => { if (active()) { event.preventDefault(); event.returnValue = ""; } });
  addEventListener("online", () => {
    for (const item of uploads.values()) {
      if (item.id && item.state === "failed" && item.file && !item.errorKey?.startsWith("errProcess")) void resume(item.id).catch(() => {});
    }
  });

  window.SVPUploads = Object.freeze({ start, pause, resume, cancel, dismiss, list, find, active, recover, extensions, validFile });
})();
