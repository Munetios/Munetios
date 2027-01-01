/*!
 * New SuperVidPlayer Studio export worker (render-worker.js): makes the edited video on this device, as an MP4 in the
 * browser's private storage. Pictures come from compose.js, the same code as the editor's preview.
 *
 * In:   { type: "start", project, media: { id: Blob | address }, bitmaps: { overlayId: ImageBitmap }, name }   { type: "cancel" }
 *       { type: "reverse", source: Blob | address, from, to, picture, name }   that part of a file backward, as its own file
 * Out:  { type: "progress", progress, seconds }   { type: "done", name, size, duration, mime }   { type: "error", code, message }
 */
import * as MB from "/supervidplayer/vendor/mediabunny.min.mjs";
import "./compose.js";

const Compose = self.StudioCompose;
const RATE = 48000;
let cancelled = false;
const failure = (code, message) => Object.assign(new Error(message || code), { code });
const stop = () => { if (cancelled) throw failure("cancelled"); };

self.onmessage = ({ data }) => {
  if (data?.type === "cancel") { cancelled = true; return; }
  if (data?.type === "start" || data?.type === "reverse") (data.type === "start" ? run : reverse)(data).catch((error) => self.postMessage({ type: "error", code: error.code || (error.name === "QuotaExceededError" ? "no_space" : "render_failed"), message: String(error.message || error) }));
};

// ------------------------------------------------------------------ reading
const files = new Map();
function open(id, source) {
  if (!files.has(id)) files.set(id, (async () => {
    const input = new MB.Input({ source: source instanceof Blob ? new MB.BlobSource(source) : new MB.UrlSource(new URL(source, self.location.origin)), formats: MB.ALL_FORMATS });
    return { input, video: await input.getPrimaryVideoTrack(), audio: await input.getPrimaryAudioTrack() };
  })());
  return files.get(id);
}
/** The picture at each moment of one clip. Moments only go forward, so the video is decoded once, in order. */
function reader(track, from, to) {
  const samples = new MB.VideoSampleSink(track).samples(from, to);
  let current = null, next = null, ended = false;
  const take = async () => { const { value, done } = await samples.next(); if (done) { ended = true; return null; } return value; };
  return {
    async at(time) {
      if (!current) current = await take();
      while (!ended) {
        next ||= await take();
        if (!next || next.timestamp > time + 1e-4) break;
        current?.close();
        current = next;
        next = null;
      }
      return current;
    },
    async close() { current?.close(); next?.close(); current = next = null; await samples.return?.(); },
  };
}
const fromSample = (sample) => ({ width: sample.displayWidth, height: sample.displayHeight, draw: (context, x, y, w, h) => sample.draw(context, x, y, w, h) });
const fromBitmap = (bitmap) => ({ width: bitmap.width, height: bitmap.height, draw: (context, x, y, w, h) => context.drawImage(bitmap, x, y, w, h) });

