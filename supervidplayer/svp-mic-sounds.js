/*!
 * SuperVidPlayer custom microphone sounds (Settings > Advanced > Microphone sounds).
 *   SVPMicSounds.play(cue)          plays the custom file for a cue, or the built-in sound
 *   SVPMicSounds.info(cue)          { name, type, size, updatedAt } of the custom file, or null
 *   SVPMicSounds.set(cue, file)     saves any file for a cue (kept on this device only, in IndexedDB)
 *   SVPMicSounds.clear(cue)         goes back to the built-in sound
 *   SVPMicSounds.preview(cue)       plays a cue and resolves true when it played the custom file
 * Cues: start, stop, denied, done, error. A file that the browser can't play falls back to the built-in sound.
 * Stop mixes two independent files (Stop and Denied by default) without waiting for the custom cue queue.
 * Blocked playback resolves null.
 * Nothing is uploaded: the files never leave this browser.
 */
(function () {
  "use strict";
  if (window.SVPMicSounds) return;

  const CUES = ["start", "stop", "denied", "done", "error"];
  const SLOTS = [...CUES, "stopSecond"];
  const DB_NAME = "svp-mic-sounds", STORE = "sounds";
  const cache = new Map();
  let customQueue = Promise.resolve();
  let initialized = false;
  let playingEntry = null;
  let audioContext = null;
  let decoder = null;
  let database = null;

  function open() {
    if (database) return database;
    database = new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) { reject(new Error("IndexedDB is unavailable")); return; }
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    database.catch(() => { database = null; });
    return database;
  }

  async function transaction(mode, work) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const result = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(result?.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  }

  function prepare() {
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (AudioContext) audioContext ||= new AudioContext();
      if (audioContext?.state !== "running") audioContext?.resume().catch(() => {});
    } catch { /* The browser may only support media elements. */ }
    try { window.unlockAudio?.().catch(() => {}); } catch { /* Default sounds are optional. */ }
  }

  async function decode(blob) {
    try {
      const OfflineContext = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (!OfflineContext) return null;
      decoder ||= new OfflineContext(1, 1, 44100);
      return await decoder.decodeAudioData(await blob.arrayBuffer());
    } catch { return null; }
  }

  function mediaFor(entry) {
    if (entry.audio) return entry.audio;
    entry.url = URL.createObjectURL(entry.record.blob);
    const audio = new Audio();
    audio.preload = "auto";
    audio.src = entry.url;
    entry.audio = audio;
    return audio;
  }

  function remember(cue, record) {
    const entry = { record };
    cache.set(cue, entry);
    entry.decoded = decode(record.blob).then(buffer => {
      if (!buffer && cache.get(cue) === entry) mediaFor(entry);
      return buffer;
    }).catch(() => null);
  }

  function forget(cue) {
    const entry = cache.get(cue);
    cache.delete(cue);
    if (entry !== playingEntry) disposeMedia(entry);
  }

  function disposeMedia(entry) {
    if (!entry?.audio) return;
    entry.audio.removeAttribute("src");
    entry.audio.load();
    URL.revokeObjectURL(entry.url);
  }

  const ready = (async () => {
    try {
      const db = await open();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readonly");
        const cursor = tx.objectStore(STORE).openCursor();
        cursor.onsuccess = () => {
          const item = cursor.result;
          if (!item) return;
          if (SLOTS.includes(item.key) && item.value?.blob instanceof Blob) remember(item.key, item.value);
          item.continue();
        };
        tx.oncomplete = resolve;
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    } catch { /* no storage: built-in sounds only */ }
    finally { initialized = true; }
  })();

  async function builtIn(cue) {
    const mapped = value => value === "stopSecond" ? "denied" : value;
    try { await window.playDefaultMicSound?.(Array.isArray(cue) ? cue.map(mapped) : mapped(cue)); }
    catch { /* Audio output can be unavailable. */ }
    return false;
  }

  function playBuffer(buffer, when = audioContext.currentTime) {
    return new Promise(resolve => {
      const source = audioContext.createBufferSource();
      source.buffer = buffer;
      source.connect(audioContext.destination);
      source.onended = () => { source.disconnect(); resolve(); };
      source.start(when);
    });
  }

  function playMedia(audio) {
    return new Promise((resolve, reject) => {
      const listeners = new AbortController();
      const finish = error => {
        listeners.abort();
        if (error) reject(error); else resolve();
      };
      audio.currentTime = 0;
      audio.addEventListener("ended", () => finish(), { signal: listeners.signal });
      audio.addEventListener("error", () => finish(audio.error || new Error("Audio failed")), { signal: listeners.signal });
      audio.play().catch(finish);
    });
  }

  async function playCustom(cue, entry) {
    if (cache.get(cue) !== entry) return null;
    playingEntry = entry;
    try {
      const buffer = await entry.decoded;
      if (cache.get(cue) !== entry) return null;
      if (buffer && audioContext?.state === "running") {
        await playBuffer(buffer);
      } else {
        await playMedia(mediaFor(entry));
      }
      return true;
    } catch (error) {
      if (error?.name === "AbortError" || error?.name === "NotAllowedError") return null;
      return builtIn(cue);
    } finally {
      playingEntry = null;
      if (cache.get(cue) !== entry) disposeMedia(entry);
    }
  }

  async function playStop() {
    const slots = ["stop", "stopSecond"].map(cue => ({ cue, entry: cache.get(cue) }));
    await Promise.all(slots.map(async slot => { slot.buffer = await slot.entry?.decoded; }));
    const when = audioContext?.currentTime || 0;
    const defaults = slots.filter(slot => !slot.entry).map(slot => slot.cue);
    const defaultsPlaying = defaults.length ? builtIn(defaults) : Promise.resolve(false);
    const custom = await Promise.all(slots.filter(slot => slot.entry).map(async ({ cue, entry, buffer }) => {
      let audio;
      try {
        if (buffer && audioContext?.state === "running") await playBuffer(buffer, when);
        else {
          audio = mediaFor(entry).cloneNode(true);
          await playMedia(audio);
        }
        return true;
      } catch (error) {
        if (error?.name === "AbortError" || error?.name === "NotAllowedError") return null;
        return builtIn(cue);
      } finally {
        if (audio) { audio.removeAttribute("src"); audio.load(); }
      }
    }));
    await defaultsPlaying;
    return custom.length ? custom.every(value => value === true) : false;
  }

  function play(cue) {
    if (!SLOTS.includes(cue)) return Promise.resolve(false);
    prepare();
    const playCue = () => {
      if (cue === "stop") return playStop();
      const entry = cache.get(cue);
      if (!entry) return builtIn(cue);
      const next = customQueue.then(() => playCustom(cue, entry));
      customQueue = next.catch(() => {});
      return next;
    };
    return initialized ? playCue() : ready.then(playCue);
  }

  async function set(cue, file) {
    if (!SLOTS.includes(cue) || !(file instanceof Blob)) throw new Error("Invalid microphone sound");
    const record = { name: file.name || cue, type: file.type || "", size: file.size, updatedAt: new Date().toISOString(), blob: file };
    await transaction("readwrite", store => store.put(record, cue));
    forget(cue);
    remember(cue, record);
    await cache.get(cue).decoded;
    window.dispatchEvent(new CustomEvent("svp-mic-sounds-change", { detail: { cue } }));
  }

  async function clear(cue) {
    if (!SLOTS.includes(cue)) return;
    await transaction("readwrite", store => store.delete(cue));
    forget(cue);
    window.dispatchEvent(new CustomEvent("svp-mic-sounds-change", { detail: { cue } }));
  }

  function info(cue) {
    const record = cache.get(cue)?.record;
    return record ? { name: record.name, type: record.type, size: record.size, updatedAt: record.updatedAt } : null;
  }

  window.SVPMicSounds = Object.freeze({ cues: CUES, ready, prepare, play, preview: play, set, clear, info });
})();
