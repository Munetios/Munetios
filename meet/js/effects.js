// Munetios Meet background effects, processed on this device only.
// Person segmentation uses the vendored MediaPipe selfie segmenter (WASM, loaded only when an effect is on).
// Only the camera track is processed; audio is never touched. On slow devices the effect lowers its
// work automatically (fewer mask updates, smaller frames) before giving up with a clear message.
const VENDOR = "/meet/vendor/mediapipe";
let segmenterPromise = null;

async function loadSegmenter() {
  segmenterPromise ||= (async () => {
    const vision = await import(`${VENDOR}/vision_bundle.mjs`);
    const fileset = await vision.FilesetResolver.forVisionTasks(`${VENDOR}/wasm`);
    const make = delegate => vision.ImageSegmenter.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: `${VENDOR}/selfie_segmenter.tflite`, delegate },
      runningMode: "VIDEO", outputCategoryMask: false, outputConfidenceMasks: true,
    });
    try { return await make("GPU"); } catch { return make("CPU"); }
  })().catch(error => { segmenterPromise = null; throw error; });
  return segmenterPromise;
}

// Built-in backgrounds are drawn from gradients, so no image files are shipped or downloaded.
export const BUILT_IN_BACKGROUNDS = {
  aurora: [["#1b0b3a", 0], ["#5b2bd1", 0.55], ["#d16bff", 1]],
  lavender: [["#efe7ff", 0], ["#c7b2ff", 0.6], ["#8f5cff", 1]],
  night: [["#05030f", 0], ["#1a1240", 0.6], ["#3b2a7a", 1]],
  ocean: [["#04223a", 0], ["#0f5c8a", 0.6], ["#5fd0e6", 1]],
  sunrise: [["#2a0a3d", 0], ["#c2417a", 0.55], ["#ffb36b", 1]],
  studio: [["#2b2b33", 0], ["#4b4b57", 0.6], ["#8a8a99", 1]],
};
export function paintBuiltIn(ctx, name, width, height) {
  const stops = BUILT_IN_BACKGROUNDS[name] || BUILT_IN_BACKGROUNDS.aurora;
  const g = ctx.createLinearGradient(0, 0, width, height);
  for (const [color, at] of stops) g.addColorStop(at, color);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, width, height);
  const glow = ctx.createRadialGradient(width * 0.75, height * 0.2, 0, width * 0.75, height * 0.2, width * 0.6);
  glow.addColorStop(0, "rgba(255,255,255,0.22)");
  glow.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
}

const makeCanvas = (w, h) => (typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(w, h) : Object.assign(document.createElement("canvas"), { width: w, height: h }));

export const effectsSupported = () => typeof OffscreenCanvas !== "undefined" || typeof HTMLCanvasElement !== "undefined";

export class VideoEffects {
  constructor({ onSlow = () => {}, onError = () => {} } = {}) {
    this.onSlow = onSlow;
    this.onError = onError;
    this.options = { background: "none", image: null, lighting: false };
    this.running = false;
    this.output = null;
    this.mask = null;
    this.maskAge = 0;
    this.segmentEvery = 1;
    this.frameCount = 0;
    this.costs = [];
    this.scale = 1;
    this.brightness = 1;
    this.imageBitmap = null;
  }
  needsProcessing(options = this.options) { return options.background !== "none" || options.lighting; }

  // Returns the processed track (or the raw track when no effect is on).
  async start(rawTrack, options) {
    this.stop();
    this.options = { ...this.options, ...options };
    if (!this.needsProcessing()) return rawTrack;
    this.raw = rawTrack;
    if (this.options.background !== "none" && !this.segmenter) this.segmenter = await loadSegmenter();
    await this.loadImage();
    const settings = rawTrack.getSettings();
    this.width = settings.width || 1280;
    this.height = settings.height || 720;
    this.fps = Math.min(30, settings.frameRate || 30);
    this.canvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(this.width, this.height) : Object.assign(document.createElement("canvas"), { width: this.width, height: this.height });
    this.ctx = this.canvas.getContext("2d", { alpha: false, desynchronized: true });
    this.personCanvas = makeCanvas(this.width, this.height);
    this.personCtx = this.personCanvas.getContext("2d");
    this.maskCanvas = makeCanvas(256, 256);
    this.maskCtx = this.maskCanvas.getContext("2d");
    this.running = true;
    if (typeof MediaStreamTrackProcessor !== "undefined" && typeof MediaStreamTrackGenerator !== "undefined") this.output = this.startInsertable(rawTrack);
    else this.output = await this.startCanvas(rawTrack);
    return this.output;
  }

