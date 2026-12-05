/*
 * Munetios Meet sound manager (Munetios Meet · Ganetios Glass Audio).
 *
 * - Each sound is rendered once with Tone.js 14.8.49 (self-hosted at /tone.js) through the original
 *   processing graph in an OfflineContext, then played from that AudioBuffer. Rendering offline keeps
 *   the original notes, envelopes, reverb tails, and limiter, and means no synthesizers are created
 *   while a meeting is running: no stacking, no leaks, no CPU spikes during rapid toggling.
 * - One shared AudioContext plays interface sounds. It's separate from participant audio (which plays
 *   through media elements), is never connected to the microphone or to outgoing streams, and is never
 *   part of a recording. Starting, resuming, or failing it never touches meeting audio.
 * - The context starts only after a user gesture. Events before that are shown visually, not queued.
 * - Voices are limited, repeated events are de-duplicated, sounds in the same group replace each other
 *   with a short fade, and error and security sounds win over everything else.
 */
import { ALL_SOUNDS, buildGlassAudio, RENDER_SECONDS } from "./sound-definitions.mjs";

export const SOUND_INFO = {
  micStart: { category: "microphone", priority: 2, group: "microphone" },
  mute: { category: "microphone", priority: 2, group: "microphone" },
  unmute: { category: "microphone", priority: 2, group: "microphone" },
  didntHear: { category: "microphone", priority: 2, group: "microphone" },
  denied: { category: "errors", priority: 3, group: "microphone" },
  micError: { category: "errors", priority: 3, group: "microphone" },
  success: { category: "general", priority: 1 },
  cameraOn: { category: "camera", priority: 2, group: "camera" },
  cameraOff: { category: "camera", priority: 2, group: "camera" },
  cameraDenied: { category: "errors", priority: 3, group: "camera" },
  screenShareStart: { category: "screen", priority: 2, group: "screen" },
  screenShareStop: { category: "screen", priority: 2, group: "screen" },
  screenShareDenied: { category: "errors", priority: 3, group: "screen" },
  testAudio: { category: "general", priority: 2, group: "test" },
  meetJoin: { category: "meeting", priority: 2, group: "meeting" },
  meetLeft: { category: "meeting", priority: 2, group: "meeting" },
  meetUserJoin: { category: "participants", priority: 1, group: "participants" },
  meetUserLeft: { category: "participants", priority: 1, group: "participants" },
  error: { category: "errors", priority: 3 },
  activityStarted: { category: "activities", priority: 1, group: "activity" },
  activityEnded: { category: "activities", priority: 1, group: "activity" },
  activityUserJoined: { category: "activities", priority: 0, group: "activityPeople" },
  activityUserLeft: { category: "activities", priority: 0, group: "activityPeople" },
  activityError: { category: "errors", priority: 3, group: "activity" },
  recordingStart: { category: "recording", priority: 3, group: "recording" },
  recordingStop: { category: "recording", priority: 3, group: "recording" },
  invitationIncoming: { category: "invitations", priority: 1, group: "invitation" },
  invitationDeclined: { category: "invitations", priority: 1, group: "invitation" },
  admissionRequest: { category: "participants", priority: 2, group: "admission" },
  connectionLost: { category: "errors", priority: 3, group: "connection" },
  connectionRestored: { category: "errors", priority: 2, group: "connection" },
  handRaised: { category: "participants", priority: 1, group: "hand" },
  chatMessage: { category: "chat", priority: 0, group: "chat" },
};
export const SOUND_CATEGORIES = ["microphone", "camera", "screen", "meeting", "participants", "activities", "recording", "chat", "errors", "invitations"];
// Sounds that start the Sounds settings preview list, in the order of the original pack.
export const SOUND_ORDER = Object.keys(SOUND_INFO);

const MAX_VOICES = 4;            // simultaneous buffer voices; more than this only adds noise
const DEDUPE_MS = 180;           // the same sound twice within this window plays once
const KEY_DEDUPE_MS = 2500;      // the same event key (for example one participant joining) plays once
const OVERLAP_MS = 380;          // "Reduce overlapping sounds": quiet sounds wait for a quiet moment
const CACHE_SIZE = 14;           // rendered buffers kept in memory (about 1.7 MB each)
const FADE = 0.035;

