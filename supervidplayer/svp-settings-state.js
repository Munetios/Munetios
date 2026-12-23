(() => {
  "use strict";

  const schema = window.SVPSettingsValues;
  const root = document.documentElement;
  const app = document.querySelector(".svp-app");
  const { track } = window.SVPProgress;
  const api = "/api/supervidplayer";
  const storageKey = "svp-menu-preferences";
  const media = matchMedia("(prefers-color-scheme: light)");
  let accountId = null;
  let identityReady = false;
  let unavailable = false;
  let current = schema.merge();
  let accountValues = {};
  let localAccountValues = {};
  let earlyLocalValues = {};
  const localFields = new Set(["theme", "appearance", "alwaysCaptions", "videoPreviews", "reactionPercent", "country", "captions", "captionPresets", "wellbeing", "advanced"]);
  let pendingChannel = null;
  let channelRequest = Promise.resolve();
  let channelRevision = 0;
  let channelFailure = null;
  let configuredSidebar;
  let originalSidebar;

  function applySidebar() {
    const nav = document.getElementById("svpSidebar");
    if (!nav) return;
    if (configuredSidebar !== nav) {
      configuredSidebar = nav;
      originalSidebar = [...nav.children];
    }
    const appearance = current.appearance;
    const ids = new Map(originalSidebar.filter(item => item.matches("a")).map(item => [
      item.dataset.svpSidebarId || item.getAttribute("href").split(/[/#]/).at(-1), item,
    ]));
    for (const id of schema.sidebarIds) {
      const item = ids.get(id);
      if (item) item.hidden = appearance.hiddenSidebar.includes(id);
    }
    const order = [...new Set([...appearance.sidebarOrder, ...schema.sidebarIds])];
    const idOf = new Map([...ids].map(([id, item]) => [item, id]));
    const result = [];
    let group = [];
    const flush = () => {
      if (appearance.sidebarOrder.length) group.sort((a, b) => order.indexOf(idOf.get(a)) - order.indexOf(idOf.get(b)));
      result.push(...group);
      group = [];
    };
    for (const item of originalSidebar) {
      if (schema.sidebarIds.includes(idOf.get(item))) group.push(item);
      else { flush(); result.push(item); }
    }
    flush();
    for (const item of originalSidebar) if (item.matches("hr")) item.hidden = false;
    if (result.some((item, index) => nav.children[index] !== item)) nav.append(...result);
  }

  function applyAppearance() {
    const { theme, appearance } = current;
    const custom = theme === "custom";
    const background = schema.color(appearance.background) ? appearance.background : schema.fields.appearance.background;
    const text = schema.color(appearance.textColor) ? appearance.textColor : schema.fields.appearance.textColor;
    const light = custom ? (parseInt(background.slice(1, 3), 16) * .2126 +
      parseInt(background.slice(3, 5), 16) * .7152 + parseInt(background.slice(5, 7), 16) * .0722) > 128 : media.matches;
    // Until the account's settings arrive, the theme used last time (svp-entry.js) stays, unless this browser has one
    const startupTheme = !identityReady && window.SVPTheme?.cached && !Object.hasOwn(startupValues, "theme");
    if (!startupTheme) {
      const value = theme === "dark" || theme === "light" ? theme : light ? "light" : "dark";
      if (window.SVPTheme) window.SVPTheme.apply(theme, theme === "custom" ? value : undefined, identityReady || Object.hasOwn(startupValues, "theme"));
      else root.setAttribute("data-mu-theme", value);
    }
    for (const surface of [root, document.body]) {
      if (custom) {
        surface.style.setProperty("--mu-bg", background);
        surface.style.setProperty("--mu-text", text);
        surface.style.setProperty("--mu-text-muted", `color-mix(in srgb, ${text} 72%, transparent)`);
      } else {
        for (const token of ["--mu-bg", "--mu-text", "--mu-text-muted"]) surface.style.removeProperty(token);
      }
    }
    root.toggleAttribute("data-svp-reduce-transparency", appearance.reduceTransparency === true);
    root.toggleAttribute("data-svp-reduce-motion", appearance.reduceMotion === true);
    app.dataset.sidebarPosition = appearance.sidebarPosition;
    applySidebar();
  }

  function set(values) {
    current = schema.merge({}, values);
    const managed = window.SVPWebFilter?.get();
    if (managed) {
      const levels = ["off", "moderate", "strict"];
      current.safeVideo = levels[Math.max(levels.indexOf(current.safeVideo), levels.indexOf(managed.forceSafeVideo))] || current.safeVideo;
      current.safeComments ||= managed.forceSafeComments;
    }
    if (pendingChannel) current.activeChannelId = pendingChannel.id;
    applyAppearance();
    document.dispatchEvent(new Event("svp-settings-change"));
  }

  function readStorage(key) {
    try {
      const value = JSON.parse(window.SVPStorage.local.getItem(key));
      if (value && typeof value === "object" && !Array.isArray(value) && schema.valid(value)) return value;
    } catch {
      // Ignore malformed saved settings.
    }
    return {};
  }

  function writeStorage(key, value) {
    if (Object.keys(value).length) window.SVPStorage.local.setItem(key, JSON.stringify(value));
    else window.SVPStorage.local.removeItem(key);
  }

  function mergeChanges(previous, changes) {
    const result = { ...previous, ...changes };
    for (const group of schema.groups) {
      if (Object.hasOwn(changes, group)) result[group] = { ...previous[group], ...changes[group] };
    }
    return result;
  }

  function matchingSettings(values, stored, supported) {
    const result = {};
    for (const key of Object.keys(schema.fields)) {
      if (!Object.hasOwn(values, key)) continue;
      if (schema.groups.includes(key)) {
        const group = Object.fromEntries(
          Object.entries(values[key]).filter(([name]) => Object.hasOwn(stored[key] || {}, name) === supported)
        );
        if (Object.keys(group).length) result[key] = group;
      } else if (Object.hasOwn(stored, key) === supported) {
        result[key] = values[key];
      }
    }
    return result;
  }

  function accountStorageKey() {
    return storageKey + ":" + accountId;
  }

  function localPatch(patch) {
    return Object.fromEntries(Object.entries(patch).filter(([key]) => localFields.has(key)));
  }

  function clearConfirmedLocal(patch, stored) {
    const remaining = structuredClone(localAccountValues);
    for (const [key, value] of Object.entries(patch)) {
      if (schema.groups.includes(key)) {
        for (const [name, item] of Object.entries(value)) {
          if (JSON.stringify(remaining[key]?.[name]) === JSON.stringify(item) && JSON.stringify(stored[key]?.[name]) === JSON.stringify(item)) delete remaining[key][name];
        }
        if (remaining[key] && !Object.keys(remaining[key]).length) delete remaining[key];
      } else if (JSON.stringify(remaining[key]) === JSON.stringify(value) && JSON.stringify(stored[key]) === JSON.stringify(value)) delete remaining[key];
    }
    localAccountValues = remaining;
    writeStorage(accountStorageKey(), remaining);
  }

  async function updateAccount(patch, expectedAccountId) {
    const response = await fetch(api + "/settings", {
      method: "PATCH",
      signal: AbortSignal.timeout(8000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ settings: patch, accountId: expectedAccountId }),
    });
    if (!response.ok) throw new Error("Settings update failed");
    const { settings } = await response.json();
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) throw new Error("Invalid settings response");
    return settings;
  }

  const startupValues = readStorage(storageKey);
  set(startupValues);
  app.querySelector('[data-svp-startup-component="sidebar"]')?.addEventListener("component-rendered", applySidebar);
  media.addEventListener("change", applyAppearance);

  async function refreshAccount() {
    try {
      const response = await fetch(api + "/settings", { signal: AbortSignal.timeout(8000) });
      if (response.status === 401) {
        accountId = null;
        accountValues = {};
        localAccountValues = {};
        earlyLocalValues = {};
        unavailable = false;
        return;
      }
      if (!response.ok) throw new Error("Settings request failed");
      const data = await response.json();
      if (!data.accountId || !data.settings || typeof data.settings !== "object" || Array.isArray(data.settings)) {
        throw new Error("Invalid settings response");
      }
      accountId = data.accountId;
      unavailable = false;
      accountValues = data.settings;
      localAccountValues = mergeChanges(readStorage(accountStorageKey()), earlyLocalValues);
      earlyLocalValues = {};
      writeStorage(accountStorageKey(), localAccountValues);
      const transferable = localPatch(matchingSettings(localAccountValues, accountValues, true));
      if (Object.keys(transferable).length && Object.hasOwn(accountValues, "alwaysCaptions")) {
        try {
          accountValues = await updateAccount(transferable);
          clearConfirmedLocal(transferable, accountValues);
          unavailable = Object.keys(localPatch(matchingSettings(localAccountValues, accountValues, true))).length > 0;
        } catch {
          unavailable = true;
        }
      }
      set(schema.merge(accountValues, localAccountValues));
    } catch {
      unavailable = true;
    } finally {
      identityReady = true;
      applyAppearance(); // the theme is known now (also signed out and offline), so it's remembered for next time
      document.dispatchEvent(new Event("svp-settings-change"));
    }
  }
  const ready = track(refreshAccount);
  document.addEventListener("svp-webfilter-change", () => set(current));
  let queue = ready;

  function persist(patch, { expectedAccountId } = {}) {
    const local = schema.valid(patch) && Object.keys(patch).length > 0 && Object.keys(patch).every(key => localFields.has(key));
    if (local && !(expectedAccountId && identityReady && expectedAccountId !== accountId)) {
      writeStorage(storageKey, mergeChanges(readStorage(storageKey), patch));
      if (accountId) {
        localAccountValues = mergeChanges(localAccountValues, patch);
        writeStorage(accountStorageKey(), localAccountValues);
      } else {
        earlyLocalValues = mergeChanges(earlyLocalValues, patch);
      }
      set(schema.merge(current, patch));
    }
    const request = track(() => {
      const operation = queue.then(async () => {
        if (!schema.valid(patch) || (expectedAccountId && expectedAccountId !== accountId)) {
          throw new Error("Settings update failed");
        }
        if (unavailable && !accountId) {
          if (local) return { localOnly: true };
          throw new Error("Settings update failed");
        }
        if (accountId) {
          const payload = { ...patch };
          if (!Object.hasOwn(accountValues, "alwaysCaptions")) {
            for (const group of schema.groups) {
              if (Object.hasOwn(patch, group)) payload[group] = { ...current[group], ...patch[group] };
            }
          }
          try {
            accountValues = await updateAccount(payload, expectedAccountId || accountId);
            clearConfirmedLocal(payload, accountValues);
            unavailable = Object.keys(localPatch(matchingSettings(localAccountValues, accountValues, true))).length > 0;
          } catch (error) {
            unavailable = true;
            set(schema.merge(accountValues, localAccountValues));
            if (local) return { localOnly: true };
            throw error;
          }
          set(schema.merge(accountValues, localAccountValues));
        } else {
          set(schema.merge(current, patch));
          writeStorage(storageKey, current);
        }
      });
      queue = operation.catch(() => {});
      return operation;
    });
    return request;
  }

  let retrying;
  function retrySync() {
    if (retrying) return retrying;
    const operation = queue.then(refreshAccount);
    queue = operation.catch(() => {});
    retrying = operation.finally(() => { retrying = null; });
    return retrying;
  }
  window.addEventListener?.("online", () => { void retrySync(); });

  function save(patch, options = {}) {
    if (!Object.hasOwn(patch, "activeChannelId") || !schema.valid(patch) ||
        identityReady && options.expectedAccountId && options.expectedAccountId !== accountId) return persist(patch, options);
    const revision = ++channelRevision;
    channelFailure = null;
    pendingChannel = { id: patch.activeChannelId, revision };
    set(schema.merge(current, patch));
    const request = persist(patch, options).then(() => {
      if (pendingChannel?.revision !== revision) return;
      pendingChannel = null;
      set(schema.merge(accountId ? accountValues : current, localAccountValues));
    }, error => {
      if (pendingChannel?.revision === revision) {
        channelFailure = { revision, error };
        pendingChannel = null;
        channelRequest = Promise.resolve();
        set(schema.merge(accountId ? accountValues : current, localAccountValues));
      }
      throw error;
    });
    channelRequest = request;
    request.catch(() => {});
    return request;
  }

  async function whenChannelReady() {
    const initialFailure = channelFailure;
    await ready;
    for (;;) {
      const request = channelRequest;
      try { await request; } catch (error) {
        if (request === channelRequest || channelFailure?.revision === channelRevision) throw error;
      }
      if (request === channelRequest) {
        if (channelFailure && channelFailure !== initialFailure && channelFailure.revision === channelRevision) throw channelFailure.error;
        return current.activeChannelId;
      }
    }
  }

  async function resolveChannel(channels) {
    const id = await whenChannelReady();
    return id ? channels.find(channel => channel.id === id) || null : channels[0] || null;
  }

  function applyHistoryPolicy(policy) {
    const settings = { saveHistory: policy.saveHistory !== false, paused: policy.paused === true, historyChoiceMade: policy.historyChoiceMade === true };
    accountValues = { ...accountValues, ...settings };
    current = { ...current, ...settings };
    document.dispatchEvent(new CustomEvent("svp-history-policy-change", {
      detail: { enabled: settings.saveHistory !== false && !settings.paused, accountId },
    }));
  }
  window.SVPSettings = { get: () => current, getAccountId: () => accountId, isIdentityReady: () => identityReady, isSyncUnavailable: () => unavailable, retrySync, save, ready, track, applyHistoryPolicy, whenChannelReady, resolveChannel };
})();

