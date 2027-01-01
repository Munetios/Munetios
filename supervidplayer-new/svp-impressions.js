/*!
 * New SuperVidPlayer impressions: when half of a video's link was in sight for a second, and when it was opened after that.
 * Studio's analytics count them (POST /impressions), the same as from the current SuperVidPlayer. Only the pages that show
 * videos to someone count: not their own history, playlists or downloads. The server leaves out creators' own views.
 */
const PLACES = { home: "home", explore: "home", results: "search", search: "search", followers: "followers", watch: "watch", channel: "channel" };
const base = window.SVPPages?.base || "/supervidplayer-new/";
const LINKS = `a[href*="${base}watch?"], a[href*="${base}shorts?"]`;
const known = new WeakMap(); // link -> { videoId, id, source, timer, sent }

const tell = async ({ videoId, id, source }, action) => {
  const answer = await fetch("/api/supervidplayer/impressions", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ videoId, id, source, action }) });
  if (!answer.ok) throw new Error(String(answer.status));
};
const eyes = new IntersectionObserver((entries) => {
  for (const { target, intersectionRatio } of entries) {
    const item = known.get(target);
    if (!item || item.sent) continue;
    clearTimeout(item.timer);
    if (intersectionRatio < 0.5) continue;
    item.timer = setTimeout(() => {
      item.source = PLACES[window.SVPPages.page()];
      if (document.hidden || !target.isConnected || !item.source) return;
      eyes.unobserve(target);
      item.sent = tell(item, "impression").catch(() => { item.sent = null; });
    }, 1000);
  }
}, { threshold: [0, 0.5] });
const each = (root, act) => { if (root.nodeType !== 1) return; if (root.matches(LINKS)) act(root); root.querySelectorAll(LINKS).forEach(act); };
function meet(link) {
  if (known.has(link)) { if (!known.get(link).sent) eyes.observe(link); return; } // it's back in the page
  const videoId = new URL(link.href).searchParams.get("v");
  if (!videoId || link.closest("[data-svp-player]")) return;
  known.set(link, { videoId, id: crypto.randomUUID() });
  eyes.observe(link);
}
document.addEventListener("click", (event) => {
  const item = known.get(event.target.closest?.(LINKS));
  if (item?.sent) void item.sent.then(() => tell(item, "click")).catch(() => {});
}, true);
const begin = () => {
  each(document.documentElement, meet);
  new MutationObserver((changes) => {
    for (const { addedNodes, removedNodes } of changes) {
      removedNodes.forEach((node) => each(node, (link) => { if (link.isConnected) return; eyes.unobserve(link); clearTimeout(known.get(link)?.timer); }));
      addedNodes.forEach((node) => each(node, meet));
    }
  }).observe(document.body, { childList: true, subtree: true });
};
if (window.SVPPages) begin(); else addEventListener("load", begin, { once: true });
