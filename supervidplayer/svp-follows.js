/*!
 * SuperVidPlayer guest follows (svp-follows.js).
 *
 * Signed-out visitors can follow channels. The list lives in this browser's localStorage, with a random guest id
 * that is never tied to a person. The server uses it for the follower count and this browser's notifications, and the follow
 * counts while this browser keeps renewing it (on every visit). Clearing site data removes the list and the guest id:
 * the follows are gone here right away, and they stop counting once the server's renewal window passes.
 *
 *   SVPFollows.has(channelId)            → followed from this browser?
 *   await SVPFollows.follow(channel)     → the channel with its new follower count
 *   await SVPFollows.unfollow(channel)
 *   await SVPFollows.sync({ force })     → renews this browser's follows (runs on its own at startup)
 *   SVPFollows.headers()                 → { "X-SVP-Guest-Id": … } for guest requests
 */
(function () {
  "use strict";
  if (window.SVPFollows) return;

  const ID_KEY = "svp-guest-id";
  const LIST_KEY = "svp-guest-follows";
  const SYNC_KEY = "svp-guest-follows-renewed";
  const RENEW_EVERY = 6 * 3600 * 1000; // renew at most every 6 hours; the server counts follows renewed in the last 30 days

  function read(key) { try { return localStorage.getItem(key); } catch { return null; } }
  function write(key, value) { try { localStorage.setItem(key, value); return true; } catch { return false; } }
  let memoryId = null;
  let memoryList = [];
  function guestId() {
    let id = read(ID_KEY) || memoryId;
    if (!/^guest:[a-z0-9-]{8,80}$/i.test(id || "")) {
      id = "guest:" + crypto.randomUUID();
      write(ID_KEY, id);
    }
    memoryId = id;
    return id;
  }
  function list() {
    try {
      const stored = read(LIST_KEY);
      const items = stored === null ? memoryList : JSON.parse(stored);
      return Array.isArray(items) ? items.filter((item) => item && typeof item.id === "string") : [];
    } catch { return []; }
  }
  function save(items) {
    memoryList = write(LIST_KEY, JSON.stringify(items)) ? [] : items;
    document.dispatchEvent(new CustomEvent("svp-guest-follows-change"));
  }
  const has = (channelId) => list().some((item) => item.id === channelId);
  const headers = () => ({ "X-SVP-Guest-Id": guestId() });

  async function call(path, body) {
    const response = await fetch("/api/supervidplayer" + path, {
      method: "POST", cache: "no-store",
      headers: { "Content-Type": "application/json", ...headers() },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(data.error || "request_failed"), { status: response.status });
    return data;
  }

  async function follow(channel) {
    const data = await call("/channel/follow", { channelId: channel.id, action: "follow" });
    save([{ id: channel.id, followedAt: Date.now() }, ...list().filter((item) => item.id !== channel.id)]);
    write(SYNC_KEY, String(Date.now()));
    return data.channel;
  }
  async function unfollow(channel) {
    const data = await call("/channel/follow", { channelId: channel.id, action: "unfollow" });
    save(list().filter((item) => item.id !== channel.id));
    return data.channel;
  }
  async function setLevel(channel, level) {
    const data = await call("/channel/follow", { channelId: channel.id, action: "level", level });
    document.dispatchEvent(new CustomEvent("svp-guest-follows-change"));
    return data.channel;
  }
  async function sync({ force = false } = {}) {
    const items = list();
    if (!items.length) return { following: [] };
    if (!force && Date.now() - (Number(read(SYNC_KEY)) || 0) < RENEW_EVERY) return { following: items.map((item) => item.id) };
    const data = await call("/guest/follows", { channelIds: items.map((item) => item.id) });
    if (data.signedIn) return data;
    // Channels that were removed or hidden drop out of the list
    const kept = items.filter((item) => data.following.includes(item.id));
    if (kept.length !== items.length) save(kept);
    else document.dispatchEvent(new CustomEvent("svp-guest-follows-change"));
    write(SYNC_KEY, String(Date.now()));
    return data;
  }

  window.SVPFollows = Object.freeze({ has, list, follow, unfollow, setLevel, sync, headers, guestId });
  // Renew this browser's follows on startup so they keep counting
  setTimeout(() => { sync().catch(() => {}); }, 0);
})();
