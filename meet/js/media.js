// Local camera, microphone, and screen for Munetios Meet.
// - Permissions are requested only when someone turns a device on.
// - The microphone runs through its own small audio graph (input volume, push-to-talk, level meter).
//   That graph is separate from interface sounds, which can never reach the outgoing microphone track.
// - Every track is stopped as soon as it isn't needed.
import { VideoEffects } from "./effects.js";

const RESOLUTIONS = { auto: { width: 1280, height: 720 }, "360": { width: 640, height: 360 }, "720": { width: 1280, height: 720 }, "1080": { width: 1920, height: 1080 } };

export function mediaSupported() {
  return Boolean(navigator.mediaDevices?.getUserMedia && window.RTCPeerConnection);
}
export const screenShareSupported = () => Boolean(navigator.mediaDevices?.getDisplayMedia);

// Maps getUserMedia errors to a reason the interface can explain.
export function mediaErrorReason(error) {
  switch (error?.name) {
    case "NotAllowedError": case "PermissionDeniedError": case "SecurityError": return "denied";
    case "NotFoundError": case "DevicesNotFoundError": case "OverconstrainedError": return "notFound";
    case "NotReadableError": case "TrackStartError": case "AbortError": return "inUse";
    default: return "failed";
  }
}

export async function permissionState(name) {
  try { return (await navigator.permissions.query({ name })).state; } catch { return "prompt"; }
}

