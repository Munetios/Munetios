'use strict';
// Blocked accounts (what a viewer doesn't want to see) and deleting everything one account has in SuperVidPlayer.
// Both are required for apps with user content in the App Store and Google Play.
//
//   GET    /blocks                         → { blocks: [{ id, name }] }
//   POST   /blocks { channelId, action }   action: "block" | "unblock"
//   DELETE /account { password, confirmation: "DELETE" }   the host app checks the password first (requireSensitiveAction)

// Kept after a deletion: moderation decisions and reports about others
const KEPT = "('channel-audit','moderation-audit','report')";

async function eraseAccount(store, owner) {
  const { deleteVideo } = require('./svp-cleanup');
  const documents = async (sql, values) => (await store.db.execute(sql, values))[0].map(row => typeof row.document === 'string' ? JSON.parse(row.document) : row.document);
  const channels = await documents("SELECT document FROM munetios_svp_records WHERE kind='channel' AND owner_id=?", [owner]);
  const videos = new Map((await documents("SELECT document FROM munetios_svp_records WHERE kind='video' AND owner_id=?", [owner])).map(video => [String(video.id), video]));
  for (const channel of channels) for (const video of await documents("SELECT document FROM munetios_svp_records WHERE kind='video' AND parent_id=?", [String(channel.id)])) videos.set(String(video.id), video);
  // Videos first, one by one: each takes its media files, captions, comments and copyright prints with it
  for (const video of videos.values()) await deleteVideo(store, video);
  await store.transaction(async connection => {
    for (const channel of channels) {
      const [posts] = await connection.execute("SELECT id FROM munetios_svp_records WHERE kind='post' AND parent_id=?", [String(channel.id)]);
      for (const { id } of posts) await connection.execute("DELETE FROM munetios_svp_records WHERE parent_id=? AND kind NOT IN " + KEPT, [String(id)]);
      await connection.execute('DELETE FROM munetios_svp_records WHERE parent_id=? AND kind NOT IN ' + KEPT, [String(channel.id)]);
      if (channel.username) await store.remove('handle', channel.username, connection);
      await store.remove('channel', channel.id, connection);
    }
    await connection.execute('DELETE FROM munetios_svp_records WHERE owner_id=? AND kind NOT IN ' + KEPT, [owner]);
    await connection.execute('DELETE FROM munetios_svp_action_limits WHERE account_id=?', [owner]);
    await store.remove('settings', owner, connection);
  });
  return { channels: channels.length, videos: videos.size };
}

function installAccountSafety(router, { store, route, requireAccount, failure, key }) {
  async function blocks(owner) {
    const [rows] = await store.db.execute("SELECT document FROM munetios_svp_records WHERE kind='viewer-block' AND owner_id=?", [owner]);
    return rows.map(row => typeof row.document === 'string' ? JSON.parse(row.document) : row.document).map(item => ({ id: item.blockedId, name: item.name }));
  }
  router.get('/blocks', route(async (req, res) => res.json({ blocks: await blocks(requireAccount(req)) })));
  router.post('/blocks', route(async (req, res) => {
    const owner = requireAccount(req), { channelId, action } = req.body || {};
    if (!['block', 'unblock'].includes(action) || typeof channelId !== 'string' || !channelId || channelId.length > 160) throw failure('invalid_action');
    const id = key('viewer-block', owner, channelId);
    if (action === 'unblock') await store.remove('viewer-block', id);
    else {
      const channel = await store.get('channel', channelId);
      if (!channel) throw failure('not_found', 404);
      if (channel.ownerAccountId === owner) throw failure('invalid_action');
      await store.put('viewer-block', { id, ownerAccountId: owner, blockedId: channelId, name: channel.name }, { owner, parent: channelId });
    }
    res.json({ blocks: await blocks(owner) });
  }));
  router.delete('/account', route(async (req, res) => {
    const owner = requireAccount(req);
    if (String(req.session?.account?.id) !== String(owner)) throw failure('reauthentication_required', 403);
    if (req.body?.confirmation !== 'DELETE') throw failure('invalid_confirmation', 422);
    res.json({ deleted: true, ...await eraseAccount(store, owner) });
  }));
}
module.exports = { installAccountSafety, eraseAccount };