// ------------------------------------------------------------------ sound
/** Stereo at 48 kHz from `from` on, at the item's speed. Speech keeps its pitch: overlapping pieces are lined up where they match. */
function soundReader(track, from, to, speed, pitch) {
  const samples = new MB.AudioSampleSink(track).samples(Math.max(0, from), to);
  let buffer = [new Float32Array(0), new Float32Array(0)], ended = false, started = false, position = 0;
  const join = (a, b) => { const out = new Float32Array(a.length + b.length); out.set(a); out.set(b, a.length); return out; };
  async function fill(count) {
    const pieces = [[], []];
    let have = buffer[0].length;
    while (have < count && !ended) {
      const { value, done } = await samples.next();
      if (done) { ended = true; break; }
      const frames = value.numberOfFrames, channels = value.numberOfChannels, rate = value.sampleRate, planes = [];
      for (let c = 0; c < Math.min(2, channels); c++) { const plane = new Float32Array(frames); value.copyTo(plane, { planeIndex: c, format: "f32-planar" }); planes.push(plane); }
      // Surround sound: the center (speech) goes to both sides
      if (channels > 2) { const center = new Float32Array(frames); value.copyTo(center, { planeIndex: 2, format: "f32-planar" }); for (const plane of planes) for (let i = 0; i < frames; i++) plane[i] = (plane[i] + center[i] * 0.7) / 1.4; }
      const timestamp = value.timestamp;
      value.close();
      let skip = 0, gap = 0;
      if (!started) { started = true; const off = (timestamp - from) * rate; if (off < 0) skip = Math.min(frames, Math.round(-off)); else gap = Math.round(off / rate * RATE); }
      const length = Math.max(0, Math.round((frames - skip) * RATE / rate));
      for (let c = 0; c < 2; c++) {
        const plane = planes[c] || planes[0], out = new Float32Array(gap + length);
        if (rate === RATE) out.set(plane.subarray(skip), gap);
        else for (let i = 0; i < length; i++) { const at = skip + i * rate / RATE, left = Math.floor(at), share = at - left; out[gap + i] = plane[left] * (1 - share) + (plane[Math.min(frames - 1, left + 1)] || 0) * share; }
        pieces[c].push(out);
      }
      have += gap + length;
    }
    for (let c = 0; c < 2; c++) if (pieces[c].length) buffer[c] = pieces[c].reduce(join, buffer[c]);
  }
  const drop = (count) => { buffer = buffer.map((plane) => plane.slice(count)); };
  if (speed === 1) return {
    async read(count) { await fill(count); const out = buffer.map((plane) => { const part = new Float32Array(count); part.set(plane.subarray(0, count)); return part; }); drop(count); return out; },
    close: () => samples.return?.(),
  };
  // The pitch goes along with the speed, like a tape: samples are read faster or slower
  if (pitch) return {
    async read(count) {
      await fill(Math.ceil(position + count * speed) + 2);
      const wide = Math.max(1, Math.round(speed)), out = buffer.map((plane) => {
        const part = new Float32Array(count);
        for (let i = 0; i < count; i++) {
          const at = position + i * speed, left = Math.floor(at), share = at - left;
          if (wide === 1) { part[i] = (plane[left] || 0) * (1 - share) + (plane[left + 1] || 0) * share; continue; }
          // Several samples become one: their average, so high tones don't turn into noise
          let sum = 0;
          for (let n = 0; n < wide; n++) sum += plane[left + n] || 0;
          part[i] = sum / wide;
        }
        return part;
      });
      position += count * speed;
      const done = Math.floor(position);
      drop(done); position -= done;
      return out;
    },
    close: () => samples.return?.(),
  };
  // Overlap-add: 40 ms pieces, each moved up to 12 ms to where it fits the one before best
  const HOP = 960, PIECE = HOP * 2, REACH = 576;
  const shape = Float32Array.from({ length: PIECE }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / PIECE));
  let tail = [new Float32Array(HOP), new Float32Array(HOP)], expected = null, ready = [new Float32Array(0), new Float32Array(0)];
  async function piece() {
    const wanted = Math.round(position);
    await fill(wanted + REACH + PIECE + HOP);
    let best = wanted;
    if (expected) {
      let most = -Infinity;
      const low = Math.max(0, wanted - REACH), high = wanted + REACH, mono = buffer[0];
      for (let at = low; at <= high; at += 6) { let sum = 0, power = 1e-6; for (let i = 0; i < HOP; i += 6) { const value = mono[at + i] || 0; sum += value * expected[i]; power += value * value; } const score = sum / Math.sqrt(power); if (score > most) { most = score; best = at; } }
    }
    const out = [new Float32Array(HOP), new Float32Array(HOP)];
    for (let c = 0; c < 2; c++) for (let i = 0; i < HOP; i++) { out[c][i] = tail[c][i] + (buffer[c][best + i] || 0) * shape[i]; tail[c][i] = (buffer[c][best + HOP + i] || 0) * shape[HOP + i]; }
    expected = Float32Array.from({ length: HOP }, (_, i) => buffer[0][best + HOP + i] || 0);
    position += HOP * speed;
    const done = Math.floor(position) - REACH * 2;
    if (done > RATE / 2) { drop(done); position -= done; }
    return out;
  }
  return {
    async read(count) {
      const parts = [ready[0]], others = [ready[1]];
      let have = ready[0].length;
      while (have < count) { const [a, b] = await piece(); parts.push(a); others.push(b); have += HOP; }
      const left = parts.reduce(join), right = others.reduce(join);
      ready = [left.slice(count), right.slice(count)];
      return [left.slice(0, count), right.slice(0, count)];
    },
    close: () => samples.return?.(),
  };
}
async function mixer(project, media) {
  const list = [];
  for (const sound of Compose.sounds(project)) {
    const { audio } = await open(sound.src, media[sound.src]);
    if (audio && await audio.canDecode()) list.push({ ...sound, track: audio, reader: null });
  }
  return {
    any: list.length > 0,
    /** `count` samples from `at` (in samples) */
    async read(at, count) {
      const out = [new Float32Array(count), new Float32Array(count)], from = at / RATE, to = (at + count) / RATE;
      for (const item of list) {
        if (item.start >= to || item.end <= from) { if (item.end <= from && item.reader) { await item.reader.close(); item.reader = null; } continue; }
        const first = Math.max(0, Math.round(item.start * RATE) - at), last = Math.min(count, Math.round(item.end * RATE) - at);
        if (last <= first) continue;
        item.reader ||= soundReader(item.track, item.from, item.from + (item.end - item.start) * item.speed + 0.5, item.speed, item.pitch);
        const [left, right] = await item.reader.read(last - first);
        let gain = 1;
        for (let i = 0; i < left.length; i++) { if (i % 64 === 0) gain = item.volumeAt((at + first + i) / RATE); out[0][first + i] += left[i] * gain; out[1][first + i] += right[i] * gain; }
      }
      // Loud sums are rounded off instead of cracking
      for (const plane of out) for (let i = 0; i < count; i++) { const value = plane[i], size = Math.abs(value); if (size > 0.9) plane[i] = Math.sign(value) * (0.9 + 0.1 * Math.tanh((size - 0.9) * 10)); }
      return out;
    },
  };
}

