'use strict';

const { key, failure } = require('./supervidplayer-store');

// The 8 roles a channel can grant (the primary owner has every right). 'captions' covers subtitles and their editor;
// a subtitle editor sees the channel's videos only to work on their captions.
const rights = {
  owner: ['profile', 'content', 'publish', 'remove', 'analytics', 'revenue', 'moderate', 'permissions', 'captions'],
  manager: ['profile', 'content', 'publish', 'remove', 'analytics', 'revenue', 'moderate', 'captions'],
  editor: ['content', 'publish', 'analytics', 'revenue', 'captions'],
  limitedEditor: ['content', 'publish', 'analytics', 'captions'],
  subtitleEditor: ['captions'],
  viewer: ['analytics', 'revenue'],
  limitedViewer: ['analytics'],
  moderator: ['moderate'],
};
const allRights = [...new Set(Object.values(rights).flat())];
const rightsOf = role => role === 'primaryOwner' ? allRights : Object.hasOwn(rights, role) ? rights[role] : [];

async function authorizeChannel(store, channelId, accountId, permission, connection) {
  if (!accountId) throw failure('unauthorized', 401);
  const channel = await store.get('channel', channelId, connection);
  if (!channel || channel.deletedAt) throw failure('not_found', 404);
  const role = channel.ownerAccountId === accountId ? 'primaryOwner' :
    (await store.get('channel-role', key(channelId, accountId), connection))?.role;
  if (role !== 'primaryOwner' && (!Object.hasOwn(rights, role) || permission && !rights[role].includes(permission))) throw failure('forbidden', 403);
  if ((channel.status === 'suspended' || Date.parse(channel.restrictedUntil) > Date.now()) && ['content', 'publish', 'profile'].includes(permission)) throw failure('channel_restricted', 403);
  return { channel, role };
}

// Account lookups: MySQL on a full server; the container gets them from the account Worker (see container/server.js)
function databaseAccounts(db) {
  return {
    async emails(ids) {
      if (!ids.length || !db) return new Map();
      const [rows] = await db.query('SELECT id, email FROM munetios_accounts WHERE id IN (?)', [ids]);
      return new Map(rows.map(row => [String(row.id), row.email]));
    },
    async idForEmail(email) {
      const [[account]] = await db.execute('SELECT id FROM munetios_accounts WHERE email=?', [email]);
      return account ? String(account.id) : null;
    },
  };
}

