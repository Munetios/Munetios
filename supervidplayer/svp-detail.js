(() => {
  "use strict";
  const page = document.currentScript.closest("main");
  const find = selector => page.querySelector(selector);
  const ui = window.MunetiosExpressive;
  const watch = page.hasAttribute("data-svp-watch-view");
  const status = find("[data-detail-status]");
  const body = find("[data-detail-body]");
  const retry = find("[data-detail-retry]");
  const params = new URLSearchParams(location.search);
  const last = decodeURIComponent(location.pathname.replace(/\/$/, "").split("/").pop());
  let id = watch ? params.get("v") || params.get("video") : params.get("id") || params.get("key") || last;
  const channelUrl = value => "/supervidplayer/channel/?id=" + encodeURIComponent(value);
  const endpoint = watch ? "/watch?video=" : "/channel?key=";
  const tab = params.get("tab") || "home";
  let channel;
  let request;

  function message(key) {
    status.hidden = false;
    status.dataset.mxI18n = key;
    ui.translate(status);
  }
  function mediaUrl(value) {
    if (!value) return null;
    const url = new URL(value, location.origin);
    return url.origin === location.origin && url.pathname.startsWith("/api/supervidplayer/media/") ? url.href : null;
  }
  function profileImage(selector, value) {
    const image = find(selector);
    image.hidden = !/^data:image\/(png|jpeg|webp|gif);base64,/i.test(value || "");
    if (!image.hidden) image.src = value;
  }
  function subscriptionState(value) {
    channel = value;
    const button = find("[data-detail-subscribe]");
    button.hidden = channel.isOwner;
    button.dataset.mxI18n = channel.following ? "svpUnsubscribe" : "svpSubscribe";
    ui.translate(button);
    const notification = find("[data-detail-notifications]");
    notification.hidden = !channel.following;
    const select = notification.querySelector("select");
    select.value = channel.notificationLevel;
    window.MunetiosUI.refreshSelect(select);
    find("[data-detail-count]").textContent = channel.followerCount == null ? "" :
      ui.t("svpSubscribers", { n: new Intl.NumberFormat(ui.locale).format(channel.followerCount) });
  }
  function renderPost(row, post) {
    row.replaceChildren();
    row.id = "post-" + post.id;
    const content = document.createElement("p");
    content.dir = "auto";
    content.textContent = post.content;
    row.append(content);
    for (const src of [post.image, ...(post.images || [])]) {
      if (!/^data:image\/(png|jpeg|webp|gif);base64,/i.test(src || "")) continue;
      const image = document.createElement("img");
      image.loading = "lazy";
      image.className = "svp-post-image";
      image.alt = "";
      image.src = src;
      row.append(image);
    }
    for (const video of post.videos || []) {
      const link = document.createElement("a");
      link.textContent = video.title;
      link.href = "/supervidplayer/watch/?v=" + encodeURIComponent(video.id);
      row.append(link);
    }
    async function change(body) {
      row.inert = true;
      try {
        const response = await fetch("/api/supervidplayer/posts", {
          method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ postId: post.id, ...body })
        });
        if (!response.ok) { message(response.status === 401 ? "signIn" : "svpSavePreferenceFailed"); return; }
        renderPost(row, (await response.json()).post);
      } catch { message("svpSavePreferenceFailed"); }
      finally { row.inert = false; }
    }
    for (const [index, label] of (post.options || []).entries()) {
      const option = document.createElement("button");
      option.type = "button";
      option.className = "mx-btn";
      option.textContent = label + " · " + new Intl.NumberFormat(ui.locale).format(post.votes?.[index] || 0);
      option.setAttribute("aria-pressed", String(post.selectedOption === index));
      option.onclick = () => change({ action: "answer", optionIndex: index });
      row.append(option);
    }
    const share = document.createElement("button");
    share.type = "button";
    share.className = "mx-btn";
    share.textContent = ui.t("share");
    share.onclick = async () => {
      const url = new URL(channelUrl(channel.id) + "&tab=posts", location.origin);
      url.hash = row.id;
      window.SVPPosts.share({ url: url.href, title: channel.name, text: post.content || "", channel });
    };
    row.append(share);
  }
  function showChannel(data) {
    subscriptionState(data.channel);
    profileImage(".svp-channel-banner", channel.banner);
    profileImage(".svp-channel-avatar", channel.profilePictureUrl);
    find("h1").textContent = channel.name;
    find("[data-detail-handle]").textContent = "@" + channel.username;
    if (channel.verified) {
      const badge = document.createElement("icon");
      badge.setAttribute("name", "badge-check");
      badge.setAttribute("aria-label", ui.t("svpVerified"));
      find("h1").append(" ", badge);
      ui.enhance(find("h1"));
    }
    find("[data-detail-description]").textContent = channel.description || "";
    const links = [];
    for (const item of channel.links || []) {
      try {
        const url = new URL(typeof item === "string" ? item : item.url);
        if (!["https:", "http:"].includes(url.protocol)) continue;
        const a = document.createElement("a");
        a.href = url.href;
        a.textContent = item.title || url.hostname;
        a.rel = "noreferrer";
        links.push(a);
      } catch { continue; }
    }
    find("[data-detail-links]").replaceChildren(...links);
    const tabs = { home: "home", videos: "svpVideos", shorts: "shorts", live: "live", playlists: "playlists", posts: "svpChannelPosts", podcasts: "podcasts", about: "svpChannelAbout" };
    const tabLinks = [];
    for (const [name, key] of Object.entries(tabs)) {
      if (!(data.availableTabs || ["home", "about"]).includes(name)) continue;
      const link = document.createElement("a");
      link.className = "mx-btn";
      const url = new URL(channelUrl(channel.id), location.origin);
      if (name !== "home") url.searchParams.set("tab", name);
      link.href = url.href;
      link.dataset.mxI18n = key;
      if (name === tab) link.setAttribute("aria-current", "page");
      tabLinks.push(link);
    }
    const nav = find("[data-detail-tabs]");
    nav.replaceChildren(...tabLinks);
    ui.translate(nav);
    find("[data-detail-search] input").value = params.get("q") || "";
    const list = find("[data-detail-uploads]");
    list.replaceChildren();
    const more = find("[data-detail-more]");
    more.hidden = true;
    if (tab === "home" && Array.isArray(channel.renderedSections)) {
      for (const section of channel.renderedSections) {
        const row = document.createElement("li");
        const heading = document.createElement("h2");
        heading.textContent = section.title || ui.t("svpLayout_" + section.type);
        row.append(heading);
        for (const item of section.items) {
          const link = document.createElement("a");
          link.className = "mx-btn";
          link.href = item.kind === "channel" ? channelUrl(item.id) : item.kind === "post" ? channelUrl(channel.id) + "&tab=posts" :
            "/supervidplayer/watch/?" + new URLSearchParams(item.kind === "playlist" ? { playlist: item.id } : { v: item.id });
          link.textContent = item.title;
          row.append(link);
        }
        list.append(row);
      }
      return;
    }
    if (tab === "about") {
      const date = new Date(channel.joinedAt || channel.createdAt);
      const facts = [channel.country, channel.language, channel.contactEmail];
      if (Number.isFinite(date.getTime())) facts.push(new Intl.DateTimeFormat(ui.locale, {dateStyle:"long"}).format(date));
      if (Number.isFinite(channel.publicVideoCount)) facts.push(ui.t("svpVideos") + " · " + new Intl.NumberFormat(ui.locale).format(channel.publicVideoCount));
      for (const fact of facts.filter(Boolean)) {
        const li = document.createElement("li");
        li.textContent = fact;
        list.append(li);
      }
      return;
    }
    if (tab === "posts" || tab === "playlists") {
      for (const item of data[tab] || []) {
        const li = document.createElement("li");
        li.className = "mx-card";
        if (tab === "posts") renderPost(li, item);
        else {
          const link = document.createElement("a");
          link.href = "/supervidplayer/watch/?playlist=" + encodeURIComponent(item.id);
          link.textContent = item.title || item.name;
          li.append(link);
        }
        list.append(li);
      }
      if (tab === "posts" && location.hash) requestAnimationFrame(() => document.getElementById(location.hash.slice(1))?.scrollIntoView());
      return;
    }
    function videoRow(video) {
      const row = document.createElement("li");
      const a = document.createElement("a");
      a.href = "/supervidplayer/watch/?v=" + encodeURIComponent(video.id);
      a.className = "mx-card svp-upload-card";
      if (mediaUrl(video.thumbnail)) {
        const cover = document.createElement("img");
        cover.loading = "lazy";
        cover.alt = "";
        cover.src = mediaUrl(video.thumbnail);
        a.append(cover);
      }
      a.append(video.title);
      row.append(a);
      return row;
    }
    list.append(...data.videos.map(videoRow));
    let cursor = data.nextCursor;
    more.hidden = !cursor;
    more.onclick = async () => {
      more.disabled = true;
      try {
        const query = new URLSearchParams({ key: channel.id, tab, cursor, q: params.get("q") || "" });
        const response = await fetch("/api/supervidplayer/channel?" + query, { signal: request.signal });
        if (!response.ok) throw new Error();
        const next = await response.json();
        list.append(...next.videos.map(videoRow));
        cursor = next.nextCursor;
        more.hidden = !cursor;
      } catch (error) { if (error.name !== "AbortError") message("couldNotLoad"); }
      finally { more.disabled = false; }
    };
  }
  function showWatch({ video }) {
    const player = find("video");
    find("h1").textContent = video.title;
    find("[data-detail-description]").textContent = video.description || "";
    const author = find("[data-detail-author]");
    author.href = video.channelHandle ? "/supervidplayer/@" + encodeURIComponent(video.channelHandle) : channelUrl(video.channelId);
    author.textContent = video.channelName;
    if (/^data:image\/(png|jpeg|webp|gif);base64,/i.test(video.channelAvatar || "")) {
      const avatar = document.createElement("img");
      avatar.src = video.channelAvatar;
      avatar.className = "svp-watch-avatar";
      avatar.alt = "";
      author.prepend(avatar);
    }
    if (video.channelVerified) {
      const badge = document.createElement("icon");
      badge.setAttribute("name","badge-check");
      badge.setAttribute("aria-label",ui.t("svpVerified"));
      author.append(badge);
      ui.enhance(author);
    }
    player.replaceChildren();
    for (const caption of video.captions || []) {
      const src = mediaUrl(caption.src);
      if (!src || !caption.language) continue;
      const track = document.createElement("track");
      track.kind = "captions";
      track.srclang = caption.language;
      track.label = caption.label || caption.language;
      track.src = src;
      player.append(track);
    }
    player.poster = mediaUrl(video.thumbnail) || "";
    const captionControl = find("[data-detail-captions]");
    const captionSelect = captionControl.querySelector("select");
    captionControl.hidden = !player.textTracks.length;
    captionSelect.replaceChildren(new Option(ui.t("svpCaptionsOff"), "-1"),
      ...Array.from(player.textTracks, (track,index) => new Option(track.label || track.language, index)));
    captionSelect.onchange = () => {
      for (const [index, track] of Array.from(player.textTracks).entries()) track.mode = index === Number(captionSelect.value) ? "showing" : "disabled";
    };
    player.textTracks.onchange = () => {
      captionSelect.value = String(Array.from(player.textTracks).findIndex(track => track.mode === "showing"));
      window.MunetiosUI.refreshSelect(captionSelect);
    };
    window.MunetiosUI.refreshSelect(captionSelect);
    let lastSave = 0, lastPosition = -1, saving = false;
    const savePosition = async force => {
      if (!video.playbackProgressEnabled || !video.playbackOwner || video.playbackOwner === "guest" || saving || player.readyState < 1) return;
      if (!force && Date.now() - lastSave < 15000) return;
      const positionSeconds = Math.floor(player.currentTime);
      if (!Number.isFinite(positionSeconds) || positionSeconds === lastPosition) return;
      saving = true;
      lastSave = Date.now();
      try {
        const response = await fetch("/api/supervidplayer/progress", {
          method: "POST", keepalive: true, headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ videoId: video.id, accountId: video.playbackOwner, positionSeconds })
        });
        if (response.ok) lastPosition = positionSeconds;
      } finally { saving = false; }
    };
    player.onloadedmetadata = () => {
      const saved = video.playbackProgress?.positionSeconds;
      if (video.playbackProgressEnabled && saved > 0 && saved < player.duration - 2) player.currentTime = saved;
    };
    player.ontimeupdate = () => { if (!player.paused) savePosition(false).catch(() => {}); };
    player.onpause = () => savePosition(true).catch(() => {});
    profileImage("[data-detail-watermark]", video.channelWatermark);
    player.src = mediaUrl(video.previewSrc) || "/api/supervidplayer/media/" + encodeURIComponent(video.id) + "/download.mp4";
    page.dispatchEvent(new CustomEvent("svp-watch-video",{detail:video}));
  }
  async function load() {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    body.hidden = true;
    retry.hidden = true;
    message("loading");
    try {
      if (watch && params.has("playlist")) {
        const playlistId = params.get("playlist");
        const response = await fetch("/api/supervidplayer/playlists?id=" + encodeURIComponent(playlistId), { signal: controller.signal });
        if (!response.ok) throw new Error();
        const { playlist } = await response.json();
        if (!playlist.videos.length) { message("svpNoMatchingVideos"); return; }
        if (!id) id = playlist.videos[0].id;
        const queue = find("[data-detail-playlist]");
        queue.replaceChildren(...playlist.videos.map(video => {
          const row = document.createElement("li");
          const link = document.createElement("a");
          link.href = "/supervidplayer/watch/?" + new URLSearchParams({ v: video.id, playlist: playlistId });
          link.textContent = video.title;
          if (video.id === id) link.setAttribute("aria-current", "page");
          row.append(link);
          return row;
        }));
        queue.hidden = false;
        find("video").onended = () => queue.querySelector('[aria-current="page"]')?.parentElement.nextElementSibling?.querySelector("a")?.click();
      }
      const apiPath = !watch && params.get("mine") === "1" ? "/channel?mine=1" : endpoint + encodeURIComponent(id || "");
      const url = new URL("/api/supervidplayer" + apiPath, location.origin);
      if (!watch) {
        if (tab !== "home") url.searchParams.set("tab", tab);
        if (params.get("q")) url.searchParams.set("q", params.get("q"));
        if (params.get("preview") === "1") url.searchParams.set("preview", "1");
      }
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (watch) showWatch(data);
      else showChannel(data);
      body.hidden = false;
      status.hidden = true;
    } catch {
      if (!controller.signal.aborted) {
        message("couldNotLoad");
        retry.hidden = false;
      }
    }
  }
  retry.onclick = load;
  if (watch) {
    const player = find("video");
    let guest;
    let counting = false;
    let counted = false;
    let previousClock, previousMedia, seconds = 0, mediaSeconds = 0;
    function measure() {
      const now = performance.now();
      if (previousClock !== undefined && !player.seeking) {
        const elapsed = (now - previousClock) / 1000, advanced = player.currentTime - previousMedia;
        if (elapsed > 0 && elapsed <= 5 && advanced > 0 && advanced <= elapsed * player.playbackRate + 0.25) {
          seconds += Math.min(elapsed, advanced / player.playbackRate);
          mediaSeconds += Math.min(advanced, elapsed * player.playbackRate);
        }
      }
      previousClock = now;
      previousMedia = player.currentTime;
    }
    function flush() {
      if (!counted || seconds < 0.5 || !Number.isFinite(player.duration) || player.duration <= 0) return;
      const sample = { action:"playback",videoId:id,sampleId:crypto.randomUUID(),seconds,mediaSeconds,fraction:Math.min(1,player.currentTime/player.duration) };
      seconds = mediaSeconds = 0;
      fetch("/api/supervidplayer/watch",{method:"POST",keepalive:true,headers:{"Content-Type":"application/json","X-SVP-Guest-Id":guest},body:JSON.stringify(sample)}).catch(() => {});
    }
    player.addEventListener("timeupdate", () => { if (!player.paused) { measure(); if (seconds >= 15) flush(); } });
    for (const name of ["seeking","pause","waiting","ended"]) player.addEventListener(name, () => {
      if (name !== "seeking") measure();
      previousClock = undefined;
      flush();
    });
    player.addEventListener("playing", async () => {
      if (counted || counting) return;
      counting = true;
      try {
        if (!guest) {
          guest = "guest:" + crypto.randomUUID();
          try {
            guest = sessionStorage.getItem("svp-watch-guest") || guest;
            sessionStorage.setItem("svp-watch-guest", guest);
          } catch { /* Storage is optional for playback. */ }
        }
        const response = await fetch("/api/supervidplayer/watch", {
          method: "POST", headers: { "Content-Type": "application/json", "X-SVP-Guest-Id": guest },
          body: JSON.stringify({ action: "view", videoId: id })
        });
        counted = response.ok;
      } catch { /* Retry on the next playback start. */ }
      finally { counting = false; }
    });
    player.onerror = () => { message("couldNotLoad"); retry.hidden = false; };
    find("[data-detail-speed]").onchange = event => { player.playbackRate = Number(event.target.value); };
  } else {
    const reportModal = find("#svpChannelReport");
    const report = reportModal.querySelector("form");
    report.onsubmit = async event => {
      event.preventDefault();
      report.inert = true;
      const result = report.querySelector("[role=status]");
      try {
        const response = await fetch("/api/supervidplayer/channel/report", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ channelId: channel.id, reason: report.elements.reason.value, explanation: report.elements.explanation.value })
        });
        if (!response.ok) { result.textContent = ui.t(response.status === 401 ? "signIn" : "svpReportFailed"); return; }
        report.reset();
        result.textContent = "";
        window.MunetiosUI.closeModal(reportModal);
        message("svpReportSent");
      } catch { result.textContent = ui.t("svpReportFailed"); }
      finally { report.inert = false; }
    };
    find("[data-detail-search]").onsubmit = event => {
      event.preventDefault();
      const url = new URL(channelUrl(channel.id), location.origin);
      url.searchParams.set("tab", "videos");
      const query = event.target.elements.q.value.trim();
      if (query) url.searchParams.set("q", query);
      location.assign(url);
    };
    const notification = find("[data-detail-notifications] select");
    notification.onchange = async () => {
      const next = notification.value;
      const controls = find("[data-detail-notifications]");
      controls.inert = true;
      try {
        const response = await fetch("/api/supervidplayer/channel/follow", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ channelId: channel.id, action: "level", level: next })
        });
        if (!response.ok) throw new Error();
        subscriptionState((await response.json()).channel);
        status.hidden = true;
      } catch { subscriptionState(channel); message("svpSubscriptionFailed"); }
      finally { controls.inert = false; }
    };
    find("[data-detail-subscribe]").onclick = async event => {
      if (await window.SVPAccount?.requireFollow?.() === false) return;
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const response = await fetch("/api/supervidplayer/channel/follow", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ channelId: channel.id, action: channel.following ? "unfollow" : "follow" })
        });
        if (response.status === 401) { message("signIn"); return; }
        if (!response.ok) throw new Error();
        subscriptionState((await response.json()).channel);
        status.hidden = true;
        document.dispatchEvent(new CustomEvent("svp-follows-changed"));
      } catch { message("svpSubscriptionFailed"); }
      finally { button.disabled = false; }
    };
    find("[data-detail-share]").onclick = async () => {
      window.SVPPosts.share({ url: new URL(channelUrl(channel.id), location.origin).href, title: channel.name, text: channel.description || "", channel });
    };
  }
  page.addEventListener("component-loading", () => request?.abort(), { once: true });
  page.setAttribute(watch ? "data-svp-watch-ready" : "data-svp-channel-ready", "");
  load();
})();
