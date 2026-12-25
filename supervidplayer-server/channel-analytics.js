'use strict';

const { failure } = require('./supervidplayer-store');
const { authorizeChannel } = require('./channel-permissions');
const { acceptedOn } = require('./channel-collaborations');
const { watchingNow } = require('./supervidplayer-live');

// Studio analytics, all from records SuperVidPlayer already keeps (views, reactions, comments, follows, impressions).
// Only totals leave the server: never who watched, liked or disliked something.
//   GET /studio/analytics?channelId&start&end[&videoId][&publishedFrom&publishedBefore][&format=csv[&report=videos]]
//       publishedFrom and publishedBefore (ISO times) keep only the channel's videos published in between
//   GET /studio/realtime?channelId[&videoId]     all-time totals, the last 48 hours by hour, and top videos
//   GET /studio/shared-analytics?channelId       videos other channels made with this one and share analytics for
//   GET /studio/live-count?channelId[&videoId][&history=1|7|28|90|365]   small and quick, for the live counter; history adds the last
//       hour by minute (1), or that many days by day
const DAY = 86400000;

function date(value, fallback) {
  if (!value) return fallback.toISOString().slice(0, 10);
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw failure('invalid_date');
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10) !== value) throw failure('invalid_date');
  return value;
}
// A spreadsheet must read a title as text, never as a formula
const cell = value => {
  const text = String(value ?? '');
  return typeof value === 'number' ? text : '"' + (/^[\s]*[=+\-@\t\r]/.test(text) ? "'" : '') + text.replace(/"/g, '""') + '"';
};
const csv = rows => rows.map(row => row.map(cell).join(',')).join('\r\n');
function instant(value) {
  if (!value) return '';
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(value) || Number.isNaN(Date.parse(value))) throw failure('invalid_date');
  return new Date(value).toISOString();
}
// Likes out of all likes and dislikes, as a percentage with one decimal
const likeRatio = row => (row.likes + row.dislikes ? (100 * row.likes / (row.likes + row.dislikes)).toFixed(1) : '');
const number = value => Number(value) || 0;
const plain = value => (value === null || value === undefined || value === 'null' ? '' : String(value));

const sharedWith = (video, channelId) => video.collaboratorAnalytics === true && acceptedOn(video).some(item => item.channelId === channelId);