// ------------------------------------------------------------------ backward
/** Stereo at 48 kHz between two moments, backward. */
async function soundBackward(track, from, to) {
  const count = Math.max(1, Math.round((to - from) * RATE)), out = [new Float32Array(count), new Float32Array(count)];
  // A little earlier: decoders need a moment before the first sample is right
  for await (const sample of new MB.AudioSampleSink(track).samples(Math.max(0, from - 0.1), to)) {
    const frames = sample.numberOfFrames, rate = sample.sampleRate, planes = [];
    for (let c = 0; c < Math.min(2, sample.numberOfChannels); c++) { const plane = new Float32Array(frames); sample.copyTo(plane, { planeIndex: c, format: "f32-planar" }); planes.push(plane); }
    const start = sample.timestamp - from;
    sample.close();
    const first = Math.max(0, Math.ceil(start * RATE - 1e-6)), last = Math.min(count, Math.ceil((start + frames / rate) * RATE - 1e-6));
    for (let c = 0; c < 2; c++) { const plane = planes[c] || planes[0]; for (let i = first; i < last; i++) { const at = Math.max(0, (i / RATE - start) * rate), left = Math.min(frames - 1, Math.floor(at)), share = at - left; out[c][count - 1 - i] = plane[left] * (1 - share) + plane[Math.min(frames - 1, left + 1)] * share; } }
  }
  return out;
}
/**
 * Decoders only go forward, so the part is read a stretch at a time from its end: each stretch is decoded, its pictures are
 * kept, and they're encoded in the other order. A stretch is as long as fits in about 256 MB.
 */
