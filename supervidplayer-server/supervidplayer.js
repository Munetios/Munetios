const draftReview = require('./svp-draft-review');
const { alwaysAvailable } = require('./svp-video-features');
const express = require('express');
const { randomUUID } = require('node:crypto');
const { SuperVidPlayerStore, key, failure } = require('./supervidplayer-store');
const { videoCaptionProfanity } = require('./supervidplayer-safety');
const settingsValues = require('../supervidplayer/svp-settings-values');
const webFilter = require('./svp-webfilter');
const { authorizeChannel, installChannelPermissions, rightsOf } = require('./channel-permissions');
const { notifySubscribers,schedulePublication,startPublisher,guestFollowDays } = require('./channel-notifications');
const { publicIdentity } = require('./channel-public');
const { allowedBySafeVideo, allowsAgeGatedPlayback, blockedByGuidelines } = require('./svp-safevideo');
const { matchTranscript, publicTranscriptVideo } = require('./svp-transcript-search');
const { terms: askTerms, askVideo } = require('./svp-ask');
const text = (value, maximum = 10000) => String(value ?? '').trim().slice(0, maximum);
const arrays = value => Array.isArray(value) ? value : [];
function channelHandle(input) {
  const handle = String(input ?? '').trim().replace(/^@/, '').toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(handle)) throw failure('invalid_username', 422);
  const compact = handle.replace(/[._-]/g, '');
  if (/^(?:munetios|supervidplayer)(?:official|admin|help|support|team|security)?$/.test(compact) ||
      ['admin','administrator','support','officialsupport','security'].includes(compact)) throw failure('reserved_username', 422);
  return handle;
}
function channelLinks(input) {
  if (!Array.isArray(input)) throw failure('invalid_links', 422);
  return input.map(item => {
    let url;
    try { url = new URL(typeof item === 'string' ? item : item.url); }
    catch { throw failure('invalid_link', 422); }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw failure('invalid_link', 422);
    return { title: text(item.title || item.label || url.hostname, 160), url: url.href };
  });
}
const safetyLevels = ['off', 'moderate', 'strict'];
const visibilityValues = new Set(['public', 'unlisted', 'private', 'followers_only', 'channels_i_followed', 'draft', 'scheduled']);
const image = value => !value ? null : /^data:image\/(png|jpeg|webp|gif);base64,[a-z\d+/=]+$/i.test(value) && value.length <= 11200000 ? value : (() => { throw failure('invalid_image', 422); })();
async function profileImage(value, banner = false, crop) {
  if (!value) return null;
  if (typeof value !== 'string' || value.length > 11200000) throw failure('invalid_image', 422);
  const source = image(value);
  const [header, encoded] = source.split(',');
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > 8 * 1024 * 1024) throw failure('invalid_image', 422);
  try {
    const normalized = await require('./svp-image').normalize(bytes, {
      declared: header.slice(11, -7).toLowerCase(), crop: crop ?? null, ratio: banner ? 5 : 1,
      width: banner ? 2560 : 640, height: banner ? 1440 : 640, output: 'webp', quality: 85, maxPixels: 32000000,
    });
    return 'data:image/webp;base64,' + normalized.toString('base64');
  } catch { throw failure('invalid_image', 422); }
}
const commonSuggestions = require('./data/search-suggestions.json');
const suggestionFeedbackReasons = new Set(['offensive', 'sexual', 'violent', 'dangerous', 'misleading', 'irrelevant', 'spam', 'other']);
const defaults = { ...settingsValues.fields, safeComments: false, alternativeReactions: false, autoplay: false, alwaysMiniplayer: true, customFeeds: [], customFeedsUnlimited: false, recommendations: { videos: [], channels: [], playlistVideos: [], shorts: 'all' }, saveHistory: true, paused: false };
const newestFirst = (a, b) => String(b.publishedAt || b.createdAt).localeCompare(String(a.publishedAt || a.createdAt)) || String(b.id).localeCompare(String(a.id));
function installSuperVidPlayer(app, db, { resolveAccount, expectedOrigin, hasTwoFactor, administrators, accounts, detectCountry = () => null, store = new SuperVidPlayerStore(db), startWorker: startWorkerOption = true } = {}) {
  const router = express.Router();
  router.use(async (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      webFilter.enforce(req);
      req.svpUser = await resolveAccount(req, res);
      res.set('X-Munetios-Auth-State', req.svpUser ? 'valid' : 'guest');
      req.svpAccount = req.svpUser?.id || '';
      const guest = req.get('x-svp-guest-id') || '';
      req.svpVoter = req.svpAccount ? 'account:' + req.svpAccount : /^guest:[a-z0-9-]{8,80}$/i.test(guest) ? guest : '';
      if (!['GET', 'HEAD'].includes(req.method)) {
        if (req.get('origin') !== expectedOrigin(req)) throw failure('invalid_origin', 403);
        if (req.get('sec-fetch-site') === 'cross-site') throw failure('invalid_origin', 403);
      }
      if (!req.svpAccount && !req.svpVoter.startsWith('guest:') && /^\/followers\/?$/i.test(req.path) && ['GET', 'HEAD'].includes(req.method)) {
        throw failure('unauthorized', 401);
      }
      await store.ready();
      next();
    } catch (error) { respondError(res, error); }
  });
  function respondError(res, error) {
    const tooLarge = ['ER_NET_PACKET_TOO_LARGE', 'ER_TOO_BIG_ROWSIZE'].includes(error.code);
    const status = error.status || (error.code === 'ER_DUP_ENTRY' ? 409 : tooLarge ? 413 : 503);
    if (!error.status && !['ER_DUP_ENTRY'].includes(error.code) && !tooLarge) console.error('SuperVidPlayer request failed:', error.code || error.message);
    res.status(status).json({ success: false, error: error.status ? error.code : error.code === 'ER_DUP_ENTRY' ? 'already_exists' : tooLarge ? 'payload_too_large' : 'service_unavailable', ...(error.current ? { current: error.current } : {}), ...(error.details ? { details: error.details } : {}) });
  }
  const route = work => async (req, res) => { try { await work(req, res); } catch (error) { respondError(res, error); } };
  router.get('/webfilter-policy', route(async (req, res) => res.json(req.svpWebFilter)));
  const requireAccount = req => { if (!req.svpAccount) throw failure('unauthorized', 401); return req.svpAccount; };
  const managedChannel = async (id, owner, permission, connection) => (await authorizeChannel(store, id, owner, permission, connection)).channel;
  installChannelPermissions(router, { store, route, requireAccount, db, accounts });
  require('./channel-layout').installChannelLayout(router, { store, route, requireAccount });
  require('./channel-analytics').installChannelAnalytics(router, { store, route, requireAccount, db, followerTotal });
  require('./svp-studio').installStudio(router, { store, route, requireAccount, text });
  require('./svp-content-checks').installContentChecks(router, { store, route, requireAccount });
  require('./svp-copyright-library').installCopyrightLibrary(router, { store, route, requireAccount });
  require('./channel-moderation').installChannelModeration(router, { store, route, requireAccount, administrators });
  const requireVoter = req => { if (!req.svpVoter) throw failure('guest_id_required', 400); return req.svpVoter; };
  async function settings(req, connection) {
    const owner = req.svpAccount;
    if (!owner) return settingsValues.merge(defaults);
    const saved = await store.get('settings', owner, connection) || {};
    let historyChoiceMade = saved.historyChoiceMade;
    if (typeof historyChoiceMade !== 'boolean') {
      historyChoiceMade = typeof saved.paused === 'boolean' || typeof saved.saveHistory === 'boolean';
      if (!historyChoiceMade) {
        for (const kind of ['history', 'progress', 'search-history']) {
          if (!(await store.list(kind, { owner, limit: 1 }, connection)).length) continue;
          historyChoiceMade = true;
          break;
        }
      }
    }
    const policy = settingsValues.merge(defaults, saved);
    return { ...policy, historyChoiceMade, paused: !historyChoiceMade || policy.paused };
  }
  async function updateSettings(req, update) {
    const owner = req.svpAccount;
    return store.transaction(async connection => {
      await connection.execute(
        "INSERT INTO munetios_svp_records (kind, id, owner_id, parent_id, document) VALUES ('settings', ?, ?, '', ?) ON DUPLICATE KEY UPDATE id = id",
        [owner, owner, JSON.stringify({ id: owner, ownerAccountId: owner })]
      );
      const value = await update(await settings(req, connection));
      return store.put('settings', { ...value, id: owner, ownerAccountId: owner }, {}, connection);
    });
  }
  async function visibleInTrending(items) {
    const owners = [...new Set(items.map(item => item.ownerAccountId).filter(Boolean))];
    const visible = new Set();
    for (const owner of owners) {
      if ((await store.get('settings', owner))?.privacy?.hideTrending !== true) visible.add(owner);
    }
    return items.filter(item => !item.ownerAccountId || visible.has(item.ownerAccountId));
  }
  function effectiveSafeVideo() {
    throw new Error('SafeVideo is not part of the public source (see supervidplayer-server/README.md)');
  }
  async function follows(account, channel) { return Boolean(account && await store.get('follow', key(account, channel))); }
  // A channel's block list names commenter channels; any channel this account owns being blocked counts
  async function blocked(account, channel) {
    if (!account || !channel) return false;
    for (const own of await store.list('channel', { owner: account, limit: 1000 })) {
      if (await store.get('block', key(channel.id, own.id)) || await store.get('block', key(channel.ownerAccountId, own.id))) return true;
    }
    return false;
  }
  async function canManageChannel(channelId, account) {
    if (!account || !channelId) return false;
    try { await authorizeChannel(store, channelId, account, 'content'); return true; }
    catch (error) { if ([401, 403, 404].includes(error.status)) return false; throw error; }
  }
  async function access(kind, id, req, { manage = false, nested = false } = {}) {
    const value = await store.get(kind, id);
    if (!value) throw failure('not_found', 404);
    if (kind === 'video' && req.query.embed === '1' && value.allowEmbedding === false) throw failure('embedding_disabled', 403);
    if (kind === 'video' && req.svpWebFilter?.blockedVideos.includes(String(id))) throw failure('webfilter_video_blocked', 403);
    const ageGated = kind === 'video' && (value.ageRestricted || value.rating === 'mature');
    const playback = /^\/(?:watch|media|captions|end-screens|related|video-comments|offline|downloads)(?:\/|$)/.test(req.path);
    const playingThisVideo = playback && (!/^\/(?:related|end-screens)(?:\/|$)/.test(req.path) ||
      String(req.query.video || req.query.videoId || '') === String(id));
    const channel = kind === 'channel' ? value : value.channelId ? await store.get('channel', value.channelId) : null;
    // Owners and channel members with content rights (collaborators) see drafts and unpublished videos
    const owner = Boolean(req.svpAccount && (req.svpAccount === value.ownerAccountId || kind === 'video' && await canManageChannel(value.channelId, req.svpAccount)));
    if (value.channelId && !channel) throw failure('channel_unavailable', 404);
    // Premieres: until premiereAt, viewers get a waiting room (the watch page with its countdown, live chat,
    // comments and related videos, and the Live page's list) but no media, captions or downloads. A scheduled premiere is reachable before publishAt this way,
    // when it will be public or unlisted.
    const premiereAt = kind === 'video' && value.premiere ? Date.parse(value.premiereAt) : NaN;
    const premiereWaiting = premiereAt > Date.now();
    const waitingRoom = premiereWaiting && !nested && /^\/(?:watch|live-chat|premieres|related|video-comments)(?:\/|$)/.test(req.path) &&
      (value.visibility !== 'scheduled' || ['public', 'unlisted'].includes(value.scheduledVisibility || 'public'));
    if (channel?.status === 'suspended' || channel?.deletedAt) throw failure('channel_unavailable', 404);
    if (channel?.visibility === 'hidden' && channel.ownerAccountId !== req.svpAccount) throw failure('channel_unavailable', 404);
    if (manage) { if (!owner) throw failure('forbidden', 403); return value; }
    const organizationBlock = webFilter.contentBlocked(req, kind, value, channel, owner);
    if (organizationBlock) throw failure(organizationBlock, 403);
    const preview = !owner && kind === 'video' && !nested && await draftReview.canPreview(store, req, value);
    if (!owner && !preview && (value.published === false || ['draft', 'hidden'].includes(value.visibility) || value.visibility === 'scheduled' && !(Date.parse(value.publishAt) <= Date.now()) && !waitingRoom)) throw failure('not_found', 404);
    if (!owner && value.expiresAt && new Date(value.expiresAt) <= new Date()) throw failure('not_found', 404);
    let policy, safe;
    if (kind === 'video') throw new Error('SafeVideo is not part of the public source (see supervidplayer-server/README.md)');
    if (!owner) {
      if (premiereWaiting && !waitingRoom && playback) throw failure('premiere_waiting', 425);
      if (value.familyOnly || value.visibility === 'family' || value.familyId) throw failure('family_only', 403);
      if (value.visibility === 'private') throw failure('private', 403);
      if (value.visibility === 'followers_only' && (!(await follows(req.svpAccount, value.channelId)) || await blocked(req.svpAccount, channel))) {
        // Only the channel's public identity, so the error screen can offer Follow
        throw Object.assign(failure('followers_only', 403), { details: { channel: publicIdentity(channel), signedIn: Boolean(req.svpAccount) } });
      }
      if (value.visibility === 'channels_i_followed' && !(await follows(value.ownerAccountId, (await store.list('channel', { owner: req.svpAccount, limit: 1 }))[0]?.id))) throw failure('forbidden', 403);
      // A video's publish time only counts while it's scheduled (older saves could leave one on a public video)
      if (value.publishAt && (kind !== 'video' || value.visibility === 'scheduled') && new Date(value.publishAt) > new Date() && !waitingRoom) throw failure('not_found', 404);
      if (value.status === 'failed' || value.status === 'removed') throw failure('unavailable', 410);
      if (value.status && !['ready', 'live'].includes(value.status) && !waitingRoom) throw failure('processing', 409);
      if (kind === 'video') {
        if (arrays(value.countries).length) {
          const selectedCountry = text(req.query.country || policy.country).toUpperCase();
          const country = /^[A-Z]{2}$/.test(selectedCountry) ? selectedCountry : (req.svpDetectedCountry ??= detectCountry(req) || '');
          if (!value.countries.includes(country)) throw failure('country_restricted', 403);
        }
      }
    }
    if (ageGated && playingThisVideo) {
      const birthday = req.svpUser?.birthday;
      if (!birthday) {
        throw Object.assign(failure('birthday_required', 403), { details: { signedIn: Boolean(req.svpAccount) } });
      }
      const cutoff = new Date();
      cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 18);
      const birthDate = new Date(birthday);
      if (!Number.isFinite(birthDate.getTime()) || birthDate > cutoff) throw failure('age_restricted', 403);
    }
    if (kind === 'post') {
      value.channel = publicIdentity(channel);
      const visibleVideos = [];
      for (const attachment of arrays(value.videos)) {
        try {
          const current = await access('video', attachment.id, req);
          visibleVideos.push({ id: current.id, title: current.title, thumbnail: current.thumbnail || null, durationSeconds: current.durationSeconds, kind: current.kind });
        } catch (error) { if (!error.status) throw error; }
      }
      value.videos = visibleVideos;
      if (['poll','quiz'].includes(value.type)) {
        const answer = req.svpVoter ? await store.get('answer', key(value.id,req.svpVoter)) : null;
        value.selectedOption = answer?.optionIndex;
        if (!owner && !answer) delete value.correctOption;
      }
      const reaction = req.svpVoter ? await store.get('reaction', key('post', value.id, req.svpVoter)) : null;
      value.selectedReaction = reaction?.reaction || null;
      value.likeCount = Number(value.likeCount) || 0;
      value.dislikeCount = Number(value.dislikeCount) || 0;
      if (value.type === 'repost' && value.repostOf && !nested) {
        try { value.repost = await access('post', value.repostOf, req, { nested: true }); }
        catch (error) { if (!error.status) throw error; value.repost = null; }
      }
      if (!owner) delete value.ownerAccountId;
    }
    return { ...value, isOwner: owner, canManage: owner };
  }
  // Guests follow from this browser: their follows are kept in the browser's storage, and the server keeps a copy only
  // for the follower count. A copy counts while the browser renews it (every visit); clearing site data loses the guest id,
  // so renewals stop and the follow stops counting after guestFollowDays.
  const guestOf = req => (!req.svpAccount && req.svpVoter.startsWith('guest:') ? req.svpVoter : '');
  async function followerTotal(channelId) {
    return await store.count('follow', { parent: channelId }) + await store.countRecent('guest-follow', channelId, guestFollowDays);
  }
  async function decorateChannel(channel, req) {
    const guest = guestOf(req);
    const follow = guest ? await store.get('guest-follow', key(guest, channel.id)) : await store.get('follow', key(req.svpAccount, channel.id));
    const isOwner = channel.ownerAccountId === req.svpAccount;
    const followerCount = await followerTotal(channel.id);
    const profile = isOwner ? channel : {
      ...publicIdentity(channel), description: channel.description, links: channel.links,
      banner: channel.banner, joinedAt: channel.joinedAt, language: channel.language, country: channel.country,
      role: channel.role, featuredVideo: channel.featuredVideo, trailerVideo: channel.trailerVideo,
      enabledTabs: channel.enabledTabs, homeSections: channel.homeSections, watermark: channel.watermark,
      contactEmail: channel.contactVisible ? channel.contactEmail : undefined
    };
    return { ...profile, isOwner, canManage: isOwner, followerCount, following: Boolean(follow), followed: Boolean(follow), notificationLevel: follow?.level || 'few', guest: Boolean(guest), avatar: channel.profilePictureUrl || '' };
  }
  async function channelFor(keyValue, req) {
    let channel = await store.get('channel', keyValue);
    if (!channel) {
      const handle = await store.get('handle', text(keyValue).replace(/^@/, '').toLowerCase());
      channel = handle ? await store.get('channel', handle.channelId) : null;
    }
    if (!channel) throw failure('channel_not_found', 404);
    return decorateChannel(await access('channel', channel.id, req), req);
  }
  async function video(id, req) {
    const value = await access('video', id, req);
    const channel = await store.get('channel', value.channelId);
    const reaction = await store.get('reaction', key('video', id, req.svpVoter));
    const policy = await settings(req);
    const following = Boolean(req.svpAccount && await store.get('follow', key(req.svpAccount, value.channelId)));
    const channelFollowerCount = channel ? await followerTotal(channel.id) : null;
    const safety = value.safety ? { state: value.safety.state, standard: value.safety.standard, strict: value.safety.strict } : null;
    const premiere = value.premiere && Number.isFinite(Date.parse(value.premiereAt)) ? { premiereStartsInMs: Date.parse(value.premiereAt) - Date.now() } : {};
    return { ...value, ...alwaysAvailable, ...premiere, game: (() => { const games = require('./svp-games'), game = games.forVideo(value); return game && games.allowed(game, effectiveSafeVideo(req, policy)) ? game : null; })(), safety, ownerAccountId: value.isOwner ? value.ownerAccountId : undefined, channel: publicIdentity(channel), following, channelFollowerCount, likeCount: !value.isOwner && value.showCounts === false ? null : Number(value.likeCount) || 0, dislikeCount: !value.isOwner && value.showCounts === false ? null : Number(value.dislikeCount) || 0, upload: value.isOwner ? value.upload : undefined, processing: value.isOwner ? value.processing : undefined, captionJob: value.isOwner ? value.captionJob : undefined, metadata: value.isOwner ? value.metadata : undefined, collaborators: Array.isArray(value.collaborators) ? value.collaborators : [], chapters: Array.isArray(value.chapters) && value.chapters.length ? value.chapters : value.autoChapters !== false && Array.isArray(value.autoChapterList) ? value.autoChapterList : [], channelOwn: Boolean(req.svpAccount && channel?.ownerAccountId === req.svpAccount), channelName: channel?.name || value.channelName, channelHandle: channel?.username || value.channelHandle, channelAvatar: channel?.profilePictureUrl || '', channelVerified: Boolean(channel?.verified), channelWatermark: channel?.watermark || null, thumbnail: value.thumbnail || value.thumbnailUrl || null, selectedReaction: reaction?.reaction || null, playbackOwner: req.svpAccount || 'guest', playbackProgress: req.svpAccount ? await store.get('progress', key(req.svpAccount, id)) : null, playbackProgressEnabled: policy.saveHistory && !policy.paused, effectiveSafeVideo: effectiveSafeVideo(req, policy), description: value.description || '', qualities: arrays(value.qualities), captions: arrays(value.captions).filter(track => value.isOwner || track.status !== 'draft').map(({ src, ...track }) => ({ ...track, src })) };
  }
  async function postVideos(ids, req) {
    const result = [];
    for (const id of [...new Set(arrays(ids).map(value => text(value, 200)).filter(Boolean))]) {
      try { const value = await video(id, req); result.push({ id: value.id, title: text(value.title, 300), thumbnail: value.thumbnail || null, durationSeconds: Number(value.durationSeconds) || null, kind: value.kind || 'video', channelName: text(value.channelName, 200), channelHandle: text(value.channelHandle, 200) }); }
      catch (error) { if (!error.status) throw error; throw failure('invalid_post_video', 422); }
    }
    return result;
  }
  async function accessible(kind, values, req) {
    const result = [];
    for (const item of values) { try { result.push(kind === 'video' ? await video(item.id, req) : await access(kind, item.id, req)); } catch (error) { if (!error.status) throw error; } }
    return result;
  }
  async function feed(req, options = {}) {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const inside = options.search && req.query.inside === '1';
    const scope = options.channel ? { parent: options.channel } : {};
    let values = await store.list('video', { query: inside ? '' : query, captioned: inside, limit: 1000, ...scope });
    if (options.game) {
      for (let batch = values; batch.length === 1000;) { batch = await store.list('video', { cursor: batch.at(-1).id, limit: 1000 }); values.push(...batch); }
      values = values.filter(item => require('./svp-games').forVideo(item)?.id === options.game);
    }
    if (inside) {
      for (let batch = values; batch.length === 1000;) {
        batch = await store.list('video', { captioned: true, cursor: batch.at(-1).id, limit: 1000 });
        values.push(...batch);
      }
      values = values.filter(publicTranscriptVideo);
    }
    const tab = options.tab || req.query.tab || 'all';
    // Shorts feed: under 300 seconds and 9:16 (portrait within 3%); older uploads without dimensions fall back to kind
    const isShort = item => {
      const seconds = Number(item.durationSeconds), width = Number(item.width), height = Number(item.height);
      if (!(seconds > 0 && seconds < 300)) return false;
      return width > 0 && height > 0 ? Math.abs(width / height - 9 / 16) <= 9 / 16 * 0.03 : item.kind === 'short';
    };
    if (options.shorts || tab === 'shorts') values = values.filter(isShort);
    else if (options.excludeShorts || tab === 'videos') values = values.filter(item => item.kind !== 'short');
    if (tab === 'live') values = values.filter(item => item.kind === 'live' || item.premiere === true);
    if (tab === 'podcasts') values = values.filter(item => item.kind === 'podcast' || item.category === 'podcasts');
    if (tab === 'mixes') values = values.filter(item => item.kind === 'mix');
    if (tab.startsWith('topic:')) values = values.filter(item => arrays(item.topics).includes(tab.slice(6)));
    if (req.query.category) values = values.filter(item => item.category === req.query.category);
    if (options.channel) values = values.filter(item => item.channelId === options.channel);
    if (options.search) {
      const { type, uploaded, duration, captions } = req.query;
      if (type === 'videos') values = values.filter(item => !['short', 'live'].includes(item.kind));
      if (type === 'shorts') values = values.filter(item => item.kind === 'short');
      if (type === 'live') values = values.filter(item => item.kind === 'live');

      const days = uploaded === 'week' ? 7 : uploaded === 'month' ? 30 : 0;
      if (days) {
        const since = Date.now() - days * 86400000;
        values = values.filter(item => Date.parse(item.publishedAt || item.createdAt) >= since);
      }
      if (['short', 'medium', 'long'].includes(duration)) {
        values = values.filter(item => {
          const seconds = Number(item.durationSeconds);
          if (!Number.isFinite(seconds) || seconds <= 0) return false;
          if (duration === 'short') return seconds < 240;
          if (duration === 'medium') return seconds >= 240 && seconds <= 1200;
          return seconds > 1200;
        });
      }
      if (captions === '1') values = values.filter(item => arrays(item.captions).length > 0);
    }
    if (tab === 'custom') {
      const split = value => [...new Set(text(value).toLowerCase().split(/[\s,]+/).filter(Boolean))];
      const words = split(req.query.keywords);
      const excluded = split(req.query.excludedKeywords);
      const handles = new Set(split(req.query.channels).map(handle => handle.replace(/^@/, '')).filter(Boolean));
      if (handles.size) {
        const channels = await Promise.all([...handles].map(handle => channelFor(handle, req).catch(error => {
          if (!error.status) throw error;
          return null;
        })));
        const ids = new Set(channels.filter(Boolean).map(channel => channel.id));
        values = values.filter(item => ids.has(item.channelId));
      }
      values = values.filter(item => {
        const searchable = [item.title, item.description, ...arrays(item.topics), ...arrays(item.tags)].join(' ').toLowerCase();
        return (!words.length || words.some(word => searchable.includes(word))) &&
          !excluded.some(word => searchable.includes(word));
      });
    }
    // Followers only videos are discoverable, but access() keeps them for eligible followers
    values = values.filter(item => item.visibility === 'public' || item.visibility === 'followers_only' || item.visibility === 'scheduled' && Date.parse(item.publishAt) <= Date.now() ||
      (options.channel && item.visibility === 'channels_i_followed'));
    if (options.hidePrivateTrending) values = await visibleInTrending(values);
    const policy = await settings(req);
    // Recommendation feedback shapes recommendations only: search and channel pages stay intentional
    if (!options.search && !options.channel) {
      const hiddenVideos = new Set([...arrays(policy.recommendations?.videos), ...String(req.query.excludeVideos || '').split(',').filter(Boolean)]);
      const hiddenChannels = new Set([...arrays(policy.recommendations?.channels), ...String(req.query.excludeChannels || '').split(',').filter(Boolean)]);
      values = values.filter(item => !hiddenVideos.has(String(item.id)) && !hiddenChannels.has(item.channelId));
    }
    if (tab === 'watched' || tab === 'new') {
      const history = req.svpAccount ? await store.list('history', { owner: req.svpAccount, limit: 1000 }) : [];
      const watched = new Set(history.map(item => item.videoId));
      values = values.filter(item => tab === 'watched' ? watched.has(item.id) : !watched.has(item.id));
    }
    if (tab === 'custom' && req.query.hideWatched === '1' && req.svpAccount) {
      const watched = await store.watchedVideoIds(req.svpAccount);
      values = values.filter(item => !watched.has(String(item.id)));
    }
    if (!inside) values = await accessible('video', values, req);
    if ((options.search || tab === 'custom') && req.query.sort === 'views') {
      values.sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0) || newestFirst(a, b));
    } else if (options.search && !inside && req.query.sort === 'relevance' && query) {
      const needle = query.toLowerCase();
      const rank = item => {
        const title = String(item.title || '').toLowerCase();
        if (title === needle) return 3;
        if (title.startsWith(needle)) return 2;
        return Number(title.includes(needle));
      };
      values.sort((a, b) => rank(b) - rank(a) || newestFirst(a, b));
    } else {
      values.sort(options.trending ? (a, b) => (b.viewCount || 0) - (a.viewCount || 0) : newestFirst);
    }
    let offset = 0;
    if (req.query.cursor) { const index = values.findIndex(item => item.id === req.query.cursor); if (index >= 0) offset = index + 1; }
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
    if (inside) {
      const videos = [];
      if (query) {
        const safety = effectiveSafeVideo(req, policy);
        for (const item of values.slice(offset)) {
          if (req.res?.destroyed) break;
          if (!allowedBySafeVideo(item, safety) || safety === 'strict' && (item.ageRestricted || item.rating && item.rating !== 'general')) continue;
          const [allowed] = await accessible('video', [item], req);
          if (!allowed || !publicTranscriptVideo(allowed) || safety === 'strict' && allowed.captionProfanity) continue;
          const moment = await matchTranscript(store, allowed, query);
          if (!moment) continue;
          const { id, title, thumbnail, durationSeconds, channelId, channelName, channelHandle,
            channelAvatar, channelVerified, publishedAt, createdAt, viewCount } = allowed;
          videos.push({ id, title, thumbnail, durationSeconds, channelId, channelName, channelHandle,
            channelAvatar, channelVerified, publishedAt, createdAt, viewCount, transcriptMatch: moment });
          if (videos.length > limit) break;
        }
      }
      const more = videos.length > limit;
      if (more) videos.pop();
      return { videos, nextCursor: more ? videos.at(-1).id : null };
    }
    const videos = values.slice(offset, offset + limit);
    return { videos, nextCursor: offset + limit < values.length ? videos.at(-1)?.id : null, tab, tabs: [{ id: 'all', type: 'all' }, { id: 'topic:gaming', type: 'topic', topic: 'gaming' }, { id: 'topic:music', type: 'topic', topic: 'music' }, ...['live', 'mixes', 'watched', 'new'].map(id => ({ id, type: id }))] };
  }
  // exact: set the reaction to exactly this value (null clears it) instead of toggling, so a retried request can't undo itself
  async function react(kind, id, req, reaction, exact = false) {
    requireVoter(req); if (![null, 'like', 'dislike'].includes(reaction)) throw failure('invalid_reaction');
    await access(kind, id, req);
    return store.change(kind, id, async (document, connection) => {
      const reactionId = key(kind, id, req.svpVoter), prior = await store.get('reaction', reactionId, connection);
      if (prior?.reaction) document[prior.reaction + 'Count'] = Math.max(0, Number(document[prior.reaction + 'Count'] || 0) - 1);
      const selected = exact ? reaction : prior?.reaction === reaction ? null : reaction;
      if (selected) { document[selected + 'Count'] = Number(document[selected + 'Count'] || 0) + 1; await store.put('reaction', { id: reactionId, reaction: selected, targetId: id, targetKind: kind }, { owner: req.svpVoter, parent: id }, connection); }
      else await store.remove('reaction', reactionId, connection);
    });
  }
  async function report(kind, id, req, body) {
    const account = requireAccount(req); await access(kind, id, req);
    const reason = text(body.reason, 100); if (!reason) throw failure('reason_required');
    return store.put('report', { id: randomUUID(), ownerAccountId: account, targetKind: kind, targetId: id, reason, explanation: text(body.explanation), status: 'submitted' });
  }
  router.get('/status', route(async (_req, res) => res.json({ success: true, database: 'mysql', framework: 'express' })));
  router.post('/impressions',route(async(req,res)=>{
    const { videoId,id,source,action } = req.body || {};
    if (!['impression','click'].includes(action) || !['home','search','channel','followers','watch'].includes(source) ||
        typeof id!=='string' || !/^[0-9a-f-]{36}$/i.test(id) || typeof videoId!=='string' || videoId.length>160) throw failure('invalid_event');
    const recordId=key(id,videoId);
    if (action==='click') {
      await store.change('impression',recordId,item=>{item.clicked=true;});
    } else {
      const resource=await access('video',videoId,req);
      if (resource.visibility!=='public' || resource.isOwner) return res.sendStatus(204);
      const bucket=key('impression-limit',req.svpAccount || req.ip,new Date().toISOString().slice(0,10));
      await store.limitAction(bucket,'impression',180,60);
      try {
        await store.put('impression',{id:recordId,videoId,channelId:resource.channelId,source,clicked:false},{parent:resource.channelId},undefined,true);
      } catch(error) { if(error.code!=='ER_DUP_ENTRY')throw error; }
    }
    res.sendStatus(204);
  }));
  router.get('/home', route(async (req, res) => {
    const videos = await feed(req, {excludeShorts:true});
    // Music and Gaming open with a carousel of the category's trending videos
    const featured = ['music', 'gaming'].includes(req.query.category) ? (await feed({...req,query:{...req.query,tab:'all',cursor:null,limit:5}}, {excludeShorts:true,trending:true})).videos : undefined;
    const featuredMusic = req.query.category === 'music' ? featured : undefined;
    const preference = (await settings(req)).recommendations?.shorts || 'all';
    const shorts = preference === 'none' || (req.query.tab && req.query.tab !== 'all') ? [] : (await feed({...req,query:{...req.query,tab:'shorts',cursor:null,limit:preference==='few'?3:12}}, {shorts:true})).videos;
    res.json({...videos,shorts,...(featured ? {featured} : {}),...(featuredMusic ? {featuredMusic} : {})});
  }));
  // Premieres that are coming up (scheduled or in their 1-minute countdown) or started in the last 3 hours, soonest first
  router.get('/premieres', route(async (req, res) => {
    const now = Date.now();
    const records = (await store.list('video', { limit: 1000 })).filter(item => item.premiere === true && Date.parse(item.premiereAt) > now - 3 * 3600000 &&
      (item.visibility === 'public' || item.visibility === 'scheduled' && (item.scheduledVisibility || 'public') === 'public'));
    const videos = await accessible('video', records, req);
    videos.sort((a, b) => Math.abs(a.premiereStartsInMs) - Math.abs(b.premiereStartsInMs));
    res.json({ videos });
  }));
  router.get('/recommendations', route(async (req, res) => res.json(await feed(req))));
  router.get('/shorts', route(async (req, res) => res.json(await feed(req, { shorts: true }))));
  router.get('/search', route(async (req, res) => {
    if (String(req.query.q).trim().toLowerCase() === 'is:ready-draft') {
      res.set('Cache-Control', 'private, no-store');
      const videos = [];
      if (await draftReview.reviewer(store, req)) {
        let cursor = '';
        for (;;) {
          const page = await store.list('video', { cursor, limit: 100 });
          for (const candidate of page.filter(draftReview.readyDraft)) {
            try {
              const item = await access('video', candidate.id, req);
              if (!draftReview.readyDraft(item)) continue;
              const { id, title, channelId, channelName, channelHandle, durationSeconds, createdAt, visibility, status, kind } = item;
              videos.push({ id, title, channelId, channelName, channelHandle, durationSeconds, createdAt, visibility, status, kind, thumbnail: item.thumbnail || item.thumbnailUrl || null });
            } catch (err) {
              if (![403, 404, 409, 410, 425].includes(err.status)) throw err;
            }
          }
          if (page.length < 100) break;
          cursor = page.at(-1).id;
        }
      }
      return res.json({ signedIn: Boolean(req.svpAccount), videos, results: videos, channels: [], nextCursor: null });
    }
    const inside = req.query.inside === '1';
    const results = !inside && req.query.type === 'channels' ? {videos:[],nextCursor:null} : await feed(req, { search: true });
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const channels = inside || req.query.cursor ? [] : await accessible('channel', await store.list('channel', { query: query.replace(/^@/, ''), limit: 100 }), req);
    res.json({ signedIn: Boolean(req.svpAccount), ...results, channels: await Promise.all(channels.map(channel => decorateChannel(channel, req))), results: results.videos });
  }));
  // Ask (signed in): the moments in public, captioned videos that speak about the question, best first. Same
  // visibility and Safe Video rules as "Search inside videos"; no AI model and nothing leaves SuperVidPlayer.
  router.get('/ask', route(async (req, res) => {
    requireAccount(req);
    const question = text(req.query.q, 300);
    const list = askTerms(question);
    if (!list.length) return res.json({ question, terms: list, moments: [] });
    let values = await store.list('video', { captioned: true, limit: 1000 });
    for (let batch = values; batch.length === 1000;) {
      batch = await store.list('video', { captioned: true, cursor: batch.at(-1).id, limit: 1000 });
      values.push(...batch);
    }
    const policy = await settings(req);
    const safety = effectiveSafeVideo(req, policy);
    const moments = [];
    // Studio asks within one channel (channel=id); the main search asks across SuperVidPlayer
    const onlyChannel = text(req.query.channel, 160);
    for (const item of values.filter(publicTranscriptVideo)) {
      if (req.res?.destroyed || res.destroyed) return;
      if (onlyChannel && String(item.channelId) !== onlyChannel) continue;
      if (!allowedBySafeVideo(item, safety) || safety === 'strict' && (item.ageRestricted || item.rating && item.rating !== 'general')) continue;
      const [allowed] = await accessible('video', [item], req);
      if (!allowed || !publicTranscriptVideo(allowed) || safety === 'strict' && allowed.captionProfanity) continue;
      const moment = await askVideo(store, allowed, list);
      if (!moment) continue;
      const { id, title, thumbnail, durationSeconds, channelId, channelName, channelHandle, channelAvatar, channelVerified, publishedAt, createdAt, viewCount } = allowed;
      moments.push({ id, title, thumbnail, durationSeconds, channelId, channelName, channelHandle, channelAvatar, channelVerified, publishedAt, createdAt, viewCount,
        start: moment.start, quote: moment.quote, language: moment.language, matched: moment.matched, score: moment.score });
    }
    moments.sort((a, b) => b.score - a.score || (Number(b.viewCount) || 0) - (Number(a.viewCount) || 0));
    res.json({ question, terms: list, moments });
  }));
  // Suggestions: titles of uploaded public videos, channel handles, and 1,000 common searches
  router.get('/search/suggest', route(async (req, res) => {
    const q = text(req.query.q, 100);
    const needle = q.toLocaleLowerCase();
    if (!needle) return res.json({ suggestions: [], items: [], channels: [] });
    const words = needle.split(/\s+/).filter(Boolean);
    const tier = value => {
      const hay = value.toLocaleLowerCase();
      if (hay === needle) return 0;
      if (hay.startsWith(needle)) return 1;
      if (hay.split(/[\s@._-]+/).some(word => word.startsWith(needle))) return 2;
      if (hay.includes(needle)) return 3;
      return words.length > 1 && words.every(word => hay.includes(word)) ? 4 : -1;
    };
    const records = await store.list('video', { query: q, limit: 1000 });
    const videos = await accessible('video', records.filter(item => item.visibility === 'public'), req);
    const matches = await accessible('channel', await store.list('channel', { query: q.replace(/^@/, ''), limit: 1000 }), req);
    const channels = matches.map(({ id, username, name, verified }) => ({ id, username, name, verified: Boolean(verified) }));
    // Suggestions moderators hid (from search suggestion feedback) never appear
    const hidden = await store.hiddenSuggestions().catch(() => new Set());
    const seen = new Set(), items = [];
    const offer = (value, type, order) => {
      const clean = text(value, 200), id = clean.toLocaleLowerCase();
      if (!clean || seen.has(id) || hidden.has(id)) return;
      const rank = tier(clean);
      if (rank < 0) return;
      seen.add(id); items.push({ text: clean, type, rank, order });
    };
    videos.forEach(video => offer(video.title, 'video', 0));
    channels.forEach(channel => offer('@' + channel.username, 'channel', 1));
    commonSuggestions.forEach(value => offer(value, 'common', 2));
    items.sort((a, b) => a.rank - b.rank || a.order - b.order || a.text.length - b.text.length || a.text.localeCompare(b.text));
    res.json({ suggestions: items.map(item => item.text), items: items.map(({ text, type }) => ({ text, type })), channels: channels.filter(channel => !hidden.has(('@' + channel.username).toLocaleLowerCase())) });
  }));
  router.post('/search/suggest/feedback', route(async (req, res) => {
    const reason = String(req.body?.reason || '');
    if (!suggestionFeedbackReasons.has(reason)) throw failure('invalid_reason', 422);
    const suggestions = [...new Set(arrays(req.body?.suggestions).filter(value => typeof value === 'string').map(value => text(value, 200)).filter(Boolean))];
    if (!suggestions.length) throw failure('suggestions_required', 422);
    await store.limitAction(key('search-feedback', req.svpAccount || req.ip), 'search-feedback', 30, 3600);
    await store.saveSearchFeedback({
      query: text(req.body?.query, 200), suggestions, reason, details: text(req.body?.details, 2000),
      locale: text(req.body?.locale, 20).replace(/[^A-Za-z-]/g, ''), signedIn: Boolean(req.svpAccount),
    });
    res.status(201).json({ success: true });
  }));
  router.get('/trending', route(async (req, res) => {
    const tab = req.query.tab || 'top-100'; let items;
    if (tab === 'top-channels') {
      const channels = await accessible('channel', await store.list('channel', { limit: 100 }), req);
      items = await Promise.all((await visibleInTrending(channels)).map(channel => decorateChannel(channel, req)));
      items.sort((a,b) => b.followerCount - a.followerCount);
    }
    else items = (await feed(req, { trending: true, hidePrivateTrending: true, shorts: tab === 'top-shorts' })).videos;
    res.json({ tab, sort: req.query.sort || 'followers', items: items.map((item, index) => ({ ...item, rank: index + 1, subtitle: item.channelName })) });
  }));
  router.get('/channels', route(async (req, res) => {
    const accountId = requireAccount(req);
    const channels = await store.list('channel', { owner: accountId, limit: 1000 });
    const roles = await store.list('channel-role', { owner: accountId, limit: 1000 });
    for (const member of roles) {
      const channel = await store.get('channel', member.channelId);
      if (channel && !channel.deletedAt && channel.ownerAccountId !== accountId) channels.push({ ...channel, role: member.role });
    }
    res.json({ accountId, channels: await Promise.all(channels.map(channel => decorateChannel(channel, req))) });
  }));
  router.get('/channel/handle', route(async (req, res) => {
    requireAccount(req);
    const handle = channelHandle(req.query.handle);
    const record = await store.get('handle', handle);
    const retained = record && record.channelId === req.query.channelId &&
      (await store.get('channel', record.channelId))?.ownerAccountId === req.svpAccount;
    res.json({ available: !record || Boolean(retained) });
  }));
  router.post('/channels', route(async (req, res) => {
    const owner = requireAccount(req), input = req.body || {}, username = channelHandle(input.username || input.handle);
    if (!text(input.name, 80)) throw failure('invalid_channel', 422);
    const country = text(input.country, 2).toUpperCase();
    if (country && !/^[A-Z]{2}$/.test(country)) throw failure('invalid_country', 422);
    await store.limitAction(owner, 'create-channel', 10, 3600);
    const channel = { id: randomUUID(), ownerAccountId: owner, name: text(input.name, 80), username, handle: username, description: text(input.description), profilePictureUrl: await profileImage(input.profilePicture || input.image || input.avatar), banner: await profileImage(input.banner, true), links: channelLinks(input.links || []), country, contactEmail: text(input.contactEmail, 254), joinedAt: new Date().toISOString(), followerCount: 0, viewCount: 0, verified: false, visibility: 'public' };
    await store.transaction(async connection => {
      await store.put('handle', { id: username, channelId: channel.id }, { owner }, connection, true);
      await store.put('channel', channel, {}, connection, true);
    });
    res.status(201).json({ channel: await decorateChannel(channel, req) });
  }));
  router.get('/channel', route(async (req, res) => {
    let selected = req.query.key;
    if (req.query.mine === '1') {
      const owner = requireAccount(req);
      const preferred = (await settings(req)).activeChannelId;
      const active = preferred && await store.get('channel', preferred);
      const member = active && await store.get('channel-role', key(active.id, owner));
      selected = active && (active.ownerAccountId === owner || member) ? active.id : (await store.list('channel', { owner, limit: 1 }))[0]?.id;
    }
    const channel = await channelFor(selected, req), videos = await feed(req, { channel: channel.id, excludeShorts:req.query.tab==='videos' });
    // Members the channel granted a role see Studio and Customize channel (and can still follow)
    if (req.svpAccount && !channel.isOwner) {
      const member = await store.get('channel-role', key(channel.id, req.svpAccount));
      if (member && rightsOf(member.role).length) { channel.studioRole = member.role; channel.canCustomize = rightsOf(member.role).includes('profile'); }
    }
    const all = await feed({...req,query:{...req.query,tab:'all',limit:100,cursor:null}}, {channel:channel.id});
    const playlists = await accessible('playlist', await store.list('playlist', { parent: channel.id, limit: 100 }), req);
    channel.publicVideoCount = await store.publicVideoCount(channel.id);
    if (!channel.isOwner) delete channel.ownerAccountId;
    const publicPlaylists = playlists.filter(item => item.visibility === 'public').map(({ id, name, title, description, thumbnail }) => ({ id, name, title, description, thumbnail }));
    const posts = (await accessible('post', (await store.list('post', { parent: channel.id, limit: 100 })).filter(item => item.visibility === 'public'), req))
      .map(item => ({ ...item, ownerAccountId: undefined, channel: publicIdentity(channel) }));
    const availableTabs = new Set(['home', 'about', ...arrays(channel.enabledTabs)]);
    for (const item of all.videos) {
      availableTabs.add(({ short: 'shorts', live: 'live', podcast: 'podcasts' })[item.kind] || 'videos');
      if (item.category === 'podcasts') availableTabs.add('podcasts');
    }
    if (publicPlaylists.length) availableTabs.add('playlists');
    if (posts.length) availableTabs.add('posts');
    let layout = channel.homeSections;
    if (req.query.preview === '1') {
      await managedChannel(channel.id, requireAccount(req), 'profile');
      layout = (await store.get('channel-layout', channel.id))?.layout.sections ?? layout;
    }
    if ((!req.query.tab || req.query.tab === 'home') && Array.isArray(layout)) {
      channel.renderedSections = await require('./channel-layout').renderSections({
        layout, channel, uploads: all.videos, playlists: publicPlaylists, posts,
        resolveChannel: async id => (await accessible('channel', [{id}], req))[0],
        resolveVideo: async id => (await accessible('video', [{id}], req))[0],
        recommendations: async () => (await feed(req)).videos
      });
    }
    res.json({ signedIn: Boolean(req.svpAccount), channel, ...videos, availableTabs: [...availableTabs], posts, playlists: publicPlaylists, home: { sections: arrays(channel.homeSections), featuredVideo: channel.featuredVideo || null, videos: all.videos.filter(video=>video.kind!=='short').slice(0,6), shorts:all.videos.filter(video=>video.kind==='short').slice(0,12), forYou:all.videos.filter(video=>video.kind!=='short').slice(0,6) } });
  }));
  router.patch('/channel', route(async (req, res) => {
    const input = req.body || {}, id = input.channelId || input.id; await managedChannel(id, requireAccount(req), 'profile');
    const avatar = input.profilePicture === undefined ? undefined : await profileImage(input.profilePicture, false, input.crops?.profilePicture);
    const banner = input.banner === undefined ? undefined : await profileImage(input.banner, true, input.crops?.banner);
    const watermark = input.watermark === undefined ? undefined : await profileImage(input.watermark, false, input.crops?.watermark);
    const channel = await store.change('channel', id, async (value, connection) => {
      await authorizeChannel(store, id, req.svpAccount, 'profile', connection);
      if (input.username !== undefined) {
        const username = channelHandle(input.username);
        if (username !== value.username) { await store.put('handle', { id: username, channelId: id }, { owner: req.svpAccount }, connection, true); await store.remove('handle', value.username, connection); value.username = value.handle = username; }
      }
      for (const field of ['name', 'description', 'contactEmail', 'country']) if (input[field] !== undefined) value[field] = text(input[field], field === 'name' ? 80 : 10000);
      if (!value.name || input.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.contactEmail)) throw failure('invalid_channel', 422);
      if (input.country !== undefined && value.country && !/^[A-Z]{2}$/.test(value.country)) throw failure('invalid_country', 422);
      if (input.language !== undefined) {
        try { value.language = input.language ? Intl.getCanonicalLocales(input.language)[0] : ''; }
        catch { throw failure('invalid_language', 422); }
      }
      if (input.contactVisible !== undefined) {
        if (typeof input.contactVisible !== 'boolean') throw failure('invalid_visibility');
        value.contactVisible = input.contactVisible;
      }
      if (input.visibility !== undefined) {
        if (value.ownerAccountId !== req.svpAccount) throw failure('forbidden', 403);
        if (!['public','hidden'].includes(input.visibility)) throw failure('invalid_visibility');
        value.visibility = input.visibility;
      }
      if (avatar !== undefined) value.profilePictureUrl = avatar;
      if (banner !== undefined) value.banner = banner;
      if (watermark !== undefined) value.watermark = watermark;
      if (input.links !== undefined) value.links = channelLinks(input.links);
      if (input.homeSections !== undefined) { value.homeSections = arrays(input.homeSections); value.layoutRevision = (value.layoutRevision || 0) + 1; }
      if (input.featuredVideo !== undefined) value.featuredVideo = text(input.featuredVideo, 160);
    }); res.json({ channel: await decorateChannel(channel, req) });
  }));
  require('./svp-account-safety').installAccountSafety(router, { store, route, requireAccount, failure, key });
  router.delete('/channel', route(async (req, res) => {
    const owner = requireAccount(req);
    if (String(req.session?.account?.id) !== String(owner)) throw failure('reauthentication_required', 403);
    const videos = await store.transaction(async connection => {
      const channel = await store.get('channel', req.query.id || req.query.channelId, connection, true);
      if (!channel) throw failure('not_found',404);
      if (channel.ownerAccountId !== owner) throw failure('forbidden',403);
      if (req.body?.confirmation !== channel.name) throw failure('invalid_confirmation',422);
      const [rows] = await connection.execute("SELECT id FROM munetios_svp_records WHERE kind='video' AND parent_id=?", [channel.id]);
      await connection.execute("DELETE FROM munetios_svp_records WHERE parent_id=? AND kind NOT IN ('channel-audit','moderation-audit','report')", [channel.id]);
      await store.put('channel-audit', { actor: owner, channelId: channel.id, action: 'delete' }, { parent: channel.id }, connection, true);
      await store.remove('handle', channel.username, connection);
      await store.remove('channel', channel.id, connection);
      const preferences = await store.get('settings', owner, connection, true);
      if (preferences?.activeChannelId === channel.id) {
        await store.put('settings', { ...preferences, activeChannelId: null }, {}, connection);
      }
      return rows;
    });
    const { removeVideoMedia } = require('./supervidplayer-uploads');
    void (async () => {
      for (const { id } of videos) {
        try { await removeVideoMedia(id); }
        catch (error) { console.error('SuperVidPlayer media cleanup failed:', error.code || error.name); }
      }
    })();
    res.json({ deleted: true });
  }));
  async function guestFollow(req, res, guest) {
    const body = req.body || {}, channel = await channelFor(body.channelId, req);
    if (!['follow', 'unfollow', 'level'].includes(body.action)) throw failure('invalid_action');
    if (body.action === 'level' && !['all', 'few', 'none'].includes(body.level)) throw failure('invalid_notification_level');
    await store.limitAction(guest, 'subscription', 60, 60);
    const id = key(guest, channel.id);
    await store.transaction(async connection => {
      const target = await store.get('channel', channel.id, connection, true);
      if (!target || target.status === 'suspended' || target.deletedAt || target.visibility === 'hidden') throw failure('channel_unavailable', 404);
      const existing = await store.get('guest-follow', id, connection, true);
      if (body.action === 'unfollow') {
        await store.remove('guest-follow', id, connection);
        await store.remove('guest-notification-mute', id, connection);
      } else {
        if (!existing && body.action === 'level') throw failure('not_found', 404);
        const level = body.action === 'level' ? body.level : existing?.level || 'few';
        await store.put('guest-follow', { ...existing, id, guestId: guest, channelId: target.id, level }, { owner: guest, parent: target.id }, connection);
        if (body.action === 'level' && level !== 'none') await store.remove('guest-notification-mute', id, connection);
      }
    });
    res.json({ channel: await channelFor(channel.id, req) });
  }
  // A guest's browser sends the channels it follows: their copies are renewed (or brought back) and any others removed
  router.post('/guest/follows', route(async (req, res) => {
    const guest = guestOf(req);
    if (!guest) return res.json({ signedIn: Boolean(req.svpAccount), following: [] });
    const wanted = [...new Set(arrays(req.body?.channelIds).map(value => text(value, 160)).filter(Boolean))];
    await store.limitAction(guest, 'guest-follow-sync', 30, 60);
    const following = [];
    for (const channelId of wanted) {
      try {
        const channel = await access('channel', channelId, req);
        await store.transaction(async connection => {
          const id = key(guest, channel.id);
          const existing = await store.get('guest-follow', id, connection, true);
          await store.put('guest-follow', { ...existing, id, guestId: guest, channelId: channel.id }, { owner: guest, parent: channel.id }, connection);
        });
        following.push(channel.id);
      } catch (error) { if (!error.status) throw error; }
    }
    for (const record of await store.list('guest-follow', { owner: guest, limit: 1000 })) {
      if (!following.includes(record.channelId)) await store.remove('guest-follow', record.id);
    }
    res.json({ signedIn: false, following });
  }));
  router.post('/channel/follow', route(async (req, res) => {
    if (guestOf(req)) return guestFollow(req, res, guestOf(req));
    const owner = requireAccount(req), body = req.body || {}, channel = await channelFor(body.channelId, req);
    await store.limitAction(owner, 'subscription', 60, 60);
    const id = key(owner, channel.id);
    const level = body.notificationLevel || body.level;
    if (!['follow', 'unfollow', 'notifications', 'level'].includes(body.action)) throw failure('invalid_action');
    if (level !== undefined && !['all', 'few', 'none'].includes(level)) throw failure('invalid_notification_level');
    if (body.actingChannelId) await store.requireOwned('channel', body.actingChannelId, owner);
    await store.transaction(async connection => {
      const target = await store.get('channel', channel.id, connection, true);
      if (!target || target.status === 'suspended' || target.deletedAt || target.visibility === 'hidden' && target.ownerAccountId !== owner) throw failure('channel_unavailable', 404);
      if (body.action !== 'unfollow' && target.ownerAccountId === owner) throw failure('cannot_follow_own_channel');
      const record = await store.get('follow', id, connection, true);
      let change;
      if (body.action === 'unfollow') {
        if (record) { await store.remove('follow', id, connection); change = -1; }
      } else if (body.action === 'follow') {
        if (!record) {
          await store.put('follow', { id, ownerAccountId: owner, channelId: target.id, level: level || 'few', actingChannelId: body.actingChannelId || null }, {}, connection, true);
          change = 1;
        }
      } else {
        if (!level) throw failure('invalid_notification_level');
        if (!record) throw failure('not_found', 404);
        await store.put('follow', { ...record, level }, {}, connection);
      }
      if (change) await store.put('subscriptionEvent', { channelId: target.id, change }, {}, connection, true);
    });
    res.json({ channel: await channelFor(channel.id, req) });
  }));
  router.post('/channel/report', route(async (req,res) => res.json({ report: await report('channel', req.body.channelId, req, req.body) })));
  router.get('/watch', route(async (req, res) => res.set('Cache-Control', 'private, no-store').json({ video: await video(req.query.video, req) })));
  router.post('/watch', route(async (req, res) => {
    const body = req.body || {}, id = String(body.videoId || ''); await video(id, req);
    if (body.action === 'reaction') {
      const value = await react('video', id, req, body.reaction); return res.json({ counts: { likeCount: value.likeCount || 0, dislikeCount: value.dislikeCount || 0, likes: value.likeCount || 0, dislikes: value.dislikeCount || 0 } });
    }
    if (body.action === 'report') return res.json({ report: await report('video', id, req, body) });
    const voter = requireVoter(req), viewId = key(id, voter, new Date().toISOString().slice(0,10));
    if (body.action === 'playback') {
      if (!Number.isFinite(body.seconds) || body.seconds < 0.5 || body.seconds > 30 ||
          !Number.isFinite(body.mediaSeconds) || body.mediaSeconds < 0 || body.mediaSeconds > body.seconds * 16.1 ||
          !Number.isFinite(body.fraction) || body.fraction < 0 || body.fraction > 1 ||
          !/^[a-f0-9-]{36}$/i.test(body.sampleId || '')) throw failure('invalid_playback',422);
      await store.limitAction(voter, 'playback', 24, 60);
      await store.change('view',viewId, async (view,connection) => {
        if ((view.samples || []).includes(body.sampleId)) return;
        const age = Math.max(0, (Date.now() - Date.parse(view.createdAt)) / 1000);
        const seconds = Math.min(body.seconds, Math.max(0, age - (view.watchSeconds || 0)));
        if (!seconds) return;
        view.watchSeconds = (view.watchSeconds || 0) + seconds;
        view.mediaSeconds = (view.mediaSeconds || 0) + body.mediaSeconds * seconds / body.seconds;
        const bucket = Math.min(9,Math.floor(body.fraction * 10));
        view.retention ||= Array(10).fill(0);
        view.retention[bucket] = (view.retention[bucket] || 0) + seconds;
        view.samples = [...(view.samples || []),body.sampleId].slice(-32);
      });
      return res.json({ saved:true });
    }
    if (body.action !== 'view') throw failure('invalid_action');
    let counted = false;
    const value = await store.change('video', id, async (document, connection) => {
      if (!(await store.get('view', viewId, connection))) { counted = true; document.viewCount = Number(document.viewCount || 0) + 1; await store.put('view', { id: viewId }, { owner: voter, parent: id }, connection); }
      const policy = await settings(req, connection);
      if (req.svpAccount && policy.saveHistory && !policy.paused) await store.put('history', { id: key(req.svpAccount, id), ownerAccountId: req.svpAccount, videoId: id, watchedAt: new Date().toISOString() }, {}, connection);
    }); res.json({ counted, viewCount: value.viewCount });
  }));
  router.get('/settings', route(async (req,res) => { requireAccount(req); res.json({ accountId: req.svpAccount, settings: webFilter.applySettings(await settings(req), req.svpWebFilter) }); }));
  router.patch('/settings', route(async (req,res) => {
    const owner = requireAccount(req), input = req.body?.settings;
    if (req.body?.accountId !== undefined && req.body.accountId !== owner) throw failure('account_changed', 409);
    if (!input || typeof input !== 'object' || Array.isArray(input) || !settingsValues.valid(input)) throw failure('invalid_settings');
    if (input.activeChannelId !== undefined && input.activeChannelId !== null) {
      if (typeof input.activeChannelId !== 'string') throw failure('invalid_settings');
      await managedChannel(input.activeChannelId, owner);
    }
    const patch = Object.fromEntries(Object.keys(defaults).filter(name => input[name] !== undefined).map(name => [name, input[name]]));
    const next = await updateSettings(req, current => {
      const value = settingsValues.merge(current, patch);
      if (!['off','moderate','strict'].includes(value.safeVideo) || !['system','dark','light','custom'].includes(value.theme)) throw failure('invalid_settings');
      for (const name of ['alternativeReactions', 'autoplay', 'safeComments', 'saveHistory', 'paused']) {
        if (typeof value[name] !== 'boolean') throw failure('invalid_settings');
      }
      value.customFeedsUnlimited = value.customFeedsUnlimited === true;
      if (value.recommendations?.shorts !== undefined && !['all','few','none'].includes(value.recommendations.shorts)) throw failure('invalid_settings');
      if (input.recommendations !== undefined && (!value.recommendations || typeof value.recommendations !== 'object' || ['videos','channels'].some(name => value.recommendations[name] !== undefined && (!Array.isArray(value.recommendations[name]) || value.recommendations[name].some(id => typeof id !== 'string' || id.length > 160))))) throw failure('invalid_settings');
      if (Object.hasOwn(patch, 'paused') || Object.hasOwn(patch, 'saveHistory')) value.historyChoiceMade = true;
      return value;
    });
    res.json({ saved: true, settings: next });
  }));
  router.get('/account/safevideo', route(async (req,res) => { requireAccount(req); const safeVideo=(await settings(req)).safeVideo; res.json({ safeVideo, level:safeVideo }); }));
  router.route('/account/safevideo').post(route(saveSafeVideo)).patch(route(saveSafeVideo));
  async function saveSafeVideo(req,res) {
    requireAccount(req);
    const safeVideo = req.body.safeVideo || req.body.level;
    if (!['off','moderate','strict'].includes(safeVideo)) throw failure('invalid_safevideo');
    await updateSettings(req, current => ({ ...current, safeVideo }));
    res.json({ safeVideo,level:safeVideo,saved:true });
  }
  router.get('/history', route(async (req,res) => {
    const owner = requireAccount(req), history = await store.list('history', { owner, limit: 1000 });
    const videos = [];
    for (const entry of history) { try { const value = await video(entry.videoId, req); if (!req.query.q || value.title.toLowerCase().includes(text(req.query.q).toLowerCase())) videos.push({ ...value, watchedAt: entry.watchedAt }); } catch (error) { if (!error.status) throw error; } }
    videos.sort((a,b) => b.watchedAt.localeCompare(a.watchedAt)); res.json({ settings: await settings(req), videos });
  }));
  router.patch('/history', route(async (req,res) => {
    const owner = requireAccount(req);
    if (req.body.accountId !== undefined && req.body.accountId !== owner) throw failure('account_changed', 409);
    const patch = {};
    for (const name of ['saveHistory', 'paused']) {
      if (req.body[name] === undefined) continue;
      if (typeof req.body[name] !== 'boolean') throw failure('invalid_history_settings');
      patch[name] = req.body[name];
    }
    const value = Object.keys(patch).length
      ? await updateSettings(req, policy => ({ ...policy, ...patch, historyChoiceMade: true }))
      : await settings(req);
    res.json({ settings: value });
  }));
  router.delete('/history', route(async (req,res) => {
    const owner = requireAccount(req);
    if (req.query.video) await store.remove('history', key(owner, req.query.video));
    else await db.execute("DELETE FROM munetios_svp_records WHERE kind IN ('history','progress') AND owner_id=?", [owner]);
    res.json({ deleted: true });
  }));
  router.get('/progress', route(async (req,res) => { const owner = requireAccount(req); await video(req.query.video, req); const value = await settings(req); res.json({ accountId: owner, enabled: value.saveHistory && !value.paused, progress: await store.get('progress', key(owner,req.query.video)) }); }));
  router.post('/progress', route(async (req,res) => {
    const owner = requireAccount(req), body = req.body, value = await video(body.videoId, req), policy = await settings(req);
    if (body.accountId !== owner) throw failure('account_changed', 409);
    if (!Number.isFinite(body.positionSeconds) || body.positionSeconds < 0 || body.positionSeconds > 604800) throw failure('invalid_progress');
    if (!policy.saveHistory || policy.paused) return res.json({ accountId: owner, progress: null });
    const progress = { id: key(owner, body.videoId), ownerAccountId: owner, videoId: body.videoId, positionSeconds: value.durationSeconds > 0 ? Math.min(value.durationSeconds, body.positionSeconds) : body.positionSeconds, updatedAt: body.updatedAt || new Date().toISOString() };
    await store.put('progress', progress); res.json({ accountId: owner, progress });
  }));
  router.get('/search/history', route(async (req,res) => res.json({ history: req.svpAccount ? (await store.list('search-history', { owner: req.svpAccount, limit: 100 })).map(value=>value.query) : [] })));
  router.post('/search/history', route(async (req,res) => { const owner = requireAccount(req), query = text(req.body.query || req.body.q, 200); if (!query) throw failure('query_required'); const policy = await settings(req); if (!policy.saveHistory || policy.paused) return res.json({ saved: false }); await store.put('search-history', { id: key(owner, query), ownerAccountId: owner, query }); res.json({ saved: true }); }));
  router.delete('/search/history', route(async (req,res) => { const owner = requireAccount(req); if (req.query.q) await store.remove('search-history', key(owner, req.query.q)); else await db.execute("DELETE FROM munetios_svp_records WHERE kind='search-history' AND owner_id=?", [owner]); res.json({ deleted: true }); }));
  router.get('/reports', route(async (req,res) => res.json({ reports: await store.list('report', { owner: requireAccount(req), limit: 1000 }) })));
  // Unread notifications, leaving out channels whose notifications were turned off
  async function unreadNotifications(owner) {
    const [[row]] = await db.execute(`SELECT COUNT(*) AS total FROM munetios_svp_records n WHERE n.kind='notification' AND n.owner_id=?
      AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(n.document,'$.read')),'false')='false'
      AND NOT EXISTS (SELECT 1 FROM munetios_svp_records m WHERE m.kind='notification-mute' AND m.owner_id=n.owner_id AND m.parent_id=n.parent_id)`, [owner]);
    return Number(row.total);
  }
  async function guestNotifications(guest, query, countOnly = false) {
    if (query.uploads === '0' && query.posts === '0') return countOnly ? 0 : [];
    const values = [guestFollowDays, guest];
    const clauses = [
      "n.kind='guest-notification' AND n.owner_id=?",
      "NOT EXISTS (SELECT 1 FROM munetios_svp_records m WHERE m.kind='guest-notification-mute' AND m.owner_id=n.owner_id AND m.parent_id=n.parent_id)",
      "JSON_UNQUOTE(JSON_EXTRACT(content.document,'$.visibility'))='public'",
      "COALESCE(JSON_UNQUOTE(JSON_EXTRACT(content.document,'$.published')),'true')='true'",
      "COALESCE(JSON_UNQUOTE(JSON_EXTRACT(content.document,'$.familyOnly')),'false')='false'",
      "NULLIF(JSON_UNQUOTE(JSON_EXTRACT(content.document,'$.familyId')),'null') IS NULL",
      "(content.kind='post' OR COALESCE(JSON_UNQUOTE(JSON_EXTRACT(content.document,'$.status')),'ready') IN ('ready','live'))",
      "COALESCE(JSON_UNQUOTE(JSON_EXTRACT(content.document,'$.guidelineCheck.state')),'')<>'blocked'",
      "(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(content.document,'$.expiresAt')),'null') IS NULL OR JSON_UNQUOTE(JSON_EXTRACT(content.document,'$.expiresAt'))>?)",
      "COALESCE(JSON_UNQUOTE(JSON_EXTRACT(c.document,'$.status')),'')<>'suspended'",
      "COALESCE(JSON_UNQUOTE(JSON_EXTRACT(c.document,'$.visibility')),'')<>'hidden'",
    ];
    values.push(new Date().toISOString());
    if (query.uploads === '0') clauses.push("content.kind='post'");
    if (query.posts === '0') clauses.push("content.kind='video'");
    if (countOnly) clauses.push("COALESCE(JSON_UNQUOTE(JSON_EXTRACT(n.document,'$.read')),'false')='false'");
    else if (query.cursor) {
      clauses.push('n.id < ?');
      values.push(text(query.cursor, 160));
    }
    const [rows] = await db.execute(`SELECT ${countOnly ? 'COUNT(*) AS total' : 'n.document'} FROM munetios_svp_records n
      JOIN munetios_svp_records f ON f.kind='guest-follow' AND f.owner_id=n.owner_id AND f.parent_id=n.parent_id
        AND f.updated_at >= DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL ? DAY)
      JOIN munetios_svp_records c ON c.kind='channel' AND c.id=n.parent_id
      JOIN munetios_svp_records content ON content.parent_id=n.parent_id AND (
        (content.kind='post' AND content.id=JSON_UNQUOTE(JSON_EXTRACT(n.document,'$.postId'))) OR
        (content.kind='video' AND content.id=JSON_UNQUOTE(JSON_EXTRACT(n.document,'$.videoId'))))
      WHERE ${clauses.join(' AND ')}${countOnly ? '' : ' ORDER BY n.id DESC LIMIT 50'}`, values);
    return countOnly ? Number(rows[0].total) : rows.map(row => typeof row.document === 'string' ? JSON.parse(row.document) : row.document);
  }
  const notificationCount = (req, guest) => guest
    ? guestNotifications(guest, req.query, true)
    : req.svpAccount ? unreadNotifications(req.svpAccount) : 0;
  router.get('/notifications', route(async (req,res) => {
    const guest = guestOf(req);
    if (req.query.count !== undefined) return res.json({ unreadCount: await notificationCount(req, guest) });
    const records = guest ? await guestNotifications(guest, req.query)
      : req.svpAccount ? await store.list('notification', { owner: req.svpAccount, limit: 50, cursor: req.query.cursor }) : [];
    const muted = new Set(req.svpAccount ? (await store.list('notification-mute', { owner: req.svpAccount, limit: 1000 })).map(item => item.channelId) : []);
    const notifications = [];
    for (const record of records) {
      const postId = record.postId || record.post?.id;
      if (muted.has(record.channelId)) continue;
      let comment;
      if (record.commentId) {
        comment = await store.get(postId?'post-comment':'video-comment',record.commentId);
        if (!comment || comment.hidden || comment.held) continue;
      }
      let post;
      if (postId) {
        try { post = await access('post', postId, req); }
        catch (error) { if (!error.status) throw error; continue; }
      }
      let upload;
      if (record.videoId) {
        try { upload = await video(record.videoId,req); }
        catch (error) { if (!error.status) throw error; continue; }
      }
      const channel = post?.channel || upload?.channel || (upload && { name: upload.channelName });
      notifications.push({ id: record.id, type: record.type || 'post', read: Boolean(record.read), createdAt: record.createdAt,
        reason: record.reason, action: record.action, channelId: record.channelId || post?.channelId,
        video: upload && { id: upload.id, title: upload.title, thumbnail: upload.thumbnail || null, kind: upload.kind || 'video' },
        channel: channel && { id: channel.id || record.channelId, name: channel.name, profilePictureUrl: channel.profilePictureUrl || null },
        actor: comment?.channel ? { id: comment.channel.id, name: comment.channel.name, profilePictureUrl: comment.channel.profilePictureUrl || null } : null,
        comment: comment ? { id: comment.id, content: text(comment.content, 300) } : null,
        post: post && { id: post.id, content: post.content, image: post.image || post.images?.[0] || post.videos?.[0]?.thumbnail || null } });
    }
    res.json({ notifications, nextCursor: records.length === 50 ? records.at(-1).id : null, unreadCount: await notificationCount(req, guest) });
  }));
  router.patch('/notifications', route(async (req,res) => {
    const guest = guestOf(req), owner = guest || requireAccount(req), body = req.body || {};
    const kind = guest ? 'guest-notification' : 'notification';
    if (body.action === 'read-all') {
      await db.execute(`UPDATE munetios_svp_records SET document=JSON_SET(document,'$.read',JSON_EXTRACT('true','$')),updated_at=CURRENT_TIMESTAMP(3)
        WHERE kind=? AND owner_id=? AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(document,'$.read')),'false')='false'`, [kind, owner]);
      return res.json({ ok: true, unreadCount: await notificationCount(req, guest) });
    }
    // Turn notifications from one channel off (or back on). New uploads and posts stop too when you follow it.
    if (body.action === 'mute' || body.action === 'unmute') {
      const channelId = text(body.channelId, 200);
      if (!channelId) throw failure('channel_required');
      const id = key(owner, channelId);
      if (guest) {
        await store.transaction(async connection => {
          const follow = await store.get('guest-follow', id, connection, true);
          if (!follow) throw failure('not_found', 404);
          const mute = await store.get('guest-notification-mute', id, connection, true);
          if (body.action === 'mute') {
            if (!mute) await store.put('guest-notification-mute', { id, channelId, previousLevel: follow.level || 'few' }, { owner, parent: channelId }, connection);
            await store.put('guest-follow', { ...follow, level: 'none' }, { owner, parent: channelId }, connection);
          } else if (mute) {
            await store.remove('guest-notification-mute', id, connection);
            if (follow.level === 'none') await store.put('guest-follow', { ...follow, level: mute.previousLevel }, { owner, parent: channelId }, connection);
          }
        });
        return res.json({ ok: true, muted: body.action === 'mute', unreadCount: await notificationCount(req, guest) });
      }
      const follow = await store.get('follow', id);
      if (body.action === 'mute') {
        await store.put('notification-mute', { id, ownerAccountId: owner, channelId, previousLevel: follow ? follow.level || 'few' : null }, { owner, parent: channelId });
        if (follow && follow.level !== 'none') await store.change('follow', id, value => { value.level = 'none'; });
      } else {
        const mute = await store.get('notification-mute', id);
        if (mute && mute.ownerAccountId === owner) {
          await store.remove('notification-mute', id);
          if (follow && mute.previousLevel && follow.level === 'none') await store.change('follow', id, value => { value.level = mute.previousLevel; });
        }
      }
      return res.json({ ok: true, muted: body.action === 'mute', unreadCount: await unreadNotifications(owner) });
    }
    if (!['read', 'unread', 'delete', 'dismiss'].includes(body.action)) throw failure('invalid_action');
    const id = text(body.notificationId, 160);
    const [owned] = await db.execute('SELECT id FROM munetios_svp_records WHERE kind=? AND id=? AND owner_id=?', [kind, id, owner]);
    if (!owned.length) throw failure('not_found', 404);
    if (body.action === 'delete' || body.action === 'dismiss') await store.remove(kind, id);
    else await store.change(kind, id, value => { value.read = body.action !== 'unread'; });
    res.json({ ok: true, unreadCount: await notificationCount(req, guest) });
  }));
  router.get('/followers', route(async (req,res) => {
    const guest = guestOf(req);
    const owner = guest || requireAccount(req);
    const followKind = guest ? 'guest-follow' : 'follow';
    const records = await store.list(followKind, { owner, limit: 1000 });
    const channels = [];
    for (const item of records) {
      try { channels.push(await channelFor(item.channelId,req)); }
      catch (error) { if (!error.status) throw error; }
    }
    async function recent(kind) {
      const [rows] = await db.execute(`SELECT c.id FROM munetios_svp_records f JOIN munetios_svp_records c
        ON c.kind=? AND c.parent_id=f.parent_id WHERE f.kind=? AND f.owner_id=?
        AND JSON_UNQUOTE(JSON_EXTRACT(c.document,'$.visibility')) IN ('public','followers_only','channels_i_followed')
        ORDER BY COALESCE(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(c.document,'$.publishedAt')),'null'),
          JSON_UNQUOTE(JSON_EXTRACT(c.document,'$.createdAt'))) DESC,c.id DESC LIMIT 100`,[kind,followKind,owner]);
      return accessible(kind,rows,req);
    }
    const [videos,posts] = await Promise.all([recent('video'),recent('post')]);
    res.json({ guest: Boolean(guest), channels, posts, videos });
  }));
  // Sidebar: followed channels in order of their newest upload (GET /followers/latest?limit=5). Channels streaming now
  // (a live video, or a premiere that is playing) come first with live: true and the video to open. Each video is
  // checked with the usual access rules, so a private, unlisted or not-yet-public video never counts.
  const liveNow = (row, now) => {
    const ended = Date.parse(row.endedAt);
    if (Number.isFinite(ended) && ended <= now) return false;
    if (row.kind === 'live' || row.status === 'live') {
      const starts = Date.parse(row.scheduledStart);
      return !Number.isFinite(starts) || starts <= now;
    }
    if (row.premiere !== 'true' && row.premiere !== true) return false;
    const starts = Date.parse(row.premiereAt), seconds = Number(row.durationSeconds);
    return Number.isFinite(starts) && starts <= now && seconds > 0 && now < starts + seconds * 1000;
  };
  router.get('/followers/latest', route(async (req,res) => {
    const guest = guestOf(req);
    const owner = guest || requireAccount(req);
    const followKind = guest ? 'guest-follow' : 'follow';
    const limit = Math.max(Number.parseInt(req.query.limit, 10) || 5, 1);
    const field = name => `JSON_UNQUOTE(JSON_EXTRACT(c.document,'$.${name}')) AS ${name}`;
    const [rows] = await db.execute(`SELECT c.id, c.parent_id,
        COALESCE(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(c.document,'$.publishedAt')),'null'), JSON_UNQUOTE(JSON_EXTRACT(c.document,'$.createdAt'))) AS uploaded,
        ${['kind', 'status', 'premiere', 'premiereAt', 'durationSeconds', 'endedAt', 'scheduledStart'].map(field).join(', ')}
      FROM munetios_svp_records f JOIN munetios_svp_records c ON c.kind='video' AND c.parent_id=f.parent_id
      WHERE f.kind=? AND f.owner_id=?
        AND JSON_UNQUOTE(JSON_EXTRACT(c.document,'$.visibility')) IN ('public','followers_only','channels_i_followed')
      ORDER BY uploaded DESC, c.id DESC`, [followKind, owner]);
    const now = Date.now(), channels = [], seen = new Set(), live = new Map();
    // Streaming now: the newest live video each channel can be watched on
    for (const row of rows) {
      if (live.has(row.parent_id) || !liveNow(row, now)) continue;
      try { await video(row.id, req); live.set(row.parent_id, row.id); } catch (error) { if (!error.status) throw error; }
    }
    const add = async (channelId, uploaded) => {
      seen.add(channelId);
      try {
        const channel = await channelFor(channelId, req);
        channels.push({ id: channel.id, name: channel.name, username: channel.username, profilePictureUrl: channel.profilePictureUrl || '', verified: Boolean(channel.verified),
          lastUploadAt: uploaded, live: live.has(channelId), ...(live.has(channelId) ? { liveVideoId: live.get(channelId) } : {}) });
      } catch (error) { if (!error.status) throw error; }
    };
    for (const row of rows) {
      if (channels.length >= limit) break;
      if (seen.has(row.parent_id) || !live.has(row.parent_id)) continue;
      try { if (row.id !== live.get(row.parent_id)) await video(row.id, req); } catch (error) { if (!error.status) throw error; continue; }
      await add(row.parent_id, row.uploaded);
    }
    for (const row of rows) {
      if (channels.length >= limit) break;
      if (seen.has(row.parent_id)) continue;
      try { await video(row.id, req); } catch (error) { if (!error.status) throw error; continue; }
      await add(row.parent_id, row.uploaded);
    }
    res.json({ guest: Boolean(guest), channels });
  }));
  router.get('/posts', route(async (req,res) => { const channel = await channelFor(req.query.channel, req); let posts = await store.list('post', { parent: channel.id, limit: 1000 }); if (req.query.view === 'scheduled' || req.query.view === 'archived') { if (!channel.isOwner) throw failure('forbidden',403); const now = Date.now(); posts = posts.filter(post => req.query.view === 'scheduled' ? new Date(post.publishAt).getTime() > now : new Date(post.expiresAt).getTime() <= now); } else posts = await accessible('post',posts,req); posts.sort((a, b) => Number(b.pinned === true) - Number(a.pinned === true) || newestFirst(a, b)); res.json({ posts }); }));
  router.post('/posts', route(async (req,res) => {
    const owner = requireAccount(req), body = req.body, channel = await managedChannel(body.channelId, owner, 'publish');
    if (!['idea','text','image','images','video','poll','quiz','repost','supanote'].includes(body.type) || !visibilityValues.has(body.visibility || 'public')) throw failure('invalid_post',422);
    // A SupaNotes post keeps the note as plain text (title + body), so no note HTML is ever stored or rendered
    const note = body.type === 'supanote' ? { title: text(body.note?.title, 300), text: text(body.note?.text, 200000) } : null;
    if (note && !note.title && !note.text) throw failure('invalid_post', 422);
    // Reposts always point at the original post, never at another repost
    let repostOf = null;
    if (body.type === 'repost') {
      const original = await access('post', text(body.repostOf, 200), req, { nested: true });
      repostOf = original.type === 'repost' && original.repostOf ? original.repostOf : original.id;
    }
    const uploads = arrays(body.images);
    if (uploads.length > 20 || arrays(body.options).length > 20 || arrays(body.videos).length > 20) throw failure('invalid_post', 422);
    const images = [];
    for (const upload of uploads) images.push(await profileImage(upload, true));
    const post = { id: randomUUID(), ownerAccountId: channel.ownerAccountId, channelId: channel.id, channel: publicIdentity(channel), type: body.type, content: text(body.content), image: await profileImage(body.image, true), images, options: arrays(body.options).map(value => text(value,200)), correctOption: body.correctOption, videos: await postVideos(body.videos, req), repostOf, note, visibility: body.visibility || 'public', publishAt: body.publishAt || null, expiresAt: body.expiresAt || null, likeCount: 0, dislikeCount: 0, shareCount: 0 };
    if (post.visibility === 'scheduled' && !(Date.parse(post.publishAt) > Date.now())) throw failure('invalid_publish_date', 422);
    if (['poll','quiz'].includes(post.type) && (post.options.length < 2 || post.options.some(option=>!option))) throw failure('invalid_options');
    if (post.type === 'quiz' && (!Number.isInteger(post.correctOption) || !post.options[post.correctOption])) throw failure('invalid_options');
    if (post.type === 'images' && !post.images.length || post.type === 'video' && !post.videos.length || post.type === 'image' && !post.image || ['text','idea'].includes(post.type) && !post.content) throw failure('invalid_post',422);
    await store.transaction(async connection => {
      await authorizeChannel(store, channel.id, owner, 'publish', connection);
      await notifySubscribers(connection, 'post', post);
      await schedulePublication(store,connection,'post',post);
      await store.put('post', post, {}, connection, true);
    });
    res.status(201).json({ post: await access('post', post.id, req) });
  }));
  router.patch('/posts', route(async (req,res) => {
    const body = req.body, id = body.postId;
    if (!['edit','pin','unpin'].includes(body.action)) await access('post',id,req);
    if (body.action === 'react') { await react('post', id, req, body.reaction ?? null, body.exact === true); return res.json({ post: await access('post', id, req) }); }
    if (body.action === 'report') { await report('post',id,req,body); return res.json({ ok: true }); }
    if (body.action === 'share') { await store.change('post',id,value => { value.shareCount = (value.shareCount || 0)+1; }); return res.json({ post: await access('post',id,req) }); }
    if (body.action === 'answer') {
      requireAccount(req);
      const voter = requireVoter(req), prior = await store.get('post',id);
      if (!['poll','quiz'].includes(prior.type) || !Number.isInteger(body.optionIndex) || !prior.options[body.optionIndex]) throw failure('invalid_option');
      const post = await store.change('post',id,async (value, connection) => {
        const answerId = key(id,voter), previous = await store.get('answer',answerId,connection);
        if (previous && value.type === 'quiz') throw failure('already_answered', 409);
        value.votes ||= value.options.map(() => 0);
        if (previous) value.votes[previous.optionIndex] = Math.max(0,value.votes[previous.optionIndex]-1);
        value.votes[body.optionIndex]++; await store.put('answer',{ id: answerId, optionIndex: body.optionIndex },{ owner: voter,parent: id },connection);
      }); return res.json({ post: { ...await access('post', post.id, req), selectedOption: body.optionIndex } });
    }
    if (!['edit','pin','unpin'].includes(body.action)) throw failure('invalid_action');
    const actor = requireAccount(req), original = await store.get('post', id);
    if (!original) throw failure('not_found',404);
    const capability = body.action === 'edit' ? 'publish' : 'moderate';
    await managedChannel(original.channelId, actor, capability);
    const videos = body.videos !== undefined ? await postVideos(body.videos, req) : undefined;
    const normalized = body.image !== undefined ? await profileImage(body.image,true) : undefined;
    const post = await store.change('post',id,async (value,connection) => {
      await managedChannel(value.channelId, actor, capability, connection);
      if (body.action !== 'edit') { value.pinned = body.action === 'pin'; return; }
      if (videos !== undefined) value.videos=videos;
      if (body.content !== undefined && text(body.content) !== value.content) { value.content=text(body.content); value.editedAt=new Date().toISOString(); }
      if (normalized !== undefined) value.image=normalized;
      if (body.visibility !== undefined) {
        if (!visibilityValues.has(body.visibility)) throw failure('invalid_visibility');
        value.visibility=body.visibility;
      }
      for (const field of ['publishAt','expiresAt']) if (body[field] !== undefined) {
        if (body[field] !== null && !Number.isFinite(Date.parse(body[field]))) throw failure('invalid_publish_date');
        value[field]=body[field];
      }
      if (value.visibility === 'scheduled' && !Number.isFinite(Date.parse(value.publishAt))) throw failure('invalid_publish_date');
      await notifySubscribers(connection, 'post', value);
      await schedulePublication(store,connection,'post',value);
    });
    res.json({ post: await access('post', post.id, req) });
  }));
  router.delete('/posts',route(async(req,res) => {
    const id=req.query.postId || req.query.id, actor=requireAccount(req);
    await store.transaction(async connection => {
      const post = await store.get('post', id, connection,true);
      if (!post) throw failure('not_found',404);
      await managedChannel(post.channelId,actor,'remove',connection);
      await store.remove('post',id,connection);
    });
    res.json({ ok:true });
  }));
  // Safe Comments: the viewer's own preference is stored apart from what is enforced. Enforcement is on when the
  // viewer chose it, SafeVideo is Strict, a managed account requires it, or the video requires stricter filtering.
  async function safeCommentsState() {
    throw new Error('Safe Comments is not part of the public source (see supervidplayer-server/README.md)');
  }
  require('./supervidplayer-live').installLive(router, { store, route, requireAccount, access, text, key, failure, managedChannel, safeCommentsState });
  require('./supervidplayer-comments').installComments(router, { store, route, requireAccount, requireVoter, access, react, video, text, key, failure, managedChannel, safeCommentsState });
  require('./svp-translate').installTranslations(router, { store, route, access, failure, text });
  require('./svp-watch-party').installWatchParty(router, { store, route, access, failure, text });
  require('./svp-video-system').installVideoSystem(router, { store, route, requireAccount, access, video, accessible, settings, updateSettings, failure, text, key, managedChannel, administrators, safeCommentsState, effectiveSafeVideo });
  require('./supervidplayer-watching').installWatching(router, { store, route, requireAccount, video, text, key, failure });
  require('./svp-library-history').installLibraryHistory(router, { store, route, requireAccount, requireVoter, access, video, react, settings, text, key, failure });
  require('./supervidplayer-playlists').installPlaylists(router, { store, route, requireAccount, access, video, text, key, failure, managedChannel,profileImage });
  require('./svp-games').installGames(router, { store, route, requireAccount, failure, key, feed, gameSafety: async req => effectiveSafeVideo(req, await settings(req)) });
  require('./supervidplayer-uploads').installUploads(router, { store, route, requireAccount, access, text, image, failure, managedChannel });
  require('./svp-live-stream').installLiveStreaming(router, { store, route, requireAccount, access, text, failure, managedChannel });
  router.post('/feedback',route(async(req,res)=>{
    const body=req.body||{},explanation=text(body.explanation);if(!explanation)throw failure('explanation_required');
    const feedback=await store.put('feedback',{id:randomUUID(),ownerAccountId:req.svpAccount,email:text(body.email,254),feedbackType:text(body.feedbackType,100),explanation,pageUrl:text(body.pageUrl,2048),screenshot:image(body.screenshot)});
    res.status(201).json({success:true,id:feedback.id});
  }));
  router.get('/verification',route(async(req,res) => { const owner=requireAccount(req), applications=await store.list('verification',{owner,limit:1000}), channels=await store.list('channel',{owner,limit:1000}); res.json({ applications,channels,twoFactorEnabled:await hasTwoFactor(owner) }); }));
  router.post('/verification',route(async(req,res) => { const owner=requireAccount(req); if(!(await hasTwoFactor(owner)))throw failure('two_factor_required',403); const channel=await store.requireOwned('channel',req.body.channelId,owner); if(channel.verified)throw failure('already_verified',409); const id=key(owner,channel.id);if((await store.get('verification',id))?.status==='pending')throw failure('already_pending',409);const application=await store.put('verification',{ id, ownerAccountId:owner,channelId:channel.id,status:'pending', explanation:text(req.body.explanation),links:arrays(req.body.links) }); res.status(201).json({ application }); }));
  router.use((_req,res) => res.status(404).json({ success:false,error:'not_found' }));
  router.use((error,_req,res,_next) => res.status(error.status===413?413:400).json({success:false,error:error.status===413?'payload_too_large':'invalid_payload'}));
  app.use('/api/supervidplayer',router);
  startPublisher(store);
  let worker = null;
  if ((process.env.SVP_PROCESSING || 'inline') === 'inline' && startWorkerOption) {
    worker = require('./svp-jobs').startWorker(store, require('./svp-processing').createHandlers(store));
    // Auto-translate's model goes into memory now, not on the first viewer's request
    require('./svp-models').warmAtStart();
    // Failed videos and duplicate uploads are deleted after 7 days, where the media files are
    require('./svp-cleanup').startCleanup(store);
  }
  return { store, access, video, worker };
}
module.exports = { installSuperVidPlayer, defaults };
