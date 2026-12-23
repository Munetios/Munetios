'use strict';
const Engine = require('../webfilter/webfilter-engine');
const { failure } = require('./supervidplayer-store');
const levels = ['off', 'moderate', 'strict'];
const stricter = (a, b) => levels[Math.max(levels.indexOf(a), levels.indexOf(b), 0)];

// Organization policy (Munetios Admin) for managed accounts: admin-server/enforcement.js puts it on the request.
// Each feature that can be turned off, and the requests that use it. Reading and removing one's own things stays possible.
const creates = req => ['POST', 'PUT', 'PATCH'].includes(req.method);
const FEATURES = [
  ['createChannels', req => req.method === 'POST' && /^\/channels\/?$/i.test(req.path)],
  ['uploads', req => creates(req) && /^\/uploads(?:\/|$)/i.test(req.path)],
  ['liveStreaming', req => creates(req) && /^\/live\/(?:streams|ingest)(?:\/|$)/i.test(req.path)],
  ['posts', req => creates(req) && /^\/posts\/?$/i.test(req.path)],
  ['clips', req => creates(req) && /^\/clips\/?$/i.test(req.path)],
  ['comments', req => /^\/(?:video-comments|post-comments|comments)(?:\/|$)/i.test(req.path)],
  ['liveChat', req => /^\/live-chat(?:\/|$)/i.test(req.path)],
  ['watchParties', req => /^\/parties(?:\/|$)/i.test(req.path)],
  ['games', req => /^\/games(?:\/|$)/i.test(req.path)],
  ['downloads', req => /^\/(?:downloads\/|offline\/license)/i.test(req.path) || /^\/media\//i.test(req.path) && req.query.download === '1'],
];
function organization(req) {
  const value = req.organizationPolicy?.policies?.supervidplayer;
  if (!value) return null;
  const set = name => new Set((Array.isArray(value[name]) ? value[name] : []).map(item => String(item).toLowerCase()));
  return { off: field => value[field] === false, safeVideo: levels.includes(value.safeVideo) ? value.safeVideo : 'off', safeComments: value.requireSafeComments === true,
    allowedOnly: value.videoAccess === 'allowed', blockedVideos: set('blockedVideos'), allowedVideos: set('allowedVideos'), blockedChannels: set('blockedChannels'), allowedChannels: set('allowedChannels') };
}
const listed = (channel, list) => Boolean(channel && list.size && [channel.id, channel.username, channel.username && '@' + channel.username].some(name => name && list.has(String(name).toLowerCase())));
const isShort = item => {
  const seconds = Number(item.durationSeconds), width = Number(item.width), height = Number(item.height);
  if (item.kind === 'short') return true;
  return seconds > 0 && seconds < 300 && width > 0 && height > 0 && Math.abs(width / height - 9 / 16) <= 9 / 16 * 0.03;
};
// The error code when the organization doesn't allow this video, channel, or post, otherwise null. Order: blocked
// video, allowed video, blocked channel, then (allowed only) everything that isn't on the allowed lists. People keep
// managing their own videos and channels unless one is blocked by name.
function contentBlocked(req, kind, value, channel, owner) {
  const rules = req.svpOrganization;
  if (!rules || !['video', 'channel', 'post'].includes(kind)) return null;
  if (kind === 'video' && rules.off('shorts') && !owner && isShort(value)) return 'organization_blocked';
  if (kind === 'video' && rules.blockedVideos.has(String(value.id).toLowerCase())) return 'organization_video_blocked';
  if (kind === 'video' && rules.allowedVideos.has(String(value.id).toLowerCase())) return null;
  if (listed(channel, rules.blockedChannels)) return 'organization_video_blocked';
  return rules.allowedOnly && !owner && !listed(channel, rules.allowedChannels) ? 'organization_video_blocked' : null;
}
// Signed media links skip the usual checks (they were made after them), so they're checked again when rules apply.
const restricts = req => Boolean(req.svpOrganization) || req.svpWebFilter.forceSafeVideo !== 'off';
function requireFeature(req, field) { if (req.svpOrganization?.off(field)) throw failure('organization_blocked', 403); }

function policy(req) {
  let value;
  try { value = JSON.parse(req.get('X-Munetios-SVP-Policy') || '{}'); } catch { value = {}; }
  return Engine.normalizeSuperVidPlayer(value && typeof value === 'object' ? value : {});
}
function enforce(req) {
  const controls = req.svpWebFilter = policy(req);
  const rules = req.svpOrganization = organization(req);
  if (rules) {
    // The stricter of the managed browser's rules and the organization's
    controls.forceSafeVideo = stricter(controls.forceSafeVideo, rules.safeVideo);
    controls.forceSafeComments ||= rules.safeComments;
    controls.blockComments ||= rules.off('comments');
    controls.blockLiveChat ||= rules.off('liveChat');
    for (const [field, matches] of FEATURES) if (rules.off(field) && matches(req)) throw failure('organization_blocked', 403);
  }
  if (controls.blockComments && /^\/(?:video-comments|post-comments|comments)(?:\/|$)/.test(req.path)) throw failure('comments_blocked', 403);
  if (controls.blockLiveChat && /^\/live-chat(?:\/|$)/.test(req.path)) throw failure('live_chat_blocked', 403);
  const media = /^\/media\/([^/]+)\//.exec(req.path);
  if (media && controls.blockedVideos.includes(media[1])) throw failure('webfilter_video_blocked', 403);
}
function applySettings(settings, controls) {
  return { ...settings, safeComments: settings.safeComments || controls.forceSafeComments,
    safeVideo: levels[Math.max(levels.indexOf(settings.safeVideo), levels.indexOf(controls.forceSafeVideo))] || settings.safeVideo };
}
module.exports = { policy, enforce, applySettings, contentBlocked, restricts, requireFeature };
