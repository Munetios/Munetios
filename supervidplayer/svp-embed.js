(() => {
  'use strict';
  const params = new URLSearchParams(location.search), ui = window.MunetiosExpressive;
  const id = params.get('v') || params.get('video');
  const player = new window.SVPPlayer(document.querySelector('[data-embed-player]'), { onRetry: load, onTheater: () => player.toggleFullscreen(), ambient: false });
  window.SVPEmbedPlayer = player;
  const details = document.querySelector('[data-embed-details]');
  details.hidden = params.get('details') === '0';
  player.media.loop = params.get('loop') === '1';
  async function load() {
    try {
      if (!id || !/^[a-z0-9_-]+$/i.test(id)) return player.fail('not_found');
      await window.SVPWebFilter.ready;
      const query = new URLSearchParams({ video: id, embed: '1' });
      window.SVPPreferences?.apply(query);
      const data = await window.SVPApi.request('videosLoad', '/watch?' + query);
      const video = data.video;
      if (video.status && video.status !== 'ready') return player.fail('unavailable');
      const title = document.querySelector('[data-embed-title]'), channel = document.querySelector('[data-embed-channel]');
      title.textContent = video.title; title.href = '/supervidplayer/watch?' + new URLSearchParams({ v: id });
      channel.textContent = video.channelName || video.channel?.name || '';
      channel.href = '/supervidplayer/channel?' + new URLSearchParams({ id: video.channelId });
      document.title = video.title + ' - SuperVidPlayer';
      const tracks = await window.SVPApi.request('captionsLoad', '/captions?' + query).then(value => value.tracks || []).catch(() => []);
      await player.load({ video, source: data.source || { kind: 'segments', renditions: window.SVPPlayerTools.onlineRenditions(video), fallback: video.previewSrc }, tracks, defaultCaptions: video.defaultCaptions, chapters: video.chapters || [], storyboard: video.storyboard || null, startAt: Math.max(0, Number(params.get('t')) || 0), autoplay: false });
      player.media.muted = params.get('muted') === '1';
      if (params.get('autoplay') === '1') player.play();
    } catch (error) { player.fail(error.code === 'embedding_disabled' ? 'embedding_disabled' : window.SVPErrors.playerCodeFor(error)); }
  }
  ui.enhance(document.body); ui.translate(document.body);
  addEventListener('pagehide', () => player.destroy(), { once: true });
  void load();
})();
