'use strict';
const { randomUUID, createHash } = require('node:crypto');
const { publicIdentity } = require('./channel-public');
const { moderateComment, classifyText, unsafeForViewer } = require('./svp-content-safety');

// Watch page live data:
//   GET    /watch/stats?video=ID                 live view, like and dislike counts, plus how many people are watching now
//   GET    /live-chat?videoId=ID[&after=ID]      chat messages (live streams and premieres only), oldest first
//   POST   /live-chat { videoId, channelId, content }
//   DELETE /live-chat?videoId=ID&messageId=ID   the author or a channel moderator
//   POST   /live-chat/pin { videoId, messageId }  a channel moderator pins one message; messageId null unpins
//   POST   /live-chat/react { videoId, emoji }     anyone, signed in or not: ❤️ 🎉 🔥 😂 float up for everyone watching
// Reaction totals live in memory like "watching now" (never stored); viewers animate the change since their last poll.
// "Watching now" is counted in memory from viewers who asked for stats or chat in the last 45 seconds; it is
// never stored. Chat messages are stored like comments, moderated like comments, and filtered by Safe Comments.
const PRESENCE_MS = 45000;
const presence = new Map(); // videoId -> Map(viewerKey -> lastSeen)

function isLive(value) {
  return value.kind === 'live' || value.kind === 'premiere' || value.premiere === true || value.status === 'live';
}
function ended(value) {
  return Boolean(value.endedAt && Date.parse(value.endedAt) <= Date.now());
}
function viewerKey(req) {
  if (req.svpVoter) return req.svpVoter;
  return 'ip:' + createHash('sha256').update(String(req.ip || '')).digest('hex').slice(0, 24);
}
function touch(videoId, req) {
  const now = Date.now();
  let viewers = presence.get(videoId);
  if (!viewers) { viewers = new Map(); presence.set(videoId, viewers); }
  viewers.set(viewerKey(req), now);
  for (const [viewer, seen] of viewers) if (now - seen > PRESENCE_MS) viewers.delete(viewer);
  return viewers.size;
}
// People on the watch pages of these videos in the last 45 seconds (Studio analytics); asking doesn't count as watching
function watchingNow(videoIds) {
  const now = Date.now(), people = new Set();
  for (const id of videoIds) for (const [viewer, seen] of presence.get(id) || []) if (now - seen <= PRESENCE_MS) people.add(viewer);
  return people.size;
}
const REACTIONS = ['❤️', '🎉', '🔥', '😂'];
const reactions = new Map(); // videoId -> { totals: { emoji: n }, seen, last: Map(viewerKey -> time) }
function reactionTotals(videoId) {
  const entry = reactions.get(videoId);
  return entry ? { ...entry.totals } : Object.fromEntries(REACTIONS.map(emoji => [emoji, 0]));
}
// Drop videos nobody has looked at recently
setInterval(() => {
  const now = Date.now();
  for (const [videoId, entry] of reactions) if (now - entry.seen > 10 * 60000) reactions.delete(videoId);
  for (const [videoId, viewers] of presence) {
    for (const [viewer, seen] of viewers) if (now - seen > PRESENCE_MS) viewers.delete(viewer);
    if (!viewers.size) presence.delete(videoId);
  }
}, 60000).unref?.();

