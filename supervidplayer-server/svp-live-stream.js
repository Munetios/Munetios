'use strict';
// Live streaming from the browser (Studio's Go live page).
//
// The creator's browser records the stream (camera, microphone and/or screen share, mixed on the device) with
// MediaRecorder and sends it in numbered pieces about once a second. The server feeds the pieces, in order, to one
// FFmpeg process per stream, which encodes H.264/AAC and writes fMP4 segments (2 s) and an HLS playlist under the
// video's media folder (live/). Viewers' players read /live/manifest and append new segments as they appear.
// When the stream ends (End stream, the creator's tab going quiet for a minute, or a server restart) the recording
// becomes an ordinary video: the segments are joined into one source file and go through the normal processing
// (renditions, thumbnails, captions, SafeVideo), so the replay stays on the channel as a past live stream.
//
//   POST /live/streams { action: 'create', channelId, title, description, visibility, madeForKids, chat, sources }
//   PUT  /live/ingest?videoId=&seq=     application/octet-stream, the next piece of the recording
//   POST /live/streams { action: 'end', videoId }
//   GET  /live/streams?videoId=         the creator's view: state, duration, bytes received
//   GET  /live/manifest?videoId=        { state, ended, init, mime, segments: [{ seq, file, duration }] }
// A stream needs at least one source: camera, microphone or screen share (the browser only offers Start when one
// of them was allowed).
//
// Coming soon: live streaming is off until it moves to Cloudflare Stream (encoding here would run FFmpeg on the web
// server for every stream). New streams are refused with 503 live_coming_soon unless SVP_LIVE_ENABLED=1.

const express = require('express');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const media = require('./svp-media');
const { enqueue } = require('./svp-jobs');
const { notifySubscribers } = require('./channel-notifications');
const { classifyMetadata } = require('./svp-content-safety');
const { videoDefaults } = require('./supervidplayer-uploads');
// Read on each request, so turning it on needs only the environment variable and a restart
const liveEnabled = () => process.env.SVP_LIVE_ENABLED === '1';
const run = promisify(execFile);

const VISIBILITIES = ['public', 'unlisted', 'private', 'followers_only'];
const SOURCES = ['camera', 'microphone', 'screen'];
const MAX_PIECE = 16 * 1024 * 1024;
const IDLE_END_MS = Number(process.env.SVP_LIVE_IDLE_MS) || 60000;
const SEGMENT_SECONDS = 2;
const sessions = new Map(); // videoId -> session (this server process)

const liveDir = id => path.dirname(media.filePath(id, 'live/index.m3u8'));