function installChannelPermissions(router, { store, route, requireAccount, db, accounts = databaseAccounts(db) }) {
  router.post('/channel/transfer', route(async (req, res) => {
    const actor = requireAccount(req);
    if (String(req.session?.account?.id) !== String(actor)) throw failure('reauthentication_required', 403);
    const { channelId, action, memberId } = req.body || {};
    await store.transaction(async connection => {
      const channel = await store.get('channel', channelId, connection, true);
      if (!channel || channel.deletedAt) throw failure('not_found', 404);
      const primary = channel.ownerAccountId;
      if (action === 'offer') {
        if (actor !== primary || memberId === primary) throw failure('forbidden', 403);
        const member = await store.get('channel-role', key(channelId, memberId), connection);
        if (member?.role !== 'owner') throw failure('owner_required', 422);
        await store.put('channel-transfer', { id: channelId, channelId, from: primary, to: memberId, expiresAt: new Date(Date.now() + 86400000).toISOString() }, { owner: memberId, parent: channelId }, connection);
        await store.put('notification', { id: key('transfer', channelId, memberId), ownerAccountId: memberId, channelId, type: 'transfer', read: false }, { owner: memberId }, connection);
      } else {
        const offer = await store.get('channel-transfer', channelId, connection);
        if (!offer || offer.from !== primary || (actor !== offer.to && actor !== primary)) throw failure('forbidden', 403);
        if (action === 'accept') {
          const member = await store.get('channel-role', key(channelId, actor), connection);
          if (offer.to !== actor || member?.role !== 'owner' || Date.parse(offer.expiresAt) <= Date.now()) throw failure('transfer_unavailable', 403);
          channel.ownerAccountId = actor;
          await store.put('channel', channel, { owner: actor }, connection);
          await store.remove('channel-role', key(channelId, actor), connection);
          await store.remove('follow', key(actor, channelId), connection);
          await store.put('channel-role', { id: key(channelId, primary), channelId, memberId: primary, role: 'owner' }, { owner: primary, parent: channelId }, connection);
          await connection.execute("UPDATE munetios_svp_records SET owner_id=?, document=JSON_SET(document,'$.ownerAccountId',?) WHERE kind IN ('video','post','playlist') AND parent_id=? AND owner_id=?", [actor, actor, channelId, primary]);
        } else if (action !== 'cancel') throw failure('invalid_action');
        await store.remove('channel-transfer', channelId, connection);
      }
      await store.put('channel-audit', { actor, target: memberId || actor, channelId, action: 'transfer-' + action }, { parent: channelId }, connection, true);
    });
    res.json({ success: true });
  }));
  router.get('/channel/permissions', route(async (req, res) => {
    const id = req.query.channelId;
    const { role } = await authorizeChannel(store, id, requireAccount(req), 'permissions');
    const [members, invites] = await Promise.all(['channel-role', 'channel-invite'].map(kind => store.list(kind, { parent: id, limit: 1000 })));
    const offer = await store.get('channel-transfer', id);
    const transfer = offer && Date.parse(offer.expiresAt) > Date.now() && (role === 'primaryOwner' || offer.to === req.svpAccount)
      ? { recipient: offer.to, canAccept: offer.to === req.svpAccount } : null;
    const pending = invites.filter(invite => Date.parse(invite.expiresAt) > Date.now());
    // Studio shows who each member is: the email they were invited with
    const ids = [...new Set([...members, ...pending].map(item => String(item.memberId)).filter(Boolean))];
    const emails = await accounts.emails(ids);
    const withEmail = item => ({ ...item, email: emails.get(String(item.memberId)) || '' });
    res.json({ role, members: members.map(withEmail), transfer, invites: pending.map(withEmail), roles: Object.keys(rights) });
  }));
  router.get('/channel/invitations', route(async (req, res) => {
    const invites = await store.list('channel-invite', { owner: requireAccount(req), limit: 1000 });
    res.json({ invites: invites.filter(invite => Date.parse(invite.expiresAt) > Date.now()) });
  }));
  router.post('/channel/permissions', route(async (req, res) => {
    const actor = requireAccount(req);
    const { channelId, action, role, email } = req.body || {};
    let target = req.body?.memberId;
    if (action === 'accept' || action === 'decline') target = actor;
    if (!['accept','decline','invite','revoke','cancel','change'].includes(action)) throw failure('invalid_action');
    if (action === 'invite') {
      await authorizeChannel(store, channelId, actor, 'permissions');
      if (typeof email !== 'string' || email.length > 254) throw failure('invalid_email');
      await store.limitAction(actor, 'channel-invite', 30, 3600);
      const account = await accounts.idForEmail(email.trim().toLowerCase());
      if (!account) throw failure('account_unavailable', 404);
      target = account;
    }
    if (typeof target !== 'string' || !target) throw failure('invalid_member');
    const id = key(channelId, target);
    await store.transaction(async connection => {
      const channel = await store.get('channel', channelId, connection, true);
      if (!channel || channel.deletedAt) throw failure('not_found', 404);
      if (target === channel.ownerAccountId) throw failure('primary_owner', 403);
      const invitation = await store.get('channel-invite', id, connection);
      const membership = await store.get('channel-role', id, connection);
      if (action === 'accept' || action === 'decline') {
        if (!invitation || invitation.memberId !== actor || Date.parse(invitation.expiresAt) <= Date.now()) throw failure('invitation_unavailable', 404);
        if (action === 'accept') await store.put('channel-role', { id, memberId: actor, channelId, role: invitation.role }, { owner: actor, parent: channelId }, connection, true);
        await store.remove('channel-invite', id, connection);
      } else {
        const manager = await authorizeChannel(store, channelId, actor, 'permissions', connection);
        if (manager.role !== 'primaryOwner' && [role, membership?.role, invitation?.role].includes('owner')) throw failure('forbidden', 403);
        if (action === 'revoke' || action === 'cancel') {
          await store.remove(action === 'revoke' ? 'channel-role' : 'channel-invite', id, connection);
        } else {
          if (!Object.hasOwn(rights, role)) throw failure('invalid_role');
          const invite = action === 'invite';
          if (invite && membership || !invite && !membership) throw failure('invalid_membership', 409);
          const record = { id, channelId, memberId: target, role };
          if (invite) {
            record.channelName = channel.name;
            record.expiresAt = new Date(Date.now() + 7 * 86400000).toISOString();
          }
          await store.put(invite ? 'channel-invite' : 'channel-role', record, { parent: channelId, owner: target }, connection);
          if (invite) await store.put('notification', { id: key('invite', id), type: 'channel-invite', ownerAccountId: target, channelId, read: false }, { owner: target }, connection);
        }
      }
      await store.put('channel-audit', { channelId, actor, target, action, role }, { parent: channelId }, connection, true);
    });
    res.json({ success: true });
  }));
}
module.exports = { authorizeChannel, installChannelPermissions, rights, rightsOf };
