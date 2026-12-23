'use strict';
// Uploads processed in the uploader's browser (supervidplayer/svp-process-worker.js: Mediabunny + WebCodecs) instead
// of server FFmpeg. SuperVidPlayer on Cloudflare (Workers + R2, no FFmpeg) only takes these; other servers take both.
//
//   POST /uploads { action: 'create', processing: 'browser', ... }   the draft (supervidplayer-uploads.js)
//   POST /uploads/browser { action: 'begin', uploadId, info }        what the browser found in the file
//   PUT  /uploads/files?uploadId&path[&part&parts&size]             one output file (or one part of a large one),
//                                                                    checked against its X-SVP-SHA256
//   POST /uploads/browser { action: 'progress', uploadId, ... }      progress for Studio and the upload dialog
//   POST /uploads/browser { action: 'rung', uploadId, quality }      a quality is ready: the video can play
//   POST /uploads/browser { action: 'processed', uploadId, result }  everything is up: checks and captions start
//   POST /uploads/browser { action: 'failed', uploadId, code }       the browser couldn't process the file
const express = require('express');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const media = require('./svp-media');
const r2 = require('./svp-r2');
const { enqueue } = require('./svp-jobs');
const { notifySubscribers } = require('./channel-notifications');
// Copyright prints: not part of the public source (see supervidplayer-server/README.md)
require('./svp-copyright-match');

const HEIGHT = '(?:144|240|360|480|720|1080|1440|2160|4320|[1-9]\\d{1,3})';
const FILES = new RegExp('^(?:' + HEIGHT + '/(?:init\\.mp4|seg-\\d{4}\\.m4s|index\\.m3u8|manifest\\.json)|download\\.mp4|' +
  'thumbnail-auto-[1-3]\\.jpg|storyboard-\\d{3}\\.jpg|storyboard\\.json|waveform\\.json|captions-audio\\.wav)$');
const PARTED = new Set(['download.mp4', 'captions-audio.wav']);
const MAX_PIECE = 64 * 1024 * 1024;
const CODEC_NAMES = { avc: 'h264', hevc: 'hevc', vp8: 'vp8', vp9: 'vp9', av1: 'av1', aac: 'aac', opus: 'opus', mp3: 'mp3', vorbis: 'vorbis', flac: 'flac' };

