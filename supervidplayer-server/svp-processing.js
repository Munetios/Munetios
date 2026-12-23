'use strict';
// Background job handlers (run by svp-jobs.js workers, never inside request handlers).
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const { createHash, randomUUID } = require('node:crypto');
const editing = require('./svp-edits');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { encode, hardwareEncoder, videoCodecArgs } = require('./supervidplayer-encoding');
const { warm: warmModels } = require('./svp-models');
const { generateCaptions, automaticChapters } = require('./supervidplayer-captions');
const { isTag } = require('../supervidplayer/svp-captions');
const { captionsHaveProfanity } = require('./svp-caption-safety');
const { notifySubscribers } = require('./channel-notifications');
const { enqueue } = require('./svp-jobs');
const media = require('./svp-media');
const { createTranslationHandlers, removeTranslations } = require('./svp-translate');
const vrLayout = require('./svp-vr');
const run = promisify(execFile);
const { filePath, mediaDirectory, mediaUrl, trackId, readTrack } = media;

const processingPlan = require('../supervidplayer/svp-processing-plan');
const allHeights = processingPlan.heights;

// Saves a caption track. Rendering mode is stored separately from the Auto-generated label:
// auto      -> origin 'auto',   renderMode 'progressive', autoLabel true
// edited    -> origin 'edited', renderMode 'progressive', autoLabel false
// manual    -> origin 'manual', renderMode 'instant',     autoLabel false
async function saveTrack(store, video, { language, kind, origin, cues, status = 'published', actor = null, generation }) {
  const id = trackId(video.id, language, kind);
  const ownership = { owner: video.ownerAccountId, parent: video.id };
  let track;
  await store.change('video', video.id, async (document, connection) => {
    generation?.check(document);
    const previous = await readTrack(store, document, language, kind, connection);
    const renderMode = kind === 'auto' ? 'progressive' : 'instant';
    const hasDialogue = cues => cues?.some(cue => !cue.event && !isTag(cue.text) && cue.text?.trim());
    const pendingReview = generation && ((previous?.origin === 'edited' && !generation.replace) ||
      (hasDialogue(previous?.cues) && !hasDialogue(cues)));
    if (pendingReview) {
      await store.put('caption-version', { id: id + ':regenerated:' + Date.now(), trackId: id, videoId: video.id, language, kind, origin, regenerated: true, cues, savedAt: new Date().toISOString() }, ownership, connection);
      document.captionJob = { state: 'done', progress: 1, language, pendingReview: true };
      return;
    }
    track = { id, videoId: video.id, ownerAccountId: video.ownerAccountId, language, kind, origin, renderMode, autoLabel: origin === 'auto', status, cues, version: (previous ? previous.version || 1 : 0) + 1, actor };
    const editingDraft = status === 'draft' && previous && previous.status !== 'draft';
    if (previous && !editingDraft) {
      await store.put('caption-version', { id: id + ':' + (previous.version || 1), trackId: id, videoId: video.id, language, kind, origin: previous.origin || (kind === 'auto' ? 'auto' : 'manual'), status: previous.status || 'published', version: previous.version || 1, cues: previous.cues, savedAt: previous.updatedAt || new Date().toISOString(), actor: previous.actor || null }, ownership, connection);
    }
    const draft = editingDraft ? track : generation ? previous?.draft : undefined;
    const published = editingDraft ? previous : track;
    await store.put('captions', { ...published, draft }, ownership, connection);
    const file = 'captions-' + language + '-' + kind + '.vtt';
    document.captions = (document.captions || []).filter(item => item.language !== language || item.kind !== kind);
    document.captions.push({ language, kind, origin: published.origin, renderMode, autoLabel: published.autoLabel, status: published.status || 'published', label: language, profanity: captionsHaveProfanity(published.cues), src: mediaUrl(video.id, file), version: published.version, hasDraft: Boolean(draft) });
    document.revision = (document.revision || 0) + 1;
    if (generation) document.captionJob = { state: 'done', progress: 1, language, soundEvents: generation.soundEvents };
  });
  return track;
}

