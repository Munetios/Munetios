'use strict';
// SuperVidPlayer Studio endpoints. Every read and write checks the channel role on the server:
//   GET   /studio/access     the selected channel as Studio sees it, with the member's role and rights
//   GET   /studio/settings   the channel's Studio settings (upload defaults and more); any member reads them
//   PATCH /studio/settings   one settings page at a time; needs the 'profile' right
//   GET   /studio/posts      every post of the channel (scheduled and expired ones too); needs 'content'
//   GET   /studio/copyright  removal requests about the channel, requests it sent, platform actions, and content matches
//                            (matches.copies: the channel's videos that match earlier videos; matches.originals: later
//                            videos from other channels that match the channel's videos)
//   POST  /studio/copyright  send, withdraw, dispute or act on a removal request; allow-match / reopen-match on a match
//                            of the channel's video; "request" with matchId sends a removal request from a match
const { randomUUID } = require('node:crypto');
const { failure, key } = require('./supervidplayer-store');
const { authorizeChannel, rightsOf } = require('./channel-permissions');
const { moderationModes } = require('./svp-content-safety');
const { standingOf } = require('./svp-standing');
const { alwaysAvailable } = require('./svp-video-features');
const { channelMatches } = require('./svp-content-checks');

const categories = ['standard', 'film', 'autos', 'music', 'pets', 'sports', 'travel', 'gaming', 'people', 'comedy', 'entertainment', 'news', 'howto', 'education', 'science', 'nonprofits', 'podcasts'];
const uploadVisibilities = ['draft', 'private', 'unlisted', 'followers_only', 'public'];
const bool = value => typeof value === 'boolean';
// Each settings page: its fields, their defaults, and how a value is checked
const settingsPages = {
  general: {
    analyticsRange: ['28', value => ['7', '28', '90', '365'].includes(value)],
    contentSort: ['newest', value => ['newest', 'oldest', 'views', 'title'].includes(value)],
  },
  upload: {
    title: ['', value => typeof value === 'string' && value.length <= 100],
    description: ['', value => typeof value === 'string' && value.length <= 5000],
    tags: [[], value => Array.isArray(value) && value.every(tag => typeof tag === 'string' && tag.trim() && tag.length <= 100)],
    visibility: ['private', value => uploadVisibilities.includes(value)],
    category: ['standard', value => categories.includes(value)],
    language: ['', value => value === '' || typeof value === 'string' && /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(value)],
    license: ['standard', value => ['standard', 'cc-by', 'cc0', 'public-domain'].includes(value)],
  },
  audience: {
    madeForKids: [false, bool], ageRestricted: [false, bool], paidPromotion: [false, bool], syntheticContent: [false, bool],
  },
  comments: {
    commentsEnabled: [true, bool], commentModeration: ['allow_all', value => moderationModes.includes(value)], allowRatings: [true, bool], showCounts: [true, bool],
  },
  captions: {
    autoCaptions: [true, bool], defaultCaptions: [false, bool],
    captionLanguage: ['', value => value === '' || typeof value === 'string' && /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(value)],
  },
  playback: {
    allowEmbedding: [true, bool], allowSharing: [true, bool], allowDownload: [true, bool], allowOffline: [true, bool], allowClips: [true, bool],
  },
  publishing: {
    notifyFollowers: [true, bool], autoChapters: [true, bool], endScreensEnabled: [true, bool],
  },
};
function settingsValue(record) {
  const result = {};
  for (const [page, fields] of Object.entries(settingsPages)) {
    result[page] = {};
    for (const [field, [fallback]] of Object.entries(fields)) {
      const stored = record?.[page]?.[field];
      result[page][field] = Object.hasOwn(alwaysAvailable, field) ? true : stored === undefined ? (Array.isArray(fallback) ? [] : fallback) : stored;
    }
  }
  return result;
}
// Profile fields Studio may show. The contact email only goes to members who can edit the profile.
function studioChannel(channel, rights, followerCount) {
  const value = {
    id: channel.id, name: channel.name, username: channel.username || channel.handle || '', description: channel.description || '',
    profilePictureUrl: channel.profilePictureUrl || '', banner: channel.banner || '', watermark: channel.watermark || '', links: Array.isArray(channel.links) ? channel.links : [],
    country: channel.country || '', language: channel.language || '', visibility: channel.visibility || 'public', verified: Boolean(channel.verified),
    status: channel.status || 'active', restrictedUntil: channel.restrictedUntil || null, warnings: Number(channel.warnings) || 0,
    // Strikes expire: only active ones count, each with its expiry date
    strikes: standingOf(channel).strikes, activeStrikes: standingOf(channel).activeStrikes, strikeDays: standingOf(channel).strikeDays,
    joinedAt: channel.joinedAt || channel.createdAt || null, followerCount, featuredVideo: channel.featuredVideo || '',
  };
  if (rights.includes('profile')) Object.assign(value, { contactEmail: channel.contactEmail || '', contactVisible: channel.contactVisible !== false });
  return value;
}
function postState(post, now = Date.now()) {
  if (post.visibility === 'scheduled' && Date.parse(post.publishAt) > now) return 'scheduled';
  if (post.expiresAt && Date.parse(post.expiresAt) <= now) return 'expired';
  if (post.visibility === 'draft') return 'draft';
  return 'published';
}

