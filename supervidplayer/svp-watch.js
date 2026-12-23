/*!
 * SuperVidPlayer watch page (components/watch.html)
 * /supervidplayer/watch?v=ID[&list=PLAYLIST][&t=SECONDS][&offline=1]
 * Everything shown comes from real records (or, offline, from the verified local download).
 */
(() => {
  "use strict";
  if (document.currentScript && !document.currentScript.isConnected) return;
  const page = window.SVPRender?.host(document.currentScript, "[data-svp-watch-view]") ??
    document.currentScript.closest("[data-svp-watch-view]");
  const ui = window.MunetiosExpressive;
  const posts = window.SVPPosts;
  const { h } = posts;
  const videos = window.SVPVideos;
  const offline = window.SVPOffline;
  let detachedDetails;
  const find = selector => page.querySelector(selector) ||
    (detachedDetails?.matches(selector) ? detachedDetails : detachedDetails?.querySelector(selector));
  const lifecycle = new AbortController();
  const on = (target, type, handler) => target.addEventListener(type, handler, { signal: lifecycle.signal });
  // Playback, captions, title, channel and primary actions load before the renderer.
  let renderPending = !window.SVPRender;
  let pendingTracks = null, pendingRelated = null, pendingPlaylist = false;
  let pendingComments;
  function mountComments(...args) { if (renderPending) pendingComments = args; else window.SVPComments?.mount(...args); }

  page.toggleAttribute("data-svp-render-pending", renderPending);
  const params = new URLSearchParams(page.dataset.svpWatchAddress ?? location.search);
  const videoId = params.get("v") || params.get("video");
  const listId = params.get("list") || params.get("playlist");
  const timestamp = Number(params.get("t"));
  const requestedStart = params.has("t") && Number.isFinite(timestamp) && timestamp >= 0 ? timestamp : null;
  const root = find("[data-watch]");
  const downloadMenu = find("#svpWatchDownloadMenu");
  ui.bindMenu(find("[data-watch-download]"), downloadMenu, { portal: true, multiple: true, boundary: find("[data-watch]") });
  downloadMenu.remove();
  on(page, "svp-watch-background", () => {
    if (player.host.classList.contains("is-page-fullscreen")) void player.exitFullscreen();
    detachedDetails = find(".svp-watch-primary");
    if (detachedDetails) ui.release(detachedDetails);
    detachedDetails?.remove();
  });
  on(page, "svp-watch-foreground", () => {
    if (!detachedDetails) return;
    root.append(detachedDetails);
    detachedDetails = null;
  });
  document.querySelectorAll("body > #svpWatchDownloadMenu").forEach(node => node.remove());

  let video = null, playlist = null, related = [], offlineEntry = null, isOffline = false, objectUrls = [];
  const signedIn = () => Boolean(window.SVPSettings.getAccountId());
  // SafeVideo level and region travel with every request (signed-out viewers keep them in this browser)
  const withPreferences = values => { const query = new URLSearchParams(values); window.SVPPreferences?.apply(query); return query; };
  const listState = () => { try { return JSON.parse(window.SVPStorage.session.getItem("svp-list-state:" + listId)) || {}; } catch { return {}; } };
  const saveListState = value => { window.SVPStorage.session.setItem("svp-list-state:" + listId, JSON.stringify({ ...listState(), ...value })); };

  // ------------------------------------------------------------------ player
  const player = new window.SVPPlayer(find("[data-watch-player]"), {
    onNext: () => goNext(true),
    onPrevious: () => goPrevious(),
    onEnded: () => { if (!party?.active) goNext(false); }, // in a watch party, whoever controls it picks what's next
    onTheater: () => setTheater(!root.classList.contains("is-theater")),
    onRetry: () => load(),
    onMiniplayerChange: open => {
      page.toggleAttribute("data-svp-miniplayer-open", open);
      if (!open && page.hidden) queueMicrotask(() => {
        if (page.hidden && !player.host.classList.contains("is-miniplayer")) {
          page.dispatchEvent(new Event("svp-watch-miniplayer-closed"));
        }
      });
    },
    onChapters: () => find("[data-watch-chapters]")?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }),
    errorActions: code => errorActions(code),
    renderEndScreenItem: item => endScreenItem(item),
    ambient: true,
  });
  // ------------------------------------------------------------------ side panel tabs
  // Chat (live streams and premieres only), Videos, Transcript, Comments. Expressive UI switches the panels;
  // this follows the selection so the transcript, chat and comments know when they're showing.
  const tabBar = find("[data-watch-tabs]");
  const commentPreview = find("[data-watch-comment-preview]");
  const commentExcerpt = find("[data-watch-comment-excerpt]");
  const chatTab = find('[data-watch-tab="chat"]');
  const chatPanel = find("[data-watch-chat]");
  let currentTab = "videos", chatMounted = false, chatSelected = false, tracksChecked = false;
  const tabFor = name => tabBar.querySelector(`[data-watch-tab="${name}"]`);
  // Showing or hiding Chat can move the selected tab without resizing the bar.
  function placeIndicator() {
    const indicator = tabBar.querySelector(":scope > .mx-tabs-indicator");
    const selected = tabBar.querySelector(':scope > [role=tab][aria-selected="true"]');
    if (!indicator || !selected) return;
    for (const node of [tabBar, indicator]) {
      node.style.setProperty("--mx-x", selected.offsetLeft + "px");
      node.style.setProperty("--mx-w", selected.offsetWidth + "px");
    }
  }
  requestAnimationFrame(placeIndicator);
  function selectTab(name, { focus = false } = {}) {
    const tab = tabFor(name);
    if (!tab) return;
    if (tab.getAttribute("aria-selected") !== "true") {
      if (tab.isConnected && tabBar.closest("body")) tab.click();
      else {
        for (const other of tabBar.querySelectorAll("[role=tab]")) {
          const on = other === tab;
          other.setAttribute("aria-selected", String(on));
          other.tabIndex = on ? 0 : -1;
          const panel = find("#" + other.getAttribute("aria-controls"));
          if (panel) panel.hidden = !on;
        }
      }
    }
    if (focus) tab.focus();
  }
  function paintTranscriptNone() {
    find("[data-watch-transcript-none]").hidden = !tracksChecked || Boolean(transcript?.available);
  }
  commentPreview.addEventListener("click", () => selectTab("comments", { focus: true }), { signal: lifecycle.signal });
  function paintCommentPreview(content) {
    commentExcerpt.textContent = content;
    commentExcerpt.hidden = !content;
  }
  function onTabChange() {
    const selected = tabBar.querySelector('[role=tab][aria-selected="true"]')?.dataset.watchTab || "videos";
    if (selected === currentTab) return;
    currentTab = selected;
    // Waiting for svp-render.js: the Transcript tab shows only its top buttons and search bar
    if (currentTab === "transcript") { if (transcript?.available) transcript.show({ focus: false, scroll: false }); }
    else if (transcript?.open) transcript.close();
    paintTranscriptNone();
  }
  new MutationObserver(onTabChange).observe(tabBar, { subtree: true, attributes: true, attributeFilter: ["aria-selected"] });
  function syncChat() {
    const live = Boolean(video) && !isOffline && Boolean(window.SVPLiveChat?.isLive(video));
    if (live) {
      if (chatTab.hidden) {
        chatTab.hidden = false;
        chatPanel.replaceChildren();
        requestAnimationFrame(placeIndicator);
      }
      // A live stream or premiere opens on its chat, unless a comment link asked for comments
      if (!chatSelected) {
        chatSelected = true;
        if (!params.get("comment")) selectTab("chat");
      }
      // The chat itself waits for svp-render.js
      if (!chatMounted && !renderPending) {
        chatMounted = true;
        window.SVPLiveChat.mount(chatPanel, video, {
          seek: seconds => player.seekTo(seconds),
          onWatching: count => { liveWatching = count; renderMeta(); },
        });
      }
      return;
    }
    chatSelected = false;
    if (chatMounted) { window.SVPLiveChat?.unmount(); chatMounted = false; }
    if (!chatTab.hidden) {
      if (chatTab.getAttribute("aria-selected") === "true") selectTab("videos");
      chatTab.hidden = true;
      requestAnimationFrame(placeIndicator);
    }
    if (!chatPanel.querySelector("[data-chat-unavailable]")) {
      chatPanel.replaceChildren(h("h2", { id: "svpLiveChatTitle", class: "svp-chat-title", i18n: "svpChatTitle" }),
        h("p", { class: "mu-muted", "data-chat-unavailable": "", i18n: "svpChatOff" }));
      ui.translate(chatPanel);
    }
  }

  // Transcript: built from the loaded caption tracks; it lives in the Transcript tab
  const transcript = window.SVPTranscript?.create({
    section: find("[data-watch-transcript]"), opener: null, player, signal: lifecycle.signal,
    preferredLanguage: params.get("transcript"),
    onSendMoment: sendMoment,
    onOpen: () => {
      selectTab("transcript");
      transcript.show({ focus: true, scroll: false });
      tabBar.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" });
    },
    onClose: () => selectTab("videos", { focus: true }),
    onAvailability: available => {
      paintTranscriptNone();
      if (available && currentTab === "transcript") transcript?.show({ focus: false, scroll: false });
    },
  });
  // Caption tracks always reach the player; the transcript lines wait for svp-render.js
  // Moments: saved points in this video (svp-moments.js), in the Moments tab
  const moments = window.SVPMoments?.create({ section: find("[data-watch-moments]"), player, h, signedIn, signal: lifecycle.signal });
  // Watch party (svp-watch-party.js): the Party tab shows while you're in one
  const party = window.SVPWatchParty?.create({
    section: find("[data-watch-party]"), tab: tabFor("party"), player, h, params, signal: lifecycle.signal,
    selectTab, placeIndicator, onLeaveTab: () => selectTab("videos"),
  });
  function setTranscriptTracks(tracks) {
    transcript?.setTracks(tracks);
  }
  // Waiting for svp-render.js, Copy and Send to SupaNotes do nothing (there are no lines yet)
  find("[data-watch-transcript]").addEventListener("click", event => {
    if (!renderPending || !event.target.closest("[data-transcript-note]")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { capture: true, signal: lifecycle.signal });
  if (params.get("comment")) selectTab("comments");
  else if (params.has("transcript")) selectTab("transcript");
  function sendMoment(moment) {
    if (!video) return;
    const start = moment?.start ?? player.media.currentTime;
    if (!Number.isFinite(start)) return;
    player.media.pause();
    const url = new URL(videos.watchUrl(video, { t: Math.max(0, start) }), location.origin);
    void posts.sendMoment({
      url: url.href, title: video.title, text: moment?.text || "", time: window.SVPPlayerTools.clock(start),
    });
  }
  // Shorts mode (svp-watch-shorts.js): vertical stage and side buttons when the video is a Short
  const shorts = window.SVPWatchShorts?.create({ player, root, find, page });
  function setTheater(on) {
    root.classList.toggle("is-theater", on);
    player.setTheater(on);
    window.SVPStorage.local.setItem("svp-theater", on ? "1" : "0");
  }
  if (window.SVPStorage.local.getItem("svp-theater") === "1") setTheater(true);

  let followDetails = null;
  let processingRetry;
  const isMature = item => item.ageRestricted || item.rating === "mature";
  let acceptedMature = false;
  function confirmMature({ birthday = false, account = false } = {}) {
    if (acceptedMature && !birthday) return Promise.resolve(true);
    const controls = window.MunetiosUI;
    const title = birthday ? "matureBirthday" : "matureWarning";
    const proceed = h("button", { type: "button", class: "mx-btn mx-btn-filled", hidden: birthday, i18n: "matureProceed" });
    const status = h("p", { role: "status" });
    const signIn = h("a", { class: "mx-btn mx-btn-filled", href: "/signin/?" + new URLSearchParams({ continue: location.pathname + location.search }), i18n: "signIn" });
    const choose = h("button", { type: "button", class: "mx-btn mx-btn-filled", i18n: "matureBirthdayAction" });
    const close = h("button", { type: "button", class: "mx-btn", "data-mu-close": "", i18n: "close" });
    const dialog = h("div", { id: "svpMatureWarning", class: "mu-modal svp-video-dialog", hidden: true }, [
      h("div", { class: "mu-dialog liquid-glass", role: "dialog", "aria-modal": "true", "aria-labelledby": "svpMatureTitle" }, [
        h("div", { class: "mx-dialog-hero" }, [ui.icon("triangle-alert"), h("h2", { id: "svpMatureTitle", i18n: title })]),
        birthday ? h("p", { i18n: "matureWarning" }) : null,
        h("p", { i18n: "matureNearby" }), status,
        h("div", { class: "mu-dialog-actions" }, [close, birthday ? (account ? choose : signIn) : proceed]),
      ]),
    ]);
    ui.translate(dialog);
    ui.enhance(dialog);
    controls.openModal(dialog);
    return new Promise(resolve => {
      const finish = () => {
        observer.disconnect();
        lifecycle.signal.removeEventListener("abort", cancel);
        page.removeEventListener("svp-view-hidden", cancel);
        dialog.remove();
        resolve(acceptedMature && !birthday);
      };
      const observer = new MutationObserver(() => { if (dialog.hidden) finish(); });
      let picker;
      const cancel = () => { picker?.close(); if (!dialog.hidden) controls.closeModal(dialog); };
      lifecycle.signal.addEventListener("abort", cancel, { once: true });
      page.addEventListener("svp-view-hidden", cancel, { once: true });
      observer.observe(dialog, { attributeFilter: ["hidden"] });
      proceed.addEventListener("click", () => { acceptedMature = true; controls.closeModal(dialog); });
      choose.addEventListener("click", () => {
        const labels = Object.fromEntries(["clear", "today", "previous", "next", "date", "chooseYear", "chooseMonth"].map(key => [key, ui.t("studioPicker_" + key)]));
        picker = controls.pickDate({ anchor: choose, locale: ui.locale, value: (new Date().getFullYear() - 18) + "-01-01", max: new Date().toISOString().slice(0, 10), labels,
          async onPick(value) {
            choose.disabled = true;
            try {
              const session = await fetch("/api/auth/session", { signal: lifecycle.signal, credentials: "same-origin", cache: "no-store" });
              const { account: profile } = await session.json();
              if (!profile?.id) throw Error("session");
              if (!profile.birthday) {
                const result = await fetch("/api/auth/profile", { method: "POST", signal: lifecycle.signal, credentials: "same-origin", headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ displayName: profile.displayName || "", birthday: value }) });
                if (!result.ok) throw Error("profile");
              }
              if (!dialog.hidden) { controls.closeModal(dialog); void load(); }
            } catch (error) { if (error.name !== "AbortError") status.textContent = ui.t("svpSavePreferenceFailed"); }
            finally { choose.disabled = false; }
          },
        });
      });
    });
  }
  function errorActions(code) {
    const actions = [];
    if (code === "followers_only" && followDetails?.channel) {
      if (followDetails.signedIn) {
        const follow = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [ui.icon("user-plus"), h("span", { i18n: "svpChFollow" })]);
        follow.addEventListener("click", async () => {
          if (await window.SVPAccount?.requireFollow?.() === false) return;
          follow.disabled = true;
          try {
            await window.SVPApi.request("follow", "/channel/follow", { method: "POST", body: { channelId: followDetails.channel.id, action: "follow" } });
            await load(); // checks authorization again, then plays
          } catch (error) { ui.toast(window.SVPErrors.text(error), { type: "error" }); follow.disabled = false; }
        });
        actions.push(follow);
      } else actions.push(h("a", { class: "mx-btn mx-btn-filled", href: "/signin/?" + new URLSearchParams({ continue: location.pathname + location.search }) }, [ui.icon("log-in"), h("span", { i18n: "signIn" })]));
      actions.push(h("a", { class: "mx-btn", href: "/supervidplayer/@" + encodeURIComponent(followDetails.channel.username || "") }, [h("bdi", { text: followDetails.channel.name })]));
    }
    if (["offline", "connect", "license_expired"].includes(code)) actions.push(h("a", { class: "mx-btn", href: "/supervidplayer/downloads" }, [ui.icon("arrow-down-to-line"), h("span", { i18n: "downloads" })]));
    return actions;
  }

  // ------------------------------------------------------------------ premieres
  // Until a premiere starts, its countdown replaces the player: a scheduled premiere counts down to its scheduled
  // time, any other premiere to 1 minute after it was published. The server sends the time left
  // (premiereStartsInMs), so a wrong device clock can't start it early. At zero the page loads the video again.
  let premiereStage = null, premiereTimer = 0, premiereMusic = null;
  const premiereWaiting = value => value?.premiere === true && Number(value.premiereStartsInMs) > 0;
  function clearPremiere() {
    clearInterval(premiereTimer);
    premiereTimer = 0;
    premiereMusic?.stop();
    premiereMusic = null;
    premiereStage?.remove();
    premiereStage = null;
    player.host.hidden = false;
    root.classList.remove("is-premiere-waiting");
  }
  function showPremiere() {
    clearPremiere();
    const startsAt = Date.now() + Number(video.premiereStartsInMs);
    const image = videos.safeMedia(video.thumbnail);
    const tile = key => h("span", { class: "svp-premiere-tile", "data-unit": key }, [h("span", { class: "svp-premiere-num", text: "00" }), h("span", { class: "svp-premiere-unit", i18n: key })]);
    const tiles = ["svpPremiereDays", "svpPremiereHours", "svpPremiereMinutes", "svpPremiereSeconds"].map(tile);
    const kicker = h("p", { class: "svp-premiere-kicker", i18n: "svpPremiereIn" });
    const spoken = h("span", { class: "svp-premiere-spoken", "aria-live": "polite" });
    const when = new Intl.DateTimeFormat(ui.locale, { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(startsAt));
    const openChat = h("button", { type: "button", class: "mx-btn mx-btn-tonal svp-premiere-chat-btn" }, [ui.icon("message-circle"), h("span", { i18n: "svpPremiereOpenChat" })]);
    // Countdown music: on by default, remembered on this device; browsers may wait for a tap before playing sound
    const musicApi = window.SVPPremiereMusic;
    const musicButton = musicApi?.create().supported ? h("button", { type: "button", class: "svp-premiere-music", label: "svpPremiereMusic" }, [h("span", { class: "svp-premiere-music-icon" }), h("span", { class: "svp-premiere-music-text" })]) : null;
    const paintMusic = () => {
      if (!musicButton) return;
      const status = premiereMusic?.state() || "off";
      musicButton.setAttribute("aria-pressed", String(status !== "off"));
      musicButton.classList.toggle("is-playing", status === "playing");
      musicButton.querySelector(".svp-premiere-music-icon").replaceChildren(ui.icon(status === "off" ? "volume-x" : "music"));
      const text = musicButton.querySelector(".svp-premiere-music-text");
      text.dataset.mxI18n = status === "playing" ? "svpPremiereMusicOn" : status === "blocked" ? "svpPremiereMusicTap" : "svpPremiereMusicOff";
      ui.translate(musicButton);
    };
    const startMusic = () => {
      premiereMusic?.stop(0.2);
      premiereMusic = musicApi.create();
      premiereMusic.onChange(paintMusic);
      premiereMusic.start();
      paintMusic();
    };
    musicButton?.addEventListener("click", () => {
      const status = premiereMusic?.state() || "off";
      if (status === "playing") { musicApi.setEnabled(false); premiereMusic.stop(); premiereMusic = null; paintMusic(); }
      else if (status === "off") { musicApi.setEnabled(true); startMusic(); }
      // "blocked": this tap itself lets the music start
    });
    openChat.addEventListener("click", () => { selectTab("chat"); find("[data-watch-chat]")?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); });
    premiereStage = h("section", { class: "svp-premiere", role: "region", label: "svpPremiere" }, [
      h("div", { class: "svp-premiere-bg", "aria-hidden": "true" }, [
        image ? h("img", { class: "svp-premiere-art", src: image, alt: "" }) : null,
        h("span", { class: "svp-premiere-scrim" }),
        h("span", { class: "svp-premiere-orb" }),
      ]),
      musicButton,
      h("div", { class: "svp-premiere-content" }, [
        h("span", { class: "svp-premiere-badge" }, [ui.icon("clapperboard"), h("span", { i18n: "svpPremiere" })]),
        kicker,
        h("div", { class: "svp-premiere-clock", role: "timer" }, tiles),
        spoken,
        h("p", { class: "svp-premiere-when", text: ui.t("svpPremiereStarts", { date: when }) }),
        h("div", { class: "svp-premiere-chat" }, [h("span", { i18n: "svpPremiereChat" }), openChat]),
      ]),
    ]);
    player.media?.pause?.();
    player.host.hidden = true;
    root.classList.add("is-premiere-waiting");
    find("[data-watch-stage]").append(premiereStage);
    ui.translate(premiereStage); ui.enhance(premiereStage);
    if (musicButton) { if (musicApi.enabled()) startMusic(); else paintMusic(); }
    let lastSpoken = "", lastTick = 0;
    const tick = () => {
      const left = startsAt - Date.now();
      if (left <= 0) {
        clearInterval(premiereTimer);
        premiereMusic?.finale();
        premiereStage.classList.add("is-starting");
        kicker.textContent = ui.t("svpPremiereStarting");
        spoken.textContent = kicker.textContent;
        tiles.forEach(node => { node.querySelector(".svp-premiere-num").textContent = "00"; });
        // A short random wait spreads out everyone's reload at the same second
        setTimeout(() => { if (!lifecycle.signal.aborted && premiereStage) { clearPremiere(); load(); } }, 1200 + Math.random() * 1500);
        return;
      }
      const total = Math.ceil(left / 1000);
      const values = [Math.floor(total / 86400), Math.floor(total % 86400 / 3600), Math.floor(total % 3600 / 60), total % 60];
      tiles.forEach((node, index) => {
        node.querySelector(".svp-premiere-num").textContent = String(values[index]).padStart(2, "0");
        // Days and hours show only when there are any
        node.hidden = index === 0 ? !values[0] : index === 1 ? !values[0] && !values[1] : false;
      });
      premiereStage.classList.toggle("is-final", total <= 10);
      premiereMusic?.final(total <= 10);
      if (total <= 10 && total !== lastTick) { lastTick = total; premiereMusic?.tick(); }
      // Screen readers hear the time left once a minute, then every second for the last 10
      const pad = value => String(value).padStart(2, "0");
      const clock = (values[0] ? ui.t("svpPremiereDaysShort", { n: values[0] }) + " " : "") + (values[0] || values[1] ? pad(values[1]) + ":" : "") + pad(values[2]) + ":" + pad(values[3]);
      const say = total <= 10 ? String(total) : ui.t("svpPremiereLeft", { time: clock });
      if (total <= 10 || values[3] === 0) { if (say !== lastSpoken) spoken.textContent = lastSpoken = say; }
    };
    tick();
    premiereTimer = setInterval(tick, 250);
  }
  lifecycle.signal.addEventListener("abort", () => clearInterval(premiereTimer), { once: true });

  // ------------------------------------------------------------------ loading
  async function load() {
    clearTimeout(processingRetry);
    if (premiereStage) clearPremiere();
    find("[data-watch-skeleton]").hidden = Boolean(video);
    find("[data-watch-related-section]").hidden = true;
    followDetails = null;
    if (!videoId) { showFailure("not_found"); return; }
    const done = window.SVPProgress.begin();
    try {
      const offlineLookup = offline.find(videoId).catch(() => null);
      const wantOffline = params.get("offline") === "1" || navigator.onLine === false;
      if (wantOffline) offlineEntry = await offlineLookup;
      if (wantOffline && offlineEntry?.state === "done") { await loadOffline(); return; }
      let data;
      try {
        const query = withPreferences({ video: videoId });
        data = await (window.SVPWatchLoad?.take(query, lifecycle.signal) || window.SVPApi.request("videosLoad", "/watch?" + query, { signal: lifecycle.signal }));
        if (lifecycle.signal.aborted) return;
      }
      catch (error) {
        if (error.name === "AbortError") return;
        if (error.code === "birthday_required") {
          showFailure("birthday_required", Boolean(video));
          await confirmMature({ birthday: true, account: error.data?.details?.signedIn });
          return;
        }
        if (!error.status) offlineEntry = await offlineLookup;
        // A network problem with a verified download falls back to offline playback
        if (!error.status && offlineEntry?.state === "done") { await loadOffline(); return; }
        followDetails = error.data?.details || null;
        showFailure(!error.status ? (navigator.onLine === false ? "offline" : "connect") : window.SVPErrors.playerCodeFor(error), !error.status && Boolean(video));
        if (followDetails?.channel) renderChannelOnly(followDetails.channel);
        return;
      }
      video = data.video;
      isOffline = false;
      root.classList.remove("is-offline");
      render();
      shorts?.update(video, { offline: false });
      find("[data-watch-skeleton]").hidden = true;
      // A premiere that hasn't started: its countdown takes the player's place; chat, comments and Up next work
      if (premiereWaiting(video)) {
        showPremiere();
        mountComments(find("[data-watch-comments]"), video, { seek: () => {}, offline: false, onPreview: paintCommentPreview, listPending: renderPending });
        scheduleStats();
        loadRelated();
        return;
      }
      if (video.status === "failed" || video.status === "removed") { showFailure("unavailable", true); return; }
      if (video.status && !["ready", "live"].includes(video.status)) { showFailure("processing", true); return; }
      if (isMature(video) && !await confirmMature()) { if (!lifecycle.signal.aborted) player.fail("mature_confirmation"); return; }
      if (lifecycle.signal.aborted) return;
      const saved = Number(video.playbackProgress?.positionSeconds) || 0;
      // A live stream plays from its live manifest, near the newest part
      const streaming = video.kind === "live" && ["live", "starting"].includes(video.status) && !video.endedAt;
      const startAt = streaming ? 0 : requestedStart ?? (video.playbackProgressEnabled && saved > 5 && saved < (video.durationSeconds || Infinity) - 5 ? saved : 0);
      // Cast: only in browsers that can cast (Remote Playback API), for videos that aren't streaming live. While a receiver
      // is already playing, the next video waits for its cast link so it goes straight to the receiver.
      const castRequest = !streaming && "remote" in player.media
        ? window.SVPApi.request("cast", "/cast?" + new URLSearchParams({ videoId: video.id }), { signal: lifecycle.signal }).then(cast => cast?.url || null).catch(() => null)
        : null;
      const castUrl = castRequest && player.media.remote.state !== "disconnected" ? await castRequest : null;
      if (lifecycle.signal.aborted) return;
      const playback = player.load({
        castUrl,
        video, source: data.source || (streaming ? { kind: "live", manifest: "/api/supervidplayer/live/manifest?videoId=" + encodeURIComponent(video.id) } : { kind: "segments", renditions: window.SVPPlayerTools.onlineRenditions(video), fallback: video.previewSrc }),
        defaultCaptions: video.defaultCaptions, storyboard: video.storyboard || null, chapters: video.chapters || [], startAt, autoplay: !page.hidden,
        hasNext: Boolean(nextTarget()), hasPrevious: Boolean(previousTarget()),
      });
      void loadTracks();
      void loadEndScreens().then(ends => { if (!lifecycle.signal.aborted) player.endScreens = ends; });
      if (listId) loadList();
      void offlineLookup.then(entry => { offlineEntry = entry; });
      mountComments(find("[data-watch-comments]"), video, { seek: seconds => player.seekTo(seconds), offline: false, onPreview: paintCommentPreview, listPending: renderPending });
      void moments?.mount(video);
      // Watch parties are for videos everyone with the link can watch
      if (party && !streaming) void party.mount(video);
      scheduleStats();
      if (castRequest && !castUrl) void castRequest.then(url => { if (url && !lifecycle.signal.aborted) player.setCastSource(url, video.id); });
      await playback;
      if (await player.waitUntilReady(lifecycle.signal)) loadRelated();
    } finally {
      done();
      const skeleton = find("[data-watch-skeleton]");
      if (skeleton) skeleton.hidden = true;
    }
  }

  async function loadOffline() {
    isOffline = true;
    root.classList.add("is-offline");
    const entry = offlineEntry;
    const check = await offline.authorize(entry);
    video = { ...entry.video, id: entry.videoId, durationSeconds: entry.durationSeconds || entry.video?.durationSeconds, thumbnail: await offline.thumbnail(entry.videoId) };
    if (video.thumbnail) objectUrls.push(video.thumbnail);
    render();
    shorts?.update(video, { offline: true });
    if (!check.ok) { showFailure(check.code, true); return; }
    if (isMature(video) && !await confirmMature()) { if (!lifecycle.signal.aborted) player.fail("mature_confirmation"); return; }
    let source;
    try { source = await offline.source(entry); } catch { showFailure("offline_file", true); return; }
    if (source.revoke) objectUrls.push(source.url);
    const board = await offline.storyboard(entry);
    for (const sheet of board?.sheets || []) if (sheet) objectUrls.push(sheet);
    const tracks = (entry.captions || []).map(track => ({ ...track, renderMode: track.renderMode || (track.kind === "auto" ? "progressive" : "instant") }));
    const downloaded = new Set((await offline.list()).filter(item => item.state === "done").map(item => item.videoId));
    // Offline end screens only open videos downloaded and authorized on this device
    const ends = (entry.video?.endScreens || []).filter(item => item.type === "video" && downloaded.has(String(item.target))).map(item => ({ ...item, video: { id: item.target, title: item.label } }));
    await player.load({
      video, source, tracks, defaultCaptions: entry.video?.defaultCaptions === true, storyboard: board, chapters: entry.video?.chapters || [],
      startAt: requestedStart ?? await offline.readProgress(entry.videoId), autoplay: true, offline: true,
      hasNext: Boolean(nextTarget()), hasPrevious: Boolean(previousTarget()), endScreens: ends,
    });
    setTranscriptTracks(tracks.filter(track => track.cues?.length));
    tracksChecked = true; paintTranscriptNone();
    mountComments(find("[data-watch-comments]"), video, { offline: true, listPending: renderPending });
    void moments?.mount(video);
    if (await player.waitUntilReady(lifecycle.signal)) renderOfflineRelated(downloaded);
  }

  function showFailure(code, keepDetails = false) {
    find("[data-watch-skeleton]").hidden = true;
    if (!keepDetails) find("[data-watch-details]").hidden = true;
    player.fail(code, errorActions(code));
    clearTimeout(processingRetry);
    if (code === "processing" && !lifecycle.signal.aborted) processingRetry = setTimeout(load, 5000);
  }
  function renderChannelOnly(channel) {
    const details = find("[data-watch-details]");
    details.hidden = false;
    commentPreview.hidden = true;
    for (const selector of ["[data-watch-title]", "[data-watch-meta]", "[data-watch-description]", "[data-watch-chapters]", "[data-watch-comments]"]) find(selector).hidden = true;
    transcript?.reset();
    pendingTracks = null;
    find(".svp-watch-actions").hidden = true;
    renderChannel({ channelId: channel.id, channelName: channel.name, channelHandle: channel.username, channelAvatar: channel.profilePictureUrl, channelVerified: channel.verified, following: false });
  }

  async function loadTracks() {
    const signal = lifecycle.signal;
    const url = "/captions?" + withPreferences({ video: video.id });
    let timer;
    let lastVersion;
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    const checked = () => { if (!tracksChecked) { tracksChecked = true; paintTranscriptNone(); } };
    async function refresh() {
      try {
        const data = await window.SVPApi.request("captionsLoad", url, { signal });
        if (signal.aborted) return;
        const tracks = data.tracks.filter(track => track.cues?.length);
        const version = JSON.stringify(tracks.map(track => [track.language, track.kind, track.version]));
        if (version !== lastVersion) {
          player.addTracks(tracks, data.defaultCaptions);
          setTranscriptTracks(tracks);
          lastVersion = version;
        }
        checked();
        if (!["processing", "queued"].includes(data.captionJob?.state)) return;
      } catch (error) {
        if (!signal.aborted) checked();
        if (signal.aborted || error.status >= 400 && error.status < 500 && error.status !== 429) return;
      }
      timer = setTimeout(refresh, 20000);
    }
    await refresh();
  }
  async function loadEndScreens() {
    if (video.endScreensEnabled === false || !(video.endScreens || []).length) return [];
    try { return (await window.SVPApi.request("videosLoad", "/end-screens?" + withPreferences({ video: video.id }), { signal: lifecycle.signal })).items; }
    catch { return []; }
  }
  function endScreenItem(item) {
    const style = "inset-inline-start:" + item.x + "%;inset-block-start:" + item.y + "%;inline-size:" + item.w + "%;block-size:" + item.h + "%";
    if (item.video) {
      const link = h("a", { class: "svp-end-item svp-end-video liquid-glass", style, href: videos.watchUrl(item.video, isOffline ? { offline: "1" } : {}) }, [
        videos.safeMedia(item.video.thumbnail) ? h("img", { src: item.video.thumbnail, alt: "" }) : ui.icon("play"),
        h("span", { class: "svp-end-label", dir: "auto", text: item.video.title || "" }),
      ]);
      return link;
    }
    if (isOffline) return null;
    if (item.playlist) return h("a", { class: "svp-end-item svp-end-playlist liquid-glass", style, href: "/supervidplayer/playlist?" + new URLSearchParams({ list: item.playlist.id }) }, [ui.icon("list-video"), h("span", { class: "svp-end-label", dir: "auto", text: item.playlist.title || "" })]);
    if (item.channel && item.type === "follow" && !item.channel.own) {
      const button = h("button", { type: "button", class: "svp-end-item svp-end-follow liquid-glass", style, "aria-pressed": String(item.channel.following) }, [posts.avatar(item.channel, "mx-avatar-lg"), h("span", { i18n: item.channel.following ? "svpChFollowing" : "svpChFollow" })]);
      button.addEventListener("click", async () => {
        if (await window.SVPAccount?.requireFollow?.() === false) return;
        try {
          await window.SVPApi.request(item.channel.following ? "unfollow" : "follow", "/channel/follow", { method: "POST", body: { channelId: item.channel.id, action: item.channel.following ? "unfollow" : "follow" } });
          item.channel.following = !item.channel.following;
          button.setAttribute("aria-pressed", String(item.channel.following));
          button.querySelector("span[data-mx-i18n]").dataset.mxI18n = item.channel.following ? "svpChFollowing" : "svpChFollow";
          ui.translate(button);
        } catch (error) { ui.toast(window.SVPErrors.text(error), { type: "error" }); }
      });
      return button;
    }
    if (item.channel) return h("a", { class: "svp-end-item svp-end-channel liquid-glass", style, href: "/supervidplayer/@" + encodeURIComponent(item.channel.username || "") }, [posts.avatar(item.channel, "mx-avatar-lg"), h("bdi", { text: item.channel.name })]);
    if (item.link) return h("a", { class: "svp-end-item svp-end-link liquid-glass", style, href: item.link.url, rel: "noopener noreferrer nofollow", target: "_blank" }, [ui.icon("link"), h("span", { text: item.link.label })]);
    return null;
  }

  // ------------------------------------------------------------------ rendering
  function renderChannel(value) {
    const href = videos.channelHref(value);
    const avatar = find("[data-watch-avatar]");
    const name = find("[data-watch-channel]");
    // The channel shows right away, but it opens only once svp-render.js is ready
    for (const link of [avatar, name]) {
      if (renderPending) link.removeAttribute("href");
      else link.href = href;
    }
    avatar.replaceChildren(posts.avatar({ name: value.channelName, profilePictureUrl: value.channelAvatar }, ""));
    name.replaceChildren(h("bdi", { text: value.channelName || "" }));
    if (value.channelVerified) { const badge = ui.icon("badge-check"); badge.setAttribute("aria-label", ui.t("svpVerified")); name.append(badge); }
    const followers = find("[data-watch-followers]");
    followers.textContent = Number.isFinite(value.channelFollowerCount) ? posts.plural("svpChFollowers", value.channelFollowerCount) : "";
    const follow = find("[data-watch-follow]");
    follow.hidden = renderPending || Boolean(value.channelOwn) || isOffline || !value.channelId;
    syncFollow(Boolean(value.following));
  }
  function syncFollow(following) {
    const follow = find("[data-watch-follow]");
    window.SVPGames.paintFollow(follow, following);
  }
  function linkify(container, text) {
    container.replaceChildren();
    const pattern = /(\bhttps?:\/\/[^\s<>"']+)|(?:^|(?<=\s))((?:\d{1,2}:)?\d{1,2}:\d{2})(?=\s|$|[.,)])/g;
    let last = 0;
    for (const match of String(text).matchAll(pattern)) {
      container.append(text.slice(last, match.index));
      if (match[1]) {
        try {
          const url = new URL(match[1]);
          container.append(["http:", "https:"].includes(url.protocol) ? h("a", { href: url.href, rel: "noopener noreferrer nofollow", target: "_blank", text: match[1] }) : match[1]);
        } catch { container.append(match[1]); }
      } else {
        const seconds = window.SVPCaptions.parseTime(match[2].split(":").length === 2 ? "0:" + match[2] : match[2]);
        const stamp = h("button", { type: "button", class: "svp-timestamp", text: match[2] });
        stamp.addEventListener("click", () => { player.seekTo(seconds); player.host.focus({ preventScroll: true }); window.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); });
        container.append(stamp);
      }
      last = match.index + match[0].length;
    }
    container.append(text.slice(last));
  }
  function render() {
    const details = find("[data-watch-details]");
    details.hidden = false;
    for (const selector of ["[data-watch-title]", "[data-watch-description]", "[data-watch-comments]"]) find(selector).hidden = false;
    find(".svp-watch-actions").hidden = false;
    document.title = (video.title ? video.title + " · " : "") + "SuperVidPlayer";
    find("[data-watch-title]").textContent = video.title || "";
    const badges = [];
    if (video.visibility === "followers_only") badges.push(h("span", { class: "svp-chip-followers" }, [ui.icon("users"), h("span", { i18n: "visibility_followers_only" })]));
    if (video.visibility === "unlisted") badges.push(h("span", { class: "svp-chip-followers" }, [ui.icon("link"), h("span", { i18n: "visibility_unlisted" })]));
    if (video.visibility === "private") badges.push(h("span", { class: "svp-chip-followers" }, [ui.icon("lock"), h("span", { i18n: "visibility_private" })]));
    if (isOffline) badges.push(h("span", { class: "svp-chip-offline" }, [ui.icon("arrow-down-to-line"), h("span", { i18n: "watchOfflineBadge" })]));
    if (video.paidPromotion) badges.push(h("span", { class: "svp-chip-followers" }, [ui.icon("info"), h("span", { i18n: "detailsPaidPromotion" })]));
    if (video.syntheticContent) badges.push(h("span", { class: "svp-chip-followers" }, [ui.icon("sparkles"), h("span", { i18n: "detailsSynthetic" })]));
    if (video.premiere) badges.push(h("span", { class: "svp-chip-followers svp-chip-premiere" }, [ui.icon("clapperboard"), h("span", { i18n: "svpPremiere" })]));
    if (video.vr) badges.push(h("span", { class: "svp-chip-followers" }, [ui.icon("orbit"), h("span", { i18n: video.vr.stereo && video.vr.stereo !== "mono" ? (Number(video.vr.projection) === 180 ? "svpVrBadge1803d" : "svpVrBadge3603d") : Number(video.vr.projection) === 180 ? "svpVrBadge180" : "svpVrBadge360" })]));
    find("[data-watch-badges]").replaceChildren(...badges);
    renderChannel(video);
    // Ratings
    const rating = find("[data-watch-rating]");
    rating.hidden = false;
    syncRatings(video.selectedReaction, video.likeCount, video.dislikeCount);
    for (const selector of ["[data-watch-like]", "[data-watch-dislike]", "[data-watch-follow]"]) find(selector).disabled = isOffline;
    if (isOffline) rating.title = ui.t("watchNeedsConnection");
    // Actions
    find("[data-watch-share]").hidden = isOffline;
    const canOffline = !isOffline, canMp4 = !isOffline && (video.allowDownload !== false || video.isOwner);
    find("[data-watch-download-anchor]").hidden = !canOffline && !canMp4;
    downloadMenu.querySelector('[data-value="offline"]').hidden = !canOffline;
    downloadMenu.querySelector('[data-value="mp4"]').hidden = !canMp4;
    find("[data-watch-save]").hidden = isOffline;
    find("[data-watch-more]").replaceChildren(...(isOffline ? [] : [videos.menuButton(video, null, { context: "watch", sendMoment: () => sendMoment(), startParty: party && video.status === "ready" && ["public", "unlisted"].includes(video.visibility) ? () => party.start() : null })]));
    paintPendingActions();
    paintCommentPreview("");
    commentPreview.hidden = isOffline || video.commentsEnabled === false || Boolean(video.madeForKids);
    renderMeta();
    syncChat();
    // Description
    linkify(find("[data-watch-description-text]"), video.description || "");
    const gameLink = find("[data-watch-game]");
    if (gameLink) { gameLink.replaceChildren(); gameLink.hidden = !video.game; if (video.game) gameLink.append(window.SVPGames.card(video.game)); }
    renderExtra();
    const description = find("[data-watch-description]");
    description.classList.remove("is-expanded");
    const toggle = find("[data-watch-expand]");
    requestAnimationFrame(() => { toggle.hidden = description.scrollHeight <= description.clientHeight + 4 && find("[data-watch-extra]").hidden; });
    renderChapters();
    renderPlaylist();
    renderQueue();
    ui.translate(page); ui.enhance(page);
  }
  // ------------------------------------------------------------------ details under the title
  // Live views (refreshed while you watch; live streams and premieres also show how many are watching now),
  // how long ago it was published (hover or focus for the weekday, date, week and time, in AM/PM), duration,
  // likes, dislikes, and the first 3 hashtags.
  let liveWatching = null, statsTimer = 0, reacting = false;
  const formatNumber = value => new Intl.NumberFormat(ui.locale).format(value);
  function isoWeek(date) {
    const day = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const weekday = day.getUTCDay() || 7;
    day.setUTCDate(day.getUTCDate() + 4 - weekday);
    const yearStart = new Date(Date.UTC(day.getUTCFullYear(), 0, 1));
    return Math.ceil(((day - yearStart) / 86400000 + 1) / 7);
  }
  const longDate = date => new Intl.DateTimeFormat(ui.locale, { weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).format(date);
  function metaItem(icon, visible, spoken, attrs = {}) {
    return h("li", { class: "svp-watch-meta-item", ...attrs }, [
      ui.icon(icon),
      spoken ? h("span", { class: "mx-visually-hidden", text: spoken }) : null,
      typeof visible === "string" ? h("span", { "aria-hidden": spoken ? "true" : null, text: visible }) : visible,
    ]);
  }
  function renderMeta() {
    const meta = find("[data-watch-meta]");
    if (!meta || !video) return;
    const items = [];
    const liveNow = !isOffline && Boolean(window.SVPLiveChat?.isLive(video)) && !(video.endedAt && Date.parse(video.endedAt) <= Date.now());
    if (liveNow && Number.isFinite(liveWatching)) items.push(metaItem("radio", ui.t("svpWtWatching", { n: formatNumber(liveWatching) }), null, { class: "svp-watch-meta-item is-live" }));
    const views = Number(video.viewCount);
    if (!isOffline && video.viewCount !== null && video.viewCount !== undefined && Number.isFinite(views)) items.push(metaItem("eye", ui.t("viewsCount", { n: formatNumber(views) })));
    const date = new Date(video.publishedAt || video.createdAt);
    if (Number.isFinite(date.getTime())) {
      const detail = longDate(date) + " · " + ui.t("svpWtWeek", { n: formatNumber(isoWeek(date)) });
      const ago = posts.timeAgo(date);
      items.push(metaItem("calendar-clock", h("time", { class: "svp-watch-meta-date", datetime: date.toISOString(), tabindex: "0", "data-tooltip": detail, "aria-label": ago + ", " + detail, text: ago })));
    }
    const seconds = Number(video.durationSeconds);
    if (seconds > 0 && Number.isFinite(seconds)) {
      const length = window.SVPPlayerTools.clock(seconds);
      items.push(metaItem("timer", length, ui.t("svpWtDuration") + ": " + length));
    }
    if (video.likeCount !== null && video.likeCount !== undefined) items.push(metaItem("thumbs-up", videos.compact(video.likeCount), ui.t("svpWtLikes") + ": " + formatNumber(video.likeCount)));
    if (video.dislikeCount !== null && video.dislikeCount !== undefined) items.push(metaItem("thumbs-down", videos.compact(video.dislikeCount), ui.t("svpWtDislikes") + ": " + formatNumber(video.dislikeCount)));
    const tags = (video.tags || []).map(tag => String(tag).replace(/^#/, "").trim()).filter(Boolean).slice(0, 3);
    if (tags.length) items.push(h("li", { class: "svp-watch-meta-item svp-watch-meta-tags" }, [
      h("span", { class: "mx-visually-hidden", text: ui.t("svpWtHashtags") }),
      ...tags.map(tag => h("a", { href: "/supervidplayer/search?" + new URLSearchParams({ q: "#" + tag }), dir: "auto", text: "#" + tag })),
    ]));
    meta.replaceChildren(...items);
    meta.hidden = !items.length;
    ui.translate(meta);
  }
  // Live views: refreshed every 15 seconds for live streams and premieres, every 30 seconds otherwise, while visible
  function scheduleStats() {
    clearTimeout(statsTimer);
    if (lifecycle.signal.aborted || isOffline || !video) return;
    const live = Boolean(window.SVPLiveChat?.isLive(video));
    statsTimer = setTimeout(refreshStats, live ? 15000 : 30000);
  }
  async function refreshStats() {
    if (lifecycle.signal.aborted || isOffline || !video) return;
    if (document.hidden || page.hidden) { scheduleStats(); return; }
    const id = video.id;
    try {
      const data = await window.SVPApi.request("videosLoad", "/watch/stats?" + withPreferences({ video: id }), { signal: lifecycle.signal, headers: guestHeader() });
      if (lifecycle.signal.aborted || !video || video.id !== id) return;
      video.viewCount = data.viewCount;
      if (!reacting) {
        video.likeCount = data.likeCount;
        video.dislikeCount = data.dislikeCount;
        syncRatings(video.selectedReaction, video.likeCount, video.dislikeCount);
      }
      if (Number.isFinite(data.watching)) liveWatching = data.watching;
      renderMeta();
    } catch { /* the next refresh tries again */ }
    scheduleStats();
  }
  on(document, "visibilitychange", () => { if (!document.hidden && video && !isOffline) { clearTimeout(statsTimer); void refreshStats(); } });
  lifecycle.signal.addEventListener("abort", () => clearTimeout(statsTimer), { once: true });

  function renderExtra() {
    const extra = find("[data-watch-extra]");
    const blocks = [];
    const list = (key, items) => items.length ? h("div", { class: "svp-watch-extra-block" }, [h("h3", { i18n: key }), h("ul", {}, items.map(text => h("li", { dir: "auto", text })))]) : null;
    blocks.push(list("detailsCredits", (video.credits || []).map(item => (item.role ? item.role + ": " : "") + item.name)));
    blocks.push(list("detailsMusicCredits", (video.musicCredits || []).map(item => [item.title, item.artist, item.license].filter(Boolean).join(" · "))));
    if ((video.collaborators || []).length) blocks.push(h("div", { class: "svp-watch-extra-block" }, [h("h3", { i18n: "detailsCollaborators" }), h("p", {}, video.collaborators.map((item, index) => [index ? ", " : "", h("a", { href: "/supervidplayer/@" + encodeURIComponent(item.username || ""), text: item.name })]).flat())]));
    if ((video.tags || []).length) blocks.push(h("p", { class: "svp-watch-tags" }, video.tags.map(tag => h("a", { href: "/supervidplayer/search?" + new URLSearchParams({ q: tag }), text: "#" + tag }))));
    if (video.license && video.license !== "standard") blocks.push(h("p", { class: "mu-muted", i18n: "license_" + video.license.replace(/-/g, "_") }));
    const filled = blocks.filter(Boolean);
    extra.replaceChildren(...filled);
    extra.hidden = !filled.length;
  }
  function renderChapters() {
    const chapters = video.chapters || [];
    const section = find("[data-watch-chapters]");
    section.hidden = chapters.length < 2;
    find("[data-watch-chapter-list]").replaceChildren(...chapters.map(chapter => {
      const button = h("button", { type: "button", class: "svp-chapter" }, [h("span", { class: "svp-chapter-time", text: window.SVPPlayerTools.clock(chapter.start) }), h("span", { dir: "auto", text: chapter.title })]);
      button.addEventListener("click", () => player.seekTo(chapter.start));
      return h("li", {}, [button]);
    }));
  }
  function syncRatings(selected, likes, dislikes) {
    const like = find("[data-watch-like]"), dislike = find("[data-watch-dislike]");
    like.setAttribute("aria-pressed", String(selected === "like"));
    dislike.setAttribute("aria-pressed", String(selected === "dislike"));
    like.dataset.mxI18nLabel = "watchLike"; dislike.dataset.mxI18nLabel = "watchDislike";
    const count = value => value === null || value === undefined ? "" : videos.compact(value);
    find("[data-watch-like-count]").textContent = count(likes);
    find("[data-watch-dislike-count]").textContent = count(dislikes);
    // Like share meter under the reactions (only when both counts are shown and there's at least one reaction)
    const meter = find("[data-watch-rating-meter]"), total = (Number(likes) || 0) + (Number(dislikes) || 0);
    const shown = likes !== null && likes !== undefined && dislikes !== null && dislikes !== undefined && total > 0;
    meter.hidden = !shown;
    if (shown) {
      const share = likes / total;
      find("[data-watch-rating-fill]").style.inlineSize = (share * 100).toFixed(1) + "%";
      meter.setAttribute("aria-label", ui.t("svpWtLikedShare", { n: new Intl.NumberFormat(ui.locale, { style: "percent", maximumFractionDigits: 0 }).format(share) }));
    }
    ui.translate(like); ui.translate(dislike);
    renderMeta();
  }
  async function react(reaction) {
    if (!video || reacting || isOffline) return;
    const target = video;
    const previous = { selected: video.selectedReaction, likes: video.likeCount, dislikes: video.dislikeCount };
    const next = video.selectedReaction === reaction ? null : reaction;
    // The selected button represents a saved reaction; failed clicks only add to the local count.
    const adjust = (count, was, now, name) => count === null || count === undefined ? count : count + (now === name ? 1 : 0) - (was === name ? 1 : 0);
    video.likeCount = adjust(video.likeCount, previous.selected, next, "like");
    video.dislikeCount = adjust(video.dislikeCount, previous.selected, next, "dislike");
    video.selectedReaction = next;
    syncRatings(next, video.likeCount, video.dislikeCount);
    reacting = true;
    try {
      const data = await window.SVPApi.request("saveChanges", "/watch", { method: "POST", body: { action: "reaction", videoId: video.id, reaction }, headers: guestHeader() });
      if (video !== target || lifecycle.signal.aborted) return;
      if (video.likeCount !== null) { video.likeCount = data.counts.likeCount; video.dislikeCount = data.counts.dislikeCount; }
      syncRatings(video.selectedReaction, video.likeCount, video.dislikeCount);
    } catch {
      if (video !== target || lifecycle.signal.aborted) return;
      const increment = (count, name) => count === null || count === undefined ? count : count + (reaction === name ? 1 : 0);
      Object.assign(video, { selectedReaction: previous.selected, likeCount: increment(previous.likes, "like"), dislikeCount: increment(previous.dislikes, "dislike") });
      syncRatings(video.selectedReaction, video.likeCount, video.dislikeCount);

    } finally { reacting = false; }
  }

  // ------------------------------------------------------------------ playlist and queue
  // Up next loads its videos only once svp-render.js is ready
  function loadList() {
    if (renderPending) { pendingPlaylist = true; return; }
    void loadPlaylist().then(() => {
      if (lifecycle.signal.aborted) return;
      renderPlaylist(); renderQueue();
      player.buttons.next.hidden = !nextTarget();
      player.buttons.previous.hidden = !previousTarget();
    });
  }
  async function loadPlaylist() {
    try {
      const path = listId === "WL" ? "/playlists?watchLater=1" : "/playlists?" + new URLSearchParams({ id: listId });
      const { playlist: candidate } = await window.SVPPlaylists.request("playlistsLoad", path, { signal: lifecycle.signal });
      const ids = candidate?.videos?.map(item => String(item.id)) || [];
      playlist = ids.includes(String(videoId)) ? candidate : null;
      if (!playlist) return;
      const state = listState();
      if (state.shuffle && (!state.order || state.order.length !== ids.length)) saveListState({ order: shuffled(ids) });
    } catch (error) { if (error.name !== "AbortError") { playlist = null; ui.toast(window.SVPErrors.text(error), { type: "error" }); } }
  }
  function shuffled(ids) { const copy = [...ids]; for (let i = copy.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [copy[i], copy[j]] = [copy[j], copy[i]]; } return copy; }
  function playlistOrder() {
    if (!playlist) return [];
    const state = listState();
    const ids = playlist.videos.map(item => String(item.id));
    return state.shuffle && state.order?.length === ids.length ? state.order : ids;
  }
  function nextTarget() {
    if (playlist) {
      const order = playlistOrder(), index = order.indexOf(String(videoId)), state = listState();
      if (state.repeat === "one") return { id: videoId, list: true };
      if (index >= 0 && index + 1 < order.length) return { id: order[index + 1], list: true };
      if (state.repeat === "all" && order.length) return { id: order[0], list: true };
      return null;
    }
    const queued = window.SVPQueue.read()[0];
    if (queued) return { id: queued.id, queue: true };
    return null;
  }
  function previousTarget() {
    if (!playlist) return null;
    const order = playlistOrder(), index = order.indexOf(String(videoId));
    return index > 0 ? { id: order[index - 1], list: true } : null;
  }
  function open(target) {
    const query = { v: target.id };
    if (target.list) query.list = listId;
    if (isOffline) query.offline = "1";
    const destination = "/supervidplayer/watch?" + new URLSearchParams(query);
    if (window.SVPShell) window.SVPShell.navigate(destination);
    else location.assign(destination);
  }
  function goNext(manual) {
    let target = nextTarget();
    if (target?.queue) window.SVPQueue.shift();
    if (!target && !manual && !playlist) {
      // Autoplay: the first related video (honors recommendation feedback; offline only downloaded ones)
      const first = related[0];
      if (first) target = { id: first.id };
    }
    if (!target) return;
    if (target.id === videoId && target.list) { player.seekTo(0); player.play(); return; }
    if (!manual && playlist && listState().autoplay === false) return;
    open(target);
  }
  function goPrevious() { const target = previousTarget(); if (target) open(target); else player.seekTo(0); }
  function renderPlaylist() {
    const panel = find("[data-watch-playlist]");
    panel.hidden = !playlist;
    if (!playlist) {
      find("[data-watch-playlist-title]").textContent = ui.t("playlists");
      find("[data-watch-playlist-position]").textContent = "";
      find("[data-watch-playlist-list]").replaceChildren();
      return;
    }
    const state = listState();
    find("[data-watch-playlist-title]").textContent = playlist.watchLater ? ui.t("watchLater") : playlist.title || playlist.name || "";
    const order = playlistOrder(), index = order.indexOf(String(videoId));
    find("[data-watch-playlist-position]").textContent = ui.t("queuePosition", { n: Math.max(1, index + 1), total: order.length });
    find("[data-watch-shuffle]").setAttribute("aria-pressed", String(Boolean(state.shuffle)));
    const repeat = find("[data-watch-repeat]");
    repeat.setAttribute("aria-pressed", String(Boolean(state.repeat)));
    repeat.replaceChildren(ui.icon(state.repeat === "one" ? "repeat-1" : "repeat"));
    repeat.dataset.mxI18nLabel = state.repeat === "one" ? "playlistRepeatOne" : state.repeat === "all" ? "playlistRepeatAll" : "playlistRepeat";
    find("[data-watch-autoplay]").setAttribute("aria-pressed", String(state.autoplay !== false));
    const byId = new Map(playlist.videos.map(item => [String(item.id), item]));
    find("[data-watch-playlist-list]").replaceChildren(...order.map((id, position) => {
      const item = byId.get(id);
      if (!item) return null;
      const node = videos.card(item, { layout: "row", context: "playlist", params: { list: listId }, position: id === String(videoId) ? "▶" : position + 1 });
      if (id === String(videoId)) node.setAttribute("aria-current", "true");
      return h("li", {}, [node]);
    }).filter(Boolean));
    ui.translate(panel);
  }
  function renderQueue() {
    const items = playlist ? [] : window.SVPQueue.read();
    find("[data-watch-queue]").hidden = !items.length;
    find("[data-watch-queue-list]").replaceChildren(...items.map(item => h("li", {}, [videos.card(item, { layout: "row", context: "queue", menu: false })])));
  }
  on(find("[data-watch-shuffle]"), "click", () => {
    if (!playlist) return;
    const on_ = !listState().shuffle;
    saveListState({ shuffle: on_, order: on_ ? shuffled(playlist.videos.map(item => String(item.id))) : null });
    renderPlaylist();
  });
  on(find("[data-watch-repeat]"), "click", () => {
    if (!playlist) return;
    const current = listState().repeat;
    saveListState({ repeat: current === "all" ? "one" : current === "one" ? null : "all" });
    renderPlaylist();
  });
  on(find("[data-watch-autoplay]"), "click", () => {
    if (!playlist) return;
    saveListState({ autoplay: listState().autoplay === false });
    renderPlaylist();
  });
  on(find("[data-watch-playlist-toggle]"), "click", event => {
    const panel = find("[data-watch-playlist]"), expanded = !panel.classList.toggle("is-collapsed");
    event.currentTarget.setAttribute("aria-expanded", String(expanded));
    event.currentTarget.dataset.mxI18nLabel = expanded ? "queueCollapse" : "queueExpand";
    event.currentTarget.replaceChildren(ui.icon(expanded ? "chevron-up" : "chevron-down"));
    ui.translate(event.currentTarget);
  });
  on(find("[data-watch-scroll-current]"), "click", () => find("[data-watch-playlist-list] [aria-current]")?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
  on(find("[data-watch-queue-clear]"), "click", () => { window.SVPQueue.clear(); renderQueue(); });
  on(find("[data-watch-queue-save]"), "click", videos.saveQueue);
  on(document, "svp-queue-change", () => { renderQueue(); });

  // ------------------------------------------------------------------ related
  async function loadRelated() {
    if (renderPending) { pendingRelated = loadRelated; const list = find("[data-watch-related]"); if (!list.childElementCount) list.replaceChildren(...Array.from({ length: 6 }, () => videos.skeleton("row"))); return; }
    find("[data-watch-related-section]").hidden = false;
    const list = find("[data-watch-related]"), status = find("[data-watch-related-status]");
    list.replaceChildren(...Array.from({ length: 6 }, () => videos.skeleton("row")));
    status.textContent = "";
    try {
      const query = window.SVPVideos.excludedParams(withPreferences({ video: video.id, limit: "20" }));
      const local = videos.localFeedback.read();
      related = (await window.SVPApi.request("recommendationsLoad", "/related?" + query, { signal: lifecycle.signal })).videos
        .filter(item => signedIn() || !local.videos.includes(String(item.id)) && !local.channels.includes(item.channelId));
      list.replaceChildren(...related.map(item => videos.card(item, { layout: "row", context: "related", onRemove: removed => { if (removed) related = related.filter(entry => String(entry.id) !== removed.dataset.videoId); } })));
      if (!related.length) status.textContent = ui.t("watchNoRelated");
    } catch (error) {
      if (error.name === "AbortError") return;
      list.replaceChildren();
      status.textContent = window.SVPErrors.text(error);
    }
  }
  async function renderOfflineRelated(downloaded) {
    if (renderPending) { pendingRelated = () => renderOfflineRelated(downloaded); return; }
    find("[data-watch-related-section]").hidden = false;
    const list = find("[data-watch-related]");
    const entries = (await offline.list()).filter(item => item.state === "done" && item.videoId !== String(videoId));
    related = entries.map(item => ({ id: item.videoId }));
    const cards = [];
    for (const entry of entries) {
      const thumb = await offline.thumbnail(entry.videoId);
      if (thumb) objectUrls.push(thumb);
      const card = videos.card({ id: entry.videoId, title: entry.title, channelName: entry.channelName, durationSeconds: entry.durationSeconds, visibility: entry.visibility }, { layout: "row", context: "offline", menu: false, params: { offline: "1" } });
      if (thumb) card.querySelector(".svp-vcard-thumb").prepend(h("img", { src: thumb, alt: "" }));
      card.querySelector(".svp-vcard-placeholder")?.remove();
      cards.push(card);
    }
    list.replaceChildren(...cards);
    find("[data-watch-related-status]").textContent = cards.length ? "" : ui.t("watchOfflineNoMore");
    void downloaded;
  }

  // ------------------------------------------------------------------ actions
  // Waiting for svp-render.js, Share, Download, Save and More stay on screen but do nothing (their menus and
  // dialogs don't open); Like and Dislike work. Shorts mode's Share drives the same button, so it waits too.
  const waitingAction = button => button && !button.matches("[data-watch-like], [data-watch-dislike]");
  function paintPendingActions() {
    for (const button of find(".svp-watch-actions").querySelectorAll("button")) {
      if (!waitingAction(button)) continue;
      if (renderPending) button.setAttribute("aria-disabled", "true");
      else button.removeAttribute("aria-disabled");
    }
  }
  find(".svp-watch-actions").addEventListener("click", event => {
    if (!renderPending || !waitingAction(event.target.closest("button"))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { capture: true, signal: lifecycle.signal });
  find(".svp-watch-actions").querySelectorAll("button").forEach(button => button.setAttribute("data-mu-ripple", ""));
  on(find("[data-watch-like]"), "click", () => react("like"));
  on(find("[data-watch-dislike]"), "click", () => react("dislike"));
  on(find("[data-watch-share]"), "click", () => { if (video) posts.share({ url: new URL("/supervidplayer/watch?" + new URLSearchParams({ v: video.id }), location.origin).href, title: video.title, text: video.channelName || "" }); });
  on(find("[data-watch-save]"), "click", () => { if (video) videos.saveToPlaylist(video); });
  on(downloadMenu, "mx-select", event => {
    if (!video) return;
    const value = event.detail.value;
    if (value === "offline") void videos.act("offline", video, null, {});
    if (value === "mp4") void videos.download(video, "mp4");
  });
  on(find("[data-watch-follow]"), "click", async event => {
    const button = event.currentTarget;
    if (renderPending) return; // Follow waits for svp-render.js (Shorts mode clicks it from its overlay)
    if (await window.SVPAccount?.requireFollow?.() === false) return;
    const following = button.getAttribute("aria-pressed") === "true";
    button.disabled = true;
    syncFollow(!following);
    try {
      const data = await window.SVPApi.request(following ? "unfollow" : "follow", "/channel/follow", { method: "POST", body: { channelId: video.channelId, action: following ? "unfollow" : "follow" }, headers: guestHeader() });
      video.following = Boolean(data.channel.following);
      video.channelFollowerCount = data.channel.followerCount;
      renderChannel(video);
      // Unfollowing a Followers only video ends online access right away
      if (following && video.visibility === "followers_only" && !video.isOwner) load();
    } catch (error) { syncFollow(following); ui.toast(window.SVPErrors.text(error), { type: "error" }); }
    finally { button.disabled = false; }
  });
  on(find("[data-watch-expand]"), "click", event => {
    const description = find("[data-watch-description]"), expanded = description.classList.toggle("is-expanded");
    event.currentTarget.setAttribute("aria-expanded", String(expanded));
    event.currentTarget.querySelector("span").dataset.mxI18n = expanded ? "watchShowLess" : "watchShowMore";
    ui.translate(event.currentTarget);
  });

  // ------------------------------------------------------------------ views, playback samples, progress
  function guestHeader() {
    if (signedIn()) return {};
    const guest = window.SVPStorage.session.getItem("svp-watch-guest") || "guest:" + crypto.randomUUID();
    window.SVPStorage.session.setItem("svp-watch-guest", guest);
    return { "X-SVP-Guest-Id": guest };
  }
  const media = player.media;
  if (videoId) media.dataset.svpHistoryVideo = videoId;
  let counting, counted = false, previousClock, previousMedia, seconds = 0, mediaSeconds = 0, lastSave = 0, lastPosition = -1, saving = false;
  function measure() {
    const now = performance.now();
    if (previousClock !== undefined && !media.seeking) {
      const elapsed = (now - previousClock) / 1000, advanced = media.currentTime - previousMedia;
      if (elapsed > 0 && elapsed <= 5 && advanced > 0 && advanced <= elapsed * media.playbackRate + 0.25) {
        seconds += Math.min(elapsed, advanced / media.playbackRate);
        mediaSeconds += Math.min(advanced, elapsed * media.playbackRate);
      }
    }
    previousClock = now; previousMedia = media.currentTime;
  }
  function flush() {
    if (isOffline || !counted || seconds < 0.5 || !Number.isFinite(media.duration) || media.duration <= 0) return;
    const sample = { action: "playback", videoId: video.id, sampleId: crypto.randomUUID(), seconds: Math.min(30, seconds), mediaSeconds: Math.min(mediaSeconds, Math.min(30, seconds) * 16), fraction: Math.min(1, media.currentTime / media.duration) };
    seconds = mediaSeconds = 0;
    fetch("/api/supervidplayer/watch", { method: "POST", keepalive: true, credentials: "same-origin", headers: { "Content-Type": "application/json", ...guestHeader() }, body: JSON.stringify(sample) }).catch(() => {});
  }
  async function savePosition(force) {
    if (!video || saving || media.readyState < 1) return;
    const position = Math.floor(media.currentTime);
    if (!Number.isFinite(position) || position === lastPosition || !force && Date.now() - lastSave < 15000) return;
    lastSave = Date.now();
    if (isOffline || offlineEntry) offline.saveProgress(video.id, position);
    if (isOffline || !video.playbackProgressEnabled || !video.playbackOwner || video.playbackOwner === "guest") return;
    saving = true;
    try {
      const response = await fetch("/api/supervidplayer/progress", { method: "POST", keepalive: true, credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ videoId: video.id, accountId: video.playbackOwner, positionSeconds: position }) });
      if (response.ok) lastPosition = position;
    } catch { /* saved next time */ } finally { saving = false; }
  }
  on(media, "timeupdate", () => { if (!media.paused) { measure(); if (seconds >= 15) flush(); savePosition(false); } });
  for (const name of ["seeking", "pause", "waiting", "ended"]) on(media, name, () => { if (name !== "seeking") measure(); previousClock = undefined; flush(); if (name === "pause" || name === "ended") savePosition(true); });
  async function recordView(historyEnabled = false) {
    if (historyEnabled && counting) await counting.catch(() => {});
    if (lifecycle.signal.aborted || isOffline || counted && !historyEnabled || counting || !video) return;
    counting = fetch("/api/supervidplayer/watch", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", ...guestHeader() }, body: JSON.stringify({ action: "view", videoId: video.id }) });
    try {
      const response = await counting;
      counted ||= response.ok;
    } catch { /* counted on the next start */ } finally { counting = null; }
  }
  on(media, "playing", () => recordView());
  on(document, "svp-history-policy-change", ({ detail }) => {
    if (!video || !detail.accountId || detail.accountId !== video.playbackOwner) return;
    video.playbackProgressEnabled = detail.enabled;
    if (detail.enabled && !media.paused) {
      void recordView(true);
      void savePosition(true);
    }
  });
  on(window, "pagehide", () => { flush(); savePosition(true); });
  on(window, "online", () => { if (isOffline && params.get("offline") !== "1") ui.toast(ui.t("watchBackOnline"), { icon: "wifi" }); });
  // A live stream that ends: the page loads the video again, which shows the replay once it's processed
  on(find("[data-watch-player]"), "svp-player-live", event => {
    if (event.detail?.state !== "ended" || lifecycle.signal.aborted) return;
    ui.toast(ui.t("svpLiveEndedToast"), { icon: "radio-tower" });
    clearTimeout(processingRetry);
    processingRetry = setTimeout(load, 4000);
  });

  // ------------------------------------------------------------------ svp-render.js ready
  // Everything the reduced view held back comes in: the channel link, Follow, chapters, the comment preview,
  // the comments list, the live chat, the transcript lines, Up next, and the waiting actions.
  function finishRenderPending() {
    if (!renderPending || lifecycle.signal.aborted) return;
    renderPending = false;
    page.removeAttribute("data-svp-render-pending");
    paintPendingActions();
    find("[data-watch-transcript]").hidden = currentTab !== "transcript";
    if (currentTab === "transcript" && transcript?.available) transcript.show({ focus: false, scroll: false });
    if (pendingTracks) { const tracks = pendingTracks; pendingTracks = null; transcript?.setTracks(tracks); }
    paintTranscriptNone();
    if (video) { render(); shorts?.update(video, { offline: isOffline }); }
    else if (followDetails?.channel) renderChannelOnly(followDetails.channel);
    if (pendingComments) { const args = pendingComments; pendingComments = null; args[2] = { ...args[2], listPending: false }; window.SVPComments?.mount(...args); }
    window.SVPComments?.showList();
    if (pendingPlaylist) { pendingPlaylist = false; loadList(); }
    if (pendingRelated) { const run = pendingRelated; pendingRelated = null; void run(); }
  }
  if (renderPending) on(document, "svp-render-ready", finishRenderPending);

  page.addEventListener("component-loading", () => {
    page.removeAttribute("data-svp-render-pending");
    flush(); savePosition(true);
    lifecycle.abort();
    clearTimeout(processingRetry);
    shorts?.destroy();
    player.destroy();
    window.SVPComments?.unmount();
    window.SVPLiveChat?.unmount();
    clearTimeout(statsTimer);
    for (const url of objectUrls) URL.revokeObjectURL(url);
    downloadMenu.remove();
    document.querySelectorAll("body > #svpWatchDownloadMenu").forEach(node => node.remove());
  }, { once: true });
  page.setAttribute("data-svp-watch-ready", "");
  ui.translate(page); ui.enhance(page);
  load();
})();
