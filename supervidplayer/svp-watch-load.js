(() => {
  "use strict";

  let pendingWatch;
  function cancelWatch() { pendingWatch?.controller.abort(); pendingWatch = null; }
  window.SVPWatchLoad = {
    prepare() {
      const params = new URLSearchParams(location.search);
      const video = params.get("v") || params.get("video");
      if (!video || params.get("offline") === "1" || !navigator.onLine) return;
      const query = new URLSearchParams({ video });
      window.SVPPreferences?.apply(query);
      const key = String(query);
      if (pendingWatch?.key === key) return;
      cancelWatch();
      const controller = new AbortController();
      const result = window.SVPApi.request("videosLoad", "/watch?" + key, { signal: controller.signal }).then(data => {
        // A live stream that is still running plays from its live manifest (svp-watch.js), not preloaded segments
        if (data.video?.kind === "live" && ["live", "starting"].includes(data.video.status) && !data.video.endedAt) return data;
        const seek = Number(params.get("t"));
        const saved = data.video.playbackProgressEnabled ? Number(data.video.playbackProgress?.positionSeconds) : 0;
        const start = params.has("t") && Number.isFinite(seek) && seek >= 0 ? seek : saved > 5 && saved < data.video.durationSeconds - 5 ? saved : 0;
        return { ...data, source: window.SVPPlayerTools.preloadVideo(data.video, start, controller.signal) };
      });
      result.catch(() => {});
      pendingWatch = { key, controller, result };
    },
    take(query, signal) {
      if (pendingWatch?.key !== String(query)) { cancelWatch(); return null; }
      const entry = pendingWatch;
      pendingWatch = null;
      signal.addEventListener("abort", () => entry.controller.abort(), { once: true });
      return entry.result;
    },
    cancel: cancelWatch,
  };

})();
