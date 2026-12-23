'use strict';
const Engine = require('../webfilter/webfilter-engine');
const { failure } = require('./supervidplayer-store');
function policy(req) {
  let value;
  try { value = JSON.parse(req.get('X-Munetios-SVP-Policy') || '{}'); } catch { value = {}; }
  return Engine.normalizeSuperVidPlayer(value && typeof value === 'object' ? value : {});
}
function enforce(req) {
  const controls = req.svpWebFilter = policy(req);
  if (controls.blockComments && /^\/(?:video-comments|post-comments|comments)(?:\/|$)/.test(req.path)) throw failure('comments_blocked', 403);
  if (controls.blockLiveChat && /^\/live-chat(?:\/|$)/.test(req.path)) throw failure('live_chat_blocked', 403);
  const media = /^\/media\/([^/]+)\//.exec(req.path);
  if (media && controls.blockedVideos.includes(media[1])) throw failure('webfilter_video_blocked', 403);
}
function applySettings(settings, controls) {
  const levels = ['off', 'moderate', 'strict'];
  return { ...settings, safeComments: settings.safeComments || controls.forceSafeComments,
    safeVideo: levels[Math.max(levels.indexOf(settings.safeVideo), levels.indexOf(controls.forceSafeVideo))] || settings.safeVideo };
}
module.exports = { policy, enforce, applySettings };