function installLive(router, { store, route, requireAccount, access, text, key, failure, managedChannel, safeCommentsState }) {
  async function moderates(resource, account) {
    if (!account) return false;
    try { await managedChannel(resource.channelId, account, 'moderate'); return true; }
    catch (error) { if ([401, 403, 404].includes(error.status)) return false; throw error; }
  }
  const counts = value => !value.isOwner && value.showCounts === false;

  router.get('/watch/stats', route(async (req, res) => {
    const value = await access('video', String(req.query.video || ''), req);
    const watching = touch(value.id, req);
    const hidden = counts(value);
    res.json({
      viewCount: Number(value.viewCount) || 0,
      likeCount: hidden ? null : Number(value.likeCount) || 0,
      dislikeCount: hidden ? null : Number(value.dislikeCount) || 0,
      watching, live: isLive(value) && !ended(value),
    });
  }));

  async function present(message, req, resource, context) {
    if ((message.hidden || message.held) && !context.moderator && message.ownerAccountId !== req.svpAccount) return null;
    if (context.safe.effective && unsafeForViewer(Array.isArray(message.safety?.flags) ? message.safety.flags : classifyText(message.content))) return null;
    const channel = await store.get('channel', message.channelId);
    if (!channel || channel.deletedAt || channel.status === 'suspended' || channel.visibility === 'hidden') return null;
    const own = Boolean(req.svpAccount && message.ownerAccountId === req.svpAccount);
    return {
      id: message.id, content: message.content, createdAt: message.createdAt, held: Boolean(message.held),
      authorName: channel.name, authorHandle: channel.username || channel.handle || '', authorAvatar: channel.profilePictureUrl || '',
      authorVerified: Boolean(channel.verified), creator: channel.id === resource.channelId, isOwner: own, canDelete: own || context.moderator,
    };
  }
  const chatEnabled = resource => resource.liveChatEnabled !== false && resource.commentsEnabled !== false;

  router.get('/live-chat', route(async (req, res) => {
    const videoId = String(req.query.videoId || '');
    let resource;
    try { resource = await access('video', videoId, req); }
    catch (error) {
      // A public or unlisted live stream that just ended: its replay is processing, so viewers still on the page see the chat as over
      const stream = error.status === 404 ? null : await store.get('video', videoId);
      if (stream?.kind === 'live' && stream.endedAt && stream.status === 'processing' && ['public', 'unlisted'].includes(stream.visibility)) {
        return res.json({ messages: [], visible: { from: '', ids: [] }, watching: 0, enabled: chatEnabled(stream), ended: true, canModerate: false, pinned: null, reactions: reactionTotals(stream.id) });
      }
      throw error;
    }
    if (!isLive(resource)) throw failure('chat_unavailable', 404);
    const watching = touch(resource.id, req);
    const context = { moderator: await moderates(resource, req.svpAccount), safe: await safeCommentsState(req, resource) };
    const after = typeof req.query.after === 'string' ? req.query.after : '';
    const enabled = chatEnabled(resource);
    // Newest 200 first from the store, shown oldest first
    const latest = enabled ? (await store.list('live-chat', { parent: resource.id, limit: 200 })).reverse() : [];
    const shown = (await Promise.all(latest.map(message => present(message, req, resource, context)))).filter(Boolean);
    const messages = shown.filter(message => !after || message.id > after);
    // The ids still shown in the latest window, so viewers drop messages a moderator removed
    const visible = { from: latest[0]?.id || '', ids: shown.map(message => message.id) };
    const pin = enabled ? await store.get('live-chat-pin', resource.id) : null;
    const pinnedMessage = pin ? await store.get('live-chat', pin.messageId) : null;
    const pinned = pinnedMessage && pinnedMessage.videoId === resource.id ? await present(pinnedMessage, req, resource, context) : null;
    res.json({ messages, visible, watching, enabled, ended: ended(resource), canModerate: context.moderator, pinned, reactions: reactionTotals(resource.id) });
  }));

  router.post('/live-chat', route(async (req, res) => {
    const owner = requireAccount(req), body = req.body || {};
    const resource = await access('video', String(body.videoId || ''), req);
    if (!isLive(resource)) throw failure('chat_unavailable', 404);
    if (!chatEnabled(resource)) throw failure('comments_disabled', 403);
    if (ended(resource)) throw failure('chat_ended', 403);
    if (req.svpUser?.childAccount || req.svpUser?.parentalControls?.commenting === false) throw failure('commenting_restricted', 403);
    const channel = await managedChannel(body.channelId, owner, 'publish');
    const publisher = await store.get('channel', resource.channelId);
    if (await store.get('block', key(resource.channelId, channel.id)) || publisher && await store.get('block', key(publisher.ownerAccountId, channel.id))) throw failure('blocked', 403);
    const content = text(body.content, 500);
    if (!content) throw failure('content_required', 422);
    await store.limitAction(owner, 'live-chat', 20, 30);
    const policy = await store.get('comment-policy', resource.channelId);
    const mode = resource.madeForKids ? 'strict' : resource.commentModeration && resource.commentModeration !== 'allow_all' ? resource.commentModeration : policy?.mode || 'allow_all';
    if (mode === 'disabled') throw failure('comments_disabled', 403);
    const moderation = moderateComment(content, { mode, madeForKids: Boolean(resource.madeForKids), blockedWords: policy?.words || [] });
    // The id starts with the time, so the store's id order is the chat order
    const message = {
      id: new Date().toISOString() + '~' + randomUUID().slice(0, 8), ownerAccountId: owner, videoId: resource.id, channelId: channel.id,
      channel: publicIdentity(channel), content, hidden: false, held: moderation.held, safety: { flags: moderation.flags, mode: moderation.mode },
    };
    await store.put('live-chat', message, { owner, parent: resource.id }, undefined, true);
    const context = { moderator: await moderates(resource, owner), safe: { effective: false } };
    res.status(201).json({ message: await present(message, req, resource, context), held: message.held });
  }));

  router.post('/live-chat/pin', route(async (req, res) => {
    const owner = requireAccount(req), body = req.body || {};
    const resource = await access('video', String(body.videoId || ''), req);
    if (!isLive(resource)) throw failure('chat_unavailable', 404);
    if (!await moderates(resource, owner)) throw failure('forbidden', 403);
    if (!body.messageId) { await store.remove('live-chat-pin', resource.id); return res.json({ pinned: null }); }
    const message = await store.get('live-chat', String(body.messageId));
    if (!message || message.videoId !== resource.id || message.hidden) throw failure('not_found', 404);
    await store.put('live-chat-pin', { id: resource.id, messageId: message.id, pinnedBy: owner }, { owner, parent: resource.id });
    res.json({ pinned: await present(message, req, resource, { moderator: true, safe: { effective: false } }) });
  }));

  router.post('/live-chat/react', route(async (req, res) => {
    const body = req.body || {};
    // Reactions come from an account or a guest (X-SVP-Guest-Id). A request with neither, such as one with an
    // invalid session token, is refused instead of being counted by IP address.
    if (!req.svpVoter) throw failure('unauthorized', 401);
    const resource = await access('video', String(body.videoId || ''), req);
    if (!isLive(resource) || ended(resource) || !chatEnabled(resource)) throw failure('chat_unavailable', 404);
    if (!REACTIONS.includes(body.emoji)) throw failure('invalid_reaction', 422);
    let entry = reactions.get(resource.id);
    if (!entry) { entry = { totals: reactionTotals(resource.id), seen: 0, last: new Map() }; reactions.set(resource.id, entry); }
    const now = Date.now(), viewer = req.svpAccount || viewerKey(req);
    // A held-down button counts a few times a second at most
    if (now - (entry.last.get(viewer) || 0) >= 250) { entry.totals[body.emoji] += 1; entry.last.set(viewer, now); }
    entry.seen = now;
    for (const [key, time] of entry.last) if (now - time > 60000) entry.last.delete(key);
    res.json({ reactions: { ...entry.totals } });
  }));

  router.delete('/live-chat', route(async (req, res) => {
    const owner = requireAccount(req);
    const message = await store.get('live-chat', String(req.query.messageId || ''));
    if (!message || message.videoId !== String(req.query.videoId || '')) throw failure('not_found', 404);
    const resource = await access('video', message.videoId, req);
    if (message.ownerAccountId !== owner && !await moderates(resource, owner)) throw failure('forbidden', 403);
    await store.remove('live-chat', message.id);
    const pin = await store.get('live-chat-pin', message.videoId);
    if (pin?.messageId === message.id) await store.remove('live-chat-pin', message.videoId);
    res.json({ ok: true });
  }));
}

module.exports = { installLive, isLive, watchingNow };