async function reverse({ source, from, to, picture, name }) {
  cancelled = false;
  const root = await navigator.storage.getDirectory(), handle = await (await root.getFileHandle(name, { create: true })).createSyncAccessHandle();
  let output = null, finished = false;
  try {
    handle.truncate(0);
    const { video, audio } = await open("reverse", source), length = to - from;
    if (picture && !(video && await video.canDecode())) throw failure("invalid_media", "This file can't be read");
    const heard = audio && await audio.canDecode() ? audio : null;
    if (!picture && !heard) throw failure("invalid_media", "This file has no sound");
    output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: false }), target: new MB.StreamTarget(new WritableStream({ write(chunk) { handle.write(chunk.data, { at: chunk.position }); } }), { chunked: true }) });
    let frames = null, sound = null, context = null, width = 0, height = 0, rate = 30;
    if (picture) {
      width = Math.max(2, Math.round(video.displayWidth / 2) * 2); height = Math.max(2, Math.round(video.displayHeight / 2) * 2);
      rate = Math.min(240, Math.max(1, (await video.computePacketStats(120)).averagePacketRate || 30));
      // More bits than usual: this file is encoded once more when the video is saved
      const bitrate = Math.round(Math.min(100e6, Math.max(2e6, width * height * rate * 0.2))), codec = await MB.getFirstEncodableVideoCodec(["avc", "vp9", "av1"], { width, height, bitrate });
      if (!codec) throw failure("encode_unsupported", "This browser can't encode video at " + width + "x" + height);
      const canvas = new OffscreenCanvas(width, height);
      context = canvas.getContext("2d", { alpha: false });
      frames = new MB.CanvasSource(canvas, { codec, bitrate, keyFrameInterval: 0.5 });
      output.addVideoTrack(frames);
    }
    if (heard) {
      const codec = await MB.getFirstEncodableAudioCodec(["aac", "opus"], { numberOfChannels: 2, sampleRate: RATE });
      if (!codec) throw failure("encode_unsupported", "This browser can't encode sound");
      sound = new MB.AudioSampleSource({ codec, bitrate: 192000 });
      output.addAudioTrack(sound);
    }
    await output.start();
    const samples = Math.max(1, Math.round(length * RATE));
    let done = 0, told = 0;
    // Sound up to a moment of the new file, two seconds at a time
    const hear = async (until) => {
      while (sound && done < samples && done / RATE < until) {
        stop();
        const size = Math.min(RATE * 2, samples - done), end = to - done / RATE, planes = await soundBackward(heard, end - size / RATE, end), data = new Float32Array(size * 2);
        data.set(planes[0].subarray(0, size)); data.set(planes[1].subarray(0, size), size);
        const sample = new MB.AudioSample({ data, format: "f32-planar", numberOfChannels: 2, sampleRate: RATE, timestamp: done / RATE });
        await sound.add(sample);
        sample.close();
        done += size;
        if (!picture) self.postMessage({ type: "progress", progress: done / samples });
      }
    };
    if (picture) {
      const sink = new MB.VideoSampleSink(video), stretch = Math.max(4, Math.min(90, Math.floor(256e6 / (width * height * 4)))) / rate, kept = [];
      let edge = to;
      for (let high = to; high > from + 1e-6;) {
        const low = Math.max(from, high - stretch), list = [];
        for await (const sample of sink.samples(low, high)) {
          // One that began before this stretch belongs to the next one
          if (sample.timestamp < low - 1e-6 && low > from) { sample.close(); continue; }
          const canvas = kept[list.length] ||= new OffscreenCanvas(width, height);
          sample.draw(canvas.getContext("2d", { alpha: false }), 0, 0, width, height);
          list.push(Math.max(from, sample.timestamp));
          sample.close();
          stop();
        }
        for (let index = list.length - 1; index >= 0; index--) {
          const at = list[index];
          if (edge - at < 1e-6) continue;
          await hear(to - edge + 1);
          context.drawImage(kept[index], 0, 0);
          await frames.add(to - edge, edge - at);
          edge = at;
          stop();
          if (Date.now() - told > 200) { told = Date.now(); self.postMessage({ type: "progress", progress: (to - edge) / length }); }
        }
        high = low;
      }
    }
    await hear(length);
    await output.finalize();
    handle.flush();
    finished = true;
    self.postMessage({ type: "done", name, size: handle.getSize(), duration: length, mime: picture ? "video/mp4" : "audio/mp4" });
  } finally {
    if (!finished) await output?.cancel().catch(() => {});
    handle.close();
    if (!finished) await root.removeEntry(name).catch(() => {});
    for (const file of files.values()) (await file.catch(() => null))?.input.dispose?.();
    files.clear();
  }
}

