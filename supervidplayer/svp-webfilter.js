(() => {
  "use strict";
  const root = document.documentElement;
  let current = { forceSafeComments: false, blockComments: false, blockLiveChat: false, forceSafeVideo: "off", blockedVideos: [] };
  const ready = fetch("/api/supervidplayer/webfilter-policy", { credentials: "same-origin", cache: "no-store" }).then(async response => {
    if (!response.ok) return;
    current = { ...current, ...await response.json() };
    root.toggleAttribute("data-svp-block-comments", current.blockComments);
    root.toggleAttribute("data-svp-block-live-chat", current.blockLiveChat);
    document.dispatchEvent(new Event("svp-webfilter-change"));
  }).catch(() => {});
  window.SVPWebFilter = { ready, get: () => current };
})();
