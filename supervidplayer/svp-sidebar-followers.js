/*!
 * SuperVidPlayer sidebar: the 5 followed channels that uploaded most recently (svp-sidebar-followers.js).
 * Shown under Followers once svp-render.js has rendered the sidebar; nothing is added if svp-render.js never loads.
 * Data: GET /api/supervidplayer/followers/latest?limit=5 (signed in, or the channels a guest follows from this
 * browser). Channels streaming now come first with a LIVE badge and open the stream. A dot marks a channel that
 * uploaded in the last 24 hours. In the icon-only rail (collapsed, or 500–1189px) the
 * avatars stay, the dot moves onto the avatar corner and each name shows as a tooltip.
 * Refreshes after following or unfollowing, and when the tab comes back after a while.
 */
(function () {
  "use strict";
  if (window.SVPSidebarFollowers) return;
  const ui = window.MunetiosExpressive;
  const LIMIT = 5;
  const NEW_MS = 24 * 60 * 60 * 1000;
  const STALE_MS = 5 * 60 * 1000;
  let controller = null, loadedAt = 0;

  const host = () => document.querySelector('[data-svp-startup-component="sidebar"]');
  const sidebar = () => host()?.querySelector("#svpSidebar") || document.getElementById("svpSidebar");

  async function fetchLatest(signal) {
    const url = "/api/supervidplayer/followers/latest?limit=" + LIMIT;
    let response = await fetch(url, { signal, cache: "no-store", credentials: "same-origin" });
    // Guests: the channels followed from this browser. An invalid session isn't a guest: nothing is listed
    if (response.status === 401) {
      const account = window.SVPAccount;
      const invalid = account && (account.known ? account.revoked : (await account.check().catch(() => null))?.revoked);
      if (invalid) return { channels: [] };
    }
    if (response.status === 401) {
      const follows = window.SVPFollows;
      if (!follows?.list().length) return { channels: [] };
      response = await fetch(url, { signal, cache: "no-store", headers: follows.headers() });
    }
    if (!response.ok) throw new Error("Followed channels request failed");
    return response.json();
  }

  function item(channel) {
    const posts = window.SVPPosts;
    const live = Boolean(channel.live && channel.liveVideoId);
    const fresh = !live && Date.now() - Date.parse(channel.lastUploadAt) < NEW_MS;
    const link = document.createElement("a");
    link.className = "mx-sidebar-item svp-side-follow";
    // Streaming now opens the stream; otherwise the channel
    link.href = live ? "/supervidplayer/watch?v=" + encodeURIComponent(channel.liveVideoId)
      : posts?.channelUrl ? posts.channelUrl(channel) : "/supervidplayer/@" + encodeURIComponent(channel.username || "");
    link.classList.toggle("is-live", live);
    link.dataset.svpSideChannel = channel.id;
    // Icon-only sidebars (collapsed, or the 500–1189px rail) show the name as a tooltip
    link.setAttribute("data-mx-sidebar-tip", "");
    const avatar = posts?.avatar ? posts.avatar(channel, "mx-avatar-sm") : document.createElement("span");
    avatar.classList.add("svp-side-follow-avatar");
    const text = document.createElement("span");
    text.className = "mx-sidebar-text";
    const name = document.createElement("bdi");
    name.textContent = channel.name || "";
    text.append(name);
    link.append(avatar, text);
    if (live) {
      const badge = document.createElement("span");
      badge.className = "svp-side-live";
      badge.dataset.mxI18n = "svpChatLiveBadge";
      link.append(badge);
    } else if (fresh) {
      const dot = document.createElement("span");
      dot.className = "svp-side-follow-dot";
      dot.setAttribute("role", "img");
      dot.dataset.mxI18nLabel = "svpSideNewVideo";
      link.append(dot);
    }
    return link;
  }

  function paint(data) {
    const nav = sidebar();
    if (!nav) return;
    nav.querySelector("[data-svp-side-follows]")?.remove();
    const channels = Array.isArray(data?.channels) ? data.channels : [];
    if (!channels.length) return;
    const section = document.createElement("div");
    section.className = "svp-side-follows";
    section.dataset.svpSideFollows = "";
    section.setAttribute("role", "group");
    section.setAttribute("aria-labelledby", "svpSideFollowsTitle");
    const heading = document.createElement("div");
    heading.className = "mx-sidebar-heading";
    heading.id = "svpSideFollowsTitle";
    heading.dataset.mxI18n = "svpFlwChannels";
    section.append(heading, ...channels.map(item));
    const all = document.createElement("a");
    all.className = "mx-sidebar-item svp-side-follows-all";
    all.href = "/supervidplayer/followers";
    all.setAttribute("data-mx-sidebar-tip", "");
    all.innerHTML = '<icon name="chevron-right" class="mx-icon-flip"></icon><span class="mx-sidebar-text" data-mx-i18n="svpSideShowAll"></span>';
    section.append(all);
    const divider = document.createElement("hr");
    divider.className = "mx-sidebar-divider";
    section.prepend(divider);
    // Right under the main group (Home, Shorts, Leaderboard, Followers)
    const anchor = nav.querySelector("[data-svp-followers-link]");
    if (anchor) anchor.after(section);
    else nav.prepend(section);
    ui?.translate(section); ui?.enhance?.(section);
  }

  async function refresh() {
    if (!window.SVPRender) return;
    controller?.abort();
    const current = controller = new AbortController();
    try {
      const data = await fetchLatest(current.signal);
      if (current.signal.aborted) return;
      loadedAt = Date.now();
      paint(data);
    } catch (error) {
      // A failed refresh keeps whatever was shown; nothing is shown if it never loaded
      if (error.name !== "AbortError") console.warn("SuperVidPlayer followed channels:", error.message);
    }
  }

  function start() {
    const target = host();
    if (!target) return;
    target.addEventListener("component-rendered", refresh);
    if (sidebar()) refresh();
    for (const type of ["svp-guest-follows-change", "svp-follows-changed", "svp-session-change"]) document.addEventListener(type, refresh);
    document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - loadedAt > STALE_MS) refresh(); });
  }

  // Only once svp-render.js is ready: components never append before it
  if (window.SVPRender) start();
  else document.addEventListener("svp-render-ready", start, { once: true });
  window.SVPSidebarFollowers = Object.freeze({ refresh });
})();