  async update(options) {
    const before = this.options;
    this.options = { ...this.options, ...options };
    if (this.options.background !== "none" && !this.segmenter) this.segmenter = await loadSegmenter();
    if (before.image !== this.options.image || before.background !== this.options.background) await this.loadImage();
  }

  async loadImage() {
    this.imageBitmap?.close?.();
    this.imageBitmap = null;
    if (this.options.background === "image" && this.options.image instanceof Blob) {
      try { this.imageBitmap = await createImageBitmap(this.options.image); } catch { this.imageBitmap = null; }
    }
  }

  startInsertable(track) {
    const processor = new MediaStreamTrackProcessor({ track });
    const generator = new MediaStreamTrackGenerator({ kind: "video" });
    const self = this;
    this.abort = new AbortController();
    processor.readable.pipeThrough(new TransformStream({
      async transform(frame, controller) {
        if (!self.running) { frame.close(); return; }
        try {
          const timestamp = frame.timestamp;
          self.draw(frame, timestamp / 1000);
          frame.close();
          controller.enqueue(new VideoFrame(self.canvas, { timestamp }));
        } catch (error) {
          frame.close();
          self.fail(error);
        }
      },
    }), { signal: this.abort.signal }).pipeTo(generator.writable, { signal: this.abort.signal }).catch(() => {});
    generator.addEventListener?.("ended", () => this.stop());
    return generator;
  }

  async startCanvas(track) {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = new MediaStream([track]);
    await video.play().catch(() => {});
    this.video = video;
    const visible = this.canvas instanceof HTMLCanvasElement ? this.canvas : Object.assign(document.createElement("canvas"), { width: this.width, height: this.height });
    if (!(this.canvas instanceof HTMLCanvasElement)) { this.canvas = visible; this.ctx = visible.getContext("2d", { alpha: false }); }
    const stream = visible.captureStream(this.fps);
    const loop = () => {
      if (!this.running) return;
      try { this.draw(video, performance.now()); } catch (error) { this.fail(error); return; }
      if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(loop);
      else this.timer = setTimeout(loop, 1000 / this.fps);
    };
    loop();
    return stream.getVideoTracks()[0];
  }

  draw(source, timestampMs) {
    const start = performance.now();
    const { width, height, ctx } = this;
    const mode = this.options.background;
    if (this.options.lighting && this.frameCount % 30 === 0) this.measureLight(source);
    const lightFilter = this.options.lighting && Math.abs(this.brightness - 1) > 0.03 ? `brightness(${this.brightness.toFixed(2)}) contrast(1.04)` : "none";
    if (mode === "none") {
      ctx.filter = lightFilter;
      ctx.drawImage(source, 0, 0, width, height);
      ctx.filter = "none";
    } else {
      if (this.frameCount % this.segmentEvery === 0 || !this.mask) this.segment(source, timestampMs);
      // Background
      if (mode === "blur-light" || mode === "blur-strong") {
        ctx.filter = `blur(${Math.round((mode === "blur-strong" ? 22 : 9) * this.scale)}px)`;
        ctx.drawImage(source, 0, 0, width, height);
        ctx.filter = "none";
      } else if (mode === "image" && this.imageBitmap) {
        const img = this.imageBitmap;
        const ratio = Math.max(width / img.width, height / img.height);
        ctx.drawImage(img, (width - img.width * ratio) / 2, (height - img.height * ratio) / 2, img.width * ratio, img.height * ratio);
      } else {
        paintBuiltIn(ctx, mode === "image" ? "aurora" : mode.replace(/^builtin-/, ""), width, height);
      }
      // Person, cut out with a softened mask
      const p = this.personCtx;
      p.globalCompositeOperation = "source-over";
      p.clearRect(0, 0, width, height);
      p.filter = lightFilter;
      p.drawImage(source, 0, 0, width, height);
      p.filter = "blur(3px)";
      p.globalCompositeOperation = "destination-in";
      if (this.mask) p.drawImage(this.maskCanvas, 0, 0, width, height);
      p.filter = "none";
      p.globalCompositeOperation = "source-over";
      ctx.drawImage(this.personCanvas, 0, 0);
    }
    this.frameCount++;
    this.adapt(performance.now() - start);
  }

