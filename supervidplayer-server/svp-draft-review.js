const officialChannel = '0395d906-daa9-4c1d-ada7-531dd63069d3';
const officialOwner = '16';

function readyDraft(video) {
  return video?.visibility === 'draft' && video.published === false && video.status === 'ready';
}

async function reviewer(store, req) {
  if (req.svpAccount !== officialOwner || req.method !== 'GET' || req.query.embed === '1') return false;
  const settings = await store.get('settings', officialOwner);
  if (settings?.activeChannelId !== officialChannel) return false;
  const channel = await store.get('channel', officialChannel);
  return channel?.id === officialChannel && channel.ownerAccountId === officialOwner &&
    channel.verified === true && channel.handle === 'munetios' &&
    !channel.deletedAt && channel.status !== 'suspended';
}

async function canPreview(store, req, video) {
  if (!readyDraft(video)) return false;
  if (!['/watch', '/search', '/captions'].includes(req.path) && !req.path.startsWith('/media/')) return false;
  if (req.path === '/search' && req.query.q !== 'is:ready-draft') return false;
  return reviewer(store, req);
}

module.exports = { readyDraft, reviewer, canPreview };
