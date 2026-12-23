'use strict';
const catalog = require('../supervidplayer/games/catalog.json');
const byId = new Map(catalog.map(game => [game.id, game]));
const normalize = value => String(value || '').normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const byName = new Map(catalog.flatMap(game => [game.title, ...(game.aliases || [])].map(name => [normalize(name), game])));
const find = value => value == null || !String(value).trim() ? null : byId.get(String(value)) || byName.get(normalize(value)) || null;
const forVideo = video => find(video.gameId) || find(video.gameTitle) || (video.gameDetection?.state === 'recognized' ? find(video.gameDetection.gameId) : null);
function candidates(title) {
  const normalized = ' ' + normalize(title) + ' ';
  return catalog.filter(game => [game.title, ...(game.aliases || [])].some(name => normalize(name).length >= 4 && normalized.includes(' ' + normalize(name) + ' '))).sort((a, b) => b.title.length - a.title.length);
}
const allowed = (game, mode) => mode === 'off' || (Number.isFinite(game.minimumAge) && game.minimumAge < (mode === 'strict' ? 16 : 18));
function installGames(router, { store, route, requireAccount, failure, key, feed, gameSafety = async () => "off" }) {
  const requireGame = async req => { const game = find(req.params.id); if (!game || !allowed(game, await gameSafety(req))) throw failure('not_found', 404); return game; };
  router.get('/games', route(async (req, res) => {
    const needle = normalize(req.query.q), offset = Math.max(0, Number(req.query.cursor) || 0), size = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
    const mode = await gameSafety(req);
    const matches = catalog.filter(game => allowed(game, mode)).filter(game => normalize([game.title, ...(game.aliases || [])].join(' ')).includes(needle));
    res.json({ games: matches.slice(offset, offset + size), total: matches.length, nextCursor: offset + size < matches.length ? String(offset + size) : null });
  }));
  router.get('/games/:id', route(async (req, res) => {
    const game = await requireGame(req);
    res.json({ game, following: Boolean(req.svpAccount && await store.get('game-follow', key(req.svpAccount, game.id))), followers: await store.count('game-follow', { parent: game.id }) });
  }));
  router.get('/games/:id/videos', route(async (req, res) => {
    const game = await requireGame(req);
    const result = await feed(req, { game: game.id, search: true, tab: req.query.tab === "shorts" ? "shorts" : "videos" });
    res.json({ ...result, game });
  }));
  router.post('/games/:id/follow', route(async (req, res) => {
    const account = requireAccount(req), game = await requireGame(req);
    const id = key(account, game.id);
    const following = await store.transaction(async connection => {
      const previous = await store.get('game-follow', id, connection, true);
      const follow = typeof req.body.follow === 'boolean' ? req.body.follow : !previous;
      if (follow) await store.put('game-follow', { id, gameId: game.id }, { owner: account, parent: game.id }, connection);
      else await store.remove('game-follow', id, connection);
      return follow;
    });
    res.json({ following });
  }));
}
async function queueExisting(store, enqueue) {
  for (let cursor = '';;) {
    const videos = await store.list('video', { cursor, limit: 1000 });
    for (const video of videos) if (video.category === 'gaming' && video.status === 'ready' && !video.gameId && !video.gameDetection && !await store.get('svp-job', 'game:' + video.id)) await enqueue(store, 'game', video.id);
    if (videos.length < 1000) break;
    cursor = videos.at(-1).id;
  }
}
module.exports = { catalog, find, candidates, forVideo, installGames, queueExisting, allowed };