  segment(source, timestampMs) {
    if (!this.segmenter) return;
    const result = this.segmenter.segmentForVideo(source, timestampMs);
    const mask = result?.confidenceMasks?.[0];
    if (!mask) return;
    const w = mask.width, h = mask.height;
    if (this.maskCanvas.width !== w || this.maskCanvas.height !== h) { this.maskCanvas.width = w; this.maskCanvas.height = h; }
    const data = mask.getAsFloat32Array();
    const image = this.maskImage && this.maskImage.width === w ? this.maskImage : (this.maskImage = this.maskCtx.createImageData(w, h));
    const px = image.data;
    for (let i = 0; i < data.length; i++) {
      const a = Math.max(0, Math.min(1, (data[i] - 0.25) / 0.5));
      px[i * 4 + 3] = a * 255;
    }
    this.maskCtx.putImageData(image, 0, 0);
    result.close?.();
    this.mask = true;
  }

  measureLight(source) {
    try {
      this.sampleCanvas ||= makeCanvas(32, 18);
      const s = this.sampleCanvas.getContext("2d", { willReadFrequently: true });
      s.drawImage(source, 0, 0, 32, 18);
      const { data } = s.getImageData(0, 0, 32, 18);
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      const luma = sum / (data.length / 4) / 255;
      const target = Math.max(0.85, Math.min(1.6, 0.48 / Math.max(0.05, luma)));
      this.brightness += (target - this.brightness) * 0.35;
    } catch { this.brightness = 1; }
  }

  // Keeps the effect within the frame budget on low-powered devices.
  adapt(cost) {
    this.costs.push(cost);
    if (this.costs.length < 45) return;
    const average = this.costs.reduce((a, b) => a + b, 0) / this.costs.length;
    this.costs = [];
    const budget = 1000 / this.fps;
    if (average > budget * 0.85) {
      if (this.segmentEvery < 3) this.segmentEvery++;
      else if (this.scale > 0.5) this.resize(this.scale - 0.25);
      else this.onSlow();
    } else if (average < budget * 0.35 && this.segmentEvery > 1) this.segmentEvery--;
  }
  resize(scale) {
    this.scale = scale;
    const settings = this.raw?.getSettings?.() || {};
    this.width = Math.round((settings.width || 1280) * scale / 2) * 2;
    this.height = Math.round((settings.height || 720) * scale / 2) * 2;
    this.canvas.width = this.width; this.canvas.height = this.height;
    this.personCanvas.width = this.width; this.personCanvas.height = this.height;
  }
  fail(error) {
    if (!this.running) return;
    this.onError(error);
    this.stop();
  }
  stop() {
    this.running = false;
    this.abort?.abort();
    this.abort = null;
    clearTimeout(this.timer);
    if (this.video) { this.video.srcObject = null; this.video = null; }
    if (this.output && this.output !== this.raw) { try { this.output.stop(); } catch { /* already stopped */ } }
    this.output = null;
    this.mask = null;
    this.frameCount = 0;
    this.segmentEvery = 1;
    this.scale = 1;
  }
}

// Custom background images stay on this device, in IndexedDB.
const DB = "munetiosMeet", STORE = "files";
function db() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}
export async function saveFile(key, blob) {
  const database = await db();
  await new Promise((resolve, reject) => { const tx = database.transaction(STORE, "readwrite"); tx.objectStore(STORE).put(blob, key); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
  database.close();
}
export async function loadFile(key) {
  try {
    const database = await db();
    const value = await new Promise((resolve, reject) => { const r = database.transaction(STORE).objectStore(STORE).get(key); r.onsuccess = () => resolve(r.result || null); r.onerror = () => reject(r.error); });
    database.close();
    return value;
  } catch { return null; }
}
export async function deleteFile(key) {
  try {
    const database = await db();
    await new Promise(resolve => { const tx = database.transaction(STORE, "readwrite"); tx.objectStore(STORE).delete(key); tx.oncomplete = resolve; tx.onerror = resolve; });
    database.close();
  } catch { /* nothing stored */ }
}
export async function listFiles(prefix) {
  try {
    const database = await db();
    const keys = await new Promise((resolve, reject) => { const r = database.transaction(STORE).objectStore(STORE).getAllKeys(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    database.close();
    return keys.filter(k => String(k).startsWith(prefix));
  } catch { return []; }
}
export async function clearFiles() { try { indexedDB.deleteDatabase(DB); } catch { /* nothing stored */ } }
