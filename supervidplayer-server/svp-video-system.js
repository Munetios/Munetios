'use strict';
// Viewer-facing video system routes: recommendation feedback, related videos, end screens, safety settings,
// SafeVideo review, MP4 downloads and offline licenses.
const { mediaToken, signLicense, verifyLicense, licensePublicKey } = require('./svp-signing');
const { requireFeature } = require('./svp-webfilter');
const { allowedBySafeVideo, allowsAgeGatedPlayback, reviewVideo } = require('./svp-safevideo');
const { ensureManifest } = require('./svp-processing');
const { enqueue } = require('./svp-jobs');
// Media files come from local disk or R2 (svp-media.js)
const { mediaUrl, statMedia, readMedia } = require('./svp-media');
const { readTrack } = require('./svp-media');

function installVideoSystem(router, { store, route, requireAccount, access, video, accessible, settings, updateSettings, failure, text, key, managedChannel, administrators = [], safeCommentsState, effectiveSafeVideo }) {
  const admins = new Set(administrators.map(String));
  const arrays = value => Array.isArray(value) ? value : [];
  async function canManage(value, account) {
    if (!account) return false;
    try { await managedChannel(value.channelId, account, 'content'); return true; }
    catch (error) { if ([401, 403, 404].includes(error.status)) return false; throw error; }
  }
  async function saveSettings(owner, change) {
    return updateSettings({ svpAccount: owner }, current => {
      change(current);
      return current;
    });
  }

  // ------------------------------------------------------------------ recommendation feedback
  async function feedbackDetails(preferences, req) {
    const videos = [], channels = [];
    for (const id of arrays(preferences.recommendations?.videos)) {
      const value = await store.get('video', id);
      videos.push(value ? { id, title: value.title, thumbnail: value.thumbnail || null, channelName: value.channelName || '' } : { id, title: null });
    }
    for (const id of arrays(preferences.recommendations?.channels)) {
      const value = await store.get('channel', id);
      channels.push(value ? { id, name: value.name, username: value.username, avatar: value.profilePictureUrl || '' } : { id, name: null });
    }
    return { videos, channels };
  }
  router.get('/recommendations/feedback', route(async (req, res) => {
    requireAccount(req);
    res.json(await feedbackDetails(await settings(req), req));
  }));
  router.post('/recommendations/feedback', route(async (req, res) => {
    const owner = requireAccount(req), body = req.body || {};
    const videoId = text(body.videoId, 160), channelId = text(body.channelId, 160);
    if (['not-interested', 'restore-video'].includes(body.action) && !videoId || ['dont-recommend-channel', 'restore-channel'].includes(body.action) && !channelId) throw failure('invalid_feedback', 422);
    if (body.action === 'not-interested') await access('video', videoId, req);
    if (body.action === 'dont-recommend-channel' && !(await store.get('channel', channelId))) throw failure('not_found', 404);
    await store.limitAction(owner, 'recommendation-feedback', 240, 60);
    const next = await saveSettings(owner, current => {
      const recommendations = { videos: [], channels: [], playlistVideos: [], shorts: 'all', ...(current.recommendations || {}) };
      const add = (list, id) => [...new Set([...arrays(list), id])];
      const drop = (list, id) => arrays(list).filter(item => item !== id);
      if (body.action === 'not-interested') recommendations.videos = add(recommendations.videos, videoId);
      else if (body.action === 'restore-video') recommendations.videos = drop(recommendations.videos, videoId);
      else if (body.action === 'dont-recommend-channel') recommendations.channels = add(recommendations.channels, channelId);
      else if (body.action === 'restore-channel') recommendations.channels = drop(recommendations.channels, channelId);
      else if (body.action === 'clear') { recommendations.videos = []; recommendations.channels = []; }
      else throw failure('invalid_feedback', 422);
      current.recommendations = recommendations;
    });
    res.json({ saved: true, recommendations: { videos: next.recommendations.videos, channels: next.recommendations.channels } });
  }));

  // ------------------------------------------------------------------ related videos (real records only)
  async function related(current, req, { limit = 20, exclude = new Set() } = {}) {
    const preferences = await settings(req);
    const excludedVideos = new Set(arrays(preferences.recommendations?.videos));
    const excludedChannels = new Set(arrays(preferences.recommendations?.channels));
    const words = new Set(String(current.title || '').toLowerCase().match(/\p{L}{4,}/gu) || []);
    const tags = new Set(arrays(current.tags).map(tag => String(tag).toLowerCase()));
    const candidates = (await store.list('video', { limit: 1000 })).filter(item => String(item.id) !== String(current.id) && !exclude.has(String(item.id)) &&
      ['public', 'followers_only'].includes(item.visibility) && item.published !== false && item.kind !== 'short' &&
      !excludedVideos.has(item.id) && !excludedChannels.has(item.channelId));
    const creatorPicks = new Set(arrays(current.relatedVideos).map(String));
    const score = item => (creatorPicks.has(String(item.id)) ? 20 : 0) + (item.channelId === current.channelId ? 3 : 0) + (item.category && item.category === current.category ? 1 : 0) +
      2 * arrays(item.tags).filter(tag => tags.has(String(tag).toLowerCase())).length +
      (String(item.title || '').toLowerCase().match(/\p{L}{4,}/gu) || []).filter(word => words.has(word)).length +
      Math.log10(1 + (Number(item.viewCount) || 0)) * 0.5;
    candidates.sort((a, b) => score(b) - score(a) || String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')));
    const result = [];
    for (const item of candidates) {
      if (result.length >= limit) break;
      result.push(...await accessible('video', [item], req));
    }
    return result;
  }
  router.get('/related', route(async (req, res) => {
    const current = await video(String(req.query.video || ''), req);
    const exclude = new Set(String(req.query.exclude || '').split(',').filter(Boolean));
    res.json({ videos: await related(current, req, { limit: Math.min(50, Math.max(1, Number(req.query.limit) || 20)), exclude }) });
  }));

  // ------------------------------------------------------------------ end screens, resolved for this viewer
  router.get('/end-screens', route(async (req, res) => {
    const current = await video(String(req.query.video || ''), req);
    if (current.endScreensEnabled === false) return res.json({ items: [] });
    const items = [];
    const card = value => ({ id: value.id, title: value.title, thumbnail: value.thumbnail || null, durationSeconds: value.durationSeconds, channelName: value.channelName, visibility: value.visibility });
    for (const item of arrays(current.endScreens).filter(entry => !entry.draft)) {
      const base = { id: item.id, type: item.type, x: item.x, y: item.y, w: item.w || 30, h: item.h || 30, start: item.start, end: item.end };
      try {
        if (item.type === 'video') items.push({ ...base, video: card(await video(item.target, req)) });
        else if (item.type === 'latest') {
          const latest = (await store.list('video', { parent: current.channelId, limit: 50 })).filter(value => String(value.id) !== String(current.id) && ['public', 'followers_only'].includes(value.visibility))
            .sort((a, b) => String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')));
          const [value] = await accessible('video', latest.slice(0, 10), req);
          if (value) items.push({ ...base, video: card(value) });
        } else if (item.type === 'recommended') {
          const [value] = await related(current, req, { limit: 1, exclude: new Set(items.filter(entry => entry.video).map(entry => String(entry.video.id))) });
          if (value) items.push({ ...base, video: card(value) });
        } else if (item.type === 'playlist') {
          const playlist = await access('playlist', item.target, req);
          if (['public', 'unlisted'].includes(playlist.visibility)) items.push({ ...base, playlist: { id: playlist.id, title: playlist.title || playlist.name, thumbnail: item.thumbnail || null } });
        } else if (item.type === 'channel' || item.type === 'follow') {
          const channel = await access('channel', item.target, req);
          const following = Boolean(req.svpAccount && await store.get('follow', key(req.svpAccount, channel.id)));
          items.push({ ...base, channel: { id: channel.id, name: channel.name, username: channel.username, avatar: channel.profilePictureUrl || '', following, own: channel.ownerAccountId === req.svpAccount } });
        } else if (item.type === 'link') items.push({ ...base, link: { url: item.target, label: item.label || new URL(item.target).hostname } });
      } catch (error) { if (!error.status) throw error; }
    }
    res.json({ items });
  }));

  // SafeVideo settings, review and creator status: not part of the public source (see supervidplayer-server/README.md)

  // ------------------------------------------------------------------ MP4 downloads
  async function renditionSize(id, height) {
    try {
      const manifest = JSON.parse(await readMedia(id, height + '/manifest.json', 'utf8'));
      if (manifest.bytes) return manifest.bytes;
      let total = 0;
      for (const segment of manifest.segments) total += (await statMedia(id, height + '/' + segment.file)).size;
      return total;
    } catch { return null; }
  }
  const safeName = (title, suffix) => (String(title || 'video').normalize('NFKC').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'video') + suffix;
  router.get('/downloads/options', route(async (req, res) => {
    const value = await video(String(req.query.video || ''), req);
    const manager = value.isOwner || await canManage(value, req.svpAccount);
    const original = await statMedia(value.id, 'download.mp4').catch(() => null);
    const qualities = [];
    for (const quality of arrays(value.qualities)) {
      const ready = Boolean(await statMedia(value.id, 'mp4-' + quality.height + '.mp4').catch(() => null));
      qualities.push({ quality: String(quality.height), label: quality.label, height: quality.height, size: await renditionSize(value.id, quality.height), mp4Ready: ready });
    }
    res.json({
      mp4: (value.allowDownload !== false || manager) && value.status === 'ready',
      offline: value.status === 'ready',
      original: original ? { quality: 'original', size: original.size, height: value.height } : null,
      qualities,
    });
  }));
  router.post('/downloads/mp4', route(async (req, res) => {
    const body = req.body || {}, value = await video(text(body.videoId, 160), req);
    const manager = value.isOwner || await canManage(value, req.svpAccount);
    if (value.allowDownload === false && !manager) throw failure('download_disabled', 403);
    if (value.status !== 'ready') throw failure('processing', 409);
    await store.limitAction(req.svpAccount || req.ip, 'mp4-download', 60, 3600);
    let file, suffix;
    if (body.quality === 'original') { file = 'download.mp4'; suffix = '.mp4'; }
    else {
      const height = Number(body.quality);
      if (!arrays(value.qualities).some(quality => quality.height === height)) throw failure('invalid_quality', 422);
      file = 'mp4-' + height + '.mp4'; suffix = '-' + height + 'p.mp4';
      if (!(await statMedia(value.id, file).catch(() => null))) {
        await enqueue(store, 'mp4-export', value.id, { height }, { key: String(height) });
        return res.status(202).json({ state: 'preparing' });
      }
    }
    const token = mediaToken({ v: String(value.id), f: file, a: req.svpAccount || '', name: safeName(value.title, suffix) }, 15 * 60);
    res.json({ state: 'ready', url: mediaUrl(value.id, file) + '?download=1&token=' + encodeURIComponent(token) });
  }));

  // ------------------------------------------------------------------ casting
  // A Chromecast or AirPlay receiver can't send the viewer's session, and it plays one MP4 rather than the adaptive
  // stream, so casting uses the video's MP4 through a signed link (6 hours), issued after the same checks as watching.
  router.get('/cast', route(async (req, res) => {
    const value = await video(text(req.query.videoId, 160), req);
    if (value.status !== 'ready') throw failure('processing', 409);
    if (value.live && value.live.state !== 'ended') throw failure('cast_unavailable', 409);
    // Many receivers (1080p Chromecasts, older smart TVs) can't decode H.264 above 1080p, so a larger video casts its
    // 1080p MP4. The first cast queues that export and uses the original meanwhile.
    let file = 'download.mp4';
    const heights = arrays(value.qualities).map(quality => Number(quality.height) || 0);
    if (Math.max(0, ...heights) > 1080 && heights.includes(1080)) {
      if (await statMedia(value.id, 'mp4-1080.mp4').catch(() => null)) file = 'mp4-1080.mp4';
      else await enqueue(store, 'mp4-export', value.id, { height: 1080 }, { key: '1080' }).catch(() => {});
    }
    const token = mediaToken({ v: String(value.id), f: file, a: '' }, 6 * 3600);
    res.set('Cache-Control', 'private, no-store').json({ url: mediaUrl(value.id, file) + '?token=' + encodeURIComponent(token), type: 'video/mp4' });
  }));

  // ------------------------------------------------------------------ offline downloads
  // A license is signed with the server's ECDSA key and verified in the browser with the public key, so authorized
  // offline playback works without a connection until the license expires. Restricted videos get shorter licenses.
  router.get('/offline/key', route(async (_req, res) => res.json({ key: licensePublicKey(), algorithm: 'ECDSA-P256-SHA256' })));
  async function licenseFor(value, req, quality) {
    const ageVerified = Boolean(value.ageRestricted || value.rating === 'mature');
    const restricted = ['followers_only', 'private'].includes(value.visibility) || ageVerified || value.madeForKids;
    const days = restricted ? 7 : 30;
    const now = Math.floor(Date.now() / 1000);
    const ageGateOnly = ageVerified && (value.safety?.standard !== 'restricted' || await allowsAgeGatedPlayback(store, value));
    const strictAllowed = !value.captionProfanity && allowedBySafeVideo(value, 'strict');
    return signLicense({ v: String(value.id), a: req.svpAccount || 'guest', q: String(quality), vis: value.visibility, safety: { state: value.safety?.state || 'pending', standard: value.safety?.standard || 'allowed', strict: value.safety?.strict || 'restricted' }, strictAllowed, rating: value.rating || 'general', ageVerified, ageGateOnly, iat: now, exp: now + days * 86400 });
  }
  router.post('/offline/license', route(async (req, res) => {
    const body = req.body || {}, value = await video(text(body.videoId, 160), req);
    if (value.status !== 'ready') throw failure('processing', 409);
    const quality = body.quality === 'original' ? 'original' : Number(body.quality);
    const fileToken = file => mediaToken({ v: String(value.id), f: file, a: req.svpAccount || '', offline: true }, 6 * 3600);
    const anyToken = mediaToken({ v: String(value.id), f: '*', a: req.svpAccount || '', offline: true }, 6 * 3600);
    let files;
    if (quality === 'original') {
      const info = JSON.parse(await readMedia(value.id, 'download.sha256.json', 'utf8').catch(() => 'null'));
      if (!info) { await enqueue(store, 'hash-original', value.id, {}); return res.status(202).json({ state: 'preparing' }); }
      files = { type: 'progressive', mime: 'video/mp4', url: mediaUrl(value.id, 'download.mp4') + '?token=' + encodeURIComponent(fileToken('download.mp4')), size: info.size, blockSize: info.blockSize, blocks: info.blocks };
    } else {
      if (!arrays(value.qualities).some(item => item.height === quality)) throw failure('invalid_quality', 422);
      const manifest = await ensureManifest(value.id, quality, value.hasAudio);
      const base = mediaUrl(value.id, quality + '/');
      const tokenParam = '?token=' + encodeURIComponent(anyToken);
      files = { type: 'segments', mime: manifest.mime, duration: manifest.duration, init: { url: base + manifest.init + tokenParam, size: manifest.initSize, sha256: manifest.initSha256 }, segments: manifest.segments.map(segment => ({ url: base + segment.file + tokenParam, duration: segment.duration, size: segment.size, sha256: segment.sha256 })), size: manifest.bytes };
    }
    const tokenParam = '?token=' + encodeURIComponent(anyToken);
    const tracks = [];
    for (const track of arrays(value.captions)) {
      const record = await readTrack(store, value, track.language, track.kind);
      if (record && record.status !== 'draft') tracks.push({ language: record.language, kind: record.kind, origin: record.origin, renderMode: record.renderMode || (record.kind === 'auto' ? 'progressive' : 'instant'), autoLabel: record.autoLabel ?? record.kind === 'auto', cues: record.cues });
    }
    const thumbnail = value.thumbnail && value.thumbnail.startsWith('/api/supervidplayer/media/') ? value.thumbnail + tokenParam : null;
    const storyboard = value.storyboard ? JSON.parse(await readMedia(value.id, 'storyboard.json', 'utf8').catch(() => 'null')) : null;
    if (storyboard) storyboard.sheets = storyboard.sheets.map(sheet => sheet + tokenParam);
    res.json({
      state: 'ready', license: await licenseFor(value, req, quality), files,
      video: { id: value.id, title: value.title, description: value.description, durationSeconds: value.durationSeconds, width: value.width, height: value.height, channelId: value.channelId, channelName: value.channelName, channelHandle: value.channelHandle, channelAvatar: value.channelAvatar, channelVerified: value.channelVerified, visibility: value.visibility, publishedAt: value.publishedAt, chapters: arrays(value.chapters).length ? value.chapters : arrays(value.autoChapterList), endScreens: arrays(value.endScreens).filter(item => !item.draft && ['video', 'playlist'].includes(item.type)).map(({ id, type, target, x, y, w, h, start, end, label }) => ({ id, type, target, x, y, w, h, start, end, label })), defaultCaptions: value.defaultCaptions === true, allowSpeed: true, safety: value.safety || null, rating: value.rating || 'general', madeForKids: Boolean(value.madeForKids) },
      thumbnail, storyboard, captions: tracks,
    });
  }));
  // After reconnecting: revalidate visibility, follower status, SafeVideo classification and permissions
  router.post('/offline/revalidate', route(async (req, res) => {
    const items = arrays(req.body?.items);
    const results = [];
    for (const item of items) {
      const payload = item?.license ? verifyLicense(item.license) : null;
      const videoId = text(item?.videoId, 160);
      if (!payload || payload.v !== videoId) { results.push({ videoId, status: 'revoked', reason: 'invalid_license' }); continue; }
      if (payload.a !== (req.svpAccount || 'guest')) { results.push({ videoId, status: 'other_account' }); continue; }
      try {
        requireFeature(req, 'downloads');
        const value = await video(videoId, req);
        results.push({ videoId, status: 'valid', license: await licenseFor(value, req, payload.q), visibility: value.visibility, safety: value.safety || null });
      } catch (error) {
        if (!error.status) throw error;
        if (error.status === 401) { results.push({ videoId, status: 'unverified' }); continue; }
        results.push({ videoId, status: 'revoked', reason: error.code });
      }
    }
    res.json({ results, effectiveSafeVideo: effectiveSafeVideo(req, await settings(req)) });
  }));
}

module.exports = { installVideoSystem };
