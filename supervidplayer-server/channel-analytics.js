'use strict';

const { failure } = require('./supervidplayer-store');
const { authorizeChannel } = require('./channel-permissions');

function date(value, fallback) {
  if (!value) return fallback.toISOString().slice(0, 10);
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw failure('invalid_date');
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10) !== value) throw failure('invalid_date');
  return value;
}

function installChannelAnalytics(router, { store, db, requireAccount, route }) {
  router.get('/studio/analytics', route(async (req, res) => {
    const channel = req.query.channelId;
    await authorizeChannel(store, channel, requireAccount(req), 'analytics');
    const end = date(req.query.end, new Date());
    const start = date(req.query.start, new Date(Date.parse(end) - 27 * 86400000));
    if (end < start) throw failure('invalid_range');
    const period = ' FROM munetios_svp_records v JOIN munetios_svp_records e ON e.kind=\'view\' AND e.parent_id=v.id WHERE v.kind=\'video\' AND v.parent_id=? AND e.created_at>=? AND e.created_at<DATE_ADD(?, INTERVAL 1 DAY)';
    const count = `COUNT(*) AS views,COUNT(DISTINCT e.owner_id) AS viewers,
      SUM(COALESCE(JSON_EXTRACT(e.document,'$.watchSeconds'),0)) AS watchSeconds,
      AVG(JSON_EXTRACT(e.document,'$.watchSeconds')) AS averageSeconds,
      AVG(LEAST(100,100*JSON_EXTRACT(e.document,'$.mediaSeconds')/NULLIF(JSON_EXTRACT(v.document,'$.durationSeconds'),0))) AS averagePercentage`;
    const [daily] = await db.execute("SELECT DATE_FORMAT(e.created_at,'%Y-%m-%d') AS day," + count + period + ' GROUP BY day ORDER BY day', [channel, start, end]);
    const [[total]] = await db.execute('SELECT ' + count + period, [channel, start, end]);
    const growthQuery = `SELECT COUNT(CASE WHEN JSON_EXTRACT(document,'$.change')=1 THEN 1 END) AS gained,
      COUNT(CASE WHEN JSON_EXTRACT(document,'$.change')=-1 THEN 1 END) AS lost
      FROM munetios_svp_records WHERE kind='subscriptionEvent' AND parent_id=? AND created_at>=? AND created_at<DATE_ADD(?,INTERVAL 1 DAY)`;
    const [[growth]] = await db.execute(growthQuery,[channel,start,end]);
    const [traffic] = await db.execute(`SELECT JSON_UNQUOTE(JSON_EXTRACT(document,'$.source')) AS source,COUNT(*) AS impressions,
      COUNT(CASE WHEN JSON_UNQUOTE(JSON_EXTRACT(document,'$.clicked'))='true' THEN 1 END) AS clicks
      FROM munetios_svp_records WHERE kind='impression' AND parent_id=? AND created_at>=? AND created_at<DATE_ADD(?, INTERVAL 1 DAY) GROUP BY source`,[channel,start,end]);
    const [top] = await db.execute("SELECT v.id,JSON_UNQUOTE(JSON_EXTRACT(v.document,'$.title')) AS title,JSON_UNQUOTE(JSON_EXTRACT(v.document,'$.kind')) AS kind," + count + period + ' GROUP BY v.id,2,3 ORDER BY views DESC,v.id LIMIT 25',[channel,start,end]);
    const length = Date.parse(end) - Date.parse(start) + 86400000;
    const previousStart = new Date(Date.parse(start) - length).toISOString().slice(0,10);
    const previousEnd = new Date(Date.parse(start) - 86400000).toISOString().slice(0,10);
    const [[previous]] = await db.execute('SELECT ' + count + period, [channel, previousStart, previousEnd]);
    if (req.query.format === 'csv') {
      return res.attachment('channel-views.csv').type('text/csv').send('date,views,unique_viewers,watch_seconds,average_measured_seconds,average_measured_percentage\r\n' +
        daily.map(row => [row.day, Number(row.views), Number(row.viewers), Number(row.watchSeconds),row.averageSeconds,row.averagePercentage].join(',')).join('\r\n'));
    }
    res.json({ start, end, total, growth, traffic, top, previous: { start: previousStart, end: previousEnd, ...previous }, daily });
  }));
}
module.exports = { installChannelAnalytics };
