/*!
 * New SuperVidPlayer Studio: processing an upload in this browser. It runs process-worker.js (WebCodecs + Mediabunny + canvas) on the
 * chosen file and keeps the server told: begin → progress → rung (the video can play) → processed (or failed).
 *   SVPBrowserProcess.supported()                     whether this browser can encode video in the page
 *   SVPBrowserProcess.run({ file, uploadId, videoId, onProgress, onInfo, onRung, onSourceProgress, onSourceSaved, signal }) → Promise<result>
 *   SVPBrowserProcess.saveSource(uploadId, file, onProgress)   keeps a copy on this device, so a closed tab can go on later;
 *                                                               onProgress(0..1) follows it, 1 when the file is ready
 */
(function () {
  "use strict";
  if (window.SVPBrowserProcess) return;
  const API = "/api/supervidplayer";
  const supported = () => typeof window.VideoEncoder === "function" && typeof window.VideoDecoder === "function" &&
    typeof window.OffscreenCanvas === "function" && typeof Worker === "function" && Boolean(navigator.storage?.getDirectory);
  const sourceWrites = new Map(), sourceProgress = new Map();
  const sourceName = id => {
    if (!/^[a-z0-9-]{1,100}$/i.test(String(id))) throw new Error("Invalid upload identifier");
    return "svp-source-" + id;
  };
  async function saveSource(uploadId, file, onProgress) {
    if (sourceWrites.has(uploadId)) {
      const saved = sourceWrites.get(uploadId);
      if (onProgress) { onProgress(sourceProgress.get(uploadId) || 0); void saved.then(() => onProgress(1)); }
      return saved;
    }
    // Told at most ten times a second
    let copied = 0, told = 0;
    const tell = (value, force) => { sourceProgress.set(uploadId, value); if (onProgress && (force || Date.now() - told > 100)) { told = Date.now(); onProgress(value); } };
    tell(0, true);
    const write = (async () => {
      if (!navigator.storage?.getDirectory || !(file instanceof Blob)) return false;
      const estimate = await navigator.storage.estimate().catch(() => ({}));
      if (estimate.quota && file.size * 1.1 > estimate.quota - (estimate.usage || 0)) return false;
      void navigator.storage.persist?.().catch(() => {});
      const root = await navigator.storage.getDirectory();
      const handle = await root.getFileHandle(sourceName(uploadId), { create: true });
      const stream = await handle.createWritable();
      const count = new TransformStream({ transform(chunk, controller) { copied += chunk.byteLength; controller.enqueue(chunk); tell(Math.min(0.99, copied / (file.size || 1))); } });
      await file.stream().pipeThrough(count).pipeTo(stream);
      return true;
      // Without room for a copy, the file the creator chose is used where it is
    })().catch(() => false).then(saved => { tell(1, true); return saved; });
    sourceWrites.set(uploadId, write);
    return write;
  }
  async function restoreSource(uploadId, { name, size, lastModified } = {}) {
    try {
      const root = await navigator.storage.getDirectory();
      const file = await (await root.getFileHandle(sourceName(uploadId))).getFile();
      if (file.size !== size) return null;
      sourceWrites.set(uploadId, Promise.resolve(true));
      return new File([file], name || file.name, { type: file.type, lastModified });
    } catch { return null; }
  }
  async function clearSource(uploadId) {
    await sourceWrites.get(uploadId);
    sourceWrites.delete(uploadId);
    sourceProgress.delete(uploadId);
    try { const root = await navigator.storage.getDirectory(); await root.removeEntry(sourceName(uploadId)); } catch { /* Optional browser storage. */ }
  }

  async function post(body) {
    const response = await fetch(API + "/uploads/browser", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(data.error || "request_failed"), { code: data.error || "request_failed", status: response.status });
    return data;
  }

  function run({ file, uploadId, videoId, onProgress = () => {}, onInfo = () => {}, onRung = () => {}, onSourceProgress, onSourceSaved = () => {}, signal }) {
    void saveSource(uploadId, file, onSourceProgress).then(onSourceSaved);
    return new Promise((resolve, reject) => {
      const worker = new Worker("/supervidplayer-new/studio-app/process-worker.js", { type: "module", name: "svp-process" });
      let settled = false, lastSent = 0, pending = Promise.resolve();
      const steps = { resolutions: 0, original: 0, pictures: 0, sound: 0 };
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        worker.terminate();
        signal?.removeEventListener("abort", abort);
        if (!error) void clearSource(uploadId);
        error ? reject(error) : resolve(value);
      };
      // Requests to the server go one at a time, in order
      const send = body => (pending = pending.then(() => post(body)));
      // A plain Error: DOMException.code is read-only
      function abort() { worker.postMessage({ type: "cancel" }); finish(Object.assign(new Error("Aborted"), { name: "AbortError", code: "cancelled" })); }
      if (signal?.aborted) return abort();
      signal?.addEventListener("abort", abort, { once: true });
      worker.onerror = event => finish(Object.assign(new Error(event.message || "worker_failed"), { code: "browser_unsupported" }));
      worker.onmessage = ({ data }) => {
        if (settled) return;
        if (data.type === "info") {
          onInfo(data.info);
          send({ action: "begin", uploadId, info: data.info }).catch(error => fail(error));
        } else if (data.type === "progress") {
          steps[data.step] = data.progress;
          onProgress(data.overall, data);
          if (Date.now() - lastSent > 2000) {
            lastSent = Date.now();
            send({ action: "progress", uploadId, overall: data.overall, steps, current: data.detail?.current || null }).catch(() => {});
          }
        } else if (data.type === "rung") {
          send({ action: "rung", uploadId, quality: data.quality }).then(result => onRung(data.quality, result.video)).catch(error => fail(error));
        } else if (data.type === "done") {
          send({ action: "processed", uploadId, result: data.result }).then(result => finish(null, { ...data.result, video: result.video })).catch(error => fail(error));
        } else if (data.type === "error") {
          fail(Object.assign(new Error(data.message), { code: data.code }));
        }
      };
      function fail(error) {
        if (error.code !== "cancelled") post({ action: "failed", uploadId, code: error.code || "process_failed" }).catch(() => {});
        finish(error);
      }
      worker.postMessage({ type: "start", file, uploadId, videoId, api: API });
    });
  }

  window.SVPBrowserProcess = Object.freeze({ supported, run, saveSource, restoreSource, clearSource });
})();
