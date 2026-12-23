/*!
 * SuperVidPlayer live chat (svp-live-chat.js): the watch page's Chat tab, for live streams and premieres only.
 *   SVPLiveChat.mount(section, video, { seek, onWatching, offline })   /   SVPLiveChat.unmount()
 *   SVPLiveChat.isLive(video)   true for a live stream or a premiere
 * Messages come from /api/supervidplayer/live-chat; the server applies moderation and Safe Comments.
 * Refreshes every 2 seconds while the page is visible. Reading and reacting never need an account; sending does.
 * Messages use the same formatting as comments (**bold**, *italic*, __underline__, ~~strikethrough~~, `code`, ||spoiler||).
 *
 * Header: title, Live / Premiere badge and how many are watching. A message the creator or a moderator pinned stays
 * on top. Back-to-back messages from one person share a name and avatar. Messages that mention you are highlighted.
 * Reactions (❤️ 🎉 🔥 😂) float up over the chat for everyone watching.
 */
(function () {
  "use strict";
  if (window.SVPLiveChat) return;
  const ui = window.MunetiosExpressive;
  const posts = window.SVPPosts;
  const { h } = posts;
  const POLL_MS = 2000;
  const GROUP_MS = 2 * 60 * 1000;
  const MAX_LENGTH = 500;
  const REACTIONS = ["❤️", "🎉", "🔥", "😂"];
  let state = null;

  const isLive = video => Boolean(video) && (video.kind === "live" || video.kind === "premiere" || video.premiere === true || video.status === "live");
  const isPremiereWaiting = video => video?.premiere === true && Number(video.premiereStartsInMs) > 0;
  const request = (operation, path, options) => window.SVPApi.request(operation, path, options);
  const time = date => new Intl.DateTimeFormat(ui.locale, { hour: "numeric", minute: "2-digit", hour12: true }).format(date);
  const fullTime = date => new Intl.DateTimeFormat(ui.locale, { weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).format(date);
  const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.hasAttribute("data-svp-reduce-motion");
  const find = selector => state?.section.querySelector(selector);

  function guestHeader() {
    if (window.SVPSettings.getAccountId()) return {};
    const guest = window.SVPStorage.session.getItem("svp-watch-guest") || "guest:" + crypto.randomUUID();
    window.SVPStorage.session.setItem("svp-watch-guest", guest);
    return { "X-SVP-Guest-Id": guest };
  }

  function nearBottom(list) { return list.scrollHeight - list.scrollTop - list.clientHeight < 48; }

  function formatted(content) {
    const body = h("span", { class: "svp-chat-text", dir: "auto" });
    window.SVPComments?.format ? window.SVPComments.format(body, content, state?.options.seek) : body.append(content);
    return body;
  }

  function mentionsMe(content) {
    const handle = state?.me?.username || state?.me?.handle;
    if (!handle) return false;
    return new RegExp("(^|[^\\p{L}\\p{N}_])@" + handle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\p{L}\\p{N}_])", "iu").test(String(content || ""));
  }

  // ------------------------------------------------------------------ messages
  function actionButton(icon, label, onClick, extra = "") {
    const button = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-sm svp-chat-action " + extra, label }, [ui.icon(icon)]);
    button.addEventListener("click", onClick);
    return button;
  }

  function renderMessage(message) {
    const s = state;
    const date = new Date(message.createdAt);
    const item = h("li", {
      class: "svp-chat-message" + (message.creator ? " is-creator" : "") + (message.held ? " is-held" : "") + (mentionsMe(message.content) ? " is-mention" : ""),
      "data-message-id": message.id, "data-author": message.authorHandle || message.authorName || "", "data-time": String(date.getTime() || 0),
    });
    const author = h("a", { class: "svp-chat-author", href: "/supervidplayer/@" + encodeURIComponent(message.authorHandle || "") }, [h("bdi", { text: message.authorName || "" })]);
    if (message.authorVerified) { const badge = ui.icon("badge-check"); badge.setAttribute("aria-label", ui.t("svpVerified")); author.append(badge); }
    const stamp = Number.isFinite(date.getTime()) ? h("time", { class: "svp-chat-time", datetime: date.toISOString(), "data-tooltip": fullTime(date), text: time(date) }) : null;
    const head = h("div", { class: "svp-chat-head" }, [
      author,
      message.creator ? h("span", { class: "svp-chat-role", i18n: "svpChatCreator" }) : null,
      stamp,
      message.held ? h("span", { class: "svp-chat-held", i18n: "svpChatHeld" }) : null,
    ]);
    const main = h("div", { class: "svp-chat-main" }, [head, formatted(message.content)]);
    const actions = h("div", { class: "svp-chat-actions" });
    if (s.canModerate && !message.held) {
      actions.append(actionButton("pin", "svpChatPin", () => pin(message.id)));
    }
    if (message.canDelete) {
      const remove = actionButton("trash-2", "svpChatDelete", async () => {
        remove.disabled = true;
        try {
          await request("commentDelete", "/live-chat?" + new URLSearchParams({ videoId: s.video.id, messageId: message.id }), { method: "DELETE" });
          s.ids.delete(message.id);
          item.remove();
          if (s.pinned?.id === message.id) paintPinned(null);
          regroup();
          paintEmpty();
        } catch (error) { remove.disabled = false; ui.toast(window.SVPErrors.text(error), { type: "error" }); }
      });
      actions.append(remove);
    }
    item.append(posts.avatar({ name: message.authorName, profilePictureUrl: message.authorAvatar }, "mx-avatar-sm"), main, actions);
    ui.translate(item); ui.enhance(item);
    return item;
  }

  // Back-to-back messages from one person within 2 minutes share the first one's name and avatar
  function grouped(previous, item) {
    return Boolean(previous && previous.dataset.author && previous.dataset.author === item.dataset.author &&
      Math.abs(Number(item.dataset.time) - Number(previous.dataset.time)) < GROUP_MS);
  }
  function regroup() {
    let previous = null;
    for (const item of find("[data-chat-list]")?.children || []) {
      if (!item.dataset.messageId) continue;
      item.classList.toggle("is-continued", grouped(previous, item));
      previous = item;
    }
  }

  function paintEmpty() {
    const s = state;
    if (!s) return;
    find("[data-chat-empty]").hidden = find("[data-chat-list]").childElementCount > 0 || !s.loaded;
  }

  function add(messages) {
    const s = state, list = find("[data-chat-list]");
    const stick = nearBottom(list);
    let added = 0;
    for (const message of messages) {
      if (s.ids.has(message.id)) continue;
      s.ids.add(message.id);
      const item = renderMessage(message);
      const previous = list.lastElementChild;
      if (grouped(previous?.dataset.messageId ? previous : null, item)) item.classList.add("is-continued");
      list.append(item);
      added++;
      if (!s.after || message.id > s.after) s.after = message.id;
    }
    if (!added) return;
    if (stick || !s.loaded) list.scrollTop = list.scrollHeight;
    else {
      s.unread += added;
      const jump = find("[data-chat-jump]");
      jump.hidden = false;
      jump.querySelector("[data-chat-unread]").textContent = new Intl.NumberFormat(ui.locale).format(s.unread);
    }
  }

  // Messages removed by a moderator (or their author elsewhere) leave this list too
  function prune(visible) {
    const s = state, keep = new Set(visible.ids || []);
    let removed = false;
    for (const item of s.section.querySelectorAll("[data-chat-list] > [data-message-id]")) {
      const id = item.dataset.messageId;
      if (visible.from && id >= visible.from && !keep.has(id)) { s.ids.delete(id); item.remove(); removed = true; }
    }
    if (removed) regroup();
  }

  // ------------------------------------------------------------------ pinned message
  function paintPinned(message) {
    const s = state, slot = find("[data-chat-pinned]");
    if (!s || !slot) return;
    s.pinned = message || null;
    if (!message) { slot.hidden = true; slot.replaceChildren(); return; }
    slot.replaceChildren(...[
      h("span", { class: "svp-chat-pinned-icon", "aria-hidden": "true" }, [ui.icon("pin")]),
      h("div", { class: "svp-chat-pinned-main" }, [
        h("p", { class: "svp-chat-pinned-head" }, [h("span", { i18n: "svpChatPinned" }), h("span", { "aria-hidden": "true", text: " · " }), h("bdi", { text: message.authorName || "" })]),
        formatted(message.content),
      ]),
      s.canModerate ? actionButton("pin-off", "svpChatUnpin", () => pin(null)) : null,
    ].filter(Boolean));
    slot.hidden = false;
    ui.translate(slot); ui.enhance(slot);
  }

  async function pin(messageId) {
    const s = state;
    try {
      const data = await request("commentPost", "/live-chat/pin", { method: "POST", body: { videoId: s.video.id, messageId } });
      if (state === s) paintPinned(data.pinned);
    } catch (error) { ui.toast(window.SVPErrors.text(error), { type: "error" }); }
  }

  // ------------------------------------------------------------------ reactions
  function float(emoji, count = 1) {
    const layer = find("[data-chat-floats]");
    if (!layer) return;
    const bubble = h("span", { class: "svp-chat-float", "aria-hidden": "true" }, [h("span", { text: emoji }), count > 1 ? h("span", { class: "svp-chat-float-count", text: "×" + new Intl.NumberFormat(ui.locale).format(count) }) : null]);
    bubble.style.setProperty("--x", (10 + Math.random() * 80).toFixed(1) + "%");
    bubble.style.setProperty("--drift", ((Math.random() - 0.5) * 60).toFixed(0) + "px");
    bubble.style.setProperty("--dur", (reducedMotion() ? 1.2 : 2.2 + Math.random() * 1.2).toFixed(2) + "s");
    bubble.addEventListener("animationend", () => bubble.remove(), { once: true });
    layer.append(bubble);
  }

  // Totals from the server minus what this viewer sent since the last refresh (already shown when tapped)
  function paintReactions(totals) {
    const s = state;
    if (!totals) return;
    if (s.reactionTotals) {
      for (const emoji of REACTIONS) {
        const delta = Number(totals[emoji] || 0) - Number(s.reactionTotals[emoji] || 0) - (s.ownReactions[emoji] || 0);
        if (delta > 0) float(emoji, delta);
      }
    }
    s.reactionTotals = { ...totals };
    s.ownReactions = {};
  }

  async function react(emoji) {
    const s = state;
    // An invalid session (expired or revoked token) isn't a guest: the reaction is sent without a guest id, the
    // server refuses it, and nothing floats up. Guests (no session at all) react with their guest id as before.
    const invalid = Boolean(window.SVPAccount?.revoked);
    if (!invalid) {
      float(emoji);
      s.ownReactions[emoji] = (s.ownReactions[emoji] || 0) + 1;
    }
    try {
      const data = await request("commentPost", "/live-chat/react", { method: "POST", body: { videoId: s.video.id, emoji }, headers: invalid ? {} : guestHeader() });
      if (invalid) return;
      // The server counted this one: move the baseline so the next refresh doesn't show it again
      if (state === s && s.reactionTotals && data.reactions) {
        s.reactionTotals[emoji] = Math.max(Number(s.reactionTotals[emoji] || 0) + 1, 0);
        s.ownReactions[emoji] = Math.max(0, s.ownReactions[emoji] - 1);
      }
    } catch (error) {
      if (state === s && !invalid) s.ownReactions[emoji] = Math.max(0, (s.ownReactions[emoji] || 0) - 1);
      if (error?.status !== 429) ui.toast(window.SVPErrors.text(error), { type: "error" });
    }
  }

  // ------------------------------------------------------------------ status and refresh
  function paintHeader(data) {
    const s = state;
    const watching = find("[data-chat-watching]");
    if (Number.isFinite(data.watching) && data.watching > 0) {
      watching.hidden = false;
      watching.querySelector("span").textContent = ui.t("svpWtWatching", { n: new Intl.NumberFormat(ui.locale).format(data.watching) });
    } else watching.hidden = true;
    const badge = find("[data-chat-badge]");
    badge.classList.toggle("is-premiere", isPremiereWaiting(s.video));
    badge.querySelector("span:last-child").dataset.mxI18n = isPremiereWaiting(s.video) ? "svpChatPremiereBadge" : "svpChatLiveBadge";
    badge.hidden = s.ended;
    ui.translate(badge);
  }

  function paintStatus(data) {
    const s = state;
    s.ended = Boolean(data.ended);
    s.enabled = data.enabled !== false;
    const moderation = Boolean(data.canModerate);
    if (moderation !== s.canModerate) {
      s.canModerate = moderation;
      // Pin buttons appear on messages already shown
      for (const item of s.section.querySelectorAll("[data-chat-list] > [data-message-id]")) {
        const actions = item.querySelector(".svp-chat-actions");
        if (moderation && !item.classList.contains("is-held") && !actions.querySelector("[data-mx-i18n-label='svpChatPin']")) {
          const id = item.dataset.messageId;
          actions.prepend(actionButton("pin", "svpChatPin", () => pin(id)));
          ui.translate(actions); ui.enhance(actions);
        }
      }
    }
    const note = find("[data-chat-note]");
    const key = !s.enabled ? "svpChatOff" : s.ended ? "svpChatEnded" : "";
    note.hidden = !key;
    if (key) note.dataset.mxI18n = key;
    find("[data-chat-composer]").hidden = !s.enabled || s.ended;
    find("[data-chat-reactions]").hidden = !s.enabled || s.ended;
    if (Number.isFinite(data.watching)) s.options.onWatching?.(data.watching);
    paintHeader(data);
    ui.translate(note);
  }

  async function poll() {
    const s = state;
    if (!s) return;
    clearTimeout(s.timer);
    if (document.hidden) { s.timer = setTimeout(poll, POLL_MS); return; }
    const params = new URLSearchParams({ videoId: s.video.id });
    if (s.after) params.set("after", s.after);
    window.SVPPreferences?.apply(params);
    try {
      const data = await request("commentsLoad", "/live-chat?" + params, { signal: s.controller.signal, headers: guestHeader() });
      if (state !== s) return;
      find("[data-chat-error]").hidden = true;
      paintStatus(data);
      if (!s.after) find("[data-chat-list]").replaceChildren();
      else if (data.visible) prune(data.visible);
      add(data.messages || []);
      if ((data.pinned?.id || null) !== (s.pinned?.id || null)) paintPinned(data.pinned);
      paintReactions(data.reactions);
      s.loaded = true;
      paintEmpty();
    } catch (error) {
      if (error.name === "AbortError" || state !== s) return;
      const failure = find("[data-chat-error]");
      failure.hidden = false;
      failure.textContent = s.loaded ? ui.t("svpChatLoadFailed") : window.SVPErrors.text(error, "commentsLoad");
      if (error.code === "chat_unavailable") return;
    }
    if (state === s && !s.ended) s.timer = setTimeout(poll, POLL_MS);
  }

  // ------------------------------------------------------------------ composer
  async function mountComposer() {
    const s = state;
    const slot = find("[data-chat-composer]");
    const channel = window.SVPComments?.actingChannel ? await window.SVPComments.actingChannel() : null;
    if (state !== s) return;
    s.me = channel;
    if (channel) for (const item of s.section.querySelectorAll("[data-chat-list] > [data-message-id]")) {
      item.classList.toggle("is-mention", mentionsMe(item.querySelector(".svp-chat-text")?.textContent));
    }
    if (!channel) {
      const signedIn = Boolean(window.SVPSettings.getAccountId());
      slot.replaceChildren(h("p", { class: "mu-muted svp-chat-signin" }, [h("a", signedIn
        ? { href: "/supervidplayer/channel?create=1", i18n: "svpChatCreateChannel" }
        : { href: "/signin/?" + new URLSearchParams({ continue: location.pathname + location.search }), i18n: "svpChatSignIn" })]));
      ui.translate(slot);
      return;
    }
    const field = h("textarea", { name: "content", rows: "1", maxlength: String(MAX_LENGTH), placeholder: " ", dir: "auto", required: true });
    const send = h("button", { type: "submit", class: "mx-icon-btn mx-icon-btn-filled", label: "svpChatSend", disabled: true }, [ui.icon("send-horizontal")]);
    const error = h("p", { class: "svp-comment-error", role: "alert", hidden: true });
    const counter = h("span", { class: "svp-chat-counter", "aria-live": "polite", hidden: true });
    const form = h("form", { class: "svp-chat-form" }, [
      posts.avatar(channel, "mx-avatar-sm"),
      h("div", { class: "svp-chat-form-main" }, [
        h("label", { class: "mx-field" }, [h("span", { class: "mx-field-box" }, [h("span", { class: "mx-field-control" }, [field, h("span", { class: "mx-field-label", i18n: "svpChatPlaceholder" })])])]),
        h("div", { class: "svp-chat-form-foot" }, [window.SVPComments?.formatToolbar ? window.SVPComments.formatToolbar(field) : h("span"), counter]),
        error,
      ]),
      send,
    ]);
    const grow = () => { field.style.blockSize = "auto"; field.style.blockSize = Math.min(field.scrollHeight, 160) + "px"; };
    const count = () => {
      const length = field.value.length;
      counter.hidden = length < MAX_LENGTH * 0.8;
      counter.textContent = new Intl.NumberFormat(ui.locale).format(length) + " / " + new Intl.NumberFormat(ui.locale).format(MAX_LENGTH);
      counter.classList.toggle("is-full", length >= MAX_LENGTH);
    };
    field.addEventListener("input", () => { send.disabled = !field.value.trim(); error.hidden = true; grow(); count(); });
    // Enter sends; Shift+Enter starts a new line
    field.addEventListener("keydown", event => { if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); if (field.value.trim()) form.requestSubmit(); } });
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const content = field.value.trim();
      if (!content || state !== s) return;
      form.inert = true;
      try {
        const data = await request("commentPost", "/live-chat", { method: "POST", body: { videoId: s.video.id, channelId: channel.id, content } });
        field.value = ""; send.disabled = true; grow(); count();
        if (data.message) {
          const list = find("[data-chat-list]");
          add([data.message]);
          list.scrollTop = list.scrollHeight;
          paintEmpty();
        }
      } catch (failure) {
        error.textContent = failure?.status === 429 ? ui.t("svpChatSendFailed") : window.SVPErrors.text(failure) || ui.t("svpChatSendFailed");
        error.hidden = false;
      } finally { form.inert = false; field.focus(); }
    });
    slot.replaceChildren(form);
    ui.translate(slot); ui.enhance(slot);
    requestAnimationFrame(grow);
  }

  // ------------------------------------------------------------------ mount
  function mount(section, video, options = {}) {
    unmount();
    state = {
      section, video, options, ids: new Set(), after: "", loaded: false, ended: false, enabled: true, canModerate: false, me: null,
      pinned: null, unread: 0, reactionTotals: null, ownReactions: {}, controller: new AbortController(), timer: 0,
    };
    const list = h("ol", { class: "svp-chat-list", "data-chat-list": "", role: "log", "aria-live": "polite", "aria-relevant": "additions", label: "svpChatTitle", tabindex: "0" },
      Array.from({ length: 4 }, () => h("li", { class: "svp-comment-skeleton", "aria-hidden": "true" }, [h("span", { class: "mx-skeleton mx-skeleton-circle" }), h("div", { class: "svp-video-lines" }, [h("span", { class: "mx-skeleton mx-skeleton-text", style: "width:30%" }), h("span", { class: "mx-skeleton mx-skeleton-text" })])])));
    const jump = h("button", { type: "button", class: "mx-btn mx-btn-filled svp-chat-jump", "data-chat-jump": "", hidden: true }, [ui.icon("arrow-down"), h("span", { i18n: "svpChatNewMessages" }), h("span", { class: "svp-chat-unread", "data-chat-unread": "" })]);
    const hideJump = () => { jump.hidden = true; state && (state.unread = 0); };
    jump.addEventListener("click", () => { list.scrollTop = list.scrollHeight; hideJump(); });
    list.addEventListener("scroll", () => { if (nearBottom(list)) hideJump(); }, { passive: true });
    const reactions = h("div", { class: "svp-chat-reactions", "data-chat-reactions": "", role: "group", label: "svpChatReact", hidden: true },
      REACTIONS.map(emoji => {
        const button = h("button", { type: "button", class: "svp-chat-react", "aria-label": ui.t("svpChatReactWith", { emoji }) }, [h("span", { "aria-hidden": "true", text: emoji })]);
        button.addEventListener("click", () => react(emoji));
        return button;
      }));
    section.replaceChildren(
      h("header", { class: "svp-chat-header" }, [
        h("h2", { id: "svpLiveChatTitle", class: "svp-chat-title", i18n: "svpChatTitle" }),
        h("span", { class: "svp-chat-badge", "data-chat-badge": "", hidden: true }, [h("span", { class: "svp-chat-badge-dot", "aria-hidden": "true" }), h("span", { i18n: "svpChatLiveBadge" })]),
        h("span", { class: "svp-chat-watching", "data-chat-watching": "", hidden: true }, [ui.icon("users"), h("span")]),
      ]),
      h("div", { class: "svp-chat-pinned", "data-chat-pinned": "", role: "note", hidden: true }),
      h("div", { class: "svp-chat-body" }, [
        list,
        h("div", { class: "svp-chat-empty", "data-chat-empty": "", hidden: true }, [h("span", { class: "mx-shape mx-shape-cookie-12 svp-chat-empty-shape", "aria-hidden": "true" }, [ui.icon("messages-square")]), h("p", { i18n: "svpChatEmpty" })]),
        h("div", { class: "svp-chat-floats", "data-chat-floats": "", "aria-hidden": "true" }),
        jump,
      ]),
      h("p", { class: "mu-muted svp-chat-note", "data-chat-note": "", role: "status", hidden: true }),
      h("p", { class: "svp-comment-error", "data-chat-error": "", role: "alert", hidden: true }),
      reactions,
      h("div", { class: "svp-chat-composer", "data-chat-composer": "" }),
    );
    ui.translate(section); ui.enhance(section);
    if (options.offline) {
      list.replaceChildren();
      const note = find("[data-chat-note]");
      note.hidden = false; note.dataset.mxI18n = "commentsOffline";
      ui.translate(note);
      return;
    }
    void poll();
    void mountComposer();
    state.visibility = () => { if (state && !document.hidden && !state.ended) poll(); };
    document.addEventListener("visibilitychange", state.visibility);
  }

  function unmount() {
    if (!state) return;
    clearTimeout(state.timer);
    state.controller.abort();
    if (state.visibility) document.removeEventListener("visibilitychange", state.visibility);
    state = null;
  }

  window.SVPLiveChat = Object.freeze({ mount, unmount, isLive });
})();