let settings = { enabled: true, volume: 80, reduceOverlap: true, categories: Object.fromEntries(SOUND_CATEGORIES.map(c => [c, true])) };
let ctx = null, master = null, limiter = null, sinkId = "";
let tonePromise = null;
let unlocked = false;
const cache = new Map();         // id -> AudioBuffer (insertion order = least recently used first)
const rendering = new Map();     // id -> Promise<AudioBuffer>
let renderChain = Promise.resolve();
const voices = [];
const lastPlayed = new Map();
const lastKey = new Map();
const cueListeners = new Set();
let warned = false;

function warnOnce(error) {
  if (warned) return;
  warned = true;
  console.warn("Munetios Meet interface sounds are unavailable.", error?.name || error);
}

function loadTone() {
  if (window.Tone?.Offline) return Promise.resolve(window.Tone);
  tonePromise ||= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "/tone.js";
    script.async = true;
    script.onload = () => (window.Tone?.Offline ? resolve(window.Tone) : reject(new Error("ToneUnavailable")));
    script.onerror = () => { tonePromise = null; reject(new Error("ToneUnavailable")); };
    document.head.append(script);
  });
  return tonePromise;
}

function ensureContext() {
  if (ctx) return ctx;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) throw new Error("NoWebAudio");
  ctx = new AudioContextClass({ latencyHint: "interactive" });
  master = ctx.createGain();
  // A final safety limiter so overlapping buffers can never clip.
  limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -1.5;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.12;
  master.connect(limiter).connect(ctx.destination);
  applyVolume();
  if (sinkId && typeof ctx.setSinkId === "function") ctx.setSinkId(sinkId).catch(() => {});
  return ctx;
}
function applyVolume() {
  if (!master) return;
  const v = Math.max(0, Math.min(100, Number(settings.volume) || 0)) / 100;
  master.gain.setTargetAtTime(v * v, ctx.currentTime, 0.015);
}

async function resume() {
  if (!ctx) return false;
  if (ctx.state === "running") return true;
  try {
    await Promise.race([ctx.resume(), new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 800))]);
  } catch { /* stays suspended until the next gesture */ }
  return ctx.state === "running";
}

function render(id) {
  if (cache.has(id)) {
    const buffer = cache.get(id);
    cache.delete(id); cache.set(id, buffer);
    return Promise.resolve(buffer);
  }
  if (rendering.has(id)) return rendering.get(id);
  const job = renderChain.then(async () => {
    const Tone = await loadTone();
    const temporary = [];
    let glass = null;
    const result = await Tone.Offline(async () => {
      glass = buildGlassAudio(Tone, nodes => temporary.push(...nodes));
      await glass.ready;
      ALL_SOUNDS[id](0, glass.kit);
    }, RENDER_SECONDS, 2, ensureContext().sampleRate);
    temporary.forEach(node => { try { node.dispose(); } catch { /* already disposed */ } });
    glass?.dispose();
    return trim(result.get());
  });
  renderChain = job.catch(() => {});
  rendering.set(id, job);
  job.then(buffer => {
    cache.set(id, buffer);
    while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
  }, () => {}).finally(() => rendering.delete(id));
  return job;
}

// Removes the silent end of a rendered sound (below -80 dBFS) to save memory. The audible tail is kept.
function trim(buffer) {
  const threshold = 1e-4;
  let last = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = data.length - 1; i > last; i--) if (Math.abs(data[i]) > threshold) { last = i; break; }
  }
  const length = Math.min(buffer.length, last + Math.round(buffer.sampleRate * 0.05));
  if (length >= buffer.length - 1) return buffer;
  const out = new AudioBuffer({ length, numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate });
  for (let c = 0; c < buffer.numberOfChannels; c++) out.copyToChannel(buffer.getChannelData(c).subarray(0, length), c);
  return out;
}

function fadeOut(voice) {
  if (voice.stopping) return;
  voice.stopping = true;
  try {
    const t = ctx.currentTime;
    voice.gain.gain.cancelScheduledValues(t);
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, t);
    voice.gain.gain.linearRampToValueAtTime(0, t + FADE);
    voice.source.stop(t + FADE + 0.01);
  } catch { /* already stopped */ }
}