function parsePlaylist(textValue) {
  const segments = [];
  let duration = null;
  for (const line of String(textValue || '').split(/\r?\n/)) {
    const match = line.match(/^#EXTINF:([\d.]+)/);
    if (match) duration = Number(match[1]);
    else if (line && !line.startsWith('#') && duration !== null) {
      const file = line.trim();
      const seq = Number((file.match(/(\d+)\.m4s$/) || [])[1]);
      segments.push({ seq: Number.isFinite(seq) ? seq : segments.length, file: 'live/' + file, duration });
      duration = null;
    }
  }
  return { segments, ended: /#EXT-X-ENDLIST/.test(textValue || '') };
}
async function readPlaylist(id) {
  const textValue = await fs.readFile(path.join(liveDir(id), 'index.m3u8'), 'utf8').catch(() => '');
  return parsePlaylist(textValue);
}
// MSE type from the init segment (avcC profile bytes), like the VOD manifests
async function mimeFor(id) {
  const init = await fs.readFile(path.join(liveDir(id), 'init.mp4')).catch(() => null);
  if (!init) return null;
  const at = init.indexOf('avcC');
  const codec = at > 0 ? [1, 2, 3].map(offset => init[at + 4 + offset].toString(16).padStart(2, '0')).join('').toUpperCase() : '4D401F';
  return 'video/mp4; codecs="avc1.' + codec + (init.indexOf('mp4a') > 0 ? ', mp4a.40.2' : '') + '"';
}
function ffmpegArgs() {
  return [
    '-hide_banner', '-loglevel', 'error', '-fflags', '+genpts+discardcorrupt', '-thread_queue_size', '1024', '-i', 'pipe:0',
    '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', "scale='min(1920,iw)':-2:force_divisible_by=2,fps=30,format=yuv420p",
    '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-profile:v', 'main', '-level:v', '4.1',
    '-b:v', '4500k', '-maxrate', '5000k', '-bufsize', '9000k', '-g', String(30 * SEGMENT_SECONDS), '-keyint_min', String(30 * SEGMENT_SECONDS), '-sc_threshold', '0',
    '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2',
    '-f', 'hls', '-hls_time', String(SEGMENT_SECONDS), '-hls_list_size', '0', '-hls_playlist_type', 'event',
    '-hls_segment_type', 'fmp4', '-hls_fmp4_init_filename', 'init.mp4', '-hls_flags', 'independent_segments+temp_file',
    // Relative names: FFmpeg runs in the stream's folder, so the init segment lands beside the playlist
    '-hls_segment_filename', 'seg-%05d.m4s', 'index.m3u8',
  ];
}

function installLiveStreaming(router, { store, route, requireAccount, access, text, failure, managedChannel }) {
  const view = (video, session) => ({
    id: String(video.id), title: video.title, status: video.status, kind: video.kind, visibility: video.visibility, channelId: video.channelId,
    live: video.live || null, startedAt: video.live?.startedAt || null, endedAt: video.endedAt || null,
    receivedBytes: session?.bytes || 0, receivedPieces: session?.nextSeq || 0, running: Boolean(session && !session.ending),
    watchUrl: '/supervidplayer/watch?v=' + encodeURIComponent(video.id),
  });

  // The recording has its first segment: the stream is live for viewers and followers hear about it
  async function markLive(session) {
    if (session.live) return;
    session.live = true;
    await store.transaction(async connection => {
      const video = await store.get('video', session.videoId, connection, true);
      if (!video || video.status !== 'starting') return;
      const now = new Date().toISOString();
      video.status = 'live';
      video.publishedAt = now;
      video.live = { ...(video.live || {}), state: 'live', startedAt: now };
      await notifySubscribers(connection, 'video', video);
      await store.put('video', video, {}, connection);
    });
  }

  function startSession(video, account) {
    const directory = liveDir(video.id);
    const proc = spawn(media.ffmpeg(), ffmpegArgs(), { cwd: directory, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    const session = { videoId: String(video.id), channelId: video.channelId, account, proc, nextSeq: 0, pending: new Map(), bytes: 0, lastPieceAt: Date.now(), live: false, ending: null, failed: false, errors: '' };
    session.exited = new Promise(resolve => {
      proc.once('error', error => { session.failed = true; session.errors += error.code || error.message; resolve(); });
      proc.once('close', resolve);
    });
    proc.stderr.on('data', chunk => { session.errors = (session.errors + chunk.toString()).slice(-4000); });
    proc.stdin.on('error', () => { /* FFmpeg stopped reading: handled when it exits */ });
    session.watch = setInterval(async () => {
      try {
        if (!session.live && (await readPlaylist(session.videoId)).segments.length) await markLive(session);
        if (!session.ending && Date.now() - session.lastPieceAt > IDLE_END_MS) await endStream(session.videoId, { reason: 'idle' });
      } catch (error) { console.error('SuperVidPlayer live watch failed:', error.code || error.message); }
    }, 1000);
    session.watch.unref?.();
    session.exited.then(() => {
      // FFmpeg stopped by itself (bad input or crash): the stream ends with what was recorded
      if (!session.ending) endStream(session.videoId, { reason: 'encoder' }).catch(error => console.error('SuperVidPlayer live end failed:', error.code || error.message));
    });
    sessions.set(session.videoId, session);
    return session;
  }

  // Writes the pieces that arrived, in order
  async function flush(session) {
    if (session.flushing) return session.flushing;
    session.flushing = (async () => {
      while (session.pending.has(session.nextSeq) && !session.closed) {
        const bytes = session.pending.get(session.nextSeq);
        session.pending.delete(session.nextSeq);
        session.nextSeq++;
        if (session.proc.stdin.destroyed || session.proc.stdin.writableEnded) continue;
        if (!session.proc.stdin.write(bytes)) {
          await new Promise(resolve => {
            const done = () => { session.proc.stdin.off('drain', done); session.proc.off('close', done); resolve(); };
            session.proc.stdin.once('drain', done);
            session.proc.once('close', done);
          });
        }
      }
    })().finally(() => { session.flushing = null; });
    return session.flushing;
  }

  // Ends a stream: stops the encoder, then turns the recording into a video (or removes it when nothing was recorded)
  async function endStream(videoId, { reason = 'ended' } = {}) {
    const id = String(videoId);
    const session = sessions.get(id);
    if (session) {
      if (session.ending) return session.ending;
      session.ending = (async () => {
        clearInterval(session.watch);
        // Everything that arrived in order reaches the encoder before its input closes
        await (session.flushing || Promise.resolve()).catch(() => {});
        await flush(session).catch(() => {});
        session.closed = true;
        try { session.proc.stdin.end(); } catch { /* already closed */ }
        const timer = setTimeout(() => { try { session.proc.kill('SIGKILL'); } catch { /* gone */ } }, 30000);
        await session.exited;
        clearTimeout(timer);
        sessions.delete(id);
        return finalize(id, reason);
      })();
      return session.ending;
    }
    return finalize(id, reason);
  }

  async function finalize(id, reason) {
    const video = await store.get('video', id);
    if (!video || video.kind !== 'live' || !['starting', 'live'].includes(video.status)) return { video: video || null };
    const directory = liveDir(id);
    const { segments } = await readPlaylist(id);
    const endedAt = new Date().toISOString();
    if (!segments.length) {
      // Nothing was recorded: the stream never went live, so it leaves nothing behind
      await store.remove('video', id);
      await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
      return { removed: true };
    }
    const uploadId = randomUUID();
    await fs.mkdir(media.uploadDirectory, { recursive: true });
    const source = path.join(media.uploadDirectory, uploadId + '.part');
    let probe = null;
    try {
      await run(media.ffmpeg(), ['-y', '-nostdin', '-loglevel', 'error', '-protocol_whitelist', 'file', '-allowed_extensions', 'ALL', '-i', path.join(directory, 'index.m3u8'), '-c', 'copy', '-movflags', '+faststart', '-f', 'mp4', source], { windowsHide: true, timeout: 30 * 60 * 1000, maxBuffer: 4 * 1024 * 1024 });
      const { stdout } = await run(media.ffprobe(), ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', source], { windowsHide: true, timeout: 60000 });
      probe = JSON.parse(stdout);
    } catch (error) {
      console.error('SuperVidPlayer live recording failed:', error.code || error.message);
      await store.change('video', id, document => {
        document.status = 'failed'; document.failedAt = new Date().toISOString(); document.endedAt = endedAt; document.live = { ...(document.live || {}), state: 'ended', endReason: reason };
        document.processing = { state: 'failed', error: 'recording_failed' };
      });
      return { failed: true };
    }
    const stream = probe.streams?.find(item => item.codec_type === 'video') || {};
    const duration = Number(probe.format?.duration) || segments.reduce((sum, item) => sum + item.duration, 0);
    const value = await store.transaction(async connection => {
      const document = await store.get('video', id, connection, true);
      if (!document) return null;
      Object.assign(document, {
        status: 'processing', endedAt, durationSeconds: duration, width: Number(stream.width) || document.width || 1280, height: Number(stream.height) || document.height || 720,
        hasAudio: Boolean(probe.streams?.some(item => item.codec_type === 'audio')),
        live: { ...(document.live || {}), state: 'ended', endReason: reason, endedAt },
        processing: { state: 'processing', progress: 0, stage: 'queued', steps: {} },
        upload: { id: uploadId, completedAt: endedAt }, metadata: { ...(document.metadata || {}), sourceUploadId: uploadId, liveRecording: true },
      });
      await store.put('video', document, {}, connection);
      await enqueue(store, 'process', id, { source }, { connection });
      return document;
    });
    // Viewers still reading the live manifest get its end first; the segments go once the replay has its own copy
    setTimeout(() => fs.rm(directory, { recursive: true, force: true }).catch(() => {}), 120000).unref?.();
    return { video: value };
  }

  async function manageStream(req, id) {
    const actor = requireAccount(req);
    const video = await store.get('video', String(id || ''));
    if (!video || video.kind !== 'live') throw failure('not_found', 404);
    await managedChannel(video.channelId, actor, 'publish');
    return { actor, video };
  }

  router.get('/live/streams', route(async (req, res) => {
    const { video } = await manageStream(req, req.query.videoId);
    res.json({ stream: view(video, sessions.get(String(video.id))) });
  }));

  router.post('/live/streams', route(async (req, res) => {
    const body = req.body || {};
    if (body.action === 'end') {
      const { video } = await manageStream(req, body.videoId);
      const result = await endStream(video.id, { reason: 'ended' });
      const latest = await store.get('video', video.id);
      return res.json({ ended: true, removed: Boolean(result?.removed), stream: latest ? view(latest) : null });
    }
    if (body.action !== 'create') throw failure('invalid_action');
    const actor = requireAccount(req);
    if (!liveEnabled()) throw failure('live_coming_soon', 503);
    const channel = await managedChannel(body.channelId, actor, 'publish');
    const sources = Object.fromEntries(SOURCES.map(name => [name, body.sources?.[name] === true]));
    if (!SOURCES.some(name => sources[name])) throw failure('no_sources', 422);
    const title = text(body.title, 100);
    if (!title) throw failure('title_required', 422);
    const description = text(body.description, 5000);
    const visibility = VISIBILITIES.includes(body.visibility) ? body.visibility : 'public';
    const id = await store.nextId('video');
    const textSafety = classifyMetadata([title, description]);
    const now = new Date().toISOString();
    const video = {
      ...videoDefaults, id, ownerAccountId: channel.ownerAccountId, channelId: channel.id, channelName: channel.name, channelHandle: channel.username,
      title, description, kind: 'live', category: 'standard', rating: 'general', visibility, visibilityChoice: visibility, published: true, status: 'starting',
      madeForKids: body.madeForKids === true, commentsEnabled: body.madeForKids === true ? false : body.chat !== false,
      viewCount: 0, likeCount: 0, dislikeCount: 0, topics: [], tags: [], features: [], qualities: [], captions: [], revision: 1,
      live: { state: 'starting', sources, startedBy: actor, createdAt: now },
      // Frames can't be scanned while live: the title and description are checked, and Strict SafeVideo waits for the replay's scan
      safety: { state: textSafety.standard === 'restricted' ? 'restricted_standard' : 'live', standard: textSafety.standard, strict: 'restricted', version: 1 },
      metadata: {},
    };
    await fs.mkdir(liveDir(id), { recursive: true });
    await store.put('video', video, {}, undefined, true);
    let session;
    try { session = startSession(video, actor); }
    catch (error) {
      await store.remove('video', id);
      throw failure('processing_unavailable', 503);
    }
    await new Promise(resolve => setTimeout(resolve, 150));
    if (session.failed) {
      sessions.delete(String(id));
      clearInterval(session.watch);
      await store.remove('video', id);
      await fs.rm(liveDir(id), { recursive: true, force: true }).catch(() => {});
      throw failure('processing_unavailable', 503);
    }
    res.status(201).json({ stream: view(video, session), pieceMs: 1000 });
  }));

  router.put('/live/ingest', express.raw({ type: 'application/octet-stream', limit: MAX_PIECE }), route(async (req, res) => {
    const actor = requireAccount(req);
    const id = String(req.query.videoId || ''), seq = Number(req.query.seq), bytes = req.body;
    const session = sessions.get(id);
    if (!session || session.ending) throw failure('stream_not_running', 409);
    if (session.account !== actor) throw failure('forbidden', 403);
    if (!Number.isSafeInteger(seq) || seq < 0 || !Buffer.isBuffer(bytes) || !bytes.length) throw failure('invalid_piece', 422);
    // A retried piece that already arrived is accepted again without writing it twice
    if (seq >= session.nextSeq && !session.pending.has(seq)) {
      session.pending.set(seq, bytes);
      session.bytes += bytes.length;
    }
    session.lastPieceAt = Date.now();
    await flush(session);
    res.json({ received: seq, next: session.nextSeq, live: session.live });
  }));

  router.get('/live/manifest', route(async (req, res) => {
    const id = String(req.query.videoId || '');
    let video;
    try { video = await access('video', id, req); }
    catch (error) {
      // The stream just ended and its replay is processing: tell players it ended instead of failing
      if (error.code === 'processing') {
        const current = await store.get('video', id);
        if (current?.kind === 'live' && current.endedAt) return res.json({ state: 'ended', ended: true, segments: [] });
      }
      throw error;
    }
    if (video.kind !== 'live') throw failure('not_found', 404);
    const ended = Boolean(video.endedAt) || !['starting', 'live'].includes(video.status);
    const { segments } = ended && video.status === 'ready' ? { segments: [] } : await readPlaylist(video.id);
    res.json({
      state: ended ? 'ended' : video.status === 'live' ? 'live' : 'starting', ended,
      startedAt: video.live?.startedAt || null, init: 'live/init.mp4', mime: segments.length ? await mimeFor(video.id) : null,
      segmentSeconds: SEGMENT_SECONDS, segments, base: media.mediaUrl(video.id, ''),
    });
  }));

  // Streams cut off by a restart end with what was recorded
  store.ready().then(async () => {
    if (!store.db?.execute) return;
    const [rows] = await store.db.execute("SELECT id FROM munetios_svp_records WHERE kind='video' AND JSON_UNQUOTE(JSON_EXTRACT(document,'$.kind'))='live' AND JSON_UNQUOTE(JSON_EXTRACT(document,'$.status')) IN ('starting','live')");
    for (const { id } of rows || []) if (!sessions.has(String(id))) await finalize(String(id), 'restart').catch(error => console.error('SuperVidPlayer live recovery failed:', error.code || error.message));
  }).catch(error => console.error('SuperVidPlayer live recovery unavailable:', error.code || error.message));

  return { endStream, sessions };
}

module.exports = { installLiveStreaming, parsePlaylist, sessions };
