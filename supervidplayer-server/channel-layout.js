'use strict';

const { failure } = require('./supervidplayer-store');
const { authorizeChannel } = require('./channel-permissions');

const sections = new Set(['featured', 'trailer', 'latest', 'popular', 'shorts', 'upcoming', 'pastLive', 'playlist', 'playlists', 'channels', 'posts', 'podcasts', 'recommendations']);
const tabs = new Set(['videos', 'shorts', 'live', 'playlists', 'posts', 'podcasts']);

function normalizeLayout(input) {
  if (!input || !Array.isArray(input.sections) || input.sections.length>50 || !Array.isArray(input.enabledTabs)) throw failure('invalid_layout', 422);
  const checked = input.sections.map(section => {
    if (!section || !sections.has(section.type) || typeof section.title !== 'string' || section.title.length > 160 ||
        !Array.isArray(section.ids) || section.ids.length>100 || section.ids.some(id => typeof id !== 'string' || !id || id.length > 160)) throw failure('invalid_section', 422);
    return { type: section.type, title: section.title.trim(), ids: [...new Set(section.ids)] };
  });
  if (input.enabledTabs.some(tab => !tabs.has(tab))) throw failure('invalid_tab', 422);
  return { sections: checked, enabledTabs: [...new Set(input.enabledTabs)] };
}

function installChannelLayout(router, { store, route, requireAccount }) {
  router.get('/channel/layout', route(async (req, res) => {
    const { channel } = await authorizeChannel(store, req.query.channelId, requireAccount(req), 'profile');
    const draft = await store.get('channel-layout', channel.id);
    res.json({ published: { sections: channel.homeSections || [], enabledTabs: channel.enabledTabs || [] },
      draft: draft?.layout || null, revision: channel.layoutRevision || 0 });
  }));
  router.post('/channel/layout', route(async (req, res) => {
    const account = requireAccount(req);
    const { channelId, action, revision } = req.body || {};
    if (!['save','publish','discard'].includes(action) || !Number.isSafeInteger(revision)) throw failure('invalid_action');
    const layout = action === 'discard' ? null : normalizeLayout(req.body.layout);
    const value = await store.change('channel', channelId, async (channel, connection) => {
      await authorizeChannel(store, channelId, account, 'profile', connection);
      if (revision !== (channel.layoutRevision || 0)) throw failure('layout_changed', 409);
      if (action === 'save') {
        await store.put('channel-layout', { id: channelId, channelId, layout }, { owner: channel.ownerAccountId, parent: channelId }, connection);
      } else {
        if (action === 'publish') {
          channel.homeSections = layout.sections;
          channel.enabledTabs = layout.enabledTabs;
        }
        await store.remove('channel-layout', channelId, connection);
      }
      channel.layoutRevision = revision + 1;
    });
    res.json({ revision: value.layoutRevision });
  }));
}
async function renderSections({ layout, channel, uploads, playlists, posts, resolveChannel, resolveVideo, recommendations }) {
  const rendered = [];
  const videoItem = item => ({ kind: 'video', id: item.id, title: item.title, thumbnail: item.thumbnail });
  for (const section of layout) {
    if (!section || !sections.has(section.type)) continue;
    const ids = Array.isArray(section.ids) ? section.ids : [];
    let items = [];
    switch (section.type) {
      case 'featured': case 'trailer': {
        if (section.type === 'featured' && !channel.following || section.type === 'trailer' && channel.following) continue;
        const id = ids[0] || (section.type === 'featured' ? channel.featuredVideo : channel.trailerVideo);
        if (id) {
          const selected = await resolveVideo(id);
          if (selected && selected.channelId === channel.id) items = [videoItem(selected)];
        }
        break;
      }
      case 'channels':
        for (const id of ids) {
          const other = await resolveChannel(id);
          if (other) items.push({ kind: 'channel', id: other.id, title: other.name });
        }
        break;
      case 'playlist': case 'playlists':
        items = (section.type === 'playlists' && !ids.length ? playlists : (section.type === 'playlist' ? ids.slice(0,1) : ids).map(id => playlists.find(p => String(p.id) === id)).filter(Boolean))
          .map(p => ({ kind: 'playlist', id: p.id, title: p.title || p.name }));
        break;
      case 'posts': items = posts.map(p => ({ kind: 'post', id: p.id, title: p.content })); break;
      case 'popular': items = [...uploads].sort((a,b) => (b.viewCount || 0) - (a.viewCount || 0)).map(videoItem); break;
      case 'shorts': items = uploads.filter(v => v.kind === 'short').map(videoItem); break;
      case 'upcoming': items = uploads.filter(v => v.kind === 'live' && Date.parse(v.scheduledStart) > Date.now()).map(videoItem); break;
      case 'pastLive': items = uploads.filter(v => v.kind === 'live' && v.endedAt).map(videoItem); break;
      case 'podcasts': items = uploads.filter(v => v.kind === 'podcast' || v.category === 'podcasts').map(videoItem); break;
      case 'recommendations': items = (await recommendations()).map(videoItem); break;
      default: items = uploads.map(videoItem);
    }
    if (items.length) rendered.push({ type: section.type, title: section.title, items: items.slice(0, 12) });
  }
  return rendered;
}
module.exports = { installChannelLayout, normalizeLayout, renderSections };
