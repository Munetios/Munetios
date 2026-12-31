'use strict';
const express = require('express');
const { randomUUID, createHash } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const vrLayout = require('./svp-vr');
const fs = require('node:fs/promises');
const path = require('node:path');
const { notifySubscribers, schedulePublication } = require('./channel-notifications');
const { encode } = require('./supervidplayer-encoding');
const media = require('./svp-media');
const { enqueue, cancel: cancelJob } = require('./svp-jobs');
const { saveTrack } = require('./svp-processing');
const { clampWords, toVtt } = require('../supervidplayer/svp-captions');
const { moderationModes } = require('./svp-content-safety');
const { verifyMediaToken } = require('./svp-signing');
const { restricts, requireFeature } = require('./svp-webfilter');
// 10 GB per file (any length), shared with both upload screens
const uploadLimits = require('../supervidplayer/svp-upload-limits');
// Failed videos and duplicate uploads are deleted after 7 days (svp-cleanup.js)
const { deletesAt, deleteVideo } = require('./svp-cleanup');
// Studio's Editor: trim, cut and blur after upload (svp-edits.js, rendered by the 'edit' job)
const editing = require('./svp-edits');
const run = promisify(execFile);
const { mediaDirectory, uploadDirectory, filePath, removeVideoMedia, mediaUrl, readTrack, trackId } = media;

const chunkSize = 8 * 1024 * 1024;
// Clients may ask for a larger chunk grid for big files (whole MiB, 1–32 MiB); the default stays 8 MiB
const maxChunkSize = 32 * 1024 * 1024;
const mib = 1024 * 1024;
const requestedChunkSize = value => Number.isSafeInteger(value) && value >= mib && value <= maxChunkSize && value % mib === 0 ? value : chunkSize;
const extensions = ['mp4', 'webm', 'mov', 'mkv', 'avi', 'mpeg', 'mpg', 'm4v'];
const visibilities = ['public', 'unlisted', 'private', 'followers_only', 'family', 'draft', 'scheduled'];
const { alwaysAvailable } = require('./svp-video-features');
const booleanSettings = ['madeForKids', 'ageRestricted', 'paidPromotion', 'syntheticContent', 'commentsEnabled', 'showCounts', 'allowEmbedding', 'allowDownload', 'autoCaptions', 'defaultCaptions', 'autoChapters', 'endScreensEnabled', 'notifyFollowers', 'allowClips'];
// Changes that SafeVideo must re-evaluate
const safetyFields = ['title', 'description', 'tags', 'chapters', 'rating', 'ageRestricted', 'madeForKids'];
const videoDefaults = { commentsEnabled: true, allowRatings: true, showCounts: true, allowEmbedding: true, allowSharing: true, allowDownload: true, allowOffline: true, autoCaptions: true, defaultCaptions: false, autoChapters: true, allowSpeed: true, endScreensEnabled: true, notifyFollowers: true, allowClips: true, madeForKids: false, ageRestricted: false, paidPromotion: false, syntheticContent: false, commentModeration: 'allow_all' };