function installStudio(router, { store, route, requireAccount, text }) {
  const member = (req, permission) => authorizeChannel(store, req.query.channelId || req.body?.channelId, requireAccount(req), permission);

  router.get('/studio/access', route(async (req, res) => {
    const { channel, role } = await member(req);
    const rights = rightsOf(role);
    res.json({ role, rights, channel: studioChannel(channel, rights, await store.count('follow', { parent: channel.id })) });
  }));

  router.get('/studio/settings', route(async (req, res) => {
    const { channel, role } = await member(req);
    res.json({ channelId: channel.id, settings: settingsValue(await store.get('studio-settings', channel.id)), canEdit: rightsOf(role).includes('profile') });
  }));
  router.patch('/studio/settings', route(async (req, res) => {
    const { channelId, page, values } = req.body || {};
    if (!Object.hasOwn(settingsPages, page) || !values || typeof values !== 'object' || Array.isArray(values)) throw failure('invalid_settings', 422);
    const fields = settingsPages[page];
    for (const [field, value] of Object.entries(values)) {
      if (!Object.hasOwn(fields, field) || !fields[field][1](value)) throw failure('invalid_settings', 422);
    }
    const saved = await store.transaction(async connection => {
      await authorizeChannel(store, channelId, requireAccount(req), 'profile', connection);
      const record = await store.get('studio-settings', channelId, connection, true) || { id: channelId, channelId };
      const next = { ...values };
      for (const field of Object.keys(next)) if (Object.hasOwn(alwaysAvailable, field)) next[field] = true;
      if (page === 'upload' && Array.isArray(next.tags)) next.tags = [...new Set(next.tags.map(tag => tag.trim().replace(/^#/, '')))];
      record[page] = { ...(record[page] || {}), ...next };
      return store.put('studio-settings', record, { parent: channelId, owner: '' }, connection);
    });
    res.json({ channelId, settings: settingsValue(saved), canEdit: true });
  }));

  router.get('/studio/posts', route(async (req, res) => {
    const { channel } = await member(req, 'content');
    const posts = await store.list('post', { parent: channel.id, limit: 1000 });
    const counts = new Map();
    if (posts.length) {
      const [rows] = await store.db.query("SELECT parent_id, COUNT(*) AS total FROM munetios_svp_records WHERE kind='post-comment' AND parent_id IN (?) GROUP BY parent_id", [posts.map(post => String(post.id))]);
      for (const row of rows || []) counts.set(String(row.parent_id), Number(row.total));
    }
    const now = Date.now();
    res.json({
      posts: posts.map(post => ({ ...post, ownerAccountId: undefined, state: postState(post, now), commentCount: counts.get(String(post.id)) || 0 }))
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))),
    });
  }));

  // Copyright claims and matches: not part of the public source (see supervidplayer-server/README.md)
}

module.exports = { installStudio, settingsPages, settingsValue, postState };