// Settings that change how other pages behave, applied from outside those pages:
// video previews on Home, like/dislike percentages, debug mode on video, and sync across tabs.
(() => {
  "use strict";
  const settings = window.SVPSettings;
  const ui = window.MunetiosExpressive;
  const root = document.documentElement;
  const get = () => settings.get();
  const reduced = () => root.hasAttribute("data-svp-reduce-motion") || root.hasAttribute("data-svp-reduce-stimulation") ||
    matchMedia("(prefers-reduced-motion: reduce)").matches || navigator.connection?.saveData === true;
  const isPreview = video => video.hasAttribute("data-svp-preview");
  const mainVideo = () => [...document.querySelectorAll("video")].filter(video => !isPreview(video) && video.isConnected)
    .sort((a, b) => Number(!a.paused) - Number(!b.paused) || b.clientWidth - a.clientWidth).find(video => !video.paused) ||
    [...document.querySelectorAll("video")].find(video => !isPreview(video));

  function applyFlags() {
    const value = get();
    root.toggleAttribute("data-svp-video-previews", value.videoPreviews !== false);
    root.toggleAttribute("data-svp-reaction-percent", value.reactionPercent === true);
    root.toggleAttribute("data-svp-debug-video", value.advanced.debugVideo === true);
    root.toggleAttribute("data-svp-sync-duration", value.advanced.syncDuration === true);
  }

  // ---------------------------------------------------------------- Home previews
  const previewSources = new Map();
  let hoverTimer, hovered;
  function stopPreview(thumb) {
    clearTimeout(hoverTimer);
    const video = thumb?.querySelector("video[data-svp-preview]");
    if (video) { video.pause(); video.removeAttribute("src"); video.load(); video.remove(); }
    if (hovered === thumb) hovered = null;
  }
  async function sourceFor(id) {
    if (previewSources.has(id)) return previewSources.get(id);
    const request = window.SVPApi.request("videosLoad", "/watch?" + new URLSearchParams({ video: id }))
      .then(data => data.video?.ageRestricted || data.video?.rating === "mature" ? null : data.video?.previewSrc || null, () => null);
    previewSources.set(id, request);
    return request;
  }
  function startPreview(thumb) {
    if (get().videoPreviews === false || reduced() || !window.SVPApi) return;
    const card = thumb.closest(".svp-vcard[data-video-id]");
    if (!card || !thumb.closest("[data-svp-home-view]")) return;
    hovered = thumb;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(async () => {
      const src = await sourceFor(card.dataset.videoId);
      if (!src || hovered !== thumb || thumb.querySelector("video[data-svp-preview]")) return;
      const video = document.createElement("video");
      video.dataset.svpPreview = "";
      video.muted = true; video.playsInline = true; video.loop = true; video.preload = "auto";
      video.setAttribute("aria-hidden", "true");
      video.disablePictureInPicture = true;
      video.addEventListener("playing", () => video.classList.add("is-playing"), { once: true });
      video.src = src;
      thumb.append(video);
      video.play().catch(() => video.remove());
    }, 700);
  }
  document.addEventListener("pointerover", event => {
    if (event.pointerType === "touch") return;
    const thumb = event.target.closest?.(".svp-vcard-thumb, .svp-vcard");
    const target = thumb?.classList.contains("svp-vcard") ? thumb.querySelector(".svp-vcard-thumb") : thumb;
    if (target && target !== hovered) { stopPreview(hovered); startPreview(target); }
  });
  document.addEventListener("pointerout", event => {
    if (!hovered) return;
    const card = hovered.closest(".svp-vcard");
    if (card && !card.contains(event.relatedTarget)) stopPreview(hovered);
  });
  document.addEventListener("focusin", event => {
    const card = event.target.closest?.(".svp-vcard");
    if (card && hovered?.closest(".svp-vcard") !== card) { stopPreview(hovered); const thumb = card.querySelector(".svp-vcard-thumb"); if (thumb) startPreview(thumb); }
  });

  // ---------------------------------------------------------------- like/dislike percentages
  let parser = null;
  function compactParser() {
    if (parser?.locale === ui.locale) return parser;
    const plain = new Intl.NumberFormat(ui.locale);
    const digits = new Map([...Array(10).keys()].map(d => [plain.format(d), String(d)]));
    const decimal = plain.formatToParts(1.5).find(part => part.type === "decimal")?.value || ".";
    const group = plain.formatToParts(12345).find(part => part.type === "group")?.value || ",";
    const normalize = text => [...text].map(char => digits.get(char) ?? char).join("");
    const suffixes = new Map();
    const compact = new Intl.NumberFormat(ui.locale, { notation: "compact" });
    for (let exp = 3; exp <= 15; exp++) {
      const parts = compact.formatToParts(10 ** exp);
      const suffix = parts.filter(part => part.type === "compact").map(part => part.value).join("").trim();
      const number = Number(normalize(parts.filter(part => part.type === "integer").map(part => part.value).join("")));
      if (suffix && number && !suffixes.has(suffix)) suffixes.set(suffix, 10 ** exp / number);
    }
    parser = {
      locale: ui.locale,
      parse(text) {
        let value = normalize(String(text).trim()).split(group).join("").replace(/\s/g, "");
        if (!value) return null;
        let multiplier = 1;
        for (const [suffix, factor] of suffixes) if (value.endsWith(suffix.replace(/\s/g, ""))) { multiplier = factor; value = value.slice(0, -suffix.replace(/\s/g, "").length); break; }
        const number = Number(value.replace(decimal, "."));
        return Number.isFinite(number) ? number * multiplier : null;
      },
    };
    return parser;
  }
  const percent = value => new Intl.NumberFormat(ui.locale, { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
  function reactionPairs() {
    const pairs = [];
    const like = document.querySelector("[data-watch-like-count]"), dislike = document.querySelector("[data-watch-dislike-count]");
    if (like && dislike) pairs.push([like, dislike]);
    for (const card of new Set([...document.querySelectorAll(".svp-react .svp-react-count")].map(node => node.closest(".svp-react").parentElement))) {
      const counts = card.querySelectorAll(":scope > .svp-react .svp-react-count");
      if (counts.length === 2) pairs.push([counts[0], counts[1]]);
    }
    return pairs;
  }
  function updatePercentages() {
    const on = get().reactionPercent === true;
    for (const [like, dislike] of reactionPairs()) {
      const likes = on ? compactParser().parse(like.textContent) : null, dislikes = on ? compactParser().parse(dislike.textContent) : null;
      const total = (likes || 0) + (dislikes || 0);
      if (!on || likes === null || dislikes === null || !total) { like.removeAttribute("data-svp-pct"); dislike.removeAttribute("data-svp-pct"); continue; }
      if (like.dataset.svpPct !== percent(likes / total)) like.dataset.svpPct = percent(likes / total);
      if (dislike.dataset.svpPct !== percent(dislikes / total)) dislike.dataset.svpPct = percent(dislikes / total);
    }
  }
  let percentFrame = 0;
  new MutationObserver(() => {
    if (percentFrame || !root.hasAttribute("data-svp-reaction-percent") && !document.querySelector("[data-svp-pct]")) return;
    percentFrame = requestAnimationFrame(() => { percentFrame = 0; updatePercentages(); });
  }).observe(document.body, { childList: true, subtree: true, characterData: true });

  // ---------------------------------------------------------------- debug mode on video
  let panel = null, debugTimer = 0;
  function debugRows(video) {
    const quality = video.getVideoPlaybackQuality?.();
    let ahead = 0;
    for (let index = 0; index < video.buffered.length; index++) {
      if (video.buffered.start(index) <= video.currentTime && video.buffered.end(index) >= video.currentTime) ahead = video.buffered.end(index) - video.currentTime;
    }
    const clock = window.SVPPlayerTools?.clock || (value => value.toFixed(1));
    const id = new URLSearchParams(location.search).get("v") || video.closest("[data-video-id]")?.dataset.videoId || "—";
    return [
      ["svpDbgVideoId", id],
      ["svpDbgResolution", video.videoWidth ? video.videoWidth + "×" + video.videoHeight : "—"],
      ["svpDbgViewport", video.clientWidth + "×" + video.clientHeight + " · " + devicePixelRatio + "x"],
      ["svpDbgTime", clock(video.currentTime || 0) + " / " + (Number.isFinite(video.duration) ? clock(video.duration) : "—")],
      ["svpDbgBuffer", ahead.toFixed(1) + " s"],
      ["svpDbgFrames", quality ? quality.droppedVideoFrames + " / " + quality.totalVideoFrames : "—"],
      ["svpDbgRate", video.playbackRate + "x"],
      ["svpDbgState", "ready " + video.readyState + " · network " + video.networkState + (video.paused ? " · paused" : "")],
      ["svpDbgSource", (video.currentSrc || "").startsWith("blob:") ? "MediaSource" : (video.currentSrc ? new URL(video.currentSrc, location.href).pathname.split("/").at(-1) : "—")],
    ];
  }
  function renderDebug() {
    const video = mainVideo();
    if (!get().advanced.debugVideo || !video) { if (panel) panel.hidden = true; return; }
    if (!panel) {
      panel = document.createElement("section");
      panel.className = "svp-debug-panel";
      panel.setAttribute("aria-labelledby", "svpDebugTitle");
      panel.innerHTML = '<header><h2 id="svpDebugTitle"></h2><button type="button" class="mx-icon-btn mx-icon-btn-sm"></button></header><dl></dl>';
      const close = panel.querySelector("button");
      close.append(ui.icon("x"));
      close.addEventListener("click", () => settings.save({ advanced: { debugVideo: false } }).catch(() => {}));
      document.body.append(panel);
    }
    panel.hidden = false;
    panel.querySelector("h2").textContent = ui.t("svpDebugVideo");
    panel.querySelector("button").setAttribute("aria-label", ui.t("close"));
    const list = panel.querySelector("dl");
    list.replaceChildren(...debugRows(video).flatMap(([key, value]) => {
      const term = document.createElement("dt"), detail = document.createElement("dd");
      term.textContent = ui.t(key); detail.textContent = value;
      return [term, detail];
    }));
  }
  function syncDebug() {
    clearInterval(debugTimer);
    if (get().advanced.debugVideo) { renderDebug(); debugTimer = setInterval(renderDebug, 1000); }
    else if (panel) { panel.remove(); panel = null; }
  }

  // ---------------------------------------------------------------- sync across tabs
  // With the setting on, tabs watching the same video share one position, and only one plays at a time.
  const channel = "BroadcastChannel" in window ? new BroadcastChannel("svp-sync-duration") : null;
  const tab = Math.random().toString(36).slice(2);
  const currentId = () => new URLSearchParams(location.search).get("v");
  let lastSent = 0;
  function broadcast(video, type) {
    if (!channel || !get().advanced.syncDuration || isPreview(video) || !currentId()) return;
    channel.postMessage({ tab, type, id: currentId(), time: video.currentTime, playing: !video.paused });
  }
  if (channel) {
    for (const type of ["play", "pause", "seeked"]) document.addEventListener(type, event => { if (event.target instanceof HTMLVideoElement) broadcast(event.target, type); }, true);
    document.addEventListener("timeupdate", event => {
      if (!(event.target instanceof HTMLVideoElement) || event.target.paused || Date.now() - lastSent < 1000) return;
      lastSent = Date.now();
      broadcast(event.target, "time");
    }, true);
    channel.addEventListener("message", ({ data }) => {
      if (!get().advanced.syncDuration || !data || data.tab === tab || data.id !== currentId()) return;
      const video = mainVideo();
      if (!video || !Number.isFinite(data.time)) return;
      if (data.playing && !video.paused) video.pause();
      if (Math.abs(video.currentTime - data.time) > 2 && (video.paused || data.type === "seeked")) video.currentTime = data.time;
    });
  }

  applyFlags();
  syncDebug();
  document.addEventListener("svp-settings-change", () => { applyFlags(); syncDebug(); updatePercentages(); });
  document.addEventListener("mx-locale", () => { parser = null; updatePercentages(); if (panel) renderDebug(); });
})();