function installChannelAnalytics(router, { store, db, requireAccount, route, followerTotal }) {
  const PUBLISHED_AT = "JSON_UNQUOTE(JSON_EXTRACT(v.document,'$.publishedAt'))";
  const PUBLISHED = ` AND ${PUBLISHED_AT}<>'null' AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(v.document,'$.published')),'true')<>'false'`;
  async function scopeOf(req) {
    const channel = String(req.query.channelId || ''), videoId = String(req.query.videoId || '');
    await authorizeChannel(store, channel, requireAccount(req), 'analytics');
    const video = videoId ? await store.get('video', videoId) : null;
    // A collaborating channel sees this one video, and only while the video's owner shares its analytics
    const shared = Boolean(video && video.channelId !== channel && sharedWith(video, channel));
    if (videoId && (!video || video.channelId !== channel && !shared)) throw failure('not_found', 404);
    if (shared) return { channel: video.channelId, videoId, video, shared, only: ' AND v.id=?', args: [video.channelId, videoId] };
    if (videoId) return { channel, videoId, video, only: ' AND v.id=?', args: [channel, videoId] };
    const from = instant(req.query.publishedFrom), before = instant(req.query.publishedBefore);
    if (from && before && before <= from) throw failure('invalid_range');
    if (!from && !before) return { channel, videoId, video, only: '', args: [channel] };
    return { channel, videoId, video, published: true, only: PUBLISHED + (from ? ` AND ${PUBLISHED_AT}>=?` : '') + (before ? ` AND ${PUBLISHED_AT}<?` : ''), args: [channel, from, before].filter(Boolean) };
  }
  const RANGE = ' AND e.created_at>=? AND e.created_at<DATE_ADD(?, INTERVAL 1 DAY)';
  const from = kind => ` FROM munetios_svp_records v JOIN munetios_svp_records e ON e.kind='${kind}' AND e.parent_id=v.id WHERE v.kind='video' AND v.parent_id=?`;
  const DAY_OF = "DATE_FORMAT(e.created_at,'%Y-%m-%d')";
  const VIEWS = `COUNT(*) AS views,COUNT(DISTINCT e.owner_id) AS viewers,
    SUM(COALESCE(JSON_EXTRACT(e.document,'$.watchSeconds'),0)) AS watchSeconds,
    AVG(JSON_EXTRACT(e.document,'$.watchSeconds')) AS averageSeconds,
    AVG(LEAST(100,100*JSON_EXTRACT(e.document,'$.mediaSeconds')/NULLIF(JSON_EXTRACT(v.document,'$.durationSeconds'),0))) AS averagePercentage`;
  const REACTIONS = `COUNT(CASE WHEN JSON_UNQUOTE(JSON_EXTRACT(e.document,'$.reaction'))='like' THEN 1 END) AS likes,
    COUNT(CASE WHEN JSON_UNQUOTE(JSON_EXTRACT(e.document,'$.reaction'))='dislike' THEN 1 END) AS dislikes`;
  const GROWTH = `COUNT(CASE WHEN JSON_EXTRACT(e.document,'$.change')=1 THEN 1 END) AS gained,
    COUNT(CASE WHEN JSON_EXTRACT(e.document,'$.change')=-1 THEN 1 END) AS lost`;
  const IMPRESSIONS = `COUNT(*) AS impressions,COUNT(CASE WHEN JSON_UNQUOTE(JSON_EXTRACT(e.document,'$.clicked'))='true' THEN 1 END) AS clicks`;
  const ON_CHANNEL = kind => ` FROM munetios_svp_records e WHERE e.kind='${kind}' AND e.parent_id=?`;
  // Impressions are kept under the channel, with their video's id inside
  const IMPRESSION_VIDEO = "JSON_UNQUOTE(JSON_EXTRACT(e.document,'$.videoId'))";
  function impressionsIn(scope) {
    if (scope.videoId) return { only: ` AND ${IMPRESSION_VIDEO}=?`, args: scope.args };
    if (!scope.published) return { only: '', args: scope.args };
    return { only: ` AND ${IMPRESSION_VIDEO} IN (SELECT v.id FROM munetios_svp_records v WHERE v.kind='video' AND v.parent_id=?${scope.only})`, args: [scope.channel, ...scope.args] };
  }
  const rowsOf = async (sql, values) => (await db.execute(sql, values))[0];

  const shape = row => ({
    views: number(row.views), viewers: number(row.viewers), watchSeconds: number(row.watchSeconds),
    averageSeconds: row.averageSeconds == null ? null : Number(row.averageSeconds), averagePercentage: row.averagePercentage == null ? null : Number(row.averagePercentage),
    likes: number(row.likes), dislikes: number(row.dislikes), comments: number(row.comments),
    impressions: number(row.impressions), clicks: number(row.clicks), gained: number(row.gained), lost: number(row.lost),
  });
  // One set of figures, whole (group '') or by day or video
  async function figures(scope, start, end, group) {
    const by = group ? { day: { views: DAY_OF, impressions: DAY_OF }, video: { views: 'v.id', impressions: IMPRESSION_VIDEO } }[group] : null;
    const select = (kind, fields) => rowsOf('SELECT ' + (by ? by.views + ' AS bucket,' : '') + fields + from(kind) + scope.only + RANGE + (by ? ' GROUP BY bucket' : ''), [...scope.args, start, end]);
    const seen = impressionsIn(scope);
    const [views, reactions, comments, impressions, growth] = await Promise.all([
      select('view', VIEWS), select('reaction', REACTIONS), select('video-comment', 'COUNT(*) AS comments'),
      rowsOf('SELECT ' + (by ? by.impressions + ' AS bucket,' : '') + IMPRESSIONS + ON_CHANNEL('impression') + seen.only + RANGE + (by ? ' GROUP BY bucket' : ''), [...seen.args, start, end]),
      // Follows belong to the channel, not to one video or some of them
      scope.videoId || scope.published || group === 'video' ? [] : rowsOf('SELECT ' + (by ? DAY_OF + ' AS bucket,' : '') + GROWTH + ON_CHANNEL('subscriptionEvent') + RANGE + (by ? ' GROUP BY bucket' : ''), [scope.channel, start, end]),
    ]);
    const merged = new Map();
    for (const row of [...views, ...reactions, ...comments, ...impressions, ...growth]) {
      const key = by ? String(row.bucket) : '';
      const { bucket, ...values } = row;
      merged.set(key, Object.assign(merged.get(key) || {}, values));
    }
    return by ? new Map([...merged].map(([key, row]) => [key, shape(row)])) : shape(merged.get('') || {});
  }
  async function videoFacts(channel, ids) {
    if (!ids.length) return new Map();
    const field = name => "JSON_UNQUOTE(JSON_EXTRACT(document,'$." + name + "')) AS " + name;
    const [rows] = await db.execute('SELECT id,' + ['title', 'kind', 'thumbnail', 'thumbnailUrl', 'publishedAt', 'durationSeconds'].map(field).join(',') + " FROM munetios_svp_records WHERE kind='video' AND parent_id=?", [channel]);
    const wanted = new Set(ids);
    return new Map(rows.filter(row => wanted.has(String(row.id))).map(row => [String(row.id), {
      id: String(row.id), title: plain(row.title), kind: plain(row.kind) || 'video', thumbnail: plain(row.thumbnail) || plain(row.thumbnailUrl) || null,
      publishedAt: plain(row.publishedAt) || null, durationSeconds: number(plain(row.durationSeconds)),
    }]));
  }
  async function videoRows(scope, start, end) {
    const byVideo = await figures(scope, start, end, 'video');
    // Asked for by publish date, a video is listed even if nothing happened on it in the period
    if (scope.published) for (const row of await rowsOf("SELECT v.id FROM munetios_svp_records v WHERE v.kind='video' AND v.parent_id=?" + scope.only, scope.args)) if (!byVideo.has(String(row.id))) byVideo.set(String(row.id), shape({}));
    const facts = await videoFacts(scope.channel, [...byVideo.keys()]);
    return [...byVideo].filter(([id]) => facts.has(id)).map(([id, row]) => ({ ...facts.get(id), ...row }))
      .sort((a, b) => b.views - a.views || String(a.id).localeCompare(String(b.id)));
  }
  // How long viewers stayed: seconds watched in each tenth of the video, against everyone whose time was measured
  async function retention(scope, start, end) {
    const duration = number(scope.video?.durationSeconds);
    if (!duration) return null;
    const tenths = Array.from({ length: 10 }, (_, index) => `SUM(COALESCE(JSON_EXTRACT(e.document,'$.retention[${index}]'),0)) AS t${index}`).join(',');
    const [row] = await rowsOf("SELECT COUNT(JSON_EXTRACT(e.document,'$.watchSeconds')) AS measured," + tenths + from('view') + scope.only + RANGE, [...scope.args, start, end]);
    const measured = number(row.measured);
    if (!measured) return null;
    return { measured, durationSeconds: duration, shares: Array.from({ length: 10 }, (_, index) => number(row['t' + index]) / (measured * duration / 10)) };
  }
  async function audience(scope, start, end) {
    const [[people], [followers], hours] = await Promise.all([
      // Returning: watched before this period too. New: first watched during it.
      rowsOf('SELECT COUNT(*) AS viewers,COUNT(CASE WHEN g.first_seen<? THEN 1 END) AS returning_viewers FROM (SELECT e.owner_id,MIN(e.created_at) AS first_seen' + from('view') + scope.only +
        ' AND e.created_at<DATE_ADD(?, INTERVAL 1 DAY) GROUP BY e.owner_id HAVING MAX(e.created_at)>=?) g', [start, ...scope.args, end, start]),
      // People who follow the channel now ("account:<id>" viewers, and guests by their browser's id)
      rowsOf(`SELECT COUNT(*) AS views,COUNT(CASE WHEN EXISTS (SELECT 1 FROM munetios_svp_records f WHERE f.kind='follow' AND f.owner_id=SUBSTR(e.owner_id,9) AND f.parent_id=v.parent_id)
        OR EXISTS (SELECT 1 FROM munetios_svp_records f WHERE f.kind='guest-follow' AND f.owner_id=e.owner_id AND f.parent_id=v.parent_id) THEN 1 END) AS from_followers` + from('view') + scope.only + RANGE, [...scope.args, start, end]),
      // Weekday (0 = Sunday) and hour, in UTC; Studio moves them to the creator's time zone
      rowsOf("SELECT DATE_FORMAT(e.created_at,'%w') AS weekday,DATE_FORMAT(e.created_at,'%H') AS hour,COUNT(*) AS views" + from('view') + scope.only + RANGE + ' GROUP BY weekday,hour', [...scope.args, start, end]),
    ]);
    const returning = number(people.returning_viewers), fromFollowers = number(followers.from_followers);
    return {
      newViewers: number(people.viewers) - returning, returningViewers: returning,
      followerViews: fromFollowers, otherViews: number(followers.views) - fromFollowers,
      hours: hours.map(row => ({ weekday: number(row.weekday), hour: number(row.hour), views: number(row.views) })),
    };
  }

  router.get('/studio/analytics', route(async (req, res) => {
    const scope = await scopeOf(req);
    const end = date(req.query.end, new Date());
    const start = date(req.query.start, new Date(Date.parse(end) - 27 * DAY));
    if (end < start) throw failure('invalid_range');
    if (req.query.format === 'csv' && req.query.report === 'videos') {
      const rows = await videoRows(scope, start, end);
      return res.attachment('channel-videos.csv').type('text/csv').send(csv([
        ['video_id', 'title', 'views', 'unique_viewers', 'watch_seconds', 'average_measured_seconds', 'average_measured_percentage', 'impressions', 'clicks', 'likes', 'dislikes', 'comments', 'like_ratio_percentage', 'published_at'],
        ...rows.map(row => [row.id, row.title, row.views, row.viewers, row.watchSeconds, row.averageSeconds, row.averagePercentage, row.impressions, row.clicks, row.likes, row.dislikes, row.comments, likeRatio(row) && Number(likeRatio(row)), row.publishedAt || '']),
      ]));
    }
    const daily = [...await figures(scope, start, end, 'day')].map(([day, row]) => ({ day, ...row })).sort((a, b) => a.day.localeCompare(b.day));
    if (req.query.format === 'csv') {
      return res.attachment('channel-views.csv').type('text/csv').send('date,views,unique_viewers,watch_seconds,average_measured_seconds,average_measured_percentage,likes,dislikes,comments,impressions,clicks,followers_gained,followers_lost,like_ratio_percentage\r\n' +
        daily.map(row => [row.day, row.views, row.viewers, row.watchSeconds, row.averageSeconds, row.averagePercentage, row.likes, row.dislikes, row.comments, row.impressions, row.clicks, row.gained, row.lost, likeRatio(row)].join(',')).join('\r\n'));
    }
    const length = Date.parse(end) - Date.parse(start) + DAY;
    const previousStart = new Date(Date.parse(start) - length).toISOString().slice(0,10);
    const previousEnd = new Date(Date.parse(start) - DAY).toISOString().slice(0,10);
    const seen = impressionsIn(scope);
    const [total, previous, traffic, top, people, kept, followerCount] = await Promise.all([
      figures(scope, start, end, ''), figures(scope, previousStart, previousEnd, ''),
      rowsOf("SELECT JSON_UNQUOTE(JSON_EXTRACT(e.document,'$.source')) AS source," + IMPRESSIONS + ON_CHANNEL('impression') + seen.only + RANGE + ' GROUP BY source', [...seen.args, start, end]),
      videoRows(scope, start, end), audience(scope, start, end), scope.videoId ? retention(scope, start, end) : null, scope.shared ? null : followerTotal(scope.channel),
    ]);
    res.json({
      start, end, total, growth: { gained: total.gained, lost: total.lost }, traffic, top, daily, audience: people, retention: kept, followerCount,
      previous: { start: previousStart, end: previousEnd, ...previous },
      video: scope.video ? (await videoFacts(scope.channel, [scope.videoId])).get(scope.videoId) || null : null,
    });
  }));

  // All-time counts as viewers see them, plus who is watching right now
  async function counts(scope) {
    const [rows] = await db.execute(`SELECT v.id,JSON_EXTRACT(v.document,'$.viewCount') AS views,JSON_EXTRACT(v.document,'$.likeCount') AS likes,JSON_EXTRACT(v.document,'$.dislikeCount') AS dislikes
      FROM munetios_svp_records v WHERE v.kind='video' AND v.parent_id=?` + scope.only, scope.args);
    const sum = name => rows.reduce((total, row) => total + number(row[name]), 0);
    return { followers: scope.shared ? null : await followerTotal(scope.channel), views: sum('views'), likes: sum('likes'), dislikes: sum('dislikes'), watching: watchingNow(rows.map(row => String(row.id))) };
  }
  // The counts at the start of each of the last 60 minutes, or at this hour on each of the last days, worked back from now.
  // A reaction that was taken back is gone, and who was watching isn't recorded
  const COUNT_DAYS = new Set(['7', '28', '90', '365']);
  async function countHistory(scope, now, at, days) {
    const unit = days ? 3600000 : 60000, step = days ? 24 : 1, steps = days || 60;
    const first = Math.floor(at.getTime() / unit) * unit - (days ? days * DAY : 59 * unit), since = new Date(first);
    const BUCKET = `SUBSTR(e.created_at,1,${days ? 13 : 16}) AS bucket,`;
    const [views, reactions, growth] = await Promise.all([
      rowsOf('SELECT ' + BUCKET + 'COUNT(*) AS views' + from('view') + scope.only + ' AND e.created_at>=? GROUP BY bucket', [...scope.args, since]),
      rowsOf('SELECT ' + BUCKET + REACTIONS + from('reaction') + scope.only + ' AND e.created_at>=? GROUP BY bucket', [...scope.args, since]),
      now.followers === null ? [] : rowsOf('SELECT ' + BUCKET + GROWTH + ON_CHANNEL('subscriptionEvent') + ' AND e.created_at>=? GROUP BY bucket', [scope.channel, since]),
    ]);
    const buckets = new Map();
    for (const row of [...views, ...reactions, ...growth]) { const key = String(row.bucket).replace('T', ' '); buckets.set(key, Object.assign(buckets.get(key) || {}, row)); }
    const count = { followers: now.followers, views: now.views, likes: now.likes, dislikes: now.dislikes }, points = [];
    for (let index = Math.floor((at.getTime() - first) / unit); index >= 0; index--) {
      const start = new Date(first + index * unit).toISOString(), row = buckets.get(start.slice(0, days ? 13 : 16).replace('T', ' ')) || {};
      if (count.followers !== null) count.followers = Math.max(0, count.followers - number(row.gained) + number(row.lost));
      for (const name of ['views', 'likes', 'dislikes']) count[name] = Math.max(0, count[name] - number(row[name]));
      if (index % step === 0 && index / step < steps) points.unshift({ at: start, ...count });
    }
    return points;
  }
  router.get('/studio/shared-analytics', route(async (req, res) => {
    const channel = String(req.query.channelId || '');
    await authorizeChannel(store, channel, requireAccount(req), 'analytics');
    const [rows] = await db.execute("SELECT id FROM munetios_svp_records WHERE kind='video' AND JSON_UNQUOTE(JSON_EXTRACT(document,'$.collaboratorAnalytics'))='true' AND LOCATE(?,JSON_EXTRACT(document,'$.collaborators'))>0 ORDER BY created_at DESC,id DESC", [channel]);
    const videos = [];
    for (const row of rows) {
      const video = await store.get('video', row.id);
      const owner = video && sharedWith(video, channel) ? await store.get('channel', video.channelId) : null;
      if (!owner || owner.deletedAt) continue;
      videos.push({ id: String(video.id), title: video.title || '', kind: video.kind || 'video', thumbnail: video.thumbnail || video.thumbnailUrl || null, channelName: owner.name, views: number(video.viewCount), likes: number(video.likeCount) });
    }
    res.set('Cache-Control', 'private, no-store').json({ videos });
  }));
  router.get('/studio/live-count', route(async (req, res) => {
    const scope = await scopeOf(req), now = await counts(scope), at = new Date(), history = String(req.query.history || '');
    if (history && history !== '1' && !COUNT_DAYS.has(history)) throw failure('invalid_range');
    res.set('Cache-Control', 'private, no-store').json({ ...now, at: at.toISOString(), ...(history ? { history: await countHistory(scope, now, at, history === '1' ? 0 : Number(history)) } : {}) });
  }));
  router.get('/studio/realtime', route(async (req, res) => {
    const scope = await scopeOf(req);
    const hour = 3600000, first = (Math.floor(Date.now() / hour) - 47) * hour;
    const since = [...scope.args, new Date(first)];
    const [now, hourly, byVideo, [comments]] = await Promise.all([
      counts(scope),
      rowsOf("SELECT DATE_FORMAT(e.created_at,'%Y-%m-%d %H') AS bucket,COUNT(*) AS views" + from('view') + scope.only + ' AND e.created_at>=? GROUP BY bucket', since),
      rowsOf('SELECT v.id,COUNT(*) AS views' + from('view') + scope.only + ' AND e.created_at>=? GROUP BY v.id', since),
      rowsOf('SELECT COUNT(*) AS total' + from('video-comment') + scope.only, scope.args),
    ]);
    const found = new Map(hourly.map(row => [row.bucket, number(row.views)]));
    const hours = Array.from({ length: 48 }, (_, index) => { const at = new Date(first + index * hour).toISOString(); return { at, views: found.get(at.slice(0, 13).replace('T', ' ')) || 0 }; });
    const facts = await videoFacts(scope.channel, byVideo.map(row => String(row.id)));
    const top = byVideo.filter(row => facts.has(String(row.id))).map(row => ({ ...facts.get(String(row.id)), views: number(row.views) })).sort((a, b) => b.views - a.views || a.id.localeCompare(b.id));
    res.set('Cache-Control', 'private, no-store').json({ ...now, comments: number(comments.total), hours, recentViews: hours.reduce((total, item) => total + item.views, 0), top });
  }));
}
module.exports = { installChannelAnalytics };
