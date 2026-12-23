'use strict';

/*
 * SuperVidPlayer library pages: watch history, search history, liked/disliked videos, and report history.
 *
 *   GET    /library/history?q=&offset=&size=   watch history (newest first) with resume progress and history settings
 *   GET    /library/search-history             every saved search, newest first
 *   POST   /library/search-history             { query } saved only while history is on and not paused
 *   GET    /library/reactions?reaction=like    videos this viewer liked or disliked (accounts and guest ids)
 *   DELETE /library/reactions?video=ID         removes this viewer's reaction to one video
 *   GET    /library/reports?status=&type=      reports this account sent, with a preview of what was reported
 *   POST   /library/reports                    { id, action: 'withdraw' } or { id, action: 'appeal', reason }
 *
 * Existing endpoints stay as they are (PATCH/DELETE /history, DELETE /search/history).
 */

const { publicIdentity } = require('./channel-public');

const PAGE = 1000;
const REPORT_STATUSES = ['pending', 'reviewed', 'action_taken', 'no_violation', 'withdrawn'];
const REPORT_TYPES = ['video', 'channel', 'post', 'comment'];

function installLibraryHistory(router, { store, route, requireAccount, requireVoter, access, video, react, settings, text, key, failure }) {
  // Every record of a kind for an owner, page by page (no overall cap)
  async function all(kind, options) {
    const result = [];
    let cursor = '';
    for (;;) {
      const rows = await store.list(kind, { ...options, cursor, limit: PAGE });
      result.push(...rows);
      if (rows.length < PAGE) return result;
      cursor = rows.at(-1).id;
    }
  }
  const time = value => { const parsed = Date.parse(value || ''); return Number.isFinite(parsed) ? parsed : 0; };
  const unavailable = id => ({ id: String(id), unavailable: true, title: '', thumbnail: null });
  async function videoOrUnavailable(id, req) {
    try { return await video(id, req); }
    catch (error) { if (!error.status) throw error; return unavailable(id); }
  }

  // ------------------------------------------------------------------ watch history
  router.get('/library/history', route(async (req, res) => {
    const owner = requireAccount(req);
    const policy = await settings(req);
    const historySettings = { saveHistory: policy.saveHistory !== false, paused: policy.paused === true };
    const unfinished = req.query.unfinished === '1';
    if (unfinished && (!historySettings.saveHistory || historySettings.paused)) {
      return res.json({ settings: historySettings, total: 0, videos: [], nextOffset: null });
    }
    const entries = (await all('history', { owner })).sort((a, b) => time(b.watchedAt) - time(a.watchedAt));
    const query = text(req.query.q, 200).toLowerCase();
    const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);
    const size = Math.max(1, Number.parseInt(req.query.size, 10) || 60);
    const videos = [];
    let next = null;
    if (unfinished) {
      const started = new Set((await all('progress', { owner }))
        .filter(item => Number(item.positionSeconds) >= 1).map(item => String(item.videoId)));
      for (const [index, entry] of entries.entries()) {
        if (index < offset || !started.has(String(entry.videoId))) continue;
        const value = await videoOrUnavailable(entry.videoId, req);
        if (value.unavailable || !(Number(value.playbackProgress?.positionSeconds) >= 1 &&
          Number(value.playbackProgress.positionSeconds) < Number(value.durationSeconds) - 2)) continue;
        if (videos.length === size) { next = index; break; }
        videos.push({ ...value, watchedAt: entry.watchedAt });
      }
    } else if (query) {
      // Searching looks through every entry so matches are never missed
      for (const entry of entries) {
        const value = await videoOrUnavailable(entry.videoId, req);
        if (value.unavailable) continue;
        const haystack = `${value.title || ''} ${value.channelName || ''}`.toLowerCase();
        if (haystack.includes(query)) videos.push({ ...value, watchedAt: entry.watchedAt });
      }
    } else {
      for (const entry of entries.slice(offset, offset + size)) videos.push({ ...await videoOrUnavailable(entry.videoId, req), watchedAt: entry.watchedAt });
      if (offset + size < entries.length) next = offset + size;
    }
    res.json({ settings: historySettings, total: entries.length, videos, nextOffset: next });
  }));

  // ------------------------------------------------------------------ search history
  router.get('/library/search-history', route(async (req, res) => {
    const owner = requireAccount(req);
    const searches = (await all('search-history', { owner }))
      .map(value => ({ query: value.query, searchedAt: value.updatedAt || value.createdAt || null }))
      .filter(value => value.query)
      .sort((a, b) => time(b.searchedAt) - time(a.searchedAt));
    res.json({ searches });
  }));
  // Saves a search only while history is on and not paused
  router.post('/library/search-history', route(async (req, res) => {
    const owner = requireAccount(req);
    const query = text((req.body || {}).query, 200);
    if (!query) throw failure('query_required');
    const policy = await settings(req);
    if (policy.saveHistory === false || policy.paused === true) return res.json({ saved: false });
    await store.put('search-history', { id: key(owner, query), ownerAccountId: owner, query });
    res.json({ saved: true });
  }));

  // ------------------------------------------------------------------ liked and disliked videos
  router.get('/library/reactions', route(async (req, res) => {
    const voter = requireVoter(req);
    const wanted = req.query.reaction === 'dislike' ? 'dislike' : req.query.reaction === 'like' ? 'like' : '';
    const records = (await all('reaction', { owner: voter }))
      .filter(value => value.targetKind === 'video' && value.targetId && (!wanted || value.reaction === wanted))
      .sort((a, b) => time(b.updatedAt) - time(a.updatedAt));
    const videos = [];
    for (const record of records) videos.push({ ...await videoOrUnavailable(record.targetId, req), reaction: record.reaction, reactedAt: record.updatedAt || record.createdAt || null });
    const counts = { like: 0, dislike: 0 };
    if (!wanted) for (const record of records) counts[record.reaction] = (counts[record.reaction] || 0) + 1;
    res.json({ videos, counts: wanted ? undefined : counts });
  }));
  router.delete('/library/reactions', route(async (req, res) => {
    const voter = requireVoter(req);
    const id = text(req.query.video, 200);
    if (!id) throw failure('video_required');
    try { await react('video', id, req, null, true); }
    catch (error) {
      // The video is gone or no longer visible: drop this viewer's record so it leaves the list
      if (!error.status || error.code === 'invalid_reaction' || error.code === 'guest_id_required') throw error;
      await store.remove('reaction', key('video', id, voter));
    }
    res.json({ removed: true });
  }));

  // ------------------------------------------------------------------ report history
  function status(value) {
    const raw = String(value.status || '').toLowerCase();
    if (['reviewed', 'in_review', 'reviewing'].includes(raw)) return 'reviewed';
    if (['action_taken', 'actioned', 'resolved', 'removed', 'accepted'].includes(raw)) return 'action_taken';
    if (['no_violation', 'dismissed', 'rejected', 'declined'].includes(raw)) return 'no_violation';
    if (raw === 'withdrawn') return 'withdrawn';
    return 'pending';
  }
  function type(value) {
    if (value.type === 'appeal') return 'channel';
    if (/comment/.test(value.targetKind || '')) return 'comment';
    return REPORT_TYPES.includes(value.targetKind) ? value.targetKind : 'video';
  }
  async function preview(value, req) {
    const kind = value.type === 'appeal' ? 'channel' : value.targetKind;
    const id = value.type === 'appeal' ? value.channelId : value.targetId;
    try {
      if (kind === 'video') {
        const item = await video(id, req);
        return { id: item.id, title: item.title || '', thumbnail: item.thumbnail || null, channelName: item.channelName || '', durationSeconds: item.durationSeconds || 0 };
      }
      if (kind === 'channel') {
        const channel = await access('channel', id, req);
        return { id: channel.id, ...publicIdentity(channel) };
      }
      if (kind === 'post') {
        const post = await access('post', id, req);
        return { id: post.id, text: text(post.content || post.question || '', 280), channel: publicIdentity(post.channel) || null };
      }
      if (/comment/.test(kind || '')) {
        const comment = await store.get(kind, id);
        if (!comment || comment.hidden || comment.held || comment.deletedAt) return { unavailable: true };
        const parentKind = kind === 'post-comment' ? 'post' : 'video';
        const parent = await access(parentKind, comment.targetId || value.parentTargetId, req);
        return { id: comment.id, text: text(comment.content, 280), authorName: comment.channel?.name || '', parentKind, parentId: parent.id, parentChannel: parentKind === 'post' ? publicIdentity(parent.channel) : null };
      }
    } catch (error) { if (!error.status) throw error; }
    return { unavailable: true };
  }
  function present(value, target) {
    return {
      id: value.id,
      type: type(value),
      appeal: value.type === 'appeal',
      targetKind: value.type === 'appeal' ? 'channel' : value.targetKind,
      targetId: value.type === 'appeal' ? value.channelId : value.targetId,
      parentTargetId: value.parentTargetId || null,
      reason: value.reason || '',
      explanation: value.explanation || '',
      status: status(value),
      decision: value.decision || value.resolution || '',
      createdAt: value.createdAt || null,
      updatedAt: value.updatedAt || null,
      reviewedAt: value.reviewedAt || null,
      withdrawnAt: value.withdrawnAt || null,
      reviewAppeal: value.reviewAppeal ? { reason: value.reviewAppeal.reason, status: value.reviewAppeal.status || 'submitted', submittedAt: value.reviewAppeal.submittedAt || null } : null,
      canWithdraw: status(value) === 'pending' && value.type !== 'appeal',
      canAppeal: ['action_taken', 'no_violation'].includes(status(value)) && !value.reviewAppeal && value.type !== 'appeal',
      target,
    };
  }
  router.get('/library/reports', route(async (req, res) => {
    const owner = requireAccount(req);
    const wantedStatus = REPORT_STATUSES.includes(req.query.status) ? req.query.status : '';
    const wantedType = REPORT_TYPES.includes(req.query.type) ? req.query.type : '';
    const records = (await all('report', { owner }))
      .filter(value => value.ownerAccountId === owner)
      .filter(value => (!wantedStatus || status(value) === wantedStatus) && (!wantedType || type(value) === wantedType))
      .sort((a, b) => time(b.createdAt) - time(a.createdAt));
    const reports = [];
    for (const value of records) reports.push(present(value, await preview(value, req)));
    res.json({ reports });
  }));
  router.post('/library/reports', route(async (req, res) => {
    const owner = requireAccount(req);
    const body = req.body || {};
    const id = text(body.id, 200);
    if (!id) throw failure('report_required');
    const current = await store.get('report', id);
    if (!current || current.ownerAccountId !== owner) throw failure('not_found', 404);
    let updated;
    if (body.action === 'withdraw') {
      if (status(current) !== 'pending' || current.type === 'appeal') throw failure('report_not_pending', 409);
      updated = await store.change('report', id, async document => { document.status = 'withdrawn'; document.withdrawnAt = new Date().toISOString(); });
    } else if (body.action === 'appeal') {
      const reason = text(body.reason, 4000);
      if (!reason) throw failure('reason_required', 422);
      if (!['action_taken', 'no_violation'].includes(status(current)) || current.reviewAppeal || current.type === 'appeal') throw failure('report_not_appealable', 409);
      updated = await store.change('report', id, async document => { document.reviewAppeal = { reason, status: 'submitted', submittedAt: new Date().toISOString() }; });
    } else throw failure('invalid_action');
    res.json({ report: present(updated, await preview(updated, req)) });
  }));
}

module.exports = { installLibraryHistory };
