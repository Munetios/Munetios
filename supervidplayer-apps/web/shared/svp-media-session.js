/* Android's WebView has no navigator.mediaSession. This adds the parts SuperVidPlayer's player uses and passes them to the
 * phone or TV, so its media controls (notification shade, picture-in-picture, headset, remote, Assistant) work. */
window.SVPMediaSession = send => {
  "use strict";
  if ("mediaSession" in navigator) return;
  const handlers = new Map();
  let metadata = null, playbackState = "none", position = null, sent = null, timer = 0;
  const expected = () => sent && sent.position + (sent.playing ? (Date.now() - sent.at) / 1000 * sent.rate : 0);
  const flush = () => {
    timer = 0;
    const next = { title: metadata?.title || "", artist: metadata?.artist || "", playing: playbackState === "playing", active: playbackState !== "none", duration: position?.duration || 0, rate: position?.playbackRate || 1, position: position?.position || 0, next: handlers.has("nexttrack"), previous: handlers.has("previoustrack") };
    // The system counts the time itself: only a jump needs another update
    if (sent && ["title", "artist", "playing", "active", "duration", "rate", "next", "previous"].every(key => sent[key] === next[key]) && Math.abs(expected() - next.position) < 1.5) return;
    send(JSON.stringify(next));
    sent = { ...next, at: Date.now() };
  };
  const later = () => { timer ||= setTimeout(flush, 60); };
  if (!("MediaMetadata" in window)) window.MediaMetadata = class { constructor(data = {}) { Object.assign(this, { title: "", artist: "", album: "", artwork: [] }, data); } };
  Object.defineProperty(navigator, "mediaSession", { configurable: true, value: {
    get metadata() { return metadata; }, set metadata(value) { metadata = value; later(); },
    get playbackState() { return playbackState; }, set playbackState(value) { playbackState = value; if (value === "none") position = null; later(); },
    setPositionState(value) { position = value?.duration ? value : null; later(); },
    setActionHandler(action, handler) { if (handler) handlers.set(action, handler); else handlers.delete(action); later(); },
  } });
  window.SVPMediaSession.run = (action, value) => handlers.get(action)?.({ action, seekTime: value });
};
