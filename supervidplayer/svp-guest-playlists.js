(() => {
  "use strict";
  const key = "svp-guest-playlists";
  const laterId = "WL";
  let memory = {};

  function read() {
    try { return JSON.parse(localStorage.getItem(key)) || memory; }
    catch { return memory; }
  }
  function write(library) {
    memory = library;
    try { localStorage.setItem(key, JSON.stringify(library)); } catch { /* temporary browser storage */ }
  }
  const api = (op, path, options) => window.SVPApi.request(op, path, options);
  const empty = (id, title = "") => ({ id, title, name: title, visibility: "private", isOwner: true, videos: [], watchLater: id === laterId, sort: "manual" });
  const present = value => {
    let videos = [...value.videos];
    if (value.sort === "title") videos.sort((a, b) => a.title.localeCompare(b.title));
    if (value.sort === "newest") videos.sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)));
    if (value.sort === "popular") videos.sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0));
    return { ...value, videos, visibility: "private", videoCount: videos.length, videoIds: videos.map(video => String(video.id)), totalDuration: videos.reduce((sum, video) => sum + (Number(video.durationSeconds) || 0), 0) };
  };
  function snapshot(video) {
    const { id, title, durationSeconds, thumbnail, channelId, channelName, channelHandle, publishedAt, kind, viewCount } = video;
    return { id: String(id), title, durationSeconds, thumbnail, channelId, channelName, channelHandle, publishedAt, kind, viewCount };
  }
  async function request(operation, path, options = {}) {
    if (!/^\/playlists(?:\?|$)/.test(path)) return api(operation, path, options);
    await window.SVPSettings.ready;
    if (window.SVPSettings.getAccountId()) return api(operation, path, options);
    const query = new URL(path, location.origin).searchParams;
    const error = (code, status) => new window.SVPErrors.OperationError(operation, { code, status });
    const body = options.body;
    if (options.signal?.aborted) throw options.signal.reason;
    if (!body) {
      const library = read();
      if (query.get("watchLater") === "1") return { playlist: present(library[laterId] || empty(laterId)) };
      if (query.get("mine") === "1") {
        const contains = query.get("contains");
        return { playlists: Object.values(library).filter(item => !item.watchLater).map(item => ({
          ...present(item), containsVideo: item.videos.some(video => video.id === contains),
        })) };
      }
      if (query.get("saved") === "1") return { playlists: [] };
      const id = query.get("id");
      if (id?.startsWith("guest-")) {
        if (!Object.hasOwn(library, id)) throw error("not_found", 404);
        return { playlist: present(library[id]) };
      }
      return api(operation, path, options);
    }
    const { action } = body;
    let added = [];
    if (action === "copy" || action === "add-all") {
      const { playlist } = await request(operation, "/playlists?" + new URLSearchParams({ id: body.id }), { signal: options.signal });
      added = playlist.videos;
    } else if (action === "add" || action === "create" && body.videoIds || action === "watch-later" && !body.remove) {
      added = await Promise.all([...new Set(body.videoIds || [body.videoId])].map(async id => {
        const params = new URLSearchParams({ video: id });
        window.SVPPreferences?.apply(params);
        const { video } = await api(operation, "/watch?" + params, { signal: options.signal });
        return video;
      }));
    }
    if (options.signal?.aborted) throw options.signal.reason;
    const library = read();
    const id = action === "watch-later" ? laterId : action === "add-all" ? body.targetId : body.id;
    let value = id === laterId ? library[laterId] || empty(laterId) : Object.hasOwn(library, id) ? library[id] : null;
    if (action === "create" || action === "copy") {
      const title = String(body.title || "").trim();
      if (!title) throw error("title_required", 422);
      value = { ...empty("guest-" + crypto.randomUUID(), title), description: body.description || "", thumbnail: body.thumbnail || null, videos: added.map(snapshot) };
    } else if (!value) throw error("not_found", 404);
    else if (action === "delete" && !value.watchLater) {
      delete library[id];
      write(library);
      return { deleted: true };
    } else if (action === "update") {
      for (const field of ["title", "description", "thumbnail", "sort"]) if (Object.hasOwn(body, field)) value[field] = body[field];
      if (body.videoIds) {
        const entries = new Map(value.videos.map(video => [video.id, video]));
        if (new Set(body.videoIds).size !== entries.size || body.videoIds.length !== entries.size || body.videoIds.some(key => !entries.has(key))) throw error("invalid_order", 422);
        value.videos = body.videoIds.map(key => entries.get(key));
      }
    } else if (action === "remove" || body.remove && action === "watch-later") {
      value.videos = value.videos.filter(video => video.id !== String(body.videoId));
    } else if (["add", "add-all", "watch-later"].includes(action)) {
      const existing = new Map(value.videos.map(video => [video.id, video]));
      for (const video of added.map(snapshot)) existing.set(video.id, video);
      value.videos = [...existing.values()];
    } else throw error("invalid_action", 422);
    value.visibility = "private";
    value.updatedAt = new Date().toISOString();
    library[value.id] = value;
    write(library);
    return { playlist: present(value) };
  }
  window.SVPPlaylists = Object.freeze({ request });
})();