export class LocalMedia extends EventTarget {
  constructor(prefs) {
    super();
    this.prefs = prefs;
    this.micRaw = null;           // track from getUserMedia
    this.micTrack = null;         // processed outgoing track
    this.camRaw = null;
    this.camTrack = null;         // outgoing (effects applied)
    this.screenStream = null;
    this.micEnabled = false;
    this.camEnabled = false;
    this.pttHeld = false;
    this.audio = null;            // { ctx, source, gain, analyser, destination }
    this.effects = new VideoEffects({
      onSlow: () => this.emit("effectsSlow"),
      onError: () => { this.emit("effectsFailed"); void this.restartCameraWithoutEffects(); },
    });
    this.devices = { audioinput: [], audiooutput: [], videoinput: [] };
    this.onDeviceChange = () => void this.refreshDevices(true);
    navigator.mediaDevices?.addEventListener?.("devicechange", this.onDeviceChange);
  }
  emit(type, detail = {}) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  async refreshDevices(changed = false) {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const next = { audioinput: [], audiooutput: [], videoinput: [] };
      for (const d of list) if (next[d.kind] && d.deviceId) next[d.kind].push({ id: d.deviceId, label: d.label, group: d.groupId });
      const before = this.devices;
      this.devices = next;
      if (changed) {
        const added = kind => next[kind].filter(d => !before[kind].some(b => b.id === d.id));
        this.emit("devices", { added: [...added("audioinput"), ...added("videoinput"), ...added("audiooutput")] });
      }
    } catch { /* no device list */ }
    return this.devices;
  }

  audioConstraints(deviceId) {
    const a = this.prefs.audio;
    return {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      echoCancellation: a.echoCancellation, noiseSuppression: a.noiseSuppression, autoGainControl: a.autoGainControl,
      channelCount: { ideal: 1 }, sampleRate: { ideal: 48000 },
    };
  }
  videoConstraints(deviceId, facingMode) {
    const v = this.prefs.video;
    const low = this.prefs.advanced.lowBandwidth;
    const size = low ? RESOLUTIONS["360"] : RESOLUTIONS[v.sendResolution] || RESOLUTIONS.auto;
    return {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      facingMode: !deviceId && facingMode ? { ideal: facingMode } : undefined,
      width: { ideal: size.width }, height: { ideal: size.height },
      frameRate: { ideal: low ? 15 : v.frameRate, max: 30 },
      aspectRatio: { ideal: 16 / 9 },
    };
  }

  /* ---------------------------------------------------------------- microphone */
  async startMic(deviceId = this.prefs.audio.micId) {
    let raw;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: this.audioConstraints(deviceId) });
      raw = stream.getAudioTracks()[0];
    } catch (error) {
      // A saved device that's gone: fall back to the default microphone once.
      if (deviceId && mediaErrorReason(error) === "notFound") return this.startMic("");
      throw error;
    }
    this.stopMicTracks();
    this.micRaw = raw;
    raw?.addEventListener("ended", () => { if (this.micRaw === raw) { this.emit("deviceLost", { kind: "audioinput" }); } });
    if (!raw || raw.readyState !== "live") { this.stopMicTracks(); throw new DOMException("No live microphone track", "NotReadableError"); }
    this.micTrack = raw;
    try { this.buildAudioGraph(raw); } catch { this.teardownAudioGraph(); this.micTrack = raw; }
    this.micEnabled = true;
    this.applyMicGate();
    await this.refreshDevices();
    this.emit("micTrack", { track: this.micTrack });
    return this.micTrack;
  }
  buildAudioGraph(raw) {
    this.teardownAudioGraph();
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioContextClass({ latencyHint: "interactive" });
    const source = ctx.createMediaStreamSource(new MediaStream([raw]));
    const gain = ctx.createGain();
    gain.gain.value = this.prefs.audio.inputVolume / 100;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.3;
    const destination = ctx.createMediaStreamDestination();
    source.connect(gain);
    gain.connect(analyser);
    gain.connect(destination);
    this.audio = { ctx, source, gain, analyser, destination, data: new Float32Array(analyser.fftSize) };
    const processed = destination.stream.getAudioTracks()[0];
    const sync = () => {
      if (this.audio?.ctx !== ctx || this.micRaw !== raw) return;
      const next = ctx.state === "running" && processed?.readyState === "live" ? processed : raw;
      if (this.micTrack !== next) {
        this.micTrack = next;
        this.applyMicGate();
        this.emit("micTrack", { track: next });
      }
    };
    ctx.addEventListener("statechange", sync);
    sync();
    if (ctx.state !== "running") void ctx.resume().then(sync).catch(() => {});
  }
  teardownAudioGraph() {
    if (!this.audio) return;
    try { this.audio.source.disconnect(); this.audio.gain.disconnect(); } catch { /* disconnected */ }
    const graph = this.audio;
    this.audio = null;
    graph.destination.stream.getTracks().forEach(track => track.stop());
    void graph.ctx.close().catch(() => {});
  }
  setInputVolume(value) { if (this.audio) this.audio.gain.gain.setTargetAtTime(value / 100, this.audio.ctx.currentTime, 0.02); }
  // Mic level from 0 to 1 (raw input, before muting, so "you're muted" hints can use it).
  level() {
    if (!this.audio) return 0;
    const { analyser, data } = this.audio;
    analyser.getFloatTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
    return Math.min(1, Math.sqrt(sum / data.length) * 4);
  }
  setMicEnabled(enabled) { this.micEnabled = enabled; this.applyMicGate(); if (enabled && this.audio?.ctx.state !== "running") void this.audio?.ctx.resume().catch(() => {}); }
  setPushToTalk(held) { this.pttHeld = held; this.applyMicGate(); }
  applyMicGate() {
    if (!this.micTrack) return;
    const ptt = this.prefs.audio.pushToTalk;
    const enabled = ptt ? this.pttHeld : this.micEnabled;
    if (this.micRaw) this.micRaw.enabled = this.micTrack === this.micRaw ? enabled : true;
    this.micTrack.enabled = enabled;
  }
  get micLive() { return Boolean(this.micTrack?.readyState === "live" && this.micTrack.enabled); }
  async applyAudioProcessing() {
    if (!this.micRaw) return;
    try { await this.micRaw.applyConstraints(this.audioConstraints(this.prefs.audio.micId)); }
    catch { await this.startMic(this.prefs.audio.micId); }
  }
  stopMicTracks() {
    this.teardownAudioGraph();
    try { this.micRaw?.stop(); } catch { /* stopped */ }
    try { this.micTrack?.stop(); } catch { /* stopped */ }
    this.micRaw = null;
    this.micTrack = null;
  }
  stopMic() {
    this.stopMicTracks();
    this.micEnabled = false;
    this.emit("micTrack", { track: null });
  }

  /* ---------------------------------------------------------------- camera */
  async startCamera(deviceId = this.prefs.video.cameraId, facingMode = this.prefs.video.facingMode) {
    let raw;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: this.videoConstraints(deviceId, facingMode) });
      raw = stream.getVideoTracks()[0];
    } catch (error) {
      if (deviceId && mediaErrorReason(error) === "notFound") return this.startCamera("", facingMode);
      throw error;
    }
    if (!raw || raw.readyState !== "live") throw new DOMException("No live camera track", "NotReadableError");
    try { raw.contentHint = "motion"; } catch { /* unsupported */ }
    this.stopCameraTracks();
    this.camRaw = raw;
    raw.addEventListener("ended", () => { if (this.camRaw === raw) this.emit("deviceLost", { kind: "videoinput" }); });
    this.camEnabled = true;
    this.camTrack = raw;
    this.emit("camTrack", { track: raw });
    const processed = await this.processCamera(raw);
    if (this.camRaw !== raw) { if (processed !== raw) processed?.stop(); return this.camTrack; }
    this.camTrack = processed?.readyState === "live" ? processed : raw;
    this.emit("camTrack", { track: this.camTrack });
    await this.refreshDevices();
    return this.camTrack;
  }
  async processCamera(raw) {
    const options = await this.effectOptions();
    if (!this.effects.needsProcessing(options)) return raw;
    try { return await this.effects.start(raw, options); }
    catch { this.emit("effectsFailed"); return raw; }
  }
  async effectOptions() {
    const v = this.prefs.video;
    let image = null;
    if (v.background === "image") { const { loadFile } = await import("./effects.js"); image = await loadFile("background:custom"); }
    return { background: v.background === "image" && !image ? "none" : v.background, image, lighting: v.lighting };
  }
  async applyEffects() {
    if (!this.camRaw) return this.camTrack;
    const options = await this.effectOptions();
    const wasProcessed = this.camTrack !== this.camRaw;
    if (wasProcessed && this.effects.needsProcessing(options)) { await this.effects.update(options); return this.camTrack; }
    if (wasProcessed) this.effects.stop();
    this.camTrack = await this.processCamera(this.camRaw);
    this.emit("camTrack", { track: this.camTrack });
    return this.camTrack;
  }
  async restartCameraWithoutEffects() {
    if (!this.camRaw) return;
    this.effects.stop();
    this.camTrack = this.camRaw;
    this.emit("camTrack", { track: this.camTrack });
  }
  // Switches between the front and rear cameras on phones.
  async flipCamera() {
    const next = this.prefs.video.facingMode === "environment" ? "user" : "environment";
    this.prefs.video.facingMode = next;
    return this.startCamera("", next);
  }
  hasMultipleCameras() { return this.devices.videoinput.length > 1; }
  stopCameraTracks() {
    this.effects.stop();
    try { this.camRaw?.stop(); } catch { /* stopped */ }
    if (this.camTrack && this.camTrack !== this.camRaw) { try { this.camTrack.stop(); } catch { /* stopped */ } }
    this.camRaw = null;
    this.camTrack = null;
  }
  stopCamera() {
    this.stopCameraTracks();
    this.camEnabled = false;
    this.emit("camTrack", { track: null });
  }

  /* ---------------------------------------------------------------- screen */
  async startScreen({ audio = true, quality = "detail" } = {}) {
    const frameRate = quality === "motion" ? 30 : 15;
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: frameRate, max: 30 }, width: { max: 2560 }, height: { max: 1440 } },
      audio: audio ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : false,
      systemAudio: audio ? "include" : "exclude",
      selfBrowserSurface: "exclude",
      surfaceSwitching: "include",
      monitorTypeSurfaces: "include",
    });
    const video = stream.getVideoTracks()[0];
    try { video.contentHint = quality === "motion" ? "motion" : "detail"; } catch { /* unsupported */ }
    this.stopScreen(false);
    this.screenStream = stream;
    // Stopping from the browser's own "Stop sharing" bar ends the track: treat it like the Stop button.
    video.addEventListener("ended", () => { if (this.screenStream === stream) this.stopScreen(true); });
    this.emit("screen", { stream, active: true });
    return stream;
  }
  get screenVideo() { return this.screenStream?.getVideoTracks()[0] || null; }
  get screenAudio() { return this.screenStream?.getAudioTracks()[0] || null; }
  stopScreen(notify = true) {
    if (!this.screenStream) return;
    const stream = this.screenStream;
    this.screenStream = null;
    stream.getTracks().forEach(track => { try { track.stop(); } catch { /* stopped */ } });
    if (notify) this.emit("screen", { stream: null, active: false });
  }

  stopAll() {
    this.stopMic();
    this.stopCamera();
    this.stopScreen(false);
  }
  destroy() {
    this.stopAll();
    navigator.mediaDevices?.removeEventListener?.("devicechange", this.onDeviceChange);
  }
}

// Plays a short test tone on the chosen speaker through a media element, like participant audio does.
export async function playSpeakerTest(sinkId, volume = 1) {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  const ctx = new AudioContextClass();
  const destination = ctx.createMediaStreamDestination();
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((frequency, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = frequency;
    const at = ctx.currentTime + i * 0.16;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.25, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.4);
    osc.connect(gain).connect(destination);
    osc.start(at);
    osc.stop(at + 0.45);
  });
  const audio = new Audio();
  audio.srcObject = destination.stream;
  audio.volume = Math.max(0, Math.min(1, volume));
  if (sinkId && typeof audio.setSinkId === "function") { try { await audio.setSinkId(sinkId); } catch { /* default output */ } }
  await audio.play();
  setTimeout(() => { audio.srcObject = null; void ctx.close(); }, 1200);
}