function installBrowserUploads(router, { store, route, requireAccount, failure, managedChannel, managed }) {
  async function ownUpload(req, id) {
    const value = await store.requireOwned('upload', String(id || ''), requireAccount(req));
    if (value.mode !== 'browser') throw failure('invalid_upload', 409);
    return value;
  }

  // Large files arrive in equal parts (the last may be shorter). With an R2 binding they become one R2 multipart
  // upload; elsewhere they are written into place on disk (and offloaded to R2 with the rest once processed).
  async function savePart(value, file, part, parts, size, bytes) {
    const id = value.videoId, recordId = value.id + ':' + file;
    const binding = r2.bound?.();
    let record = await store.get('svp-part', recordId);
    if (!record || record.parts !== parts || record.size !== size) {
      record = { id: recordId, file, parts, size, partSize: bytes.length, done: [], etags: {} };
      if (binding) record.multipartId = (await binding.createMultipart(media.mediaKey(id, file), media.contentType(file))).uploadId;
    }
    if (part < parts && bytes.length !== record.partSize) throw failure('invalid_part', 422);
    if (binding) {
      const upload = binding.resumeMultipart(media.mediaKey(id, file), record.multipartId);
      const uploaded = await upload.uploadPart(part, bytes);
      record.etags[part] = uploaded.etag;
    } else {
      const target = media.filePath(id, file + '.part');
      await fs.mkdir(path.dirname(target), { recursive: true });
      const handle = await fs.open(target, 'a+').then(async opened => { await opened.close(); return fs.open(target, 'r+'); });
      try { await handle.write(bytes, 0, bytes.length, (part - 1) * record.partSize); } finally { await handle.close(); }
    }
    if (!record.done.includes(part)) record.done.push(part);
    if (record.done.length === parts) {
      if (binding) {
        const upload = binding.resumeMultipart(media.mediaKey(id, file), record.multipartId);
        await upload.complete(Array.from({ length: parts }, (_, index) => ({ partNumber: index + 1, etag: record.etags[index + 1] })));
      } else {
        const target = media.filePath(id, file);
        await fs.rename(target + '.part', target);
        if ((await fs.stat(target)).size !== size) { await fs.rm(target, { force: true }); throw failure('invalid_part', 422); }
      }
      await store.remove('svp-part', recordId);
      return true;
    }
    await store.put('svp-part', record, { owner: value.ownerAccountId, parent: value.id });
    return false;
  }

  router.put('/uploads/files', express.raw({ type: 'application/octet-stream', limit: MAX_PIECE }), route(async (req, res) => {
    const value = await ownUpload(req, req.query.uploadId);
    if (value.state !== 'uploading') throw failure('upload_closed', 409);
    const file = String(req.query.path || ''), bytes = req.body;
    if (!FILES.test(file)) throw failure('invalid_path', 422);
    if (!Buffer.isBuffer(bytes) || !bytes.length) throw failure('invalid_chunk', 422);
    if (createHash('sha256').update(bytes).digest('hex') !== String(req.get('X-SVP-SHA256') || '').toLowerCase()) throw failure('hash_mismatch', 422);
    if (req.query.part !== undefined) {
      const part = Number(req.query.part), parts = Number(req.query.parts), size = Number(req.query.size);
      if (!PARTED.has(file) || !Number.isSafeInteger(part) || !Number.isSafeInteger(parts) || part < 1 || part > parts || parts > 10000 || !Number.isSafeInteger(size) || size <= 0) throw failure('invalid_part', 422);
      const finished = await savePart(value, file, part, parts, size, bytes);
      return res.json({ ok: true, finished });
    }
    if (PARTED.has(file)) throw failure('invalid_part', 422);
    await media.saveMedia(value.videoId, file, bytes);
    res.json({ ok: true });
  }));

  router.post('/uploads/browser', route(async (req, res) => {
    const input = req.body || {}, value = await ownUpload(req, input.uploadId);
    const id = value.videoId;
    if (input.action === 'begin') {
      const info = input.info || {};
      const width = Math.round(Number(info.width)), height = Math.round(Number(info.height)), duration = Number(info.duration);
      if (!(width > 0 && height > 0 && width <= 16384 && height <= 16384 && duration > 0)) throw failure('invalid_video', 422);
      await managedChannel(value.channelId, requireAccount(req), 'content');
      const video = await store.change('video', id, draft => {
        if (!['uploading', 'processing', 'failed', 'ready'].includes(draft.status) || value.state === 'complete') return;
        const technical = {
          fileName: value.fileName, container: String(value.fileName).split('.').pop().toLowerCase(), sizeBytes: value.size, bitrate: Math.round(value.size * 8 / duration) || null,
          width, height, aspectRatio: null, frameRate: Number(info.frameRate) > 0 ? Math.round(Number(info.frameRate) * 1000) / 1000 : null,
          videoCodec: CODEC_NAMES[info.codec] || String(info.codec || '').slice(0, 20) || null, pixelFormat: null, colorTransfer: null, hdr: false,
          rotation: Number(info.rotation) || 0, audio: info.hasAudio ? [{ codec: CODEC_NAMES[info.audioCodec] || String(info.audioCodec || '').slice(0, 20) || null, channels: null, sampleRate: null, language: null, title: null }] : [],
          recordedAt: null, processedIn: 'browser',
        };
        Object.assign(draft, {
          durationSeconds: duration, width, height, kind: height > width ? 'short' : 'video', hasAudio: Boolean(info.hasAudio),
          audioTracks: info.hasAudio ? [{ index: 0, language: null, title: null }] : [],
          status: draft.qualities?.length ? 'ready' : 'processing', processing: { state: 'processing', progress: 0, stage: 'browser', steps: {} },
          upload: { ...draft.upload, startedAt: draft.upload?.startedAt || new Date().toISOString() },
          metadata: { ...draft.metadata, technical },
        });
      });
      return res.json({ video: managed(video) });
    }
    if (input.action === 'progress') {
      const steps = {};
      for (const step of ['resolutions', 'original', 'pictures', 'sound']) {
        const progress = Number(input.steps?.[step]);
        if (Number.isFinite(progress)) steps[step] = { progress: Math.max(0, Math.min(1, progress)) };
      }
      if (input.current) steps.resolutions = { ...(steps.resolutions || {}), current: String(input.current).slice(0, 8) };
      await store.change('video', id, draft => {
        if (draft.processing?.state !== 'processing') return;
        const overall = Number(input.overall);
        draft.processing = { ...draft.processing, progress: Number.isFinite(overall) ? Math.max(0, Math.min(1, overall)) : draft.processing.progress, steps: { ...draft.processing.steps, ...steps } };
      });
      return res.json({ ok: true });
    }
    if (input.action === 'rung') {
      const height = Math.round(Number(input.quality?.height));
      if (height > 2160) throw failure('invalid_quality', 422);
      if (!new RegExp('^' + HEIGHT + '$').test(String(height))) throw failure('invalid_quality', 422);
      const manifest = JSON.parse(await media.readMedia(id, height + '/manifest.json', 'utf8').catch(() => { throw failure('quality_missing', 409); }));
      const quality = {
        label: height + 'p', height, src: media.mediaUrl(id, height + '/manifest.json'), mime: String(manifest.mime || '').slice(0, 120),
        type: 'video/mp4', bytes: Number(manifest.bytes) || 0, bandwidth: Number(manifest.bandwidth) || 0,
      };
      const video = await store.change('video', id, async (draft, connection) => {
        draft.qualities = [...(draft.qualities || []).filter(item => item.height !== height), quality].sort((a, b) => b.height - a.height);
        draft.mediaUrl = draft.qualities[0].src;
        draft.stream = true;
        if (draft.status === 'processing' || draft.status === 'uploading') draft.status = 'ready';
        await notifySubscribers(connection, 'video', draft);
      });
      return res.json({ video: managed(video) });
    }
    if (input.action === 'failed') {
      const code = /^[a-z_]{1,40}$/.test(input.code || '') ? input.code : 'process_failed';
      await store.change('video', id, draft => {
        if (draft.qualities?.length) return; // it already plays: keep what is there
        draft.status = 'failed';
        draft.processing = { ...(draft.processing || {}), state: 'failed', error: code };
      });
      return res.json({ ok: true });
    }
    if (input.action !== 'processed') throw failure('invalid_action');
    if (value.state === 'complete') return res.json({ video: managed(await store.get('video', id)) });
    if (value.state !== 'uploading') throw failure('upload_closed', 409);
    const result = input.result || {};
    // Everything the video needs must have arrived
    const required = ['download.mp4', 'storyboard.json', ...((result.thumbnails || []).map(String))];
    for (const file of required) {
      if (!FILES.test(file) || !(await media.statMedia(id, file))) throw failure('files_missing', 409);
    }
    if (!(result.qualities || []).length) throw failure('files_missing', 409);
    const thumbnails = (result.thumbnails || []).filter(file => /^thumbnail-auto-[1-3]\.jpg$/.test(file)).map(file => media.mediaUrl(id, file));
    const video = await store.transaction(async connection => {
      const upload = await store.get('upload', value.id, connection, true);
      const draft = await store.get('video', id, connection, true);
      if (!upload || !draft) throw failure('not_found', 404);
      if (upload.state === 'complete') return draft;
      if (upload.state !== 'uploading') throw failure('upload_closed', 409);
      upload.state = 'complete';
      upload.received = upload.size;
      await store.put('upload', upload, {}, connection);
      Object.assign(draft, {
        autoThumbnails: thumbnails,
        storyboard: media.mediaUrl(id, 'storyboard.json'),
        previewSrc: media.mediaUrl(id, 'download.mp4'),
        status: 'ready',
        copyright: { state: 'pending' },
        guidelineCheck: { state: 'pending' },
        processing: { state: 'done', progress: 1, stage: 'done', steps: { ...(draft.processing?.steps || {}), resolutions: { progress: 1 }, original: { progress: 1 }, pictures: { progress: 1 }, sound: { progress: 1 } } },
        upload: { ...draft.upload, completedAt: new Date().toISOString() },
      });
      // With an R2 binding every file went straight to R2 (no offload needed)
      if (r2.bound?.()) draft.storage = 'r2';
      if (draft.thumbnailChoice !== 'custom') draft.thumbnail = thumbnails[(Number(String(draft.thumbnailChoice || 'auto-1').split('-')[1]) || 1) - 1] || thumbnails[0] || draft.thumbnail || null;
      const updated = await store.put('video', draft, {}, connection);
      await notifySubscribers(connection, 'video', updated);
      // Checks run on the server whatever the browser did: SafeVideo, copyright, captions (Workers AI on Cloudflare)
      if (updated.autoCaptions !== false && updated.hasAudio !== false && result.captionsAudio && !updated.captionJob) {
        updated.captionJob = { state: 'queued', progress: 0, language: updated.language || null };
        await store.put('video', updated, {}, connection);
        await enqueue(store, 'captions', id, { language: updated.captionJob.language }, { connection });
      }
      await enqueue(store, 'safety', id, {}, { connection });
      await enqueue(store, 'copyright', id, {}, { connection });
      if (updated.category === 'gaming' && !updated.gameId) await enqueue(store, 'game', id, {}, { connection });
      return updated;
    });
    // On a server with a disk, the files go to R2 now (no-op without R2)
    if (!r2.bound?.()) await media.offload(id).catch(error => console.error('SuperVidPlayer offload failed:', error.code || error.message));
    res.json({ video: managed(video) });
  }));
}

module.exports = { installBrowserUploads, FILES };