function installUploads(router, { store, route, requireAccount, access, text, image, failure, managedChannel }) {
  async function recheckCaptionSafety() {
    throw new Error('SafeVideo is not part of the public source (see supervidplayer-server/README.md)');
  }
  async function manageVideo(id, account, permission = 'content') {
    const video = await store.get('video', id);
    if (!video) throw failure('not_found', 404);
    await managedChannel(video.channelId, account, permission);
    return video;
  }
  async function canManage(video, account) {
    if (!account) return false;
    try { await managedChannel(video.channelId, account, 'content'); return true; }
    catch (error) { if ([401, 403, 404].includes(error.status)) return false; throw error; }
  }
  const upload = async (req, id) => store.requireOwned('upload', id, requireAccount(req));

  // ------------------------------------------------------------------ uploads
  // Uploads processed in the uploader's browser (WebCodecs + Mediabunny) arrive through these routes
  require('./svp-browser-uploads').installBrowserUploads(router, { store, route, requireAccount, failure, managedChannel, managed: value => managed(value) });
  router.get('/uploads', route(async (req, res) => {
    const owner = requireAccount(req);
    if (req.query.mine === '1') {
      // Unfinished uploads, for recovery after a reload or closed tab
      const uploads = (await store.list('upload', { owner, limit: 1000 })).filter(item => item.state === 'uploading');
      return res.json({ uploads: uploads.map(({ id, videoId, channelId, fileName, size, received, chunks, fingerprint, mode, chunkSize: size_, contentType, createdAt }) => ({ id, uploadId: id, videoId, channelId, fileName, size, received, chunks: chunks || [], fingerprint, mode, chunkSize: size_, contentType, createdAt })) });
    }
    res.json(await upload(req, req.query.uploadId));
  }));

  router.post('/uploads', route(async (req, res) => {
    const owner = requireAccount(req), input = req.body || {};
    if (input.action === 'create') {
      const channel = await managedChannel(input.channelId, owner, 'content');
      const fileName = text(input.fileName, 255);
      const extension = fileName.split('.').pop().toLowerCase();
      if (!Number.isSafeInteger(input.size) || input.size <= 0 || !extensions.includes(extension)) throw failure('invalid_file', 422);
      if (uploadLimits.tooLarge(input.size)) throw failure('file_too_large', 413);
      const fingerprint = /^[a-f0-9]{64}$/.test(input.fingerprint || '') ? input.fingerprint : null;
      // Uploading the same file again on purpose (Upload anyway) makes a duplicate, deleted after 7 days
      let duplicateOf = null;
      if (fingerprint) {
        const previous = (await store.list('upload', { owner, limit: 1000 })).filter(item => item.fingerprint === fingerprint && item.channelId === channel.id);
        const wantsBrowser = input.processing === 'browser' || process.env.SVP_PROCESSING === 'browser';
        const resumable = previous.find(item => item.state === 'uploading' && item.size === input.size && (item.mode === 'browser') === wantsBrowser);
        if (resumable && await store.get('video', resumable.videoId)) return res.json({ ...resumable, uploadId: resumable.id, resumed: true });
        for (const item of previous.filter(entry => entry.state === 'complete')) {
          const existing = await store.get('video', item.videoId);
          if (!existing) continue;
          if (!input.allowDuplicate) return res.json({ duplicate: true, videoId: existing.id, title: existing.title, deleteAfterDays: 7 });
          duplicateOf = existing.id;
          break;
        }
      }
      // Browser processing (svp-browser-uploads.js): the browser encodes and sends the finished files, so no upload
      // file is kept here. SuperVidPlayer on Cloudflare (SVP_PROCESSING=browser) has no FFmpeg and only takes these.
      const browserMode = input.processing === 'browser' || process.env.SVP_PROCESSING === 'browser';
      if (process.env.SVP_PROCESSING === 'browser' && input.processing !== 'browser') throw failure('browser_processing_required', 409);
      await store.limitAction(owner, 'upload-create', 120, 3600);
      const id = randomUUID();
      if (!browserMode) {
        await fs.mkdir(uploadDirectory, { recursive: true });
        await fs.writeFile(path.join(uploadDirectory, id + '.part'), Buffer.alloc(0), { flag: 'wx' });
      }
      const videoId = await store.nextId('video');
      // The draft exists as soon as uploading starts; it is never public until published
      const draft = { ...videoDefaults, id: videoId, ownerAccountId: channel.ownerAccountId, channelId: channel.id, channelName: channel.name, channelHandle: channel.username, title: fileName.replace(/\.[^.]+$/, '').slice(0, 100), description: '', kind: 'video', category: 'standard', rating: 'general', visibility: 'draft', visibilityChoice: 'public', published: false, status: 'uploading', viewCount: 0, likeCount: 0, dislikeCount: 0, topics: [], tags: [], features: [], qualities: [], captions: [], revision: 1, upload: { id, size: input.size }, processing: { state: 'uploading', progress: 0 }, metadata: { sourceUploadId: id, fileName }, safety: { state: 'pending' }, ...(duplicateOf ? { duplicateOf } : {}) };
      let value;
      try {
        value = await store.transaction(async connection => {
          await store.put('video', draft, {}, connection, true);
          return store.put('upload', { id, uploadId: id, ownerAccountId: owner, channelId: channel.id, videoId, fileName, contentType: text(input.contentType, 100), size: input.size, received: 0, chunks: [], state: 'uploading', chunkSize: requestedChunkSize(input.chunkSize), fingerprint, ...(browserMode ? { mode: 'browser' } : {}) }, {}, connection, true);
        });
      } catch (error) { if (!browserMode) await fs.rm(path.join(uploadDirectory, id + '.part'), { force: true }); throw error; }
      return res.status(201).json(value);
    }
    const value = await upload(req, input.uploadId), source = path.join(uploadDirectory, value.id + '.part');
    if (input.action === 'cancel') {
      const removed = await store.transaction(async connection => {
        const current = await store.get('upload', value.id, connection, true);
        if (current?.state === 'cancelled') return false;
        if (current?.state !== 'uploading') throw failure('invalid_action', 409);
        const draft = await store.get('video', current.videoId, connection, true);
        current.state = 'cancelled';
        await store.put('upload', current, {}, connection);
        // A video the browser is still processing has nothing finished yet: it goes too (it may already play from its first quality, so it's kept then)
        if (draft?.status !== 'uploading' && !(current.mode === 'browser' && draft?.status === 'processing' && !draft.qualities?.length)) return false;
        return store.remove('video', draft.id, connection);
      });
      if (value.mode !== 'browser') await fs.rm(source, { force: true });
      if (removed) await removeVideoMedia(value.videoId).catch(() => {});
      return res.json({ cancelled: true });
    }
    if (input.action !== 'complete') throw failure('invalid_action');
    if (value.state === 'complete') {
      const draft = await store.get('video', value.videoId);
      if (!draft) throw failure('not_found', 404);
      return res.json({ video: managed(draft) });
    }
    if (value.state !== 'uploading' || value.received !== value.size) throw failure('upload_incomplete', 409);
    let metadata;
    try {
      const { stdout } = await run(media.ffprobe(), ['-v', 'error', ...media.uploadInputArgs, '-show_format', '-show_streams', '-of', 'json', source], { windowsHide: true, maxBuffer: 4 * 1024 * 1024, timeout: 60000 });
      metadata = JSON.parse(stdout);
    } catch (error) {
      if (['ENOENT', 'EACCES', 'EPERM'].includes(error.code) || error.killed) throw failure('processing_unavailable', 503);
      const finished = await store.get('upload', value.id);
      if (finished?.state === 'complete') {
        const draft = await store.get('video', finished.videoId);
        if (draft) return res.json({ video: managed(draft) });
      }
      throw failure('invalid_video', 422);
    }
    const stream = metadata.streams?.find(item => item.codec_type === 'video' && item.disposition?.attached_pic !== 1);
    if (!stream || !(stream.width > 0 && stream.height > 0)) throw failure('invalid_video', 422);
    const duration = [metadata.format?.duration, stream.duration].map(Number).find(seconds => Number.isFinite(seconds) && seconds > 0) ?? 0;
    await managedChannel(value.channelId, owner, 'content');
    const [num, den] = String(stream.avg_frame_rate || stream.r_frame_rate || '0/1').split('/').map(Number);
    const audio = metadata.streams.filter(item => item.codec_type === 'audio');
    const technical = {
      fileName: value.fileName, container: metadata.format.format_name, sizeBytes: Number(metadata.format.size) || value.size, bitrate: Number(metadata.format.bit_rate) || null,
      width: Number(stream.width) || 0, height: Number(stream.height) || 0, aspectRatio: stream.display_aspect_ratio && stream.display_aspect_ratio !== '0:1' ? stream.display_aspect_ratio : null,
      frameRate: den ? Math.round(num / den * 1000) / 1000 : null, videoCodec: stream.codec_name, pixelFormat: stream.pix_fmt, colorTransfer: stream.color_transfer || null,
      hdr: ['smpte2084', 'arib-std-b67'].includes(stream.color_transfer), rotation: Number(stream.tags?.rotate || stream.side_data_list?.find(item => item.rotation !== undefined)?.rotation || 0),
      audio: audio.map(item => ({ codec: item.codec_name, channels: item.channels, sampleRate: Number(item.sample_rate) || null, language: item.tags?.language || null, title: item.tags?.title || null })),
      recordedAt: metadata.format.tags?.creation_time || null,
    };
    const rotated = Math.abs(technical.rotation) % 180 === 90;
    const width = rotated ? technical.height : technical.width, height = rotated ? technical.width : technical.height;
    const video = await store.transaction(async connection => {
      const document = await store.get('upload', value.id, connection, true);
      if (!document || !['uploading', 'complete'].includes(document.state) || document.received !== document.size) throw failure('upload_incomplete', 409);
      const draft = await store.get('video', value.videoId, connection, true);
      if (!draft) throw failure('not_found', 404);
      if (document.state === 'complete') return draft;
      Object.assign(draft, {
        durationSeconds: duration, width, height, kind: height > width ? 'short' : 'video', hasAudio: audio.length > 0,
        audioTracks: audio.map((item, index) => ({ index, language: item.tags?.language || null, title: item.tags?.title || null })),
        status: 'processing', processing: { state: 'processing', progress: 0, stage: 'queued', steps: {} }, upload: { ...draft.upload, completedAt: new Date().toISOString() },
        metadata: { ...draft.metadata, technical }, recordingDate: draft.recordingDate || (technical.recordedAt ? technical.recordedAt.slice(0, 10) : null),
      });
      document.state = 'complete';
      await store.put('upload', document, {}, connection);
      const updated = await store.put('video', draft, {}, connection);
      await enqueue(store, 'process', draft.id, { source }, { connection });
      return updated;
    });
    res.json({ video: managed(video) });
  }));

  // Chunks can arrive in any order and in parallel. Each chunk sits on the upload's fixed grid (offset is a multiple
  // of chunkSize, length is a full chunk or the final remainder). The bytes are written straight to their place in
  // the .part file outside the record lock, so parallel requests never wait on each other; only the bookkeeping
  // (which chunks arrived) is serialized. `received` stays the contiguous prefix, so completion and resume work
  // exactly as before; `chunks` lists finished chunk indexes beyond that prefix.
  router.put('/uploads', express.raw({ type: 'application/octet-stream', limit: maxChunkSize + 1024 * 1024 }), route(async (req, res) => {
    const owner = requireAccount(req), id = req.query.uploadId, offset = Number(req.query.offset), bytes = req.body;
    if (!Buffer.isBuffer(bytes) || !bytes.length || !Number.isSafeInteger(offset) || offset < 0) throw failure('invalid_chunk', 422);
    // Integrity: every chunk carries its SHA-256; a corrupted chunk is rejected and retried alone
    const digest = String(req.get('x-chunk-sha256') || '').toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(digest) || createHash('sha256').update(bytes).digest('hex') !== digest) throw failure('chunk_integrity', 422);
    const fits = document => {
      const size = document.chunkSize || chunkSize;
      return document.state === 'uploading' && offset % size === 0 && offset < document.size && bytes.length === Math.min(size, document.size - offset);
    };
    const current = await store.get('upload', id);
    if (!current) throw failure('not_found', 404);
    if (current.ownerAccountId !== owner) throw failure('forbidden', 403);
    await managedChannel(current.channelId, owner, 'content');
    if (!fits(current)) throw failure('invalid_offset', 409);
    let file;
    try { file = await fs.open(path.join(uploadDirectory, current.id + '.part'), 'r+'); }
    catch (error) { if (error.code === 'ENOENT') throw failure('invalid_offset', 409); throw error; }
    try {
      let written = 0;
      while (written < bytes.length) {
        const result = await file.write(bytes, written, bytes.length - written, offset + written);
        if (!result.bytesWritten) throw failure('write_failed', 503);
        written += result.bytesWritten;
      }
      await file.datasync().catch(() => {});
    } finally { await file.close(); }
    const value = await store.change('upload', id, async document => {
      if (document.ownerAccountId !== owner) throw failure('forbidden', 403);
      if (!fits(document)) throw failure('invalid_offset', 409);
      const size = document.chunkSize || chunkSize, total = Math.ceil(document.size / size);
      const done = new Set((Array.isArray(document.chunks) ? document.chunks : []).filter(Number.isSafeInteger));
      done.add(offset / size);
      // Advance the contiguous prefix over every chunk that has arrived
      let next = Math.ceil(document.received / size);
      while (next < total && done.has(next)) { done.delete(next); next++; }
      document.received = Math.max(document.received, Math.min(document.size, next * size));
      document.chunks = [...done].filter(index => index >= next).sort((a, b) => a - b);
    });
    res.json({ received: value.received, size: value.size, chunkSize: value.chunkSize || chunkSize, chunks: value.chunks || [] });
  }));

  // ------------------------------------------------------------------ video management
  function managed(value) {
    return { ...videoDefaults, ...value, ...alwaysAvailable, allowSpeed: true, autoThumbnails: value.autoThumbnails || [], customThumbnail: value.customThumbnail || null, thumbnailChoice: value.thumbnailChoice || 'auto-1', deletesAt: deletesAt(value), visibilityChoice: value.visibilityChoice || value.visibility, published: Boolean(value.published), captions: (value.captions || []).map(track => track.hasDraft ? { ...track, status: 'draft' } : track), captionJob: value.captionJob || null, processing: value.processing || null, revision: value.revision || 0, edits: value.edits || null, originalSrc: value.editOriginal ? mediaUrl(value.id, 'original.mp4') : null, originalDuration: Number(value.editOriginal?.durationSeconds) || null };
  }
  router.get('/videos', route(async (req, res) => {
    const owner = requireAccount(req);
    // Subtitle editors list and open videos only for their captions (scope=captions)
    const scope = req.query.scope === 'captions' || req.query.captions || req.query.captionVersions || req.query.waveform === '1' ? 'captions' : 'content';
    if (req.query.channelId) {
      await managedChannel(req.query.channelId, owner, scope);
      let videos = await store.list('video', { parent: req.query.channelId, limit: 1000 });
      if (req.query.kind === 'short') videos = videos.filter(value => value.kind === 'short');
      else if (req.query.kind === 'video') videos = videos.filter(value => value.kind !== 'short');
      const counts = new Map();
      if (videos.length) {
        const [rows] = await store.db.query("SELECT parent_id, COUNT(*) AS total FROM munetios_svp_records WHERE kind='video-comment' AND parent_id IN (?) GROUP BY parent_id", [videos.map(item => String(item.id))]);
        for (const row of rows) counts.set(row.parent_id, Number(row.total));
      }
      return res.json({ videos: videos.map(value => ({ ...managed(value), commentCount: counts.get(String(value.id)) || 0 })) });
    }
    const value = await manageVideo(req.query.id, owner, scope);
    if (req.query.captions) {
      const kind = req.query.kind === 'auto' ? 'auto' : 'manual';
      const record = await readTrack(store, value, req.query.captions, kind);
      const track = record?.draft || record;
      return res.json({ track: track ? { ...track, ownerAccountId: undefined, draft: undefined } : null, cues: track?.cues || [] });
    }
    if (req.query.captionVersions) {
      const [language, kind] = String(req.query.captionVersions).split(':');
      const id = trackId(value.id, language, kind);
      const versions = (await store.list('caption-version', { parent: String(value.id), limit: 1000 })).filter(item => item.trackId === id)
        .map(({ id: versionId, version, origin, savedAt, regenerated, cues }) => ({ id: versionId, version, origin, savedAt, regenerated: Boolean(regenerated), cueCount: cues?.length || 0 }));
      return res.json({ versions: versions.sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt))) });
    }
    if (req.query.waveform === '1') {
      const file = await media.readMedia(value.id, 'waveform.json', 'utf8').catch(() => null);
      if (file) return res.type('json').send(file);
      if (value.status !== 'ready') throw failure('processing', 409);
      await enqueue(store, 'waveform', value.id, {});
      return res.status(202).json({ state: 'preparing' });
    }
    res.json({ video: managed(value), captionLanguages: require('./supervidplayer-caption-languages.json') });
  }));

  // End screen items carry what the player shows (title, thumbnail, handle, avatar), resolved here so viewers
  // never need extra lookups. Unfinished or unavailable items are kept as drafts and the player skips them.
  async function endScreenItems(items, videoId, req) {
    if (!Array.isArray(items)) throw failure('invalid_end_screens');
    const result = [];
    const clamp = (value, low, high, fallback) => Math.min(high, Math.max(low, Number.isFinite(Number(value)) ? Number(value) : fallback));
    for (const input of items) {
      const type = text(input?.type, 20), target = text(input?.target, 2048);
      const item = { id: text(input?.id, 80) || randomUUID(), type, target, label: text(input?.label, 200), x: clamp(input?.x, 0, 100, 0), y: clamp(input?.y, 0, 100, 0), w: clamp(input?.w, 8, 100, type === 'follow' ? 14 : 30), h: clamp(input?.h, 8, 100, type === 'follow' ? 24 : 30), start: Number.isFinite(Number(input?.start)) ? Number(input.start) : null, end: Number.isFinite(Number(input?.end)) ? Number(input.end) : null };
      try {
        if (type === 'video') {
          if (!target || target === String(videoId)) throw failure('invalid_end_screen');
          const video = await access('video', target, req);
          if (!['public', 'unlisted', 'followers_only'].includes(video.visibility) || (video.status && !['ready', 'live'].includes(video.status))) throw failure('invalid_end_screen');
          Object.assign(item, { label: text(video.title, 200), thumbnail: video.thumbnail || video.thumbnailUrl || null });
        } else if (type === 'playlist') {
          const playlist = await access('playlist', target, req);
          if (!['public', 'unlisted'].includes(playlist.visibility)) throw failure('invalid_end_screen');
          const first = playlist.videoIds?.[0] ? await store.get('video', playlist.videoIds[0]) : null;
          Object.assign(item, { label: text(playlist.name || playlist.title, 200), thumbnail: first?.thumbnail || null });
        } else if (type === 'channel' || type === 'follow') {
          const channel = await access('channel', target, req);
          Object.assign(item, { label: text(channel.name, 200), handle: channel.username || channel.handle || '', avatar: channel.profilePictureUrl || '' });
        } else if (type === 'link') {
          const url = new URL(target);
          if (url.protocol !== 'https:' || url.username || url.password) throw failure('invalid_end_screen');
          item.target = url.href;
        } else if (type === 'latest' || type === 'recommended') {
          item.target = '';
        } else throw failure('invalid_end_screen');
      } catch (error) { if (!error.status && !(error instanceof TypeError)) throw error; item.draft = true; }
      result.push(item);
    }
    return result;
  }

  function list(value, map) {
    if (!Array.isArray(value)) throw failure('invalid_metadata', 422);
    return value.map(map).filter(Boolean);
  }
  router.patch('/videos', route(async (req, res) => {
    const body = req.body || {}, owner = requireAccount(req);
    await manageVideo(body.id, owner);
    const endScreens = body.endScreens !== undefined ? await endScreenItems(body.endScreens, body.id, req) : undefined;
    let conflict = null, rescan = false, rescanFrames = false;
    const value = await store.change('video', body.id, async (document, connection) => {
      await managedChannel(document.channelId, owner, body.publish === true || body.visibility !== undefined ? 'publish' : 'content', connection);
      // Simultaneous editing: a save based on an older revision is refused unless the editor chose to overwrite
      if (Number.isInteger(body.baseRevision) && body.baseRevision !== (document.revision || 0) && body.force !== true) { conflict = managed(document); throw failure('edit_conflict', 409); }
      const before = JSON.stringify(safetyFields.map(field => document[field]));
      if (endScreens !== undefined) document.endScreens = endScreens;
      if (body.title !== undefined) { const title = text(body.title, 100); if (!title) throw failure('title_required', 422); document.title = title; }
      if (body.description !== undefined) document.description = text(body.description, 5000);
      if (body.gameId !== undefined) { const game = body.gameId ? require('./svp-games').find(body.gameId) : null; if (body.gameId && !game) throw failure('invalid_game', 422); document.gameId = game?.id || null; document.gameTitle = game?.title || ''; document.gameSelection = game ? 'manual' : 'automatic'; }
      for (const field of ['category', 'gameTitle', 'location']) if (body[field] !== undefined) document[field] = text(body[field], 200);
      for (const field of ['language', 'metadataLanguage']) if (body[field] !== undefined) {
        if (body[field] && !/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(body[field])) throw failure('invalid_language', 422);
        document[field] = body[field] || null;
      }
      if (body.license !== undefined) { if (!['standard', 'cc-by', 'cc0', 'public-domain'].includes(body.license)) throw failure('invalid_license', 422); document.license = body.license; }
      if (body.recordingDate !== undefined) { if (body.recordingDate && !/^\d{4}-\d{2}-\d{2}$/.test(body.recordingDate)) throw failure('invalid_date', 422); document.recordingDate = body.recordingDate || null; }
      for (const field of booleanSettings) if (typeof body[field] === 'boolean') document[field] = body[field];
      Object.assign(document, alwaysAvailable);
      if (document.madeForKids) document.ageRestricted = false;
      if (body.commentModeration !== undefined) {
        if (!moderationModes.includes(body.commentModeration)) throw failure('invalid_moderation', 422);
        document.commentModeration = document.madeForKids && ['allow_all', 'hold_potentially_inappropriate', 'disabled'].includes(body.commentModeration) ? 'strict' : body.commentModeration;
      }
      if (body.tags !== undefined) document.tags = [...new Set(list(body.tags, tag => text(tag, 100).replace(/^#/, '')))];
      if (body.topics !== undefined) document.topics = list(body.topics, topic => text(topic, 60));
      if (body.countries !== undefined) document.countries = list(body.countries, code => /^[A-Z]{2}$/.test(code) ? code : null);
      if (body.credits !== undefined) document.credits = list(body.credits, item => text(item?.name, 120) && { role: text(item.role, 80), name: text(item.name, 120) });
      if (body.musicCredits !== undefined) document.musicCredits = list(body.musicCredits, item => text(item?.title, 160) && { title: text(item.title, 160), artist: text(item.artist, 160), license: text(item.license, 160) });
      if (body.collaborators !== undefined) {
        const collaborators = [];
        for (const id of list(body.collaborators, value => text(value?.channelId ?? value, 160))) {
          const channel = await store.get('channel', id, connection);
          if (channel && !channel.deletedAt && channel.id !== document.channelId) collaborators.push({ channelId: channel.id, name: channel.name, username: channel.username });
        }
        document.collaborators = collaborators;
      }
      if (body.relatedVideos !== undefined) document.relatedVideos = [...new Set(list(body.relatedVideos, id => text(id, 160)))].filter(id => id !== String(document.id));
      if (body.chapters !== undefined) {
        const chapters = list(body.chapters, item => ({ start: Number(item?.start), title: text(item?.title, 100), thumbnail: typeof item?.thumbnail === 'string' && item.thumbnail.startsWith('/api/supervidplayer/media/' + document.id + '/') ? item.thumbnail : null })).sort((a, b) => a.start - b.start);
        const duration = Number(document.durationSeconds) || Infinity;
        if (chapters.length && (chapters[0].start !== 0 || chapters.some((item, index) => !Number.isFinite(item.start) || item.start < 0 || item.start >= duration || !item.title || index && item.start - chapters[index - 1].start < 1))) throw failure('invalid_chapters', 422);
        document.chapters = chapters;
      }
      if (body.rating !== undefined) { if (!['general', 'teen', 'mature'].includes(body.rating)) throw failure('invalid_rating', 422); document.rating = body.rating; }
      if (body.vr !== undefined && !vrLayout.choose(document, String(body.vr))) throw failure('invalid_vr', 422);
      if (body.thumbnailChoice !== undefined) {
        const match = /^auto-([1-3])$/.exec(body.thumbnailChoice);
        if (match && document.autoThumbnails?.[match[1] - 1]) { document.thumbnailChoice = body.thumbnailChoice; document.thumbnail = document.autoThumbnails[match[1] - 1]; rescanFrames = true; }
        else if (body.thumbnailChoice === 'custom' && document.customThumbnail) { document.thumbnailChoice = 'custom'; document.thumbnail = document.customThumbnail; rescanFrames = true; }
        else throw failure('invalid_thumbnail', 422);
      }
      const wasScheduled = document.visibility === 'scheduled';
      if (body.visibility !== undefined) {
        if (!visibilities.includes(body.visibility)) throw failure('invalid_visibility', 422);
        document.visibilityChoice = body.visibility;
        if (document.published || body.publish === true || ['draft', 'scheduled'].includes(body.visibility)) document.visibility = body.visibility;
      }
      // A premiere can be turned on or off until it's published (or while it's still scheduled)
      if (body.premiere !== undefined && Boolean(body.premiere) !== Boolean(document.premiere)) {
        if (document.published && document.visibility !== 'scheduled' && body.visibility !== 'scheduled') throw failure('premiere_locked', 409);
        document.premiere = body.premiere === true;
      }
      if (body.scheduledVisibility !== undefined) {
        if (!['public', 'unlisted', 'followers_only'].includes(body.scheduledVisibility)) throw failure('invalid_visibility', 422);
        document.scheduledVisibility = body.scheduledVisibility;
      }
      if (body.publishAt !== undefined) { if (body.publishAt && Number.isNaN(Date.parse(body.publishAt))) throw failure('invalid_publish_date', 422); document.publishAt = body.publishAt || null; }
      if (body.publish === true) {
        if (!document.title) throw failure('title_required', 422);
        if (['uploading', 'failed'].includes(document.status)) throw failure('upload_incomplete', 409);
        if (!document.published) document.publishedAt = new Date().toISOString();
        document.published = true;
        document.visibility = document.visibilityChoice && !['draft'].includes(document.visibilityChoice) ? document.visibilityChoice : 'public';
      }
      if (body.visibility === 'draft') document.published = false;
      if (document.visibility === 'scheduled') {
        if (!(Date.parse(document.publishAt) > Date.now())) throw failure('invalid_publish_date', 422);
        document.published = true;
        document.scheduledVisibility ||= 'public';
      } else if (document.published) {
        // Only a scheduled video keeps a publish time: a leftover one (Scheduled, then Public) would hide the video until then
        document.publishAt = null;
      }
      // Scheduled premieres start at publishAt; others start 1 minute after they're published (also when a scheduled one is published now)
      if (!document.premiere) document.premiereAt = null;
      else if (document.published && document.visibility === 'scheduled') document.premiereAt = document.publishAt;
      else if (document.published && (!document.premiereAt || wasScheduled)) document.premiereAt = new Date(Date.now() + 60000).toISOString();
      else if (!document.published) document.premiereAt = null;
      if (['cc-by', 'cc0', 'public-domain'].includes(document.license)) document.allowDownload = true;
      if (JSON.stringify(safetyFields.map(field => document[field])) !== before) rescan = true;
      if (rescan || rescanFrames) document.safety = { ...(document.safety || {}), state: 'pending' };
      document.revision = (document.revision || 0) + 1;
      await notifySubscribers(connection, 'video', document);
      await schedulePublication(store, connection, 'video', document);
    }).catch(error => { if (conflict) error.current = conflict; throw error; });
    if (value.category === 'gaming' && value.status === 'ready' && !value.gameId && (body.category !== undefined || body.title !== undefined || body.gameId !== undefined)) await enqueue(store, 'game', value.id);
    if ((rescan || rescanFrames) && value.status === 'ready') await enqueue(store, 'safety', value.id, { framesOnlyIfMissing: !rescanFrames });
    res.json({ video: managed(value) });
  }));

  router.post('/videos', route(async (req, res) => {
    const captionActions = ['cancel-captions', 'auto-captions', 'captions', 'restore-caption-version', 'remove-captions'];
    const owner = requireAccount(req), body = req.body || {}, value = await manageVideo(body.id, owner, captionActions.includes(body.action) ? 'captions' : 'content');
    if (body.action === 'thumbnail') {
      const data = image(body.image);
      if (!data) throw failure('invalid_image', 422);
      // Re-encoded (svp-image.js): only real images are stored and any embedded payload is dropped
      let bytes;
      try {
        bytes = await require('./svp-image').normalize(Buffer.from(data.split(',')[1], 'base64'), { width: 1920, height: 1080, output: 'jpeg', quality: 88, maxPixels: 40000000 });
      } catch { throw failure('invalid_image', 422); }
      const filename = 'thumbnail-custom-' + Date.now() + '.jpg';
      await media.saveMedia(value.id, filename, bytes);
      const url = mediaUrl(value.id, filename), previous = value.customThumbnail;
      const changed = await store.change('video', body.id, document => { document.customThumbnail = url; document.thumbnail = url; document.thumbnailChoice = 'custom'; document.revision = (document.revision || 0) + 1; });
      const old = String(previous || '').match(/\/media\/[^/]+\/(thumbnail-custom-\d+\.(?:png|jpg|webp|gif))$/);
      if (old) await media.removeMedia(value.id, old[1]).catch(() => {});
      if (changed.status === 'ready') await enqueue(store, 'safety', value.id, {});
      return res.json({ video: managed(changed) });
    }
    if (body.action === 'cancel-captions') {
      await cancelJob(store, 'captions', value.id);
      const changed = await store.change('video', value.id, document => { document.captionJob = { ...(document.captionJob || {}), state: 'cancelled' }; });
      return res.json({ video: managed(changed) });
    }
    // Studio's Editor: edits are in the original's timeline; Revert to original renders the kept original again
    if (body.action === 'apply-edits' || body.action === 'revert-edits') {
      if (value.status !== 'ready' || (value.live && value.live.state !== 'ended') || value.kind === 'live' && !value.endedAt) throw failure('processing', 409);
      if (body.baseRevision !== undefined && Number(body.baseRevision) !== (value.revision || 0)) throw failure('edit_conflict', 409);
      const duration = Number(value.editOriginal?.durationSeconds) || Number(value.durationSeconds);
      if (!(duration > 0)) throw failure('processing', 409);
      if (body.action === 'revert-edits' && !value.editOriginal) throw failure('invalid_action');
      const edits = body.action === 'revert-edits' ? null : editing.normalize(body.edits, duration);
      if (edits && editing.unchanged(edits, duration) && !value.editOriginal) throw failure('no_changes', 422);
      const changed = await store.change('video', value.id, async (document, connection) => {
        document.editOriginal ||= { durationSeconds: duration, createdAt: new Date().toISOString() };
        delete document.editError;
        document.status = 'processing';
        document.processing = { state: 'processing', progress: 0, stage: 'editing', steps: {} };
        document.revision = (document.revision || 0) + 1;
        await enqueue(store, 'edit', value.id, { edits: edits && !editing.unchanged(edits, duration) ? edits : null }, { connection });
      });
      return res.json({ video: managed(changed) });
    }
    if (body.action === 'retry-processing') {
      if (value.status !== 'failed') throw failure('invalid_action');
      const source = path.join(uploadDirectory, value.metadata?.sourceUploadId + '.part');
      if (!(await fs.stat(source).catch(() => null))?.isFile()) throw failure('source_missing', 409);
      const changed = await store.change('video', value.id, async (document, connection) => {
        document.status = 'processing';
        delete document.failedAt;
        document.processing = { state: 'processing', progress: 0, stage: 'queued', steps: {} };
        await enqueue(store, 'process', value.id, { source }, { connection });
      });
      return res.json({ video: managed(changed) });
    }
    const language = text(body.language || value.language || 'en', 20);
    if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i.test(language)) throw failure('invalid_language', 422);
    if (body.action === 'auto-captions') {
      if (value.status !== 'ready') throw failure('processing', 409);
      const captionJob = { state: 'queued', language: body.language || value.language || null, progress: 0, requestId: randomUUID() };
      await store.change('video', body.id, async (document, connection) => {
        document.captionJob = captionJob;
        await enqueue(store, 'captions', value.id, { language: captionJob.language, replace: body.replace === true, requestId: captionJob.requestId }, { connection });
      });
      return res.json({ captionJob });
    }
    if (body.action === 'captions') {
      const kind = body.kind === 'auto' ? 'auto' : 'manual';
      const cues = validCues(body.cues, kind);
      // Saving an automatic track is an edit: the Auto-generated label goes away, progressive rendering stays
      await saveTrack(store, value, { language, kind, origin: kind === 'auto' ? 'edited' : 'manual', cues, status: body.publish === false ? 'draft' : 'published', actor: owner });
      const changed = await recheckCaptionSafety(body.id);
      return res.json({ video: managed(changed) });
    }
    if (body.action === 'restore-caption-version') {
      const version = await store.get('caption-version', text(body.versionId, 300));
      if (!version || version.videoId !== String(value.id)) throw failure('not_found', 404);
      await saveTrack(store, value, { language: version.language, kind: version.kind, origin: version.kind === 'auto' ? (version.origin === 'auto' ? 'auto' : 'edited') : 'manual', cues: version.cues, actor: owner });
      return res.json({ video: managed(await recheckCaptionSafety(body.id)) });
    }
    if (body.action === 'remove-captions') {
      const kind = body.kind === 'auto' ? 'auto' : 'manual';
      await store.change('video', body.id, async (document, connection) => {
        await store.remove('captions', trackId(value.id, language, kind), connection);
        document.captions = (document.captions || []).filter(track => track.language !== language || track.kind !== kind);
        document.revision = (document.revision || 0) + 1;
      });
      await media.removeMedia(value.id, 'captions-' + language + '-' + kind + '.vtt').catch(() => {});
      const changed = await recheckCaptionSafety(body.id);
      return res.json({ video: managed(changed) });
    }
    throw failure('invalid_action');
  }));

  function validCues(cues, kind) {
    if (!Array.isArray(cues)) throw failure('invalid_captions', 422);
    return cues.map(cue => {
      if (!Number.isFinite(cue?.start) || !Number.isFinite(cue?.end) || cue.start < 0 || cue.end <= cue.start || typeof cue.text !== 'string') throw failure('invalid_captions', 422);
      const result = { start: cue.start, end: cue.end, text: cue.text.replace(/<[^>]*>/g, '').slice(0, 1000) };
      if (cue.event) result.event = true;
      if (cue.speaker) result.speaker = text(cue.speaker, 60);
      if (kind === 'auto' && Array.isArray(cue.words)) {
        const words = cue.words.filter(word => Number.isFinite(word?.start) && Number.isFinite(word?.end) && typeof word.text === 'string' && word.text.trim())
          .map(word => ({ ...word, text: word.text.trim().slice(0, 100) }));
        result.words = clampWords(cue, words);
      }
      if (kind === 'manual') {
        if (['left', 'center', 'right'].includes(cue.align)) result.align = cue.align;
        for (const field of ['x', 'y']) if (Number.isFinite(cue[field])) result[field] = Math.min(100, Math.max(0, cue[field]));
        if (['top', 'middle', 'bottom', 'custom'].includes(cue.position)) result.position = cue.position;
      }
      return result;
    }).sort((a, b) => a.start - b.start);
  }

  // Published caption tracks for viewers (drafts only for people who manage the video)
  router.get('/captions', route(async (req, res) => {
    const video = await access('video', String(req.query.video || ''), req);
    const manager = video.isOwner || await canManage(video, req.svpAccount);
    const tracks = [];
    for (const track of video.captions || []) {
      const record = await readTrack(store, video, track.language, track.kind);
      if (!record || (record.status === 'draft' && !manager)) continue;
      if (req.query.language && (record.language !== req.query.language || record.kind !== (req.query.kind === 'auto' ? 'auto' : 'manual'))) continue;
      tracks.push({ language: record.language, kind: record.kind, origin: record.origin || (record.kind === 'auto' ? 'auto' : 'manual'), renderMode: record.renderMode || (record.kind === 'auto' ? 'progressive' : 'instant'), autoLabel: record.autoLabel ?? (record.kind === 'auto' && record.origin !== 'edited'), status: record.status || 'published', version: record.version || 1, cues: record.cues || [] });
    }
    res.set('Cache-Control', 'private, no-store').json({ tracks, defaultCaptions: video.defaultCaptions === true, captionJob: manager ? video.captionJob || null : { state: video.captionJob?.state === 'processing' || video.captionJob?.state === 'queued' ? 'processing' : video.captionJob?.state || null } });
  }));

  // Clips: part of a video (start..end seconds) is trimmed with FFmpeg and goes through the normal processing
  // pipeline as a new video on one of the account's channels, crediting the source video.
  router.get('/clips', route(async (req, res) => {
    const owner = requireAccount(req);
    const clips = (await store.list('video', { owner, limit: 1000 })).filter(value => value.clip && (!req.query.channelId || value.channelId === req.query.channelId));
    res.json({ clips: clips.map(managed) });
  }));
  router.post('/clips', route(async (req, res) => {
    const owner = requireAccount(req), body = req.body || {};
    const source = await access('video', String(body.sourceId || ''), req);
    if (!source.isOwner && source.allowClips === false) throw failure('clips_disabled', 403);
    if (source.status !== 'ready') throw failure('processing', 409);
    if (!(await media.statMedia(source.id, 'download.mp4'))) throw failure('processing', 409);
    const duration = Number(source.durationSeconds) || 0, start = Number(body.start), end = Math.min(Number(body.end), duration || Infinity);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end - start < 1) throw failure('invalid_range');
    const channel = await managedChannel(body.channelId, owner, 'content');
    const title = text(body.title, 100);
    if (!title) throw failure('title_required');
    const visibility = ['public', 'unlisted', 'private', 'followers_only'].includes(body.visibility) ? body.visibility : 'public';
    const length = end - start, uploadId = randomUUID(), id = await store.nextId('video');
    const sourceChannel = await store.get('channel', source.channelId);
    const video = { ...videoDefaults, id, ownerAccountId: channel.ownerAccountId, channelId: channel.id, channelName: channel.name, channelHandle: channel.username, title, description: text(body.description, 5000), durationSeconds: length, width: Number(source.width) || 0, height: Number(source.height) || 0, kind: source.kind === 'short' ? 'short' : 'video', category: source.category || 'standard', rating: source.rating || 'general', visibility, visibilityChoice: visibility, published: true, publishedAt: new Date().toISOString(), status: 'processing', viewCount: 0, likeCount: 0, dislikeCount: 0, topics: Array.isArray(source.topics) ? source.topics : [], features: [], qualities: [], captions: [], tags: Array.isArray(source.tags) ? source.tags : [], allowDownload: source.allowDownload !== false, hasAudio: source.hasAudio !== false, revision: 1, processing: { state: 'processing', stage: 'trimming', progress: 0, steps: {} }, clip: { sourceId: source.id, sourceTitle: source.title || '', sourceChannelId: source.channelId, sourceChannelName: sourceChannel?.name || source.channelName || '', sourceChannelHandle: sourceChannel?.username || source.channelHandle || '', start, end }, metadata: { sourceUploadId: uploadId, clipOf: source.id }, safety: { state: 'pending' } };
    await store.put('video', video, {}, undefined, true);
    res.status(201).json({ video: managed(video) });
    // Trimming is short (stream copy for most sources) and then hands off to the persistent queue
    void (async () => {
      const temporary = path.join(uploadDirectory, uploadId + '.trim'), target = path.join(uploadDirectory, uploadId + '.part');
      let copy = null;
      try {
        await fs.mkdir(uploadDirectory, { recursive: true });
        // The source's original, from disk or a temporary download from R2
        copy = await media.localCopy(source.id, 'download.mp4');
        const input = copy.path;
        const progress = fraction => store.change('video', id, document => { document.processing = { ...document.processing, state: 'processing', stage: 'trimming', progress: Math.min(0.1, fraction * 0.1) }; });
        await encode(media.ffmpeg(), ['-y', '-nostdin', '-loglevel', 'error', '-ss', String(start), '-i', input, '-t', String(length), '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', '-f', 'mp4', temporary], { duration: length, onProgress: progress, timeout: 6 * 60 * 60 * 1000 });
        await fs.rename(temporary, target);
        await enqueue(store, 'process', id, { source: target });
      } catch (error) {
        console.error('SuperVidPlayer clip failed:', error.code || 'clip_failed');
        await fs.rm(temporary, { force: true }).catch(() => {});
        await store.change('video', id, document => { document.status = 'failed'; document.failedAt = new Date().toISOString(); document.processing = { state: 'failed', progress: 0, error: 'clip_failed' }; }).catch(() => {});
      } finally { await copy?.release(); }
    })();
  }));

  router.delete('/videos', route(async (req, res) => {
    const owner = requireAccount(req), value = await manageVideo(req.query.id, owner, 'remove');
    await deleteVideo(store, value);
    res.json({ deleted: true });
  }));

  // Media: every file inherits the video's authorization (thumbnails, captions, storyboards, manifests, segments).
  // A short-lived signed token (issued after the same checks) also authorizes MP4 and offline downloads.
  router.get(/^\/media\/([^/]+)\/(.+)$/, route(async (req, res) => {
    const id = req.params[0], file = req.params[1];
    if (/\.part$/.test(file)) throw failure('not_found', 404);
    const token = req.query.token ? verifyMediaToken(req.query.token) : null;
    // A previously issued playback token must never grant access to a draft.
    const current = token ? await store.get('video', id) : null;
    const tokenValid = current && current.visibility !== 'draft' && current.published !== false && token && token.v === String(id) && (token.f === file || token.f === '*' && !/^mp4-|^download\.mp4$|^original\.mp4$/.test(file)) && (!token.a || token.a === req.svpAccount || token.offline);
    let value, manager = false;
    if (tokenValid && (token.name || token.offline)) requireFeature(req, 'downloads');
    if (tokenValid && restricts(req)) value = await access('video', id, req);
    if (!tokenValid) {
      value = await access('video', id, req);
      manager = value.isOwner || await canManage(value, req.svpAccount);
      if (!manager) {
        if (/^(?:download\.mp4|mp4-\d+\.mp4|audio-\d+\.mp4)$/.test(file) && req.query.download === '1') throw failure('download_disabled', 403);
        if (file === 'waveform.json') throw failure('forbidden', 403);
        // The kept original of an edited video still has what the creator cut or blurred
        if (file === 'original.mp4') throw failure('forbidden', 403);
      }
    }
    const caption = /^captions-([a-z0-9-]+)-(auto|manual)\.vtt$/i.exec(file);
    if (caption) {
      value ||= await store.get('video', id);
      const record = value && await readTrack(store, value, caption[1], caption[2]);
      if (!record || record.status === 'draft' && !manager) throw failure('not_found', 404);
      return res.type('text/vtt').set({ 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' }).send(toVtt(record.cues || []));
    }
    const target = filePath(id, file), stat = await fs.stat(target).catch(() => null);
    if (!stat?.isFile()) {
      // Moved to R2 (svp-media.js): a short-lived signed URL, or a proxied stream with SVP_R2_DELIVERY=proxy
      if (media.remote()) return media.deliverRemote(req, res, id, file, { disposition: tokenValid && token.name ? media.attachmentHeader(token.name) : undefined });
      throw failure('not_found', 404);
    }
    const type = { '.vtt': 'text/vtt', '.m4s': 'video/iso.segment', '.m3u8': 'application/vnd.apple.mpegurl', '.json': 'application/json', '.mp4': 'video/mp4', '.webm': 'video/webm', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }[path.extname(file)];
    if (type) res.type(type);
    if (tokenValid && token.name) res.attachment(token.name);
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
    res.sendFile(target);
  }));

  // Older uploads: queue storyboards and manifest hashes once, in the background
  store.ready().then(async () => {
    // Work that was in flight under the older in-memory queue moves to the persistent queue
    const json = row => typeof row.document === 'string' ? JSON.parse(row.document) : row.document;
    const [processing] = await store.db.execute("SELECT document FROM munetios_svp_records WHERE kind='video' AND JSON_UNQUOTE(JSON_EXTRACT(document,'$.status'))='processing'");
    for (const value of processing.map(json)) {
      if (await store.get('svp-job', 'process:' + value.id) || !/^[a-f0-9-]+$/i.test(value.metadata?.sourceUploadId || '')) continue;
      await enqueue(store, 'process', value.id, { source: path.join(uploadDirectory, value.metadata.sourceUploadId + '.part') });
    }
    const [captioning] = await store.db.execute("SELECT document FROM munetios_svp_records WHERE kind='video' AND JSON_UNQUOTE(JSON_EXTRACT(document,'$.captionJob.state')) IN ('queued','processing')");
    for (const value of captioning.map(json)) if (!(await store.get('svp-job', 'captions:' + value.id))) await enqueue(store, 'captions', value.id, { language: value.captionJob.language || null, requestId: value.captionJob.requestId });
    const [rows] = await store.db.execute("SELECT id FROM munetios_svp_records WHERE kind='video' AND JSON_UNQUOTE(JSON_EXTRACT(document,'$.status'))='ready' AND JSON_EXTRACT(document,'$.storyboard') IS NULL");
    for (const { id } of rows) {
      if (!(await store.get('svp-job', 'backfill:' + id))) await enqueue(store, 'backfill', id, {});
    }
    // Rescans for SafeVideo and copyright: not part of the public source (see supervidplayer-server/README.md)
    // With R2 configured, ready videos still kept only on disk are moved to R2 once (svp-media.js offload)
    if (media.remote()) {
      const [local] = await store.db.execute("SELECT id FROM munetios_svp_records WHERE kind='video' AND JSON_UNQUOTE(JSON_EXTRACT(document,'$.status'))='ready' AND (JSON_EXTRACT(document,'$.storage') IS NULL OR JSON_UNQUOTE(JSON_EXTRACT(document,'$.storage'))<>'r2')");
      for (const { id } of local) if (!(await store.get('svp-job', 'offload:' + id))) await enqueue(store, 'offload', id, {});
    }
  }).catch(error => console.error('SuperVidPlayer backfill unavailable:', error.code || 'database_unavailable'));
}
module.exports = { installUploads, mediaDirectory, filePath, removeVideoMedia, videoDefaults };
