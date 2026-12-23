/*!
 * SuperVidPlayer for TV (tv.js): pages, cards, settings and the remote's buttons.
 * The native shell calls window.SVPTV.back() and window.SVPTV.media(action).
 */
(() => {
  "use strict";
  const ui = window.MunetiosExpressive, F = window.TVFocus, t = (key, values) => ui.t(key, values);
  const app = document.querySelector("[data-tv-app]"), rail = document.querySelector("[data-tv-rail]"), page = document.querySelector("[data-tv-page]");
  const root = document.documentElement;

  // ------------------------------------------------------------------ helpers
  function el(tag, attributes = {}, children = []) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) {
      if (value === false || value == null) continue;
      if (name === "text") node.textContent = value; else if (name === "onclick") node.addEventListener("click", value); else node.setAttribute(name, value === true ? "" : value);
    }
    node.append(...children.filter(Boolean));
    return node;
  }
  async function api(path, { method = "GET", body, signal } = {}) {
    const response = await fetch("/api/supervidplayer" + path, {
      method, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000), cache: "no-store",
      headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(window.SVPSettings.getAccountId() ? {} : window.SVPFollows.headers()) }, body: body && JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(data.error || "request_failed"), { status: response.status, code: data.error });
    return data;
  }
  const query = values => String(new URLSearchParams({ ...values, safevideo: window.SVPSettings.get().safeVideo }));
  const number = value => new Intl.NumberFormat(ui.locale, { notation: "compact", maximumFractionDigits: 1 }).format(Number(value) || 0);
  const views = value => t("viewsCount", { n: number(value) });
  const store = window.SVPPlayerTools.store;
  const autoplay = () => store.get("svp-autoplay-next", true) !== false;
  async function follow(channel, isFollowing) {
    if (window.SVPSettings.getAccountId()) await api("/channel/follow", { method: "POST", body: { channelId: channel.id, action: isFollowing ? "unfollow" : "follow" } });
    else await window.SVPFollows[isFollowing ? "unfollow" : "follow"](channel);
    return !isFollowing;
  }

  // ------------------------------------------------------------------ cards
  const picture = source => { const image = el("img", { src: source, alt: "", loading: "lazy", decoding: "async" }); image.addEventListener("error", () => image.remove()); return image; };
  function card(video, open, { short = false, rank = 0 } = {}) {
    const duration = Number(video.durationSeconds) || 0;
    const position = Number(video.playbackProgress?.positionSeconds) || 0;
    return el("button", { type: "button", class: "tv-card" + (short ? " is-short" : ""), "data-item": true, onclick: open }, [
      el("span", { class: "tv-thumb" }, [video.thumbnail && picture(video.thumbnail), rank > 0 && el("span", { class: "mx-badge tv-rank", text: String(rank) }),
        duration > 0 && !short && el("span", { class: "tv-time", text: window.SVPPlayerTools.clock(duration) }),
        position > 5 && duration > 0 && el("span", { class: "tv-progress", style: `--value:${Math.min(100, position / duration * 100)}%` }, [el("span")])]),
      el("span", { class: "tv-card-title", dir: "auto", text: video.title || "" }),
      !short && el("span", { class: "tv-card-sub", dir: "auto", text: [video.channelName, video.showCounts === false ? "" : views(video.viewCount)].filter(Boolean).join(" · ") }),
    ]);
  }
  const letter = name => [...(name || "?")][0].toUpperCase();
  function channelCard(channel) {
    const image = channel.profilePictureUrl || channel.avatar;
    return el("button", { type: "button", class: "tv-card is-channel", "data-item": true, onclick: () => go("channel", { id: channel.id }) }, [
      el("span", { class: "tv-thumb", text: image ? null : letter(channel.name) }, [image && picture(image)]), el("span", { class: "tv-card-title", dir: "auto", text: channel.name })]);
  }
  function openVideos(videos, index, options = {}) {
    const back = document.activeElement;
    page.inert = rail.inert = true;
    void window.TVPlayer.open(videos, index, { ...options, onClose: () => { page.inert = rail.inert = false; if (current.name === "shorts") { goBack(); return; } if (!(back?.isConnected && F.focus(back, true))) F.first(page); if (["home", "library"].includes(current.name)) void render(true); } });
  }
  const section = (key, videos, options = {}) => videos.length ? el("section", { class: "tv-section" }, [
    key && el("h2", options.text ? { dir: "auto", text: key } : { "data-mx-i18n": key }),
    el("div", { class: options.grid ? "tv-grid" : "tv-row", "data-row": true, "data-grid": options.grid }, videos.map((video, index) => card(video, () => openVideos(videos, index, { shorts: options.short }), { short: options.short, rank: options.rank ? index + 1 : 0 }))),
  ]) : null;
  const button = (icon, key, onclick, filled) => el("button", { type: "button", class: "mx-btn" + (filled ? " mx-btn-filled" : ""), "data-item": true, onclick }, [ui.icon(icon), el("span", { "data-mx-i18n": key })]);
  const empty = (icon, shape, key, actions = []) => el("section", { class: "tv-empty" }, [el("span", { class: "mx-shape mx-shape-" + shape, "aria-hidden": "true" }, [ui.icon(icon)]), el("h2", { "data-mx-i18n": key }), el("div", { class: "tv-hero-actions", "data-row": true }, actions)]);
  const skeleton = () => [0, 1].map(() => el("section", { class: "tv-section", "aria-hidden": "true" }, [el("span", { class: "mx-skeleton mx-skeleton-title", style: "inline-size:220px" }), el("div", { class: "tv-row" }, Array.from({ length: 4 }, () => el("div", { class: "tv-skeleton" }, [el("span", { class: "mx-skeleton" }), el("span", { class: "mx-skeleton mx-skeleton-text" })])))]));

  // ------------------------------------------------------------------ choice dialog
  let openDialog = null;
  function dialog({ title, text, options, value, done, dismiss }) {
    closeDialog(false);
    const before = document.activeElement;
    const node = el("div", { class: "tv-dialog", role: "dialog", "aria-modal": "true", "aria-label": title }, [el("div", { class: "tv-dialog-panel" }, [el("h2", { text: title }), text && el("p", { text }),
      el("div", { class: "mx-list", "data-row": true, "data-vertical": true, role: value === undefined ? null : "radiogroup" }, options.map(option => el("button", { type: "button", class: "mx-list-item", "data-item": true, role: value === undefined ? null : "radio", "aria-checked": value === undefined ? null : String(option.value === value),
        onclick: () => { closeDialog(false); if (before?.isConnected) F.focus(before, true); done(option.value); } }, [option.icon && ui.icon(option.icon), el("span", { class: "mx-list-text", text: option.label })])))])]);
    openDialog = { node, before, dismiss };
    document.body.append(node); ui.enhance(node); F.first(node);
  }
  function closeDialog(restore = true) {
    if (!openDialog) return false;
    const { node, before, dismiss } = openDialog;
    openDialog = null; node.remove();
    if (restore) { if (before?.isConnected) F.focus(before, true); dismiss?.(); }
    return true;
  }

  // ------------------------------------------------------------------ pages
  const categories = ["all", "music", "gaming", "live", "podcasts", "learning", "news"];
  const guestIds = () => window.SVPGuestHistory.list();
  async function historyVideos(signal, unfinished) {
    if (window.SVPSettings.getAccountId()) return (await api("/library/history?" + query({ size: 40, ...(unfinished ? { unfinished: 1 } : {}) }), { signal })).videos.filter(video => !video.unavailable);
    const entries = guestIds().filter(item => !unfinished || item.position > 5 && item.position < item.duration * 0.95).slice(0, unfinished ? 12 : 40);
    const found = await Promise.all(entries.map(entry => api("/watch?" + query({ video: entry.id }), { signal }).then(({ video }) => ({ ...video, playbackProgress: { positionSeconds: entry.position } })).catch(() => null)));
    return found.filter(video => video && video.kind !== "short");
  }
  const quiet = promise => promise.catch(error => { if (error.name === "AbortError") throw error; return null; });
  const pages = {
    async home({ category = "all" }, signal) {
      const [home, unfinished, top] = await Promise.all([
        api("/home?" + query(category === "all" ? {} : { category, tab: category }), { signal }),
        category === "all" ? quiet(historyVideos(signal, true)) : null, category === "all" ? quiet(api("/trending?" + query({ tab: "top-100" }), { signal })) : null]);
      const [hero, ...rest] = home.videos;
      const chips = el("div", { class: "tv-row tv-chips", "data-row": true, "data-scroll-top": true }, categories.map(name => el("button", { type: "button", class: "mx-chip", "data-item": true, "aria-pressed": String(name === category), "data-first": name === category, onclick: () => { current.params = { category: name }; void render(false, ".mx-chip[data-first]"); } }, [el("span", { "data-mx-i18n": name === "all" ? "tvAll" : name })])));
      if (!hero) return [chips, empty("clapperboard", "clover", "tvNoVideos")];
      const wide = rest.slice(0, 12), further = rest.slice(12);
      return [chips,
        el("section", { class: "tv-hero", "data-scroll-top": true }, [hero.thumbnail && picture(hero.thumbnail), el("h1", { dir: "auto", text: hero.title }), el("p", { dir: "auto", text: [hero.channelName, views(hero.viewCount)].join(" · ") }),
          el("div", { class: "tv-hero-actions", "data-row": true, "data-start": true }, [button("play", "playerPlay", () => openVideos(home.videos, 0), true), button("square-user", "tvChannel", () => go("channel", { id: hero.channelId }))])]),
        section("svpContinueWatching", unfinished || []), section("tvRecommended", wide), section("shorts", home.shorts || [], { short: true }), section("trending", (top?.items || []).slice(0, 20), { rank: true }), section("", further, { grid: true })];
    },
    async search({ q = "" }, signal) {
      const input = el("input", { type: "search", "data-item": true, "data-first": true, value: q, autocomplete: "off", enterkeyhint: "search", "data-mx-i18n-placeholder": "searchIn", "data-mx-i18n-name": "SuperVidPlayer", "data-mx-i18n-label": "search" });
      const results = el("div");
      const form = el("form", { class: "tv-search", "data-row": true, "data-scroll-top": true, "data-start": true }, [input, el("button", { type: "submit", class: "mx-icon-btn mx-icon-btn-filled mx-icon-btn-lg", "data-item": true, "data-mx-i18n-label": "search", style: "--mx-size:60px" }, [ui.icon("search")])]);
      let timer, request;
      const find = async (text, focusResults) => {
        request?.abort(); request = new AbortController(); const own = request.signal; signal.addEventListener("abort", () => request.abort(), { once: true });
        current.params = { q: text };
        if (!text) { results.replaceChildren(); return; }
        try {
          const data = await api("/search?" + query({ q: text }), { signal: own });
          const channels = data.channels || [];
          results.replaceChildren(...[channels.length ? el("section", { class: "tv-section" }, [el("div", { class: "tv-row", "data-row": true }, channels.slice(0, 20).map(channelCard))]) : null, section("", data.videos || [], { grid: true }), !channels.length && !(data.videos || []).length ? empty("search-x", "soft-pentagon", "tvNoVideos") : null].filter(Boolean));
        } catch (error) { if (own.aborted) return; results.replaceChildren(empty("circle-alert", "burst", "tvLoadFailed", [button("refresh-cw", "retry", () => void find(text, true), true)])); }
        ui.enhance(results); ui.translate(results);
        if (focusResults) { const row = F.rows(results)[0]; if (row) F.enter(row, null, true); }
      };
      input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => void find(input.value.trim()), 450); });
      form.addEventListener("submit", event => { event.preventDefault(); clearTimeout(timer); input.blur(); void find(input.value.trim(), true); });
      if (q) await find(q);
      return [form, results];
    },
    async shorts(_params, signal) {
      const { videos } = await api("/shorts?" + query({ limit: 40 }), { signal });
      if (!videos.length) return [empty("zap", "burst", "tvNoVideos")];
      queueMicrotask(() => openVideos(videos, 0, { shorts: true }));
      return [];
    },
    async trending(_params, signal) {
      const { items } = await api("/trending?" + query({ tab: "top-100" }), { signal });
      return [el("h1", { "data-mx-i18n": "trending" }), section("", items, { grid: true, rank: true }) || empty("trophy", "sunny", "tvNoVideos")];
    },
    async followers(_params, signal) {
      const { channels, videos } = await api("/followers", { signal });
      return [el("h1", { "data-mx-i18n": "followers" }), ...(channels.length ? [el("section", { class: "tv-section" }, [el("div", { class: "tv-row", "data-row": true }, channels.map(channelCard))]), section("", videos, { grid: true })]
        : [empty("user-plus", "clover", "tvNoFollows", [button("house", "home", () => go("home"), true)])])];
    },
    async library(_params, signal) {
      const signedIn = Boolean(window.SVPSettings.getAccountId());
      const [unfinished, all] = await Promise.all([historyVideos(signal, true), historyVideos(signal)]);
      return [el("h1", { "data-mx-i18n": "svpLibrary" }), section("svpContinueWatching", unfinished), section("history", all, { grid: true }) || empty("history", "cookie", "tvNoHistory", [signedIn ? button("house", "home", () => go("home"), true) : button("log-in", "signIn", signIn, true)])];
    },
    async channel({ id }, signal) {
      const { channel, videos } = await api("/channel?" + query({ key: id, tab: "all" }), { signal });
      const image = channel.profilePictureUrl || channel.avatar;
      let on = Boolean(channel.following || window.SVPFollows.has(channel.id));
      const toggle = button(on ? "user-check" : "user-plus", on ? "tvFollowing" : "tvFollow", async () => {
        if (toggle.getAttribute("aria-busy")) return;
        toggle.setAttribute("aria-busy", "true");
        try { on = await follow(channel, on); toggle.replaceChildren(ui.icon(on ? "user-check" : "user-plus"), el("span", { "data-mx-i18n": on ? "tvFollowing" : "tvFollow" })); toggle.classList.toggle("mx-btn-filled", !on); ui.enhance(toggle); ui.translate(toggle); }
        catch { ui.toast(t("tvLoadFailed"), { type: "error" }); }
        toggle.removeAttribute("aria-busy");
      }, !on);
      const wide = videos.filter(video => video.kind !== "short"), small = videos.filter(video => video.kind === "short");
      return [el("header", { class: "tv-channel", "data-row": true, "data-scroll-top": true, "data-start": true }, [image ? el("img", { class: "tv-channel-avatar", src: image, alt: "" }) : el("span", { class: "tv-channel-avatar", text: letter(channel.name) }),
        el("div", {}, [el("h1", { dir: "auto", text: channel.name }), el("p", { class: "tv-card-sub", dir: "auto", text: "@" + (channel.handle || channel.username) + " · " + ui.t("followers") + ": " + number(channel.followerCount) })]), channel.isOwner ? null : toggle, channel.isOwner ? null : button("flag", "menuReport", () => flag({ channel, blocked: on => { if (on) goBack(); } }))]),
        section("shorts", small, { short: true }), section("", wide, { grid: true }) || (small.length ? null : empty("clapperboard", "clover", "tvNoVideos"))];
    },
    async deleteAccount() {
      const input = (name, key, attributes) => el("label", { class: "tv-field" }, [el("span", { "data-mx-i18n": key }), el("input", { name, "data-item": true, autocomplete: "off", ...attributes })]);
      const status = el("p", { class: "tv-note", role: "alert" });
      const submit = el("button", { type: "submit", class: "mx-btn mx-btn-filled", "data-item": true }, [ui.icon("trash-2"), el("span", { "data-mx-i18n": "svpDeleteAccount" })]);
      const form = el("form", { class: "tv-form", "data-row": true, "data-vertical": true, "data-start": true }, [input("password", "svpDeletePassword", { type: "password", "data-first": true }), input("confirmation", "svpDeleteType", { type: "text", autocapitalize: "characters" }), submit]);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (form.getAttribute("aria-busy")) return;
        const { password, confirmation } = form.elements;
        if (!password.value) { F.focus(password); return; }
        if (confirmation.value.trim().toUpperCase() !== "DELETE") { F.focus(confirmation); return; }
        form.setAttribute("aria-busy", "true"); status.textContent = "";
        try { await window.SVPSafety.erase(password.value); ui.toast(t("svpDeleteDone"), { type: "success" }); setTimeout(() => location.replace("/supervidplayer/tv/"), 1200); }
        catch (error) { status.textContent = t(error.code === "invalidCredentials" ? "svpDeleteWrong" : "svpDeleteFailed"); form.removeAttribute("aria-busy"); }
      });
      return [el("h1", { "data-mx-i18n": "svpDeleteAccount" }), el("p", { class: "tv-note", "data-mx-i18n": "svpDeleteBody" }), form, status];
    },
    async settings() {
      const settings = window.SVPSettings, values = settings.get(), account = settings.getAccountId();
      const save = async patch => { try { await settings.save(patch); } catch { ui.toast(t("svpSavePreferenceFailed"), { type: "error" }); } void render(true); };
      const onOff = [{ value: true, label: t("tvOn") }, { value: false, label: t("tvOff") }];
      const row = (icon, title, value, open) => el("button", { type: "button", class: "mx-list-item", "data-item": true, onclick: open }, [el("span", { class: "mx-list-lead" }, [ui.icon(icon)]), el("span", { class: "mx-list-text" }, [el("span", { class: "mx-list-title", text: title })]), value && el("span", { class: "tv-value", text: value })]);
      const choose = (icon, key, options, value, done) => row(icon, t(key), options.find(option => option.value === value)?.label || "", () => dialog({ title: t(key), options, value, done }));
      const captions = store.get("svp-captions-on", false) === true;
      const history = account ? null : !window.SVPGuestHistory.paused();
      return [el("h1", { "data-mx-i18n": "settings" }), el("div", { class: "mx-list tv-settings", "data-row": true, "data-vertical": true, "data-start": true }, [
        account ? row("log-out", t("tvSignOut"), "", async () => { try { const response = await fetch("/api/auth/signout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accountId: account }) }); if (!response.ok) throw 0; location.reload(); } catch { ui.toast(t("tvLoadFailed"), { type: "error" }); } }) : row("log-in", t("signIn"), "", signIn),
        choose("languages", "language", ui.locales.map(value => ({ value, label: ui.localeName(value) })), ui.locale, value => { ui.setLocale(value); void render(true); }),
        choose("palette", "tvTheme", [["system", "tvSystem"], ["dark", "tvDark"], ["light", "tvLight"]].map(([value, key]) => ({ value, label: t(key) })), values.theme, theme => void save({ theme })),
        choose("shield-check", "svpSafeVideo", [["strict", "svpSafeStrict"], ["moderate", "svpSafeModerate"], ["off", "svpSafeOff"]].map(([value, key]) => ({ value, label: t(key) })), values.safeVideo, safeVideo => void save({ safeVideo })),
        choose("circle-play", "playerAutoplay", onOff, autoplay(), value => { store.set("svp-autoplay-next", value); void render(true); }),
        choose("captions", "playerCaptions", onOff, captions, value => { store.set("svp-captions-on", value); void render(true); }),
        history === null ? null : choose("history", "tvKeepHistory", onOff, history, value => { window.SVPGuestHistory.setPaused(!value); void render(true); }),
        row("trash-2", t("tvClearHistory"), "", () => dialog({ title: t("tvClearHistory"), options: [{ value: false, label: t("cancel") }, { value: true, label: t("tvClearHistory"), icon: "trash-2" }], done: async yes => { if (!yes) return; try { if (account) await api("/history", { method: "DELETE" }); else window.SVPGuestHistory.clear(); ui.toast(t("tvNoHistory")); } catch { ui.toast(t("tvLoadFailed"), { type: "error" }); } } })),
        row("user-x", t("svpBlockManage"), "", blockedAccounts),
        row("shield-check", t("svpPolicyPrivacy"), "", () => policy("svpPolicyPrivacy", "privacy")),
        row("file-text", t("svpPolicyTerms"), "", () => policy("svpPolicyTerms", "terms")),
        row("mail", t("svpPolicyContact"), "", () => policy("svpPolicyContact", "contact")),
        account ? row("trash-2", t("svpDeleteAccount"), "", () => go("deleteAccount")) : null,
      ]), el("p", { class: "tv-note", "data-mx-i18n": "tvElsewhere" })];
    },
  };
  // Reporting and blocking, from the player and from channels
  const reasons = ["reportSexual", "reportViolent", "reportHateful", "reportHarassment", "reportDangerous", "reportMisinformation", "reportChild", "reportSpam", "reportLegal", "reportCaptions"];
  function flag({ channel, video, blocked }) {
    const has = window.SVPSafety.has(channel.id);
    const report = () => {
      if (!window.SVPSettings.getAccountId()) { dialog({ title: t("signInToReport"), options: [{ value: false, label: t("cancel") }, { value: true, label: t("signIn"), icon: "log-in" }], done: yes => { if (yes) signIn(); } }); return; }
      dialog({ title: t("menuReport"), options: reasons.map(value => ({ value, label: t(value) })), done: async reason => {
        try { await (video ? api("/watch", { method: "POST", body: { action: "report", videoId: video.id, reason, explanation: "" } }) : api("/channel/report", { method: "POST", body: { channelId: channel.id, reason, explanation: "" } })); ui.toast(t("reportSent"), { icon: "check" }); }
        catch { ui.toast(t("tvLoadFailed"), { type: "error" }); }
      } });
    };
    const block = () => {
      if (has) { void window.SVPSafety.unblock(channel).then(() => blocked?.(false)); return; }
      dialog({ title: t("svpBlockTitle"), text: t("svpBlockBody"), options: [{ value: false, label: t("cancel") }, { value: true, label: t("svpBlock"), icon: "user-x" }], done: async yes => {
        if (!yes) return;
        try { await window.SVPSafety.set(channel, "block"); ui.toast(t("svpBlockDone", { name: channel.name }), { icon: "user-x" }); blocked?.(true); } catch { ui.toast(t("svpBlockFailed"), { type: "error" }); }
      } });
    };
    dialog({ title: channel.name, options: [{ value: report, label: t("menuReport"), icon: "flag" }, { value: block, label: t(has ? "svpUnblock" : "svpBlock"), icon: has ? "user-check" : "user-x" }], done: run => run() });
  }
  function blockedAccounts() {
    const items = window.SVPSafety.list();
    dialog({ title: t("svpBlockManage"), text: items.length ? "" : t("svpBlockNone"), options: items.length ? items.map(item => ({ value: item, label: t("svpUnblock") + " · " + (item.name || item.id), icon: "user-check" })) : [{ value: null, label: t("close") }], done: item => { if (item) void window.SVPSafety.unblock(item); } });
  }
  // TVs rarely have a browser, so the address is shown to open on another device
  const policy = (key, name) => dialog({ title: t(key), text: t("svpPolicyVisit") + " \u2068" + window.SVPSafety.policies[name].replace("https://", "") + "\u2069", options: [{ value: null, label: t("close") }], done: () => {} });
  const signIn = () => location.assign("/signin/?" + new URLSearchParams({ continue: "/supervidplayer/tv/" }));

  // ------------------------------------------------------------------ navigation
  const tabs = [["search", "search", "search"], ["home", "house", "home"], ["shorts", "zap", "shorts"], ["trending", "trophy", "trending"], ["followers", "users", "followers"], ["library", "library", "svpLibrary"], ["settings", "settings", "settings"]];
  const stack = [];
  let current = { name: "home", params: {} }, work = new AbortController(), focusTimer = 0;
  rail.dataset.row = ""; rail.dataset.vertical = "";
  rail.append(...tabs.map(([name, icon, key]) => el("button", { type: "button", class: "mx-rail-item", "data-item": true, "data-tab": name, "data-mx-i18n-label": key, onclick: () => { if (current.name === name && name !== "shorts") { F.first(page); return; } go(name); } }, [el("span", { class: "mx-rail-pill" }, [ui.icon(icon)]), el("span", { class: "mx-rail-label", "data-mx-i18n": key })])));
  let lastItem = null; // where the menu goes back to
  page.addEventListener("focusin", event => { if (event.target !== page) lastItem = event.target; });
  rail.addEventListener("focusin", () => { clearTimeout(focusTimer); rail.classList.add("is-expanded"); });
  rail.addEventListener("focusout", () => { focusTimer = setTimeout(() => { if (!rail.contains(document.activeElement)) rail.classList.remove("is-expanded"); }, 30); });
  function syncRail() { for (const item of rail.children) { if (item.dataset.tab === current.name) item.setAttribute("aria-current", "page"); else item.removeAttribute("aria-current"); } }

  // keep: draw the same page again and put focus back where it was
  async function render(keep = false, focusOn = null) {
    work.abort(); work = new AbortController();
    const signal = work.signal, own = current;
    const items = () => [...page.querySelectorAll("[data-item]")];
    
    syncRail();
    if (!keep) { page.replaceChildren(...(own.name === "search" || own.name === "settings" ? [] : skeleton())); page.scrollTop = 0; if (!rail.contains(document.activeElement)) page.focus({ preventScroll: true }); }
    let nodes;
    try { nodes = await pages[own.name](own.params, signal); }
    catch (error) {
      if (signal.aborted) return;
      console.warn("tv page", own.name, error);
      nodes = [empty(navigator.onLine === false ? "wifi-off" : "circle-alert", "burst", "tvLoadFailed", [button("refresh-cw", "retry", () => void render(), true)])];
    }
    if (signal.aborted) return;
    // Measured now, not when loading began: the viewer may have moved on meanwhile
    const place = keep ? items().indexOf(document.activeElement) : -1, top = keep ? page.scrollTop : 0;
    page.replaceChildren(...nodes.filter(Boolean));
    ui.enhance(page); ui.translate(page); ui.translate(rail);
    if (window.TVPlayer.isOpen || openDialog) return;
    if (keep) { page.scrollTop = top; if (place >= 0) F.focus(items()[Math.min(place, items().length - 1)], true); return; }
    const chosen = focusOn && page.querySelector(focusOn);
    if (chosen) F.focus(chosen, true); else if (!F.first(page)) F.focus(rail.querySelector('[aria-current="page"]'), true);
  }
  function go(name, params = {}, remember = true) {
    if (remember) stack.push(current);
    current = { name, params };
    if (rail.contains(document.activeElement)) page.focus({ preventScroll: true });
    void render();
  }
  function goBack() {
    const previous = stack.pop() || (current.name === "home" ? null : { name: "home", params: {} });
    if (!previous) return false;
    current = previous; void render(); return true;
  }
  function back() {
    if (closeDialog()) return true;
    if (window.TVPlayer.back()) return true;
    if (rail.contains(document.activeElement)) { if (current.name === "home") return false; stack.length = 0; go("home", {}, false); return true; }
    if (stack.length || current.name !== "home") return goBack();
    // Home: the first press goes up to the menu, the next one leaves the app
    page.scrollTop = 0; F.focus(rail.querySelector('[aria-current="page"]')); return true;
  }
  function media(action) {
    if (action === "search") { window.TVPlayer.close(true); page.inert = rail.inert = false; closeDialog(false); go("search"); return true; }
    if (window.TVPlayer.media(action)) return true;
    if ((action === "play" || action === "toggle") && page.contains(document.activeElement)) document.activeElement.click();
    return true;
  }

  // ------------------------------------------------------------------ remote
  const names = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down", Enter: "enter", " ": "enter", Escape: "back", BrowserBack: "back", GoBack: "back" };
  window.addEventListener("keydown", event => {
    const name = names[event.key];
    if (!name) return;
    const active = document.activeElement, typing = active?.matches?.("input");
    if (typing && (event.key === " " || event.key === "Enter")) return; // the keyboard and the form use these
    if (typing && (name === "left" || name === "right")) { const at = active.selectionStart; if (name === "left" ? at > 0 : at < active.value.length) return; }
    event.preventDefault(); event.stopImmediatePropagation();
    if (name === "back") { if (!back()) window.SVPNative?.exit?.(""); return; }
    if (openDialog) { if (name === "enter") { if (!event.repeat) document.activeElement?.click(); } else F.move(openDialog.node, name, event.repeat); return; }
    if (window.TVPlayer.isOpen) { if (name === "enter" && event.repeat) return; window.TVPlayer.key(name); return; }
    if (name === "enter") { if (!event.repeat && active && active !== page) active.click(); return; }
    const inRail = rail.contains(active), rtl = root.dir === "rtl";
    if (inRail) {
      if (name === (rtl ? "left" : "right")) { if (!(lastItem?.isConnected && F.focus(lastItem, true))) F.first(page); } else if (name === "up" || name === "down") F.move(app, name === "up" && active === rail.firstElementChild || name === "down" && active === rail.lastElementChild ? "none" : name, event.repeat);
      return;
    }
    if (!F.move(page, name, event.repeat) && name === (rtl ? "right" : "left")) F.focus(rail.querySelector('[aria-current="page"]') || rail.firstElementChild);
  }, true);
  window.addEventListener("keyup", event => { if (names[event.key] && !document.activeElement?.matches?.("input")) { event.preventDefault(); event.stopImmediatePropagation(); } }, true);

  // ------------------------------------------------------------------ start
  window.SVPTV = Object.freeze({ back, media, go, api, query, el, card, views, dialog, follow, autoplay, flag });
  new MutationObserver(() => window.SVPNative?.setTheme?.(root.dataset.muTheme === "light" ? "light" : "dark")).observe(root, { attributes: true, attributeFilter: ["data-mu-theme"] });
  document.addEventListener("playing", event => { if (event.target.closest("[data-tv-player]")) window.SVPNative?.setPlaying?.("16:9"); }, true);
  document.addEventListener("pause", event => { if (event.target.closest("[data-tv-player]")) window.SVPNative?.setPlaying?.("0"); }, true);
  ui.enhance(rail); ui.translate(rail);
  window.addEventListener("online", () => { if (page.querySelector(".tv-empty")) void render(); });
  (async () => {
    // Who is signed in decides whether history and follows come from the account or this TV
    await Promise.race([Promise.resolve(window.SVPSettings.ready).catch(() => {}), new Promise(resolve => setTimeout(resolve, 4000))]);
    window.SVPNative?.ready?.("");
    await render();
    if (!window.SVPSettings.getAccountId() && !window.SVPGuestHistory.hasChoice()) {
      const choose = keep => window.SVPGuestHistory.setPaused(!keep);
      dialog({ title: t("svpHistChoiceTitle"), options: [{ value: false, label: t("tvOff") }, { value: true, label: t("tvOn") }], value: false, done: choose, dismiss: () => choose(false) });
    }
  })();
})();