// ------------------------------------------------------------------ making the file
async function run({ project, media, bitmaps = {}, name }) {
  cancelled = false;
  const { width, height, fps } = project, total = Compose.length(project), count = Math.max(1, Math.round(total * fps));
  const canvas = new OffscreenCanvas(width, height), context = canvas.getContext("2d", { alpha: false });
  const root = await navigator.storage.getDirectory(), handle = await (await root.getFileHandle(name, { create: true })).createSyncAccessHandle();
  const readers = new Map(), pictures = new Map(Object.entries(bitmaps).map(([id, bitmap]) => [id, fromBitmap(bitmap)]));
  let output = null, finished = false;
  try {
    handle.truncate(0);
    output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: false }), target: new MB.StreamTarget(new WritableStream({ write(chunk) { handle.write(chunk.data, { at: chunk.position }); } }), { chunked: true }) });
    const bitrate = Math.round(Math.min(80e6, Math.max(1e6, width * height * fps * 0.13)));
    const videoCodec = await MB.getFirstEncodableVideoCodec(["avc", "vp9", "av1"], { width, height, bitrate });
    if (!videoCodec) throw failure("encode_unsupported", "This browser can't encode video at " + width + "x" + height);
    const frames = new MB.CanvasSource(canvas, { codec: videoCodec, bitrate, keyFrameInterval: 2 });
    output.addVideoTrack(frames, { frameRate: fps });
    const mix = await mixer(project, media);
    let sound = null;
    if (mix.any) {
      const audioCodec = await MB.getFirstEncodableAudioCodec(["aac", "opus"], { numberOfChannels: 2, sampleRate: RATE });
      if (!audioCodec) throw failure("encode_unsupported", "This browser can't encode sound");
      sound = new MB.AudioSampleSource({ codec: audioCodec, bitrate: 192000 });
      output.addAudioTrack(sound);
    }
    await output.start();
    const placed = new Map(Compose.layout(project).map((item) => [item.clip.id, item]));
    const samples = Math.round(count / fps * RATE);
    let heard = 0, told = 0;
    for (let index = 0; index < count; index++) {
      stop();
      const time = index / fps;
      // Sound a second at a time, just ahead of the pictures it goes with
      while (sound && heard < samples && heard / RATE <= time) {
        const size = Math.min(RATE, samples - heard), [left, right] = await mix.read(heard, size), data = new Float32Array(size * 2);
        data.set(left); data.set(right, size);
        const sample = new MB.AudioSample({ data, format: "f32-planar", numberOfChannels: 2, sampleRate: RATE, timestamp: heard / RATE });
        await sound.add(sample);
        sample.close();
        heard += size;
      }
      const shown = new Map();
      const load = async (key, src, from, to, at) => {
        let entry = readers.get(key);
        if (!entry) { const { video } = await open(src, media[src]); if (!video || !(await video.canDecode())) throw failure("invalid_media", "A file in this project can't be read"); entry = reader(video, Math.max(0, from - 0.001), to); readers.set(key, entry); }
        const sample = await entry.at(at);
        if (sample) shown.set(key, fromSample(sample));
      };
      for (const [id, { clip, start, end }] of placed) {
        const on = time >= start - 1e-6 && time < end - 1e-6;
        if (clip.kind === "video" && on) await load(id, clip.src, clip.in, clip.out, Compose.sourceTime(clip, time - start));
        else if (time >= end && readers.has(id)) { await readers.get(id).close(); readers.delete(id); }
      }
      for (const overlay of project.overlays) if (overlay.type === "video") {
        if (time >= overlay.start && time < overlay.end) { const speed = overlay.speed || 1; await load(overlay.id, overlay.src, overlay.in || 0, (overlay.in || 0) + (overlay.end - overlay.start) * speed + 0.1, (overlay.in || 0) + (time - overlay.start) * speed); }
        else if (time >= overlay.end && readers.has(overlay.id)) { await readers.get(overlay.id).close(); readers.delete(overlay.id); }
      }
      Compose.draw(context, project, time, (kind, item) => shown.get(item.id) || pictures.get(item.id) || pictures.get(item.src) || null);
      await frames.add(time, 1 / fps);
      if (Date.now() - told > 200) { told = Date.now(); self.postMessage({ type: "progress", progress: index / count, seconds: time }); }
    }
    await output.finalize();
    handle.flush();
    finished = true;
    self.postMessage({ type: "done", name, size: handle.getSize(), duration: count / fps, mime: "video/mp4" });
  } finally {
    for (const entry of readers.values()) await entry.close().catch(() => {});
    if (!finished) await output?.cancel().catch(() => {});
    handle.close();
    if (!finished) await root.removeEntry(name).catch(() => {});
    for (const file of files.values()) (await file.catch(() => null))?.input.dispose?.();
    files.clear();
  }
}