function startVoice(id, buffer) {
  const info = SOUND_INFO[id] || { priority: 1 };
  const now = performance.now();
  for (const voice of voices) if (info.group && voice.group === info.group && !voice.stopping) fadeOut(voice);
  const active = voices.filter(v => !v.stopping);
  if (active.length >= MAX_VOICES) {
    const victim = active.filter(v => v.priority <= info.priority).sort((a, b) => a.priority - b.priority || a.started - b.started)[0];
    if (!victim) return;
    fadeOut(victim);
  }
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const gain = ctx.createGain();
  source.connect(gain).connect(master);
  const voice = { id, source, gain, priority: info.priority, group: info.group || null, started: now, stopping: false };
  voices.push(voice);
  source.onended = () => {
    try { source.disconnect(); gain.disconnect(); } catch { /* disconnected */ }
    const index = voices.indexOf(voice);
    if (index >= 0) voices.splice(index, 1);
  };
  source.start();
}

function allowed(id) {
  const info = SOUND_INFO[id];
  if (!info || !settings.enabled) return false;
  if (info.category === "general") return true;
  return settings.categories?.[info.category] !== false;
}

export const sounds = {
  configure(next = {}) {
    settings = { ...settings, ...next, categories: { ...settings.categories, ...(next.categories || {}) } };
    applyVolume();
  },
  get settings() { return structuredClone(settings); },
  get unlocked() { return unlocked; },
  // Call from a user gesture (click, key press). Safe to call many times.
  unlock() {
    try {
      ensureContext();
      if (ctx.state !== "running") void ctx.resume().catch(() => {});
      if (!unlocked) {
        unlocked = true;
        const warm = ["micStart", "mute", "unmute", "cameraOn", "cameraOff", "meetJoin", "meetUserJoin", "meetUserLeft", "chatMessage", "error"];
        const idle = window.requestIdleCallback || (fn => setTimeout(fn, 200));
        const next = () => { const id = warm.shift(); if (!id) return; render(id).catch(warnOnce).finally(() => idle(next)); };
        idle(next);
      }
    } catch (error) { warnOnce(error); }
  },
  // Plays a sound for an event that really happened. Returns true when it was played.
  async play(id, { key = "", force = false } = {}) {
    if (!ALL_SOUNDS[id]) return false;
    const info = SOUND_INFO[id];
    const at = performance.now();
    for (const listener of cueListeners) { try { listener({ id, category: info.category, priority: info.priority }); } catch { /* listener errors never stop sounds */ } }
    if (!force && !allowed(id)) return false;
    if (!unlocked || !ctx) return false;
    if (!force && at - (lastPlayed.get(id) || -Infinity) < DEDUPE_MS) return false;
    if (key) {
      const k = id + ":" + key;
      if (!force && at - (lastKey.get(k) || -Infinity) < KEY_DEDUPE_MS) return false;
      lastKey.set(k, at);
      if (lastKey.size > 200) for (const [name, time] of lastKey) if (at - time > KEY_DEDUPE_MS) lastKey.delete(name);
    }
    if (!force && settings.reduceOverlap && info.priority <= 1 && voices.some(v => !v.stopping && at - v.started < OVERLAP_MS)) return false;
    lastPlayed.set(id, at);
    try {
      const [buffer, running] = await Promise.all([render(id), resume()]);
      if (!running) return false;
      // A sound that took too long to prepare is no longer about "now": skip it rather than play late.
      if (performance.now() - at > 1500 && !force) return false;
      startVoice(id, buffer);
      return true;
    } catch (error) {
      warnOnce(error);
      return false;
    }
  },
  preview(id) { this.unlock(); return this.play(id, { force: true }); },
  onCue(listener) { cueListeners.add(listener); return () => cueListeners.delete(listener); },
  async setOutputDevice(deviceId) {
    sinkId = deviceId || "";
    if (ctx && typeof ctx.setSinkId === "function") { try { await ctx.setSinkId(sinkId); } catch { /* keeps the current output */ } }
  },
  canChooseOutput: () => typeof (window.AudioContext && AudioContext.prototype.setSinkId) === "function",
  stats: () => ({ voices: voices.length, cached: cache.size, state: ctx?.state || "none" }),
};
