'use strict';

const { createHash } = require('node:crypto');

const guestFollowDays = 30;

async function notifySubscribers(connection, kind, item) {
  if (!['video','post'].includes(kind) || item.notificationSent || item.published === false || item.notifyFollowers === false ||
      !['public','scheduled','followers_only'].includes(item.visibility) || item.visibility === 'scheduled' && item.scheduledVisibility === 'unlisted' || (kind === 'post' || item.visibility === 'scheduled') && Date.parse(item.publishAt) > Date.now() ||
      kind === 'video' && !(item.status === 'ready' || item.kind === 'live' && item.status === 'live')) return;
  const setting = kind === 'post' ? 'posts' : 'uploads';
  const type = kind === 'video' && item.kind === 'short' ? 'short' : kind;
  const prefix = kind + ':' + item.id + ':';
  const now = new Date().toISOString();
  // Followers to tell, then one notification each. The id is SHA-256(prefix + follow id), so a repeat run adds nothing.
  const [followers] = await connection.execute(`SELECT f.kind, f.id, f.owner_id FROM munetios_svp_records f
    LEFT JOIN munetios_svp_records s ON f.kind='follow' AND s.kind='settings' AND s.id=f.owner_id
    WHERE f.parent_id=? AND f.kind IN ('follow','guest-follow') AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(f.document,'$.level')),'few') <> 'none'
    AND ((f.kind='follow' AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(s.document,?)),'true') <> 'false')
      OR (f.kind='guest-follow' AND ? AND f.updated_at >= DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL ? DAY)))`,
    [item.channelId, '$.notifications.' + setting,
      item.visibility !== 'followers_only' && !(item.visibility === 'scheduled' && item.scheduledVisibility === 'followers_only') &&
        !item.familyOnly && !item.familyId, guestFollowDays]);
  for (let start = 0; start < followers.length; start += 200) {
    const rows = followers.slice(start, start + 200).map(follower => {
      const id = createHash('sha256').update(prefix + follower.id).digest('hex');
      const document = { id, type, [kind + 'Id']: item.id, channelId: item.channelId, read: false, createdAt: now };
      return [follower.kind === 'guest-follow' ? 'guest-notification' : 'notification', id, follower.owner_id, item.channelId, JSON.stringify(document)];
    });
    await connection.execute('INSERT INTO munetios_svp_records (kind,id,owner_id,parent_id,document) VALUES ' + rows.map(() => '(?,?,?,?,?)').join(',') +
      ' ON DUPLICATE KEY UPDATE id=VALUES(id)', rows.flat());
  }
  item.notificationSent = true;
}
async function schedulePublication(store, connection, kind, item) {
  if (item.visibility !== 'scheduled' || !Number.isFinite(Date.parse(item.publishAt))) return;
  const date = new Date(item.publishAt).toISOString();
  await store.put('scheduled-publication', { id: date + ':' + kind + ':' + item.id,
    kind, itemId: item.id, publishAt: date, channelId: item.channelId }, {}, connection);
}

async function publishDue(store) {
  const [jobs] = await store.db.execute("SELECT id FROM munetios_svp_records WHERE kind='scheduled-publication' AND id<=? ORDER BY id LIMIT 50",[new Date().toISOString()+'~']);
  for (const {id} of jobs) await store.transaction(async connection => {
    const job = await store.get('scheduled-publication',id,connection,true);
    if (!job) return;
    const item = await store.get(job.kind,job.itemId,connection,true);
    if (item?.visibility === 'scheduled' && Date.parse(item.publishAt) === Date.parse(job.publishAt)) {
      item.visibility = job.kind === 'video' && ['public','unlisted','followers_only'].includes(item.scheduledVisibility) ? item.scheduledVisibility : 'public';
      if (job.kind === 'video') { item.visibilityChoice = item.visibility; item.published = true; }
      item.publishedAt = job.publishAt;
      await notifySubscribers(connection, job.kind,item);
      await store.put(job.kind,item,{},connection);
    }
    await store.remove('scheduled-publication',id,connection);
  });
}

function startPublisher(store) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await store.ready(); await publishDue(store); }
    catch (error) { console.error('SuperVidPlayer scheduled publication:',error.code || error.name); }
    finally { running = false; }
  },15000);
  timer.unref();
}
module.exports = { notifySubscribers,schedulePublication,publishDue,startPublisher,guestFollowDays };
