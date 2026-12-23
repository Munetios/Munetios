function installWatching(router, { store, route, requireAccount, video, text, key, failure }) {
  router.get('/moments', route(async (req, res) => {
    const owner = requireAccount(req);
    const resource = await video(req.query.videoId, req);
    const moments = (await all('moment', { owner, parent: resource.id })).filter(moment => moment.videoId === resource.id);
    res.json({ moments: moments.sort((a, b) => a.time - b.time) });
  }));
  router.post('/moments', route(async (req, res) => {
    const owner = requireAccount(req), body = req.body || {};
    const resource = await video(body.videoId, req);
    const time = Math.round(body.time * 10) / 10;
    if (typeof body.time !== 'number' || !Number.isFinite(time) || time < 0 || !Number.isFinite(resource.durationSeconds) || time >= resource.durationSeconds) throw failure('invalid_moment', 422);
    const moment = { id: key(owner, resource.id, time), ownerAccountId: owner, videoId: resource.id, time, name: text(body.name, 120) };
    await store.put('moment', moment, { owner, parent: resource.id });
    res.json({ moment });
  }));
  router.delete('/moments', route(async (req, res) => {
    const owner = requireAccount(req);
    const moment = await store.requireOwned('moment', req.query.id, owner);
    await store.remove('moment', moment.id);
    res.json({ ok: true });
  }));

  async function all(kind, options) {
    const result = [];
    let cursor = '';
    for (;;) {
      const rows = await store.list(kind, { ...options, cursor, limit: 1000 });
      result.push(...rows);
      if (rows.length < 1000) return result;
      cursor = rows.at(-1).id;
    }
  }
  const count = value => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;
  const published = value => value.published === true || (value.published !== false && Boolean(value.publishedAt));
  router.get('/creator-dashboard', route(async (req, res) => {
    const owner = requireAccount(req);
    const channelId = req.query.channelId || '';
    const channels = channelId ? [(await require('./channel-permissions').authorizeChannel(store, channelId, owner, 'analytics')).channel] : await all('channel', { owner });
    const scope = " FROM munetios_svp_records WHERE kind='video' AND " + (channelId ? "parent_id=?" : "owner_id=?");
    const params = [channelId || owner];
    const field = name => "JSON_UNQUOTE(JSON_EXTRACT(document,'$." + name + "'))";
    const views = "COALESCE(" + field('viewCount') + ",0)+0", likes = "COALESCE(" + field('likeCount') + ",0)+0";
    const [[totals]] = await store.db.execute('SELECT COUNT(*) AS videos,SUM('+views+') AS views,SUM('+likes+') AS likes'+scope, params);
    const followerCounts = await Promise.all(channels.map(channel => store.count('follow', { parent: channel.id })));
    const summary = { videos: Number(totals.videos), views: Number(totals.views), likes: Number(totals.likes), followers: followerCounts.reduce((sum,value) => sum+value,0) };
    let filter = scope;
    const query = text(req.query.q, 200).trim().toLowerCase();
    if (query) {
      filter += ' AND LOCATE(?,LOWER(' + field('title') + '))>0';
      params.push(query);
    }
    const state = req.query.state;
    if (state === 'published' || state === 'draft') {
      const isPublished = "COALESCE(" + field('published') + ",IF(" + field('publishedAt') + " IS NULL,'false','true'))='true'";
      filter += ' AND ' + (state === 'draft' ? 'NOT (' + isPublished + ')' : '(' + isPublished + ')');
    }
    const [[result]] = await store.db.execute('SELECT COUNT(*) AS total'+filter,params);
    const total = Number(result.total), pages = Math.max(1,Math.ceil(total/50));
    const page = Math.min(pages, Math.max(1, Math.floor(Number(req.query.page) || 1)));
    const sort = req.query.sort === 'views' ? views : req.query.sort === 'likes' ? likes : "COALESCE("+field('publishedAt')+","+field('createdAt')+")";
    const [rows] = await store.db.query('SELECT document'+filter+' ORDER BY '+sort+' DESC,id ASC LIMIT 50 OFFSET ?', [...params, (page - 1)*50]);
    const filtered = rows.map(row => typeof row.document === 'string' ? JSON.parse(row.document) : row.document).map(value => ({
      description: value.description || '', category: value.category || '', tags: value.tags || [], publishAt: value.publishAt || null,
      id: value.id, channelId: value.channelId, title: value.title || '', thumbnail: value.thumbnail || value.thumbnailUrl || null,
      visibility: value.visibility, status: value.status, published: published(value), kind: value.kind || 'video',
      viewCount: count(value.viewCount), likeCount: count(value.likeCount), publishedAt: value.publishedAt || null,
      descriptionReady: Boolean(text(value.description)), captionsReady: Boolean(value.captions?.length), chaptersReady: Boolean(value.chapters?.length),
    }));
    res.json({ summary, channels: channels.map(value => ({ id: value.id, name: value.name })), videos: filtered, page, pages, total });
  }));
}
module.exports = { installWatching };
