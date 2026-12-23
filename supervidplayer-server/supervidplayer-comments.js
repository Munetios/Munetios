'use strict';
const { randomUUID } = require('node:crypto');
const { publicIdentity } = require('./channel-public');
const { moderateComment, classifyText, unsafeForViewer, moderationModes } = require('./svp-content-safety');

// Three separate layers:
//   platform moderation   always on (threats, grooming, scams, malicious links are held for review)
//   creator moderation    the channel's or video's mode and blocked words; held comments wait in the studio
//   viewer filtering      Safe Comments: filtered comments are never sent to that viewer, nothing is deleted
function installComments(router, { store, route, requireAccount, access, react, video, text, key, failure, managedChannel, safeCommentsState }) {
  router.get('/studio/community', route(async (req, res) => {
    await managedChannel(req.query.channelId, requireAccount(req), 'moderate');
    const state = req.query.state || 'published';
    if (!['published', 'held', 'hidden'].includes(state)) throw failure('invalid_state');
    const field = name => "COALESCE(JSON_UNQUOTE(JSON_EXTRACT(c.document,'$." + name + "')),'false')";
    const filter = state === 'hidden' ? field('hidden') + "='true'" : field('hidden') + "!='true' AND " + field('held') + "='" + (state === 'held' ? 'true' : 'false') + "'";
    const videoFilter = req.query.videoId ? ' AND c.parent_id=?' : '';
    const [rows] = await store.db.execute(`SELECT c.kind,c.document FROM munetios_svp_records t JOIN munetios_svp_records c ON
      c.parent_id=t.id AND c.kind=CONCAT(t.kind,'-comment') WHERE t.kind IN ('video','post') AND t.parent_id=? AND ${filter}${videoFilter}
      AND (?='' OR c.id<?) AND LOCATE(LOWER(?),LOWER(JSON_UNQUOTE(JSON_EXTRACT(c.document,'$.content'))))>0
      ORDER BY c.id DESC LIMIT 51`, [req.query.channelId, ...(req.query.videoId ? [String(req.query.videoId)] : []), req.query.cursor || '', req.query.cursor || '', text(req.query.q, 200)]);
    const comments = rows.slice(0, 50).map(row => {
      const value = typeof row.document === 'string' ? JSON.parse(row.document) : row.document;
      return { id: value.id, kind: row.kind, content: value.content, channelId: value.channelId, targetId: value.targetId, authorName: value.channel?.name || '', pinned: value.pinned, hearted: value.hearted, parentId: value.parentId, flags: value.safety?.flags || [], createdAt: value.createdAt };
    });
    const policy = await store.get('comment-policy', req.query.channelId);
    res.json({ comments, words: policy?.words || [], mode: policy?.mode || 'allow_all', nextCursor: rows.length > 50 ? comments.at(-1).id : null });
  }));
  router.patch('/studio/community', route(async (req, res) => {
    const actor = requireAccount(req), { channelId, action, items, words, mode } = req.body || {};
    await store.transaction(async connection => {
      await store.get('channel', channelId, connection, true);
      await managedChannel(channelId, actor, 'moderate', connection);
      const policy = await store.get('comment-policy', channelId, connection) || { id: channelId, channelId, words: [], mode: 'allow_all' };
      if (!['approve', 'hide', 'pin', 'unpin', 'heart', 'unheart', 'delete'].includes(action) || !Array.isArray(items) || !items.length || items.length > 50) throw failure('invalid_action');
      for (const item of items) {
        if (!['post-comment', 'video-comment'].includes(item.kind)) throw failure('invalid_comment');
        const value = await store.get(item.kind, item.id, connection, true);
        const target = value && await store.get(item.kind.split('-')[0], value.targetId, connection);
        if (!target || target.channelId !== channelId) throw failure('not_found', 404);
        if (action === 'delete') { await store.remove(item.kind, item.id, connection); continue; }
        if (action === 'approve') { value.hidden = false; value.held = false; }
        else if (action === 'hide') value.hidden = true;
        else if (action === 'pin' || action === 'unpin') value.pinned = action === 'pin';
        else value.hearted = action === 'heart';
        await store.put(item.kind, value, { parent: value.targetId, owner: value.ownerAccountId }, connection);
      }
    });
    res.json({ saved: true });
  }));
  async function moderates(resource, account) {
    if (!account) return false;
    try { await managedChannel(resource.channelId, account, 'moderate'); return true; }
    catch (error) { if ([401, 403, 404].includes(error.status)) return false; throw error; }
  }
  for (const [endpoint, targetKind, queryField] of [['/comments', 'post', 'postId'], ['/video-comments', 'video', 'videoId']]) {
    const kind = targetKind + '-comment';
    const target = (id, req) => targetKind === 'video' ? video(id, req) : access(targetKind, id, req);
    const flagsOf = comment => Array.isArray(comment.safety?.flags) ? comment.safety.flags : classifyText(comment.content);
    async function present(comment, req, resource, context) {
      const moderator = context.moderator;
      if ((comment.hidden || comment.held) && !moderator && comment.ownerAccountId !== req.svpAccount) return null;
      // Safe Comments: pinned, hearted and creator comments are filtered the same way
      if (context.safe.effective && unsafeForViewer(flagsOf(comment))) return null;
      const channel = await store.get('channel', comment.channelId || comment.channel?.id);
      if (!channel || channel.deletedAt || channel.status === 'suspended' || channel.visibility === 'hidden' || !text(channel.name) || /^undefined$/i.test(text(channel.name))) return null;
      const reaction = req.svpVoter ? await store.get('reaction', key(kind, comment.id, req.svpVoter)) : null;
      return {
        ...comment, ownerAccountId: undefined, safety: undefined, channel: publicIdentity(channel), authorName: channel.name, authorHandle: channel.username || channel.handle || '',
        authorChannelId: channel.id, authorAvatar: channel.profilePictureUrl || '', authorVerified: Boolean(channel.verified), creator: channel.id === resource.channelId,
        likes: Number(comment.likeCount) || 0, dislikes: Number(comment.dislikeCount) || 0,
        selectedReaction: reaction?.reaction === 'like' ? 1 : reaction?.reaction === 'dislike' ? -1 : null,
        isOwner: Boolean(req.svpAccount && comment.ownerAccountId === req.svpAccount), canModerate: moderator,
        flags: moderator ? comment.safety?.flags || [] : undefined,
      };
    }
    async function context(req, resource) {
      return { moderator: await moderates(resource, req.svpAccount), safe: await safeCommentsState(req, resource) };
    }
    router.get(endpoint, route(async (req, res) => {
      if (req.query.blocked === '1') { const blocked = await store.list('block', { owner: requireAccount(req), limit: 1000 }); return res.json({ blocked }); }
      const id = req.query[queryField], resource = await target(id, req);
      const ctx = await context(req, resource);
      const all = (await Promise.all((await store.list(kind, { parent: id, limit: 1000 })).map(comment => present(comment, req, resource, ctx)))).filter(Boolean);
      const byId = new Map(all.map(comment => [comment.id, comment]));
      // A reply whose thread starter was filtered or removed is not shown on its own
      const rootOf = comment => { let current = comment; const seen = new Set(); while (current?.parentId && !seen.has(current.id)) { seen.add(current.id); current = byId.get(current.parentId); } return current; };
      const visible = all.filter(comment => !comment.parentId || rootOf(comment) && !rootOf(comment).parentId);
      const meta = { [targetKind]: resource, safeComments: ctx.safe, sort: req.query.sort || 'top' };
      if (req.query.comment) {
        const comment = visible.find(item => item.id === req.query.comment);
        if (!comment) throw failure('not_found', 404);
        const root = rootOf(comment);
        return res.json({ ...meta, comments: [root, ...visible.filter(item => item.parentId && rootOf(item)?.id === root.id)], highlighted: comment.id, nextCursor: null, total: 1 });
      }
      const sort = ['top', 'newest', 'oldest'].includes(req.query.sort) ? req.query.sort : 'top';
      const roots = visible.filter(comment => !comment.parentId);
      const replies = new Map();
      for (const comment of visible.filter(item => item.parentId)) {
        const root = rootOf(comment).id;
        replies.set(root, [...(replies.get(root) || []), comment]);
      }
      const byDate = (a, b) => String(a.createdAt).localeCompare(String(b.createdAt));
      roots.sort((a, b) => Number(b.pinned === true) - Number(a.pinned === true) ||
        (sort === 'oldest' ? byDate(a, b) : sort === 'newest' ? byDate(b, a) :
          (b.likes - b.dislikes * 0.5 + (replies.get(b.id)?.length || 0) * 0.5 + (b.hearted ? 2 : 0)) - (a.likes - a.dislikes * 0.5 + (replies.get(a.id)?.length || 0) * 0.5 + (a.hearted ? 2 : 0)) || byDate(b, a)));
      const pageSize = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
      const offset = Math.max(0, Number(req.query.cursor) || 0);
      const page = roots.slice(offset, offset + pageSize);
      const comments = page.flatMap(root => [root, ...(replies.get(root.id) || []).sort(byDate)]);
      res.json({ ...meta, comments, total: roots.length, nextCursor: offset + pageSize < roots.length ? String(offset + pageSize) : null });
    }));
    router.post(endpoint, route(async (req, res) => {
      const owner = requireAccount(req), body = req.body || {}, id = body[queryField], resource = await target(id, req);
      const publisher = await store.get('channel', resource.channelId);
      const policy = await store.get('comment-policy', resource.channelId);
      const mode = resource.madeForKids ? (['hold_all'].includes(resource.commentModeration) ? 'hold_all' : 'strict') : resource.commentModeration && resource.commentModeration !== 'allow_all' ? resource.commentModeration : policy?.mode || 'allow_all';
      if (resource.commentsEnabled === false && !resource.madeForKids || mode === 'disabled') throw failure('comments_disabled', 403);
      // Child and managed accounts can read comments but can't post where their restrictions forbid it
      if (req.svpUser?.childAccount || req.svpUser?.parentalControls?.commenting === false) throw failure('commenting_restricted', 403);
      const channel = await managedChannel(body.channelId, owner, 'publish');
      if (await store.get('block', key(resource.channelId, channel.id)) || publisher && await store.get('block', key(publisher.ownerAccountId, channel.id))) throw failure('blocked', 403);
      const content = text(body.content, 10000);
      if (!content) throw failure('content_required', 422);
      if (body.parentId) { const parent = await store.get(kind, body.parentId); if (!parent || parent.targetId !== id) throw failure('parent_not_found', 404); }
      await store.limitAction(owner, 'comment', 30, 60);
      // Duplicate detection: the same text from the same account on the same item within ten minutes
      const recent = (await store.list(kind, { parent: id, owner, limit: 50 })).filter(item => Date.now() - Date.parse(item.createdAt) < 600000);
      if (recent.some(item => item.content.trim().toLocaleLowerCase() === content.trim().toLocaleLowerCase())) throw failure('duplicate_comment', 409);
      const moderation = moderateComment(content, { mode, madeForKids: Boolean(resource.madeForKids), blockedWords: policy?.words || [] });
      const comment = { id: randomUUID(), ownerAccountId: owner, targetId: id, [queryField]: id, channelId: channel.id, channel: publicIdentity(channel), parentId: body.parentId || null, content, likeCount: 0, dislikeCount: 0, pinned: false, hearted: false, hidden: false, held: moderation.held, safety: { flags: moderation.flags, mode: moderation.mode } };
      await store.transaction(async connection => {
        await store.put(kind, comment, { owner, parent: id }, connection, true);
        if (comment.held) return;
        const parent = comment.parentId && await store.get(kind, comment.parentId, connection);
        const recipient = parent?.ownerAccountId || publisher?.ownerAccountId;
        if (!recipient || recipient === owner) return;
        const prefs = await store.get('settings', recipient, connection);
        if (prefs?.notifications?.[parent ? 'replies' : 'comments'] === false) return;
        await store.put('notification', { id: key(kind, comment.id, recipient), ownerAccountId: recipient, channelId: resource.channelId, type: parent ? 'reply' : 'comment', commentId: comment.id, [queryField]: id, read: false }, { owner: recipient, parent: resource.channelId }, connection, true);
      });
      const ctx = await context(req, resource);
      // The author always sees their own comment, even when it's held for review
      const shown = await present(comment, req, resource, { ...ctx, safe: { ...ctx.safe, effective: false } });
      res.status(201).json({ comment: shown, held: comment.held });
    }));
    router.patch(endpoint, route(async (req, res) => {
      const body = req.body || {}, comment = await store.get(kind, body.commentId);
      if (body.action === 'unblock') {
        const owner = requireAccount(req), blockedChannel = body.blockedChannelId || body.channelId;
        if (body.publisherId) {
          await managedChannel(body.publisherId, owner, 'moderate');
          await store.remove('block', key(body.publisherId, blockedChannel));
        } else {
          await store.remove('block', key(owner, blockedChannel));
          for (const channel of await store.list('channel', { owner, limit: 1000 })) await store.remove('block', key(channel.id, blockedChannel));
        }
        return res.json({ ok: true });
      }
      if (!comment) throw failure('not_found', 404);
      const resource = await target(comment.targetId, req);
      const ctx = await context(req, resource);
      if (body.action === 'react' || body.action === 'reaction') {
        const reaction = body.reaction === 1 ? 'like' : body.reaction === -1 ? 'dislike' : body.reaction;
        if (!await present(comment, req, resource, ctx)) throw failure('not_found', 404);
        return res.json({ comment: await present(await react(kind, comment.id, req, reaction), req, resource, ctx) });
      }
      const owner = requireAccount(req), moderator = ctx.moderator;
      if (body.action === 'report') {
        const reason = text(body.reason, 100);
        if (!reason) throw failure('reason_required', 422);
        await store.limitAction(owner, 'report', 30, 3600);
        await store.put('report', { id: randomUUID(), ownerAccountId: owner, targetKind: kind, targetId: comment.id, parentTargetId: comment.targetId, reason, explanation: text(body.explanation, 2000), status: 'submitted' });
        return res.json({ reported: true });
      }
      if (body.action === 'block') {
        if (!moderator) throw failure('forbidden', 403);
        const publisher = await store.get('channel', resource.channelId);
        await store.put('block', { id: key(resource.channelId, comment.channelId), ownerAccountId: publisher.ownerAccountId, publisherId: publisher.id, channelId: comment.channelId, channel: publicIdentity(comment.channel) });
        const removedCommentIds = [];
        for (const value of await store.list(kind, { parent: comment.targetId, limit: 1000 })) if (value.channelId === comment.channelId) { await store.remove(kind, value.id); removedCommentIds.push(value.id); }
        return res.json({ removedCommentIds });
      }
      const updated = await store.change(kind, comment.id, value => {
        if (body.action === 'edit') {
          if (value.ownerAccountId !== owner) throw failure('forbidden', 403);
          const content = text(body.content, 10000);
          if (!content) throw failure('content_required');
          value.content = content; value.edited = true;
          // An edit is moderated like a new comment
          const moderation = moderateComment(content, { mode: value.safety?.mode || 'allow_all', madeForKids: Boolean(resource.madeForKids) });
          value.safety = { flags: moderation.flags, mode: moderation.mode };
          if (moderation.held) value.held = true;
        } else {
          if (!moderator) throw failure('forbidden', 403);
          const field = { pin: 'pinned', unpin: 'pinned', heart: 'hearted', unheart: 'hearted', hide: 'hidden', unhide: 'hidden' }[body.action];
          if (!field) throw failure('invalid_action');
          value[field] = !body.action.startsWith('un');
        }
      });
      res.json({ comment: await present(updated, req, resource, { ...ctx, safe: body.action === 'edit' ? { ...ctx.safe, effective: false } : ctx.safe }) });
    }));
    router.delete(endpoint, route(async (req, res) => {
      const owner = requireAccount(req), comment = await store.get(kind, req.query.commentId);
      if (!comment) throw failure('not_found', 404);
      const resource = await target(comment.targetId, req);
      if (comment.ownerAccountId !== owner && !await moderates(resource, owner)) throw failure('forbidden', 403);
      await store.transaction(async connection => {
        await store.remove(kind, comment.id, connection);
        // Replies go with the comment they answered
        for (const reply of await store.list(kind, { parent: comment.targetId, limit: 1000 }, connection)) if (reply.parentId === comment.id) await store.remove(kind, reply.id, connection);
      });
      res.json({ ok: true });
    }));
  }
}
module.exports = { installComments };
