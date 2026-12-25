'use strict';

const { failure, key } = require('./supervidplayer-store');
const { authorizeChannel } = require('./channel-permissions');

// Collaborators on a video. The video's owner invites a channel; it counts as a collaborator (name and picture on the
// video, shared analytics) only after someone who can publish for that channel accepts.
//   GET  /studio/collaborations?channelId                            invites this channel hasn't answered, newest first
//   POST /studio/collaborations {channelId, videoId, action}         accept | decline (also leaves after accepting)
// Each entry in video.collaborators has a status: pending, accepted or declined. One without a status was added before
// invites existed, so nobody agreed to it yet: it's pending.
const listOf = video => Array.isArray(video?.collaborators) ? video.collaborators : [];
const statusOf = item => ['accepted', 'declined'].includes(item.status) ? item.status : 'pending';
const acceptedOn = video => listOf(video).filter(item => statusOf(item) === 'accepted');
const isPending = (video, channelId) => listOf(video).some(item => item.channelId === channelId && statusOf(item) === 'pending');
const noteId = (videoId, channelId) => key('collaboration', String(videoId), channelId);

// The owner saved a new list: earlier answers stay, new channels get an invite, and removed ones lose theirs.
// The status never comes from the request.
async function setCollaborators(store, connection, video, channelIds, actor) {
  const before = new Map(listOf(video).map(item => [item.channelId, item])), next = [];
  for (const id of new Set(channelIds)) {
    const channel = await store.get('channel', id, connection);
    if (!channel || channel.deletedAt || channel.id === video.channelId || next.some(item => item.channelId === channel.id)) continue;
    const known = before.get(channel.id);
    // Your own other channel doesn't need an invite
    const status = known ? statusOf(known) : channel.ownerAccountId === actor ? 'accepted' : 'pending';
    next.push({ channelId: channel.id, name: channel.name, username: channel.username, status });
    if (!known && status === 'pending') {
      await store.remove('notification', noteId(video.id, channel.id), connection);
      await store.put('notification', { id: noteId(video.id, channel.id), ownerAccountId: channel.ownerAccountId, type: 'collaboration', channelId: video.channelId, forChannelId: channel.id, collaborationId: String(video.id), read: false }, { owner: channel.ownerAccountId, parent: video.channelId }, connection);
    }
  }
  for (const id of before.keys()) if (!next.some(item => item.channelId === id)) await store.remove('notification', noteId(video.id, id), connection);
  video.collaborators = next;
}

function installChannelCollaborations(router, { store, db, requireAccount, route, access }) {
  // What an invited channel sees of the video: its title and who invited it, and the picture only if it may open the video
  async function invitation(video, channelId, req) {
    if (!video || !isPending(video, channelId)) return null;
    const host = await store.get('channel', video.channelId);
    if (!host || host.deletedAt || host.status === 'suspended') return null;
    let canWatch = true;
    try { await access('video', video.id, req); }
    catch (error) { if (!error.status) throw error; canWatch = false; }
    return {
      id: String(video.id), title: video.title || '', kind: video.kind || 'video', canWatch,
      thumbnail: canWatch ? video.thumbnail || video.thumbnailUrl || null : null,
      channel: { id: host.id, name: host.name, username: host.username, profilePictureUrl: host.profilePictureUrl || null },
    };
  }
  router.get('/studio/collaborations', route(async (req, res) => {
    const channelId = String(req.query.channelId || '');
    await authorizeChannel(store, channelId, requireAccount(req), 'publish');
    const [rows] = await db.execute("SELECT id FROM munetios_svp_records WHERE kind='video' AND LOCATE(?,JSON_EXTRACT(document,'$.collaborators'))>0 ORDER BY created_at DESC,id DESC", [channelId]);
    const invites = [];
    for (const row of rows) {
      const invite = await invitation(await store.get('video', row.id), channelId, req);
      if (invite) invites.push(invite);
    }
    res.set('Cache-Control', 'private, no-store').json({ invites });
  }));
  router.post('/studio/collaborations', route(async (req, res) => {
    const { action } = req.body || {}, channelId = String(req.body?.channelId || ''), videoId = String(req.body?.videoId || '');
    if (!['accept', 'decline'].includes(action)) throw failure('invalid_action');
    const { channel } = await authorizeChannel(store, channelId, requireAccount(req), 'publish');
    if (!await store.get('video', videoId)) throw failure('invitation_unavailable', 404);
    await store.change('video', videoId, async (video, connection) => {
      const entry = listOf(video).find(item => item.channelId === channelId);
      // After declining, only a new invite from the owner opens it again
      if (!entry || statusOf(entry) === 'declined') throw failure('invitation_unavailable', 404);
      entry.status = action === 'accept' ? 'accepted' : 'declined';
      entry.name = channel.name; entry.username = channel.username;
      await store.remove('notification', noteId(videoId, channelId), connection);
    });
    res.json({ status: action === 'accept' ? 'accepted' : 'declined' });
  }));
  return { invitation };
}
module.exports = { installChannelCollaborations, setCollaborators, acceptedOn };