// directory: where the rendition's files are (its media folder, or a temporary copy restored from R2);
// manifest.json is written next to them
async function writeManifest(id, height, hasAudio, directory = path.join(mediaDirectory, String(id), String(height))) {
  const playlist = await fs.readFile(path.join(directory, 'index.m3u8'), 'utf8'), segments = [];
  let duration = null;
  for (const line of playlist.split(/\r?\n/)) {
    const match = line.match(/^#EXTINF:([\d.]+)/);
    if (match) duration = Number(match[1]);
    else if (line && !line.startsWith('#') && duration !== null) { segments.push({ duration, file: line.trim() }); duration = null; }
  }
  if (!segments.length) throw Object.assign(new Error('rendition_empty'), { code: 'rendition_empty' });
  const init = await fs.readFile(path.join(directory, 'init.mp4'));
  const codecIndex = init.indexOf('avcC');
  const codec = codecIndex > 0 ? [1, 2, 3].map(offset => init[codecIndex + 4 + offset].toString(16).padStart(2, '0')).join('').toUpperCase() : '640028';
  const mime = 'video/mp4; codecs="avc1.' + codec + (hasAudio ? ', mp4a.40.2' : '') + '"';
  // Sizes and SHA-256 hashes let offline downloads verify every piece
  const hash = async file => { const bytes = await fs.readFile(path.join(directory, file)); return { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }; };
  const initInfo = await hash('init.mp4');
  for (const segment of segments) Object.assign(segment, await hash(segment.file));
  const total = segments.reduce((sum, segment) => sum + segment.duration, 0);
  const bytes = initInfo.size + segments.reduce((sum, segment) => sum + segment.size, 0);
  await fs.writeFile(path.join(directory, 'manifest.json'), JSON.stringify({ duration: total, init: 'init.mp4', initSize: initInfo.size, initSha256: initInfo.sha256, mime, bandwidth: Math.round(bytes * 8 / Math.max(1, total)), bytes, segments }));
  return { label: height + 'p', height, src: mediaUrl(id, height + '/manifest.json'), mime, type: 'video/mp4', bytes, bandwidth: Math.round(bytes * 8 / Math.max(1, total)) };
}


// A rendition's manifest with the offline-download hashes, adding them for older renditions. A rendition that is
// only in R2 is restored to a temporary folder for this and the new manifest.json goes straight back to R2.
async function ensureManifest(id, height, hasAudio) {
  const file = height + '/manifest.json';
  const manifest = JSON.parse(await media.readMedia(id, file, 'utf8'));
  if (manifest.initSha256) return manifest;
  const folder = await media.localFolder(id, String(height));
  try {
    await writeManifest(id, height, hasAudio, folder.path);
    const written = await fs.readFile(path.join(folder.path, 'manifest.json'));
    if (folder.path !== path.join(mediaDirectory, String(id), String(height))) await media.saveMedia(id, file, written);
    return JSON.parse(written.toString('utf8'));
  } finally { await folder.release(); }
}

// Block hashes for original-quality offline downloads (8 MiB blocks)
async function hashOriginal(id) {
  const copy = await media.localCopy(id, 'download.mp4');
  const handle = await fs.open(copy.path, 'r').catch(async error => { await copy.release(); throw error; });
  try {
    const { size } = await handle.stat();
    const block = 8 * 1024 * 1024, buffer = Buffer.alloc(block), blocks = [];
    for (let offset = 0; offset < size; offset += block) {
      const { bytesRead } = await handle.read(buffer, 0, Math.min(block, size - offset), offset);
      blocks.push(createHash('sha256').update(buffer.subarray(0, bytesRead)).digest('hex'));
    }
    const info = { size, blockSize: block, blocks };
    await fs.mkdir(path.join(mediaDirectory, String(id)), { recursive: true });
    await fs.writeFile(filePath(id, 'download.sha256.json'), JSON.stringify(info));
    return info;
  } finally { await handle.close(); await copy.release(); }
}

const progressWeights = { encode: 0.2, thumbnails: 0.05, storyboard: 0.05, resolutions: 0.7 };
const cancelledError = () => Object.assign(new Error('cancelled'), { code: 'cancelled' });
// About 400 storyboard tiles per video, at least one second apart
const storyboardInterval = duration => Math.max(1, Math.ceil(duration / 400));
// Higher rungs run below normal CPU priority, so the first playable rendition and the original finish first
const backgroundPriority = os.constants.priority.PRIORITY_BELOW_NORMAL;

// Counting semaphore shared by every processing job in this process
function slots(size) {
  let free = Math.max(1, size);
  const waiting = [];
  return {
    acquire(signal) {
      if (signal?.aborted) return Promise.reject(cancelledError());
      if (free > 0) { free--; return Promise.resolve(); }
      return new Promise((resolve, reject) => {
        const entry = { resolve, reject };
        waiting.push(entry);
        signal?.addEventListener('abort', () => {
          const index = waiting.indexOf(entry);
          if (index >= 0) { waiting.splice(index, 1); reject(cancelledError()); }
        }, { once: true });
      });
    },
    tryAcquire() { if (free > 0) { free--; return true; } return false; },
    release() { const next = waiting.shift(); if (next) next.resolve(); else free++; },
  };
}
// libx264 already spreads one encode over every core: measured on a 24-core server, one higher rung at a time
// finished a 1440p upload in 66 s, two at a time in 112 s, four in 142 s. So rungs after the first run one at a
// time (alongside the original and the first rendition); SVP_RUNG_CONCURRENCY raises it, e.g. with a hardware
// encoder. Hardware encoders allow a small number of sessions (SVP_HW_SESSIONS).
const rungSlots = slots(Number(process.env.SVP_RUNG_CONCURRENCY) || 1);
const hardwareSlots = slots(Number(process.env.SVP_HW_SESSIONS) || 2);

// Streams and container of the upload (same demuxer allow-list as every FFmpeg read of an upload)
async function probeSource(source) {
  const { stdout } = await run(media.ffprobe(), ['-v', 'error', ...media.uploadInputArgs, '-show_entries', 'format=duration,bit_rate,format_name:stream=index,codec_type,codec_name,profile,pix_fmt,width,height,bit_rate,avg_frame_rate,field_order:stream_side_data=side_data_type,rotation,projection,bound_left,bound_right,type', '-of', 'json', source], { windowsHide: true, timeout: 60000, maxBuffer: 4 * 1024 * 1024 });
  const data = JSON.parse(stdout || '{}');
  const streams = Array.isArray(data.streams) ? data.streams : [];
  return {
    duration: Number(data.format?.duration) || 0,
    bitRate: Number(data.format?.bit_rate) || 0,
    format: String(data.format?.format_name || ''),
    video: streams.find(stream => stream.codec_type === 'video' && stream.width > 0) || null,
    audio: streams.find(stream => stream.codec_type === 'audio') || null,
    audioCount: streams.filter(stream => stream.codec_type === 'audio').length,
  };
}

// What can be reused without re-encoding: browser-safe 8-bit 4:2:0 progressive H.264 with even dimensions
// and no rotation is copied into download.mp4 as is; AAC audio is copied too.
function sourcePlan(probe) {
  const video = probe.video || {};
  const [num, den] = String(video.avg_frame_rate || '0/1').split('/').map(Number);
  const fps = den ? num / den : 0;
  const rotation = (video.side_data_list || []).some(item => Number(item.rotation));
  const copyVideo = video.codec_name === 'h264' && ['yuv420p', 'yuvj420p'].includes(video.pix_fmt) &&
    !/10|422|444/.test(String(video.profile || '')) && video.width % 2 === 0 && video.height % 2 === 0 &&
    (!video.field_order || ['progressive', 'unknown'].includes(video.field_order)) && !rotation;
  const videoBits = Number(video.bit_rate) || Math.max(0, probe.bitRate - (Number(probe.audio?.bit_rate) || 128000));
  return {
    copyVideo, audioCopy: probe.audio?.codec_name === 'aac', width: video.width, height: video.height, fps,
    bitsPerPixel: videoBits && fps && video.width ? videoBits / (video.width * video.height * fps) : 0,
  };
}

// Longest distance between key frames (reads packet flags only, no decoding)
async function longestKeyframeGap(source, streamIndex, duration) {
  const { stdout } = await run(media.ffprobe(), ['-v', 'error', ...media.uploadInputArgs, '-select_streams', String(streamIndex), '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', source], { windowsHide: true, timeout: 120000, maxBuffer: 64 * 1024 * 1024 });
  const times = stdout.split(/\r?\n/).map(line => line.split(',')).filter(([, flags]) => flags?.includes('K')).map(([time]) => Number(time)).filter(Number.isFinite).sort((a, b) => a - b);
  if (!times.length) return Infinity;
  let gap = times[0];
  for (let index = 1; index < times.length; index++) gap = Math.max(gap, times[index] - times[index - 1]);
  return Math.max(gap, (duration || times.at(-1)) - times.at(-1));
}

function createHandlers(store) {
  // Progress writes are batched (at most about one database write per second per video), since several
  // FFmpeg processes report at once. Milestones flush immediately.
  function progressReporter(id) {
    const pending = {};
    let timer = null, chain = Promise.resolve(), stage = null, closed = false;
    const flush = () => {
      clearTimeout(timer); timer = null;
      const updates = Object.entries(pending);
      if (!updates.length) return chain;
      for (const [step] of updates) delete pending[step];
      const currentStage = stage;
      chain = chain.then(() => store.change('video', id, document => {
        document.processing ||= { state: 'processing', progress: 0 };
        document.processing.steps ||= {};
        for (const [step, values] of updates) document.processing.steps[step] = { ...(document.processing.steps[step] || {}), ...values };
        const steps = document.processing.steps;
        document.processing.progress = Math.min(0.99, Object.entries(progressWeights).reduce((sum, [name, weight]) => sum + weight * (steps[name]?.progress || 0), 0));
        document.processing.stage = currentStage;
      })).catch(error => console.error('SuperVidPlayer progress update failed:', error.code || error.message));
      return chain;
    };
    return {
      update(step, values, now = false) {
        if (closed) return Promise.resolve();
        pending[step] = { ...(pending[step] || {}), ...values };
        stage = step;
        if (now) return flush();
        timer ||= setTimeout(flush, 1000);
        return Promise.resolve();
      },
      async close() { await flush(); closed = true; clearTimeout(timer); },
    };
  }

  // Jobs that read download.mp4 can be queued while the original is still being written (the video is
  // playable from its first rendition before that). download.mp4 only appears once complete (it is written
  // to a temporary name and renamed), so wait for it while processing is still running.
  async function waitForOriginal(id, isCancelled = () => false) {
    for (;;) {
      if (await media.statMedia(id, 'download.mp4')) return;
      const video = await store.get('video', id);
      if (!video || video.processing?.state !== 'processing') throw Object.assign(new Error('not_ready'), { code: 'not_ready' });
      if (isCancelled()) throw cancelledError();
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
  }

  async function finishStoryboard(id, duration, interval) {
    const directory = path.join(mediaDirectory, String(id));
    const sheets = (await fs.readdir(directory)).filter(name => /^storyboard-\d{3}\.jpg$/.test(name)).sort();
    if (!sheets.length) throw Object.assign(new Error('storyboard_empty'), { code: 'storyboard_empty' });
    const { stdout } = await run(media.ffprobe(), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', path.join(directory, sheets[0])], { windowsHide: true, timeout: 30000 });
    const sheet = JSON.parse(stdout).streams[0];
    const info = { interval, columns: 10, rows: 10, width: 160, height: Math.round(sheet.height / 10), sheets: sheets.map(name => mediaUrl(id, name)), count: Math.ceil(duration / interval) };
    await fs.writeFile(filePath(id, 'storyboard.json'), JSON.stringify(info));
    await store.change('video', id, document => { document.storyboard = mediaUrl(id, 'storyboard.json'); });
  }

  async function clearStoryboard(id) {
    const directory = path.join(mediaDirectory, String(id));
    for (const name of (await fs.readdir(directory).catch(() => [])).filter(name => /^storyboard-\d{3}\.jpg$/.test(name))) await fs.rm(path.join(directory, name), { force: true });
  }

  // Standalone storyboard pass (backfill, or when the combined first-rendition pass could not make it).
  // Decodes only key frames when they are at least as frequent as the storyboard interval.
  async function storyboard(id, source, duration, { inputArgs = [], keyframesOnly = false, signal } = {}) {
    const interval = storyboardInterval(duration);
    const directory = path.join(mediaDirectory, String(id));
    await fs.mkdir(directory, { recursive: true });
    await clearStoryboard(id);
    await run(media.ffmpeg(), ['-y', '-nostdin', '-loglevel', 'error', ...(keyframesOnly ? ['-skip_frame', 'nokey'] : []), ...inputArgs, '-i', source, '-map', '0:V:0', '-vf', `fps=1/${interval},scale=160:-2,tile=10x10`, '-q:v', '6', path.join(directory, 'storyboard-%03d.jpg')], { windowsHide: true, timeout: 60 * 60 * 1000, maxBuffer: 1024 * 1024, signal });
    await finishStoryboard(id, duration, interval);
  }

  // One HLS rendition. The source is decoded once per rendition; the first rendition can also write the
  // storyboard sheets from the same decode (storyboard option). copy: the source's H.264 is already
  // suitable for this rung, so it is segmented without re-encoding.
  async function rendition(id, source, height, duration, hasAudio, onProgress, { inputArgs = [], encoder = 'libx264', preset = 'fast', copy = false, storyboard: board = null, signal, priority } = {}) {
    const segmentSeconds = processingPlan.segmentSeconds(height);
    const directory = path.join(mediaDirectory, String(id), String(height));
    await fs.mkdir(directory, { recursive: true });
    const args = ['-y', '-nostdin', '-loglevel', 'error', ...inputArgs, '-i', source];
    if (board) args.push('-filter_complex', `[0:V:0]split=2[rung][board];[rung]scale=-2:${height}[video];[board]fps=1/${board.interval},scale=160:-2,tile=10x10[sheets]`, '-map', '[video]');
    else {
      args.push('-map', '0:V:0');
      if (!copy) args.push('-vf', 'scale=-2:' + height);
    }
    args.push('-map', '0:a:0?');
    if (copy) args.push('-c:v', 'copy');
    else args.push(...videoCodecArgs(encoder, { crf: 23, preset }), '-force_key_frames', 'expr:gte(t,n_forced*' + segmentSeconds + ')');
    args.push('-c:a', 'aac', '-f', 'hls', '-hls_time', String(segmentSeconds), '-hls_playlist_type', 'vod', '-hls_segment_type', 'fmp4', '-hls_fmp4_init_filename', 'init.mp4', '-hls_segment_filename', path.join(directory, 'segment-%05d.m4s'), path.join(directory, 'index.m3u8'));
    if (board) args.push('-map', '[sheets]', '-q:v', '6', '-f', 'image2', path.join(mediaDirectory, String(id), 'storyboard-%03d.jpg'));
    await encode(media.ffmpeg(), args, { cwd: directory, duration, onProgress, timeout: 6 * 60 * 60 * 1000, signal, priority });
    return writeManifest(id, height, hasAudio);
  }

  // Upload processing, ordered for the shortest time to "playable":
  //   at once:  original download.mp4 (stream copy when the upload is already web-compatible H.264),
  //             the first rendition (360p, or the largest rung below it) with a faster preset, sharing its
  //             decode with the storyboard, and the three thumbnails (seeked, a few frames each)
  //   then:     the video is published as ready with its first rendition; higher rungs encode in parallel at
  //             below-normal CPU priority and each is published as soon as it is done
  //   as soon as download.mp4, thumbnails and one rendition exist: captions and SafeVideo are queued, so
  //             they run alongside the remaining rungs instead of after all of them
  async function processVideo(job, { isCancelled }) {
    const id = job.videoId, source = job.payload.source;
    const value = await store.get('video', id);
    if (!value) return;
    await fs.access(source);
    await fs.mkdir(path.join(mediaDirectory, String(id)), { recursive: true });
    // Captions and SafeVideo will need their models shortly: load them while the video encodes
    if (value.autoCaptions !== false && value.hasAudio !== false) warmModels(['captionSpeech', 'audioEvents']);
    warmModels(['frames']);
    const controller = new AbortController(), { signal } = controller;
    const watch = setInterval(() => { if (isCancelled()) controller.abort(); }, 1000);
    const stop = () => { if (isCancelled() || signal.aborted) throw cancelledError(); };
    const reporter = progressReporter(id);
    try {
      const probe = await probeSource(source);
      if (!probe.video) throw Object.assign(new Error('invalid_video'), { code: 'invalid_video' });
      let duration = probe.duration > 0 ? probe.duration : Number(value.durationSeconds) || 0;
      if (!(duration > 0)) throw Object.assign(new Error('invalid_video'), { code: 'invalid_video' });
      stop();
      // 360° / VR metadata (an edited video's new source has none, so nothing found keeps what was there)
      const vr = vrLayout.detect(probe.video);
      if (vr) await store.change('video', id, document => { document.vrDetected = vr; if (!document.vrChoice) document.vr = vr; });
      const plan = sourcePlan(probe);
      // Never upscale: only heights up to the source, plus the source height itself
      const heights = processingPlan.qualities(value.height);
      const topHeight = Math.max(...heights);
      // The top rung is segmented without re-encoding only when the source is H.264 at that exact size, with
      // key frames close enough for ~4 s segments and a bitrate in line with what the encoder would produce
      const topCopy = plan.copyVideo && plan.height === topHeight && plan.bitsPerPixel > 0 && plan.bitsPerPixel <= 0.1
        ? longestKeyframeGap(source, probe.video.index, duration).then(gap => gap <= processingPlan.segmentSeconds(topHeight) + 0.05)
        : Promise.resolve(false);
      topCopy.catch(() => {});

      const original = filePath(id, 'download.mp4');
      const qualities = [], rungProgress = Object.fromEntries(heights.map(height => [height + 'p', 0])), active = new Set(), failed = [];
      let originalReady = false, thumbnailsReady = false, analysisQueued = false, previewFile = null, publishing = Promise.resolve();
      const updateRungs = (now = false) => reporter.update('resolutions', {
        progress: Object.values(rungProgress).reduce((sum, item) => sum + item, 0) / heights.length,
        rungs: { ...rungProgress }, current: [...active].sort((a, b) => a - b).map(height => height + 'p')[0] || null,
        active: [...active].sort((a, b) => a - b).map(height => height + 'p'), done: qualities.map(item => item.label), total: heights.length,
        ...(failed.length ? { failed: true, failedRungs: [...failed] } : {}),
      }, now);
      const publish = () => (publishing = publishing.then(() => qualities.length && store.change('video', id, async (document, connection) => {
        document.status = 'ready';
        document.qualities = [...qualities].sort((a, b) => b.height - a.height);
        document.mediaUrl = document.qualities[0].src;
        document.stream = true;
        // Progressive fallback: download.mp4 once written, until then an MP4 of the first rendition
        document.previewSrc = mediaUrl(id, originalReady || !previewFile ? 'download.mp4' : previewFile);
        await notifySubscribers(connection, 'video', document);
      })));
      // Captions and SafeVideo start once their inputs exist (download.mp4, thumbnails, a ready video)
      async function queueAnalysis() {
        if (analysisQueued || !originalReady || !thumbnailsReady || !qualities.length) return;
        analysisQueued = true;
        await publishing;
        await store.change('video', id, async (document, connection) => {
          if (document.autoCaptions !== false && !document.captionJob) {
            document.captionJob = { state: 'queued', progress: 0, language: document.language || null };
            await enqueue(store, 'captions', id, { language: document.captionJob.language }, { connection });
          }
          await enqueue(store, 'safety', id, {}, { connection });
        });
      }

      // Original-quality MP4 (download, captions, SafeVideo), preserving the frame rate
      const originalTask = (async () => {
        const temporary = original + '.part';
        const input = ['-y', '-nostdin', '-loglevel', 'error', ...media.uploadInputArgs, '-i', source, '-map', '0:V:0', '-map', '0:a?'];
        const output = ['-movflags', '+faststart', '-f', 'mp4', temporary];
        const options = { duration, onProgress: fraction => reporter.update('encode', { progress: fraction }), timeout: 6 * 60 * 60 * 1000, signal };
        let copied = false;
        if (plan.copyVideo) {
          try { await encode(media.ffmpeg(), [...input, '-c:v', 'copy', '-c:a', plan.audioCopy ? 'copy' : 'aac', ...output], options); copied = true; }
          catch (error) { if (signal.aborted) throw cancelledError(); console.error('SuperVidPlayer original stream copy failed, re-encoding:', error.code || error.message); }
        }
        if (!copied) await encode(media.ffmpeg(), [...input, '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-preset', 'fast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', ...output], options);
        await fs.rename(temporary, original);
        const { stdout } = await run(media.ffprobe(), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', original], { windowsHide: true, timeout: 30000 });
        const measured = Number(stdout.trim());
        if (!Number.isFinite(measured) || measured <= 0) throw Object.assign(new Error('invalid_video'), { code: 'invalid_video' });
        duration = measured;
        if (measured !== value.durationSeconds) await store.change('video', id, document => { document.durationSeconds = measured; });
        originalReady = true;
        await reporter.update('encode', { progress: 1, mode: copied ? 'copy' : 'encode' }, true);
        // Extra audio tracks: one remuxed MP4 per track (video copied, no re-encode) for audio track selection
        const audioTracks = Array.isArray(value.audioTracks) ? value.audioTracks : [];
        await Promise.all(audioTracks.slice(1).map(async track => {
          try {
            await run(media.ffmpeg(), ['-y', '-nostdin', '-loglevel', 'error', '-i', original, '-map', '0:v:0', '-map', '0:a:' + track.index, '-c', 'copy', '-movflags', '+faststart', filePath(id, 'audio-' + track.index + '.mp4')], { windowsHide: true, timeout: 60 * 60 * 1000, maxBuffer: 1024 * 1024, signal });
            track.src = mediaUrl(id, 'audio-' + track.index + '.mp4');
          } catch (error) { if (signal.aborted) throw cancelledError(); console.error('SuperVidPlayer alternate audio failed:', error.code || error.message); }
        }));
        if (audioTracks.length > 1) await store.change('video', id, document => { document.audioTracks = audioTracks; });
        if (previewFile) await publish();
        await queueAnalysis();
      })();
      // The original is required: if it fails, stop the other FFmpeg processes
      originalTask.catch(() => controller.abort());

      // Thumbnails: three seeked single-frame grabs from the upload, in parallel
      const thumbnailsTask = (async () => {
        const results = await Promise.all([0, 1, 2].map(async index => {
          const filename = 'thumbnail-auto-' + (index + 1) + '.jpg';
          try {
            const output = filePath(id, filename);
            await run(media.ffmpeg(), ['-y', '-nostdin', '-loglevel', 'error', ...media.uploadInputArgs, '-ss', String(duration * (index + 1) / 4), '-i', source, '-map', '0:V:0', '-frames:v', '1', '-vf', 'scale=1280:-2', '-q:v', '3', output], { windowsHide: true, maxBuffer: 1024 * 1024, timeout: 60000, signal });
            if ((await fs.stat(output)).size) return mediaUrl(id, filename);
          } catch (error) { if (!signal.aborted) console.error('SuperVidPlayer thumbnail failed:', error.code || error.message); }
          return null;
        }));
        stop();
        const thumbnails = results.filter(Boolean);
        await store.change('video', id, document => { document.autoThumbnails = thumbnails; if (document.thumbnailChoice !== 'custom') document.thumbnail = thumbnails[(Number(String(document.thumbnailChoice || 'auto-1').split('-')[1]) || 1) - 1] || thumbnails[0]; });
        await reporter.update('thumbnails', { progress: 1 }, true);
        thumbnailsReady = true;
        await queueAnalysis();
      })();

      const board = { interval: storyboardInterval(duration), done: false };
      await clearStoryboard(id);
      async function encodeRung(height, first) {
        const label = height + 'p';
        if (!first) await rungSlots.acquire(signal);
        let hardware = null;
        try {
          stop();
          active.add(height); updateRungs();
          const onProgress = fraction => { rungProgress[label] = fraction; return updateRungs(); };
          const copy = height === topHeight && await topCopy.catch(() => false);
          let encoder = 'libx264';
          if (!copy && !first) {
            const available = await hardwareEncoder(media.ffmpeg());
            if (available && hardwareSlots.tryAcquire()) { hardware = available; encoder = available; }
          }
          const options = { inputArgs: media.uploadInputArgs, signal, priority: first ? undefined : backgroundPriority, preset: first ? 'veryfast' : 'fast' };
          const withBoard = first ? { interval: board.interval } : null;
          try {
            const quality = await rendition(id, source, height, duration, value.hasAudio, onProgress, { ...options, encoder, copy, storyboard: withBoard });
            if (withBoard) board.done = true;
            return quality;
          } catch (error) {
            if (signal.aborted) throw cancelledError();
            if (!copy && !hardware && !withBoard) throw error;
            // Fall back to the plain libx264 encode (storyboard then made separately)
            console.error('SuperVidPlayer rendition ' + label + ' retrying with libx264:', error.code || error.message);
            if (hardware) { hardwareSlots.release(); hardware = null; }
            rungProgress[label] = 0;
            return await rendition(id, source, height, duration, value.hasAudio, onProgress, { ...options, encoder: 'libx264', copy: false, storyboard: null });
          }
        } finally {
          active.delete(height);
          if (hardware) hardwareSlots.release();
          if (!first) rungSlots.release();
        }
      }
      async function rungTask(height, first) {
        let quality;
        try { quality = await encodeRung(height, first); }
        catch (error) {
          if (signal.aborted || error.code === 'cancelled') return;
          console.error('SuperVidPlayer rendition ' + height + 'p failed:', error.code || error.message);
          rungProgress[height + 'p'] = 1; failed.push(height + 'p');
          await updateRungs(true);
          return;
        }
        rungProgress[height + 'p'] = 1;
        qualities.push(quality);
        await updateRungs(true);
        const firstPublished = qualities.length === 1;
        await publish();
        // Until download.mp4 exists, editors and the progressive fallback use an MP4 of this rendition
        if (firstPublished && !originalReady && !signal.aborted) {
          try {
            const name = 'mp4-' + height + '.mp4', target = filePath(id, name);
            await run(media.ffmpeg(), ['-y', '-nostdin', '-loglevel', 'error', '-i', filePath(id, height + '/index.m3u8'), '-c', 'copy', '-movflags', '+faststart', '-f', 'mp4', target + '.part'], { windowsHide: true, timeout: 60 * 60 * 1000, maxBuffer: 1024 * 1024, signal });
            await fs.rename(target + '.part', target);
            previewFile = name;
            if (!originalReady) await publish();
          } catch (error) { if (!signal.aborted) console.error('SuperVidPlayer preview MP4 failed:', error.code || error.message); }
        }
        await queueAnalysis();
      }

      const [firstHeight, ...laterHeights] = heights;
      const firstTask = rungTask(firstHeight, true).then(async () => {
        if (board.done) return finishStoryboard(id, duration, board.interval);
        stop();
        const gap = await longestKeyframeGap(source, probe.video.index, duration).catch(() => Infinity);
        return storyboard(id, source, duration, { inputArgs: media.uploadInputArgs, keyframesOnly: gap <= board.interval, signal });
      }).then(() => reporter.update('storyboard', { progress: 1 }, true), error => {
        if (signal.aborted) return;
        console.error('SuperVidPlayer storyboard failed:', error.code || error.message);
        return reporter.update('storyboard', { progress: 1, failed: true }, true);
      });
      const results = await Promise.allSettled([originalTask, thumbnailsTask, firstTask, ...laterHeights.map(height => rungTask(height, false))]);
      stop();
      for (const result of results) if (result.status === 'rejected') throw result.reason;
      await publishing;
      await reporter.close();
      await store.change('video', id, async (document, connection) => {
        document.status = 'ready';
        document.previewSrc = mediaUrl(id, 'download.mp4');
        if (!qualities.length) { document.qualities = []; document.mediaUrl = document.previewSrc; document.stream = false; }
        document.processing = { ...document.processing, state: 'done', progress: 1, stage: 'done' };
        document.metadata = { ...document.metadata, downloadReady: true };
        await notifySubscribers(connection, 'video', document);
        if (document.autoCaptions !== false && !document.captionJob) {
          document.captionJob = { state: 'queued', progress: 0, language: document.language || null };
          await enqueue(store, 'captions', id, { language: document.captionJob.language }, { connection });
        }
        if (!analysisQueued) await enqueue(store, 'safety', id, {}, { connection });
        await enqueue(store, 'copyright', id, {}, { connection });
      });
      await fs.rm(source, { force: true }).catch(error => console.error('SuperVidPlayer upload cleanup failed:', error.code || error.message));
    } catch (error) {
      if (isCancelled() || (signal.aborted && (error?.name === 'AbortError' || error?.code === 'ABORT_ERR'))) throw cancelledError();
      throw error;
    } finally {
      clearInterval(watch);
      controller.abort();
      await reporter.close().catch(() => {});
    }
  }

  async function captions(job, { isCancelled }) {
    const id = job.videoId;
    const video = await store.get('video', id);
    if (!video || video.status !== 'ready') throw Object.assign(new Error('not_ready'), { code: 'not_ready' });
    const check = document => {
      if (isCancelled() || document.captionJob?.state === 'cancelled' ||
          document.captionJob?.requestId !== job.payload.requestId) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
    };
    const report = fraction => store.change('video', id, document => {
      check(document);
      document.captionJob = { ...(document.captionJob || {}), state: 'processing', progress: fraction };
    });
    await report(0);
    let result;
    if (video.hasAudio === false) result = { state: 'no_speech', cues: [] };
    else {
      const copy = await media.localCopy(id, 'download.mp4');
      try { result = await generateCaptions(copy.path, { duration: Number(video.durationSeconds) || 0, language: job.payload.language || video.language, onProgress: report, isCancelled }); }
      finally { await copy.release(); }
    }
    if (result.state === 'no_speech') {
      await store.change('video', id, document => {
        check(document);
        document.captionJob = { state: 'no_speech', progress: 1, language: null };
      });
      return;
    }
    const language = result.language;
    const track = await saveTrack(store, video, { language, kind: 'auto', origin: 'auto', cues: result.cues,
      generation: { check, replace: job.payload.replace, soundEvents: result.soundEvents } });
    if (!track) return;
    const latest = await store.get('video', id);
    if (latest.autoChapters !== false && !(latest.chapters || []).length) {
      const chapters = automaticChapters(result.cues, Number(latest.durationSeconds) || 0);
      await store.change('video', id, document => { document.autoChapterList = chapters; });
    }
    await enqueue(store, 'safety', id, { framesOnlyIfMissing: true });
  }

  async function safety() {
    throw new Error('SafeVideo is not part of the public source (see supervidplayer-server/README.md)');
  }

  async function waveform(job) {
    const id = job.videoId;
    const video = await store.get('video', id);
    const bucket = 800; // 100 ms at 8 kHz
    const peaks = [];
    const copy = await media.localCopy(id, 'download.mp4');
    await new Promise((resolve, reject) => {
      const child = spawn(media.ffmpeg(), ['-nostdin', '-loglevel', 'error', '-i', copy.path, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'], { windowsHide: true });
      let carry = Buffer.alloc(0), count = 0, peak = 0;
      child.stdout.on('data', chunk => {
        const data = carry.length ? Buffer.concat([carry, chunk]) : chunk;
        const usable = data.length - (data.length % 2);
        for (let offset = 0; offset < usable; offset += 2) {
          peak = Math.max(peak, Math.abs(data.readInt16LE(offset)));
          if (++count === bucket) { peaks.push(Math.round(peak / 327.67)); peak = 0; count = 0; }
        }
        carry = data.subarray(usable);
      });
      child.on('error', reject);
      child.on('close', code => { if (count) peaks.push(Math.round(peak / 327.67)); code === 0 ? resolve() : reject(Object.assign(new Error('waveform_failed'), { code: 'waveform_failed' })); });
    }).finally(() => copy.release());
    await fs.mkdir(path.join(mediaDirectory, String(id)), { recursive: true });
    await fs.writeFile(filePath(id, 'waveform.json'), JSON.stringify({ secondsPerPeak: 0.1, duration: video?.durationSeconds || peaks.length / 10, peaks }));
  }

  async function mp4Export(job) {
    const id = job.videoId, height = Number(job.payload.height);
    if (!allHeights.includes(height) && !Number.isInteger(height)) throw Object.assign(new Error('invalid_quality'), { permanent: true });
    const target = filePath(id, 'mp4-' + height + '.mp4'), temporary = target + '.part';
    await fs.mkdir(path.dirname(target), { recursive: true });
    const folder = await media.localFolder(id, String(height));
    try { await run(media.ffmpeg(), ['-y', '-nostdin', '-loglevel', 'error', '-i', path.join(folder.path, 'index.m3u8'), '-c', 'copy', '-movflags', '+faststart', '-f', 'mp4', temporary], { windowsHide: true, timeout: 2 * 60 * 60 * 1000, maxBuffer: 1024 * 1024 }); }
    finally { await folder.release(); }
    await fs.rename(temporary, target);
  }

  // Older videos: add storyboards and manifest hashes in the background
  async function backfill(job) {
    const id = job.videoId;
    const video = await store.get('video', id);
    if (!video || video.status !== 'ready') return;
    if (!video.storyboard) {
      const copy = await media.localCopy(id, 'download.mp4').catch(() => null);
      if (copy) await storyboard(id, copy.path, Number(video.durationSeconds) || 0).catch(error => console.error('SuperVidPlayer storyboard backfill failed:', error.code || error.message)).finally(() => copy.release());
    }
    for (const quality of video.qualities || []) {
      const manifest = JSON.parse(await media.readMedia(id, quality.height + '/manifest.json', 'utf8').catch(() => '{}'));
      if (manifest.segments?.length && !manifest.initSha256) await ensureManifest(id, quality.height, video.hasAudio);
    }
  }

  // ------------------------------------------------------------------ Studio Editor (svp-edits.js)
  // Renders the original (original.mp4, kept the first time) with the edits, moves manual captions, chapters and
  // end screens to the new timeline, clears the old outputs and hands the result to the normal processing job.
  // payload.edits is null to go back to the original.
  async function editJob(job, { isCancelled }) {
    const id = job.videoId, edits = job.payload.edits || null;
    let video = await store.get('video', id);
    if (!video) return;
    await fs.mkdir(path.join(mediaDirectory, String(id)), { recursive: true });
    if (!(await media.statMedia(id, 'original.mp4'))) {
      // The first edit: the upload as it is now becomes the kept original
      const current = await media.localCopy(id, 'download.mp4');
      try { await fs.copyFile(current.path, filePath(id, 'original.mp4')); }
      finally { await current.release(); }
    }
    const source = await media.localCopy(id, 'original.mp4');
    await fs.mkdir(media.uploadDirectory, { recursive: true });
    const target = path.join(media.uploadDirectory, randomUUID() + '.part');
    let newDuration;
    try {
      const probe = await probeSource(source.path);
      if (!probe.video) throw Object.assign(new Error('invalid_video'), { code: 'invalid_video', permanent: true });
      const originalDuration = Number(video.editOriginal?.durationSeconds) || probe.duration;
      if (editing.unchanged(edits, originalDuration)) {
        await fs.copyFile(source.path, target);
        newDuration = originalDuration;
      } else {
        // FFmpeg turns rotated phone videos upright before the filters, so blur areas use the upright size
        const rotation = Math.abs(Number((probe.video.side_data_list || []).find(item => item.rotation !== undefined)?.rotation) || 0) % 180;
        const [width, height] = rotation === 90 ? [probe.video.height, probe.video.width] : [probe.video.width, probe.video.height];
        const plan = editing.filterGraph(edits, { width, height, duration: originalDuration, audioStreams: probe.audioCount });
        // Every audio track stays (dubs, commentary), with its language and title
        const keepAudioInfo = Array.from({ length: probe.audioCount }, (_, index) => ['-map_metadata:s:a:' + index, '0:s:a:' + index]).flat();
        newDuration = plan.duration;
        const report = fraction => store.change('video', id, document => { document.processing = { ...(document.processing || {}), state: 'processing', stage: 'editing', progress: Math.min(0.99, fraction) }; });
        const controller = new AbortController();
        const watch = setInterval(() => { if (isCancelled()) controller.abort(); }, 1000);
        try {
          await encode(media.ffmpeg(), ['-y', '-nostdin', '-loglevel', 'error', '-i', source.path, '-filter_complex', plan.graph, ...plan.maps, ...keepAudioInfo,
            '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p', ...(probe.audioCount ? ['-c:a', 'aac', '-b:a', '192k'] : []),
            '-movflags', '+faststart', '-f', 'mp4', target], { duration: newDuration, onProgress: report, timeout: 12 * 60 * 60 * 1000, signal: controller.signal });
        } finally { clearInterval(watch); }
      }
    } catch (error) { await fs.rm(target, { force: true }).catch(() => {}); throw error; }
    finally { await source.release(); }

    // Move what was made for the previous timeline to the new one
    video = await store.get('video', id);
    const originalDuration = Number(video.editOriginal?.durationSeconds) || Number(video.durationSeconds);
    const previousRanges = editing.keepRanges(video.edits || null, originalDuration), nextRanges = editing.keepRanges(edits, originalDuration);
    const timer = editing.retimer(previousRanges, nextRanges);
    const oldDuration = Number(video.durationSeconds) || originalDuration;
    for (const track of video.captions || []) {
      const trackKey = trackId(id, track.language, track.kind);
      if (track.kind === 'auto') { await store.remove('captions', trackKey); continue; }
      const record = await readTrack(store, video, track.language, track.kind);
      if (!record) continue;
      const retimed = editing.retimeTrack(record.cues, record.editRemovedCues, previousRanges, nextRanges);
      const moved = { ...record, cues: retimed.cues, editRemovedCues: retimed.removed };
      if (record.draft) { const draft = editing.retimeTrack(record.draft.cues, record.draft.editRemovedCues, previousRanges, nextRanges); moved.draft = { ...record.draft, cues: draft.cues, editRemovedCues: draft.removed }; }
      await store.put('captions', moved, { owner: video.ownerAccountId, parent: video.id });
    }
    // Translations follow the old timeline; viewers ask for them again
    await removeTranslations(store, id);
    // Old outputs go; the kept original and custom thumbnails stay
    await media.clearVideoMedia(id, name => name === 'original.mp4' || /^thumbnail-custom-\d+\.(?:png|jpg|webp|gif)$/.test(name));
    await store.change('video', id, async (document, connection) => {
      document.edits = edits && !editing.unchanged(edits, originalDuration) ? edits : null;
      document.durationSeconds = newDuration;
      document.chapters = editing.retimeChapters(document.chapters, timer);
      document.autoChapterList = [];
      document.endScreens = editing.retimeEndScreens(document.endScreens, oldDuration, newDuration);
      document.captions = (document.captions || []).filter(track => track.kind !== 'auto');
      delete document.captionJob; // auto captions are made again for the new timeline
      document.qualities = []; document.storyboard = null; document.stream = false; document.mediaUrl = null; document.previewSrc = null;
      document.autoThumbnails = [];
      document.thumbnail = document.thumbnailChoice === 'custom' ? document.customThumbnail || null : null;
      if (Array.isArray(document.audioTracks)) document.audioTracks = document.audioTracks.map(({ src, ...track }) => track);
      document.metadata = { ...document.metadata, downloadReady: false, sourceUploadId: path.basename(target, '.part') };
      document.processing = { state: 'processing', progress: 0, stage: 'queued', steps: {} };
      document.status = 'processing';
      document.revision = (document.revision || 0) + 1;
      await enqueue(store, 'process', id, { source: target }, { connection });
    });
    // Going back to the original: nothing is kept any more
    if (!edits || editing.unchanged(edits, originalDuration)) {
      await store.change('video', id, document => { delete document.editOriginal; delete document.edits; });
      await media.removeMedia(id, 'original.mp4').catch(() => {});
    }
  }
  // An edit that can't be made leaves the video as it was before the edit was asked for
  const editFailed = job => store.change('video', job.videoId, document => {
    document.status = 'ready';
    document.processing = { ...(document.processing || {}), state: 'done', stage: 'done', progress: 1, editError: 'edit_failed' };
    document.editError = { at: new Date().toISOString(), code: 'edit_failed' };
  });

  // ------------------------------------------------------------------ R2 offload
  // With R2 configured, each successful job ends by moving the video's local files to R2 (svp-media.js offload).
  // Skipped while the video is still processing or live, or while another job for it is running (that job's end
  // offloads instead), so a folder is never removed under FFmpeg.
  const runningHere = new Map();
  async function offloadVideo(id, jobId) {
    if (!media.remote() || runningHere.get(String(id))) return 0;
    const video = await store.get('video', id);
    if (!video || video.processing?.state === 'processing' || (video.live && video.live.state !== 'ended')) return 0;
    const jobs = await store.list('svp-job', { parent: String(id), limit: 1000 }).catch(() => []);
    if (jobs.some(other => other.id !== jobId && other.state === 'running')) return 0;
    const uploaded = await media.offload(id);
    if (uploaded) await store.change('video', id, document => { document.storage = 'r2'; }).catch(() => {});
    return uploaded;
  }
  // Moves an older video (kept on disk before R2 was configured) to R2, adding its offline hashes first
  async function offloadJob(job) {
    const id = job.videoId, video = await store.get('video', id);
    if (!video || video.status !== 'ready') return;
    for (const quality of video.qualities || []) {
      const manifest = JSON.parse(await media.readMedia(id, quality.height + '/manifest.json', 'utf8').catch(() => '{}'));
      if (manifest.segments?.length && !manifest.initSha256) await ensureManifest(id, quality.height, video.hasAudio).catch(() => {});
    }
  }
  const offloadAfter = handler => async (job, context) => {
    const id = String(job.videoId);
    runningHere.set(id, (runningHere.get(id) || 0) + 1);
    let done = false;
    try { const result = await handler(job, context); done = true; return result; }
    finally {
      const left = runningHere.get(id) - 1;
      if (left) runningHere.set(id, left); else runningHere.delete(id);
      if (done) await offloadVideo(id, job.id).catch(error => console.error('SuperVidPlayer R2 offload failed:', error.code || error.message));
    }
  };

  return {
    process: offloadAfter(processVideo),
    offload: offloadAfter(offloadJob),
    edit: offloadAfter(editJob),
    'edit:failed': editFailed,
    'process:failed': job => store.change('video', job.videoId, document => { document.status = 'failed'; document.failedAt = new Date().toISOString(); document.processing = { ...(document.processing || {}), state: 'failed', error: 'processing_failed' }; }),
    captions: offloadAfter(captions),
    'captions:failed': job => store.change('video', job.videoId, document => {
      if (document.captionJob?.requestId === job.payload.requestId && ['queued', 'processing'].includes(document.captionJob?.state)) {
        document.captionJob = { ...document.captionJob, state: 'failed' };
      }
    }),
    safety: offloadAfter(safety),
    waveform: offloadAfter(waveform),
    'mp4-export': offloadAfter(mp4Export),
    backfill: offloadAfter(backfill),
    'hash-original': offloadAfter(job => hashOriginal(job.videoId)),
    ...createTranslationHandlers(store),
  };
}

module.exports = { createHandlers, saveTrack, writeManifest, ensureManifest, hashOriginal };
