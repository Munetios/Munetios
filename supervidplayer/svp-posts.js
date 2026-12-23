/*!
 * SuperVidPlayer posts (svp-posts.js): one renderer for channel posts, used by the channel page and Followers.
 *
 *   const card = SVPPosts.card(post, { onRemove(card) {} });   // <article class="mx-card svp-post">
 *   const note = await SVPPosts.pickNote();                      // { title, text } from SupaNotes, or null
 *   const channel = await SVPPosts.activeChannel();              // the signed-in account's active channel, or null
 *
 * - Likes/dislikes update right away. A failed request keeps what was shown, but the next click
 *   sends the same reaction again; only a confirmed reaction turns the next click into "remove".
 * - Votes and quiz answers show right away; a failure shows a toast and isn't saved.
 * - More: Repost, Report, Edit (owner only), Delete (owner or channel manager).
 * - Events on document: svp-post-created { post }, svp-post-updated { post }, svp-post-deleted { id }.
 */
(function () {
  "use strict";
  if (window.SVPPosts) return;

  const ui = window.MunetiosExpressive;
  const controls = window.MunetiosUI;
  const api = "/api/supervidplayer";
  const imagePattern = /^data:image\/(?:png|jpeg|webp|gif);base64,/i;
  const cards = new Set();
  let channelsRequest = null;

  // ------------------------------------------------------------- helpers
  function h(tag, attrs, children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs || {})) {
      if (value === undefined || value === null || value === false) continue;
      if (name === "class") node.className = value;
      else if (name === "text") node.textContent = value;
      else if (name === "i18n") node.dataset.mxI18n = value;
      else if (name === "label") node.dataset.mxI18nLabel = value;
      else if (name.startsWith("on")) node.addEventListener(name.slice(2), value);
      else node.setAttribute(name, value === true ? "" : value);
    }
    for (const child of [].concat(children || [])) if (child !== null && child !== undefined && child !== false) node.append(child);
    return node;
  }
  const icon = (name) => ui.icon(name);
  const number = (value) => new Intl.NumberFormat(ui.locale).format(Number(value) || 0);
  function plural(base, n) {
    let one = false;
    try { one = new Intl.PluralRules(ui.locale).select(n) === "one"; } catch { one = n === 1; }
    return ui.t(base + (one ? "One" : "Other"), { n: number(n) });
  }
  // Munetios writes NM / AN instead of AM / PM
  const nmAn = (value) => String(value).replace(/\b[Aa]\.?\s?[Mm]\.?(?=$|[\s,)])/g, "NM").replace(/\b[Pp]\.?\s?[Mm]\.?(?=$|[\s,)])/g, "AN");
  function fullDate(date) {
    return nmAn(new Intl.DateTimeFormat(ui.locale, { dateStyle: "medium", timeStyle: "short" }).format(date));
  }
  function timeAgo(date) {
    const seconds = Math.round((date.getTime() - Date.now()) / 1000);
    if (Math.abs(seconds) < 45) return ui.t("svpPostNow");
    const units = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]];
    const format = new Intl.RelativeTimeFormat(ui.locale, { numeric: "auto" });
    for (const [unit, size] of units) if (Math.abs(seconds) >= size || unit === "minute") return format.format(Math.round(seconds / size), unit);
    return "";
  }
  function channelUrl(channel) {
    if (!channel) return "/supervidplayer/home";
    return channel.username ? "/supervidplayer/@" + encodeURIComponent(channel.username) : "/supervidplayer/channel/?id=" + encodeURIComponent(channel.id);
  }
  function postUrl(post) {
    const url = new URL(channelUrl(post.channel), location.origin);
    url.searchParams.set("tab", "posts");
    url.hash = "post-" + post.id;
    return url.href;
  }
  function avatar(channel, size = "mx-avatar-sm") {
    const node = h("span", { class: "mx-avatar " + size + " svp-avatar", "aria-hidden": "true" });
    const picture = channel?.profilePictureUrl || channel?.avatar;
    if (imagePattern.test(picture || "")) node.append(h("img", { src: picture, alt: "", loading: "lazy" }));
    else node.textContent = Array.from(channel?.name || "?")[0].toUpperCase();
    return node;
  }
  function guestId() {
    const id = window.SVPStorage.session.getItem("svp-watch-guest") || "guest:" + crypto.randomUUID();
    window.SVPStorage.session.setItem("svp-watch-guest", id);
    return id;
  }
  let guest;
  async function request(method, path, body) {
    guest ||= guestId();
    const response = await fetch(api + path, {
      method, cache: "no-store",
      headers: { ...(body ? { "Content-Type": "application/json" } : {}), "X-SVP-Guest-Id": guest },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(data.error || "request_failed"), { status: response.status, code: data.error });
    return data;
  }
  const toast = (key, type = "success") => ui.toast(ui.t(key), { type });
  function emit(name, detail) { document.dispatchEvent(new CustomEvent(name, { detail })); }

  // The signed-in account's channels, and its active one (from SuperVidPlayer settings)
  function myChannels() {
    channelsRequest ||= request("GET", "/channels").then((data) => data.channels || []).catch((error) => {
      channelsRequest = null;
      if (error.status === 401) return [];
      throw error;
    });
    return channelsRequest;
  }
  document.addEventListener("svp-channels-change", () => { channelsRequest = null; });
  async function activeChannel() {
    await window.SVPSettings.ready;
    const accountId = window.SVPSettings.getAccountId();
    if (!accountId) return null;
    const channels = await myChannels();
    const settings = window.SVPSettings;
    const channel = await settings.resolveChannel(channels);
    return accountId === settings.getAccountId() ? channel : null;
  }

  // Long text: clamp to a few lines with Show more / Show less
  function clampedText(value, classes = "svp-post-text") {
    const wrap = h("div", { class: "svp-clamp" });
    const body = h("p", { class: classes + " is-clamped", dir: "auto", text: value });
    const toggle = h("button", { type: "button", class: "mx-btn mx-btn-text mx-btn-sm svp-clamp-toggle", i18n: "svpPostShowMore", hidden: true, "aria-expanded": "false" });
    toggle.addEventListener("click", () => {
      const open = body.classList.toggle("is-clamped") === false;
      toggle.dataset.mxI18n = open ? "svpPostShowLess" : "svpPostShowMore";
      toggle.setAttribute("aria-expanded", String(open));
      ui.translate(toggle);
    });
    wrap.append(body, toggle);
    requestAnimationFrame(() => { if (body.scrollHeight > body.clientHeight + 2) toggle.hidden = false; });
    return wrap;
  }

  // ------------------------------------------------------------- shared dialogs (built once, live in <body>)
  let dialogs;
  function dialog(id, iconName, titleKey, content, actions) {
    const title = h("h2", { id: id + "Title", i18n: titleKey });
    const modal = h("div", { class: "mu-modal", id, hidden: true }, [
      h("form", { class: "mu-dialog liquid-glass svp-post-dialog", role: "dialog", "aria-modal": "true", "aria-labelledby": title.id, novalidate: true }, [
        h("div", { class: "mx-dialog-hero" }, [h("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [icon(iconName)]), title]),
        ...content,
        h("div", { class: "mu-dialog-actions" }, [h("button", { type: "button", class: "mx-btn", "data-mu-close": true, i18n: "cancel" }), ...actions]),
      ]),
    ]);
    return modal;
  }
  function textArea(name, labelKey, required) {
    return h("label", { class: "mx-field" }, [
      h("span", { class: "mx-field-box" }, [h("span", { class: "mx-field-control" }, [
        h("textarea", { name, placeholder: " ", rows: "4", dir: "auto", required }),
        h("span", { class: "mx-field-label", i18n: labelKey }),
      ])]),
    ]);
  }
  function buildDialogs() {
    if (dialogs) return dialogs;
    document.querySelectorAll("body > [data-svp-post-dialog]").forEach((node) => node.remove());
    const reasons = ["Spam", "Harassment", "Scam", "Inappropriate", "Copyright", "Guidelines", "Other"];
    const reasonSelect = h("select", { class: "mu-select", name: "reason" },
      reasons.map((name) => h("option", { value: name.toLowerCase(), i18n: "svpReason" + name })));
    dialogs = {
      edit: dialog("svpPostEditDialog", "pencil", "svpPostEditTitle", [textArea("content", "svpPostText", true)],
        [h("button", { type: "submit", class: "mx-btn mx-btn-filled" }, [icon("check"), h("span", { i18n: "svpChSave" })])]),
      remove: dialog("svpPostDeleteDialog", "trash-2", "svpPostDeleteTitle", [h("p", { class: "svp-dialog-copy", i18n: "svpPostDeleteBody" })],
        [h("button", { type: "submit", class: "mx-btn mx-btn-filled svp-btn-danger" }, [icon("trash-2"), h("span", { i18n: "svpPostDelete" })])]),
      report: dialog("svpPostReportDialog", "flag", "svpPostReportTitle", [
        h("label", { class: "svp-select-label" }, [h("span", { i18n: "svpPostReason" }), reasonSelect]),
        textArea("explanation", "svpPostDetails", false),
      ], [h("button", { type: "submit", class: "mx-btn mx-btn-filled" }, [icon("flag"), h("span", { i18n: "svpPostReport" })])]),
      repost: dialog("svpPostRepostDialog", "repeat-2", "svpPostRepostTitle", [
        h("div", { class: "svp-repost-preview", "data-svp-repost-preview": true }),
        textArea("content", "svpPostRepostComment", false),
      ], [h("button", { type: "submit", class: "mx-btn mx-btn-filled" }, [icon("repeat-2"), h("span", { i18n: "svpPostRepost" })])]),
    };
    for (const modal of Object.values(dialogs)) {
      modal.dataset.svpPostDialog = "";
      ui.enhance(modal);
      ui.translate(modal);
    }
    controls.enhanceSelect(reasonSelect);
    return dialogs;
  }
  // Opens one of the shared dialogs; the submit handler gets the form and returns true to close it
  function openDialog(modal, prepare, submit) {
    const form = modal.querySelector("form");
    form.reset();
    prepare?.(form);
    form.querySelectorAll("select.mu-select").forEach((select) => controls.refreshSelect(select));
    form.onsubmit = async (event) => {
      event.preventDefault();
      const button = form.querySelector("[type=submit]");
      if (button.disabled) return;
      if (!form.checkValidity()) { form.reportValidity(); return; }
      button.disabled = true;
      try { if (await submit(form)) controls.closeModal(modal); }
      finally { button.disabled = false; }
    };
    controls.openModal(modal);
  }

  // ------------------------------------------------------------- SupaNotes
  const noteFrames = new Map();
  let picking = false;
  let noteSession = 0;

  function getNoteFrame(layer, mode) {
    if (noteFrames.has(mode)) return noteFrames.get(mode);
    const frame = h("iframe", { class: "svp-note-frame-window", title: "SupaNotes", src: "/supanotes/#/" + mode, hidden: true });
    frame.addEventListener("load", () => { frame.dataset.loaded = "true"; });
    frame.addEventListener("error", () => {
      noteFrames.delete(mode);
      frame.remove();
    }, { once: true });
    noteFrames.set(mode, frame);
    layer.append(frame);
    return frame;
  }

  function preloadNotes() {
    const warm = () => {
      const layer = document.querySelector("[data-svp-note-overlay]");
      if (!layer) return;
      getNoteFrame(layer, "pick-note");
      getNoteFrame(layer, "video-moment");
    };
    if (window.SVPRender) warm();
    else document.addEventListener("svp-render-ready", warm, { once: true });
  }

  function pickNote(moment = null) {
    const layer = document.querySelector("[data-svp-note-overlay]");
    if (!window.SVPRender || !layer || picking) return Promise.resolve(null);
    picking = true;
    const mode = moment ? "video-moment" : "pick-note";
    const frame = getNoteFrame(layer, mode);
    const session = ++noteSession;
    const returnFocus = document.activeElement;
    const sourcePage = returnFocus?.closest(".svp-content");
    const tell = (type, detail) => frame.contentWindow?.postMessage({ type, session, ...detail }, location.origin);
    return new Promise((resolve) => {
      const listeners = new AbortController();
      const { signal } = listeners;
      const timer = setTimeout(failed, 15000);

      function finish(note) {
        if (signal.aborted) return;
        listeners.abort();
        clearTimeout(timer);
        tell("munetios-supanotes-hide");
        frame.hidden = true;
        layer.hidden = true;
        document.documentElement.classList.remove("svp-note-frame-open");
        picking = false;
        if (returnFocus?.isConnected && !sourcePage?.hidden) returnFocus.focus();
        resolve(note);
      }
      function failed() {
        if (signal.aborted) return;
        finish(null);
        if (noteFrames.get(mode) === frame) noteFrames.delete(mode);
        frame.remove();
        ui.toast(ui.t("couldNotLoad"), { type: "error" });
      }
      function onLoad() {
        if (moment) tell("munetios-supanotes-compose-moment", { moment });
        else tell("munetios-supanotes-show");
      }
      window.addEventListener("message", (event) => {
        if (event.origin !== location.origin || event.source !== frame.contentWindow || event.data?.session !== session) return;
        const { type, note } = event.data;
        if (type === "munetios-supanotes-ready") {
          clearTimeout(timer);
          frame.hidden = false;
          layer.hidden = false;
          document.documentElement.classList.add("svp-note-frame-open");
          frame.focus();
          tell("munetios-supanotes-focus");
        } else if (type === "munetios-supanotes-picked" && note) {
          finish({ title: String(note.title || ""), text: String(note.text || "") });
        } else if (type === "munetios-supanotes-closed") {
          finish(moment && event.data.saved ? true : null);
        }
      }, { signal });
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") { event.preventDefault(); finish(null); }
      }, { capture: true, signal });
      layer.addEventListener("click", (event) => { if (event.target === layer) finish(null); }, { signal });
      sourcePage?.addEventListener("svp-view-hidden", () => finish(null), { signal });
      window.addEventListener("popstate", () => finish(null), { signal });
      frame.addEventListener("error", failed, { once: true, signal });
      if (frame.dataset.loaded) onLoad();
      else frame.addEventListener("load", onLoad, { once: true, signal });
    });
  }

  // ------------------------------------------------------------- cards
  function card(post, options = {}) {
    const node = h("article", { class: "mx-card svp-post", id: "post-" + post.id, "data-channel-id": post.channelId || null });
    const state = {
      post,
      confirmed: post.selectedReaction || null,
      shown: post.selectedReaction || null,
      likeCount: Number(post.likeCount) || 0,
      dislikeCount: Number(post.dislikeCount) || 0,
      selectedOption: Number.isInteger(post.selectedOption) ? post.selectedOption : null,
      votes: Array.isArray(post.votes) ? post.votes.map(Number) : (post.options || []).map(() => 0),
    };
    node._svp = { state, options, render };
    cards.add(node);

    function render() {
      const p = state.post;
      node.replaceChildren();
      if (p.type === "repost") node.append(h("p", { class: "svp-post-repostline" }, [icon("repeat-2"), h("span", { i18n: "svpPostRepostedBy", "data-mx-i18n-name": p.channel?.name || "" })]));
      node.append(header(p));
      if (p.content) node.append(clampedText(p.content));
      node.append(...attachments(p));
      if (p.type === "repost") node.append(embedded(p.repost));
      if (["poll", "quiz"].includes(p.type) && p.options?.length) node.append(poll(p));
      node.append(actions(p));
      ui.enhance(node);
      ui.translate(node);
    }

    function header(p) {
      const date = new Date(p.publishedAt || p.createdAt);
      const meta = h("span", { class: "svp-post-sub" });
      if (p.channel?.username) meta.append(h("bdi", { dir: "ltr", text: "@" + p.channel.username }));
      if (Number.isFinite(date.getTime())) {
        if (meta.childNodes.length) meta.append(" · ");
        meta.append(h("time", { datetime: date.toISOString(), title: fullDate(date), text: timeAgo(date) }));
      }
      if (p.editedAt) meta.append(" · ", h("span", { i18n: "svpPostEdited", title: fullDate(new Date(p.editedAt)) }));
      const name = h("a", { class: "svp-post-author", href: channelUrl(p.channel) }, [h("bdi", { text: p.channel?.name || "" })]);
      if (p.channel?.verified) name.append(h("span", { class: "svp-verified", label: "svpVerified", role: "img" }, [icon("badge-check")]));
      const more = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-sm", label: "more", "aria-haspopup": "menu", "aria-expanded": "false", "data-mx-menu": "svpPostMenu-" + p.id }, [icon("more-vertical")]);
      // The menu sits next to its button (not in <body>), so scrolling never closes it
      const moreAnchor = h("div", { class: "mx-menu-anchor svp-post-more" }, [more]);
      more.addEventListener("click", () => buildMenu(p, more, moreAnchor));
      const head = h("header", { class: "svp-post-head" }, [
        h("a", { href: channelUrl(p.channel), tabindex: "-1", "aria-hidden": "true", class: "svp-post-avatar" }, [avatar(p.channel)]),
        h("div", { class: "svp-post-meta" }, [name, meta]),
      ]);
      if (p.pinned) head.append(h("span", { class: "mx-badge mx-badge-tonal svp-post-pin" }, [icon("pin"), h("span", { i18n: "svpPostPinned" })]));
      head.append(moreAnchor);
      return head;
    }

    function attachments(p) {
      const list = [];
      const images = [p.image, ...(p.images || [])].filter((src) => imagePattern.test(src || ""));
      if (images.length) {
        // One image shows whole; more show as a grid of up to 4 tiles ("+N" on the last), and any tile opens the viewer
        const shown = images.length > 4 ? images.slice(0, 4) : images;
        list.push(h("div", { class: "svp-post-images" + (images.length > 1 ? " is-grid is-" + Math.min(images.length, 4) : "") },
          shown.map((src, index) => {
            const tile = h("button", { type: "button", class: "svp-post-image-tile", "aria-label": ui.t("svpPostImageOf", { n: number(index + 1), total: number(images.length) }) },
              [h("img", { class: "svp-post-image", src, alt: "", loading: "lazy" })]);
            if (index === 3 && images.length > 4) tile.append(h("span", { class: "svp-post-image-more", "aria-hidden": "true", text: "+" + number(images.length - 4) }));
            tile.addEventListener("click", () => viewImages(images, index));
            return tile;
          })));
      }
      if (p.type === "supanote" && p.note) {
        list.push(h("section", { class: "svp-post-note" }, [
          h("span", { class: "mx-badge mx-badge-tonal" }, [icon("notebook-pen"), h("span", { i18n: "svpPostFromSupaNotes" })]),
          p.note.title ? h("h3", { dir: "auto", text: p.note.title }) : null,
          p.note.text ? clampedText(p.note.text, "svp-post-note-text") : null,
        ]));
      }
      for (const video of p.videos || []) {
        list.push(h("a", { class: "mx-btn mx-btn-glass svp-post-video", href: "/supervidplayer/watch?v=" + encodeURIComponent(video.id) }, [icon("play"), h("bdi", { text: video.title })]));
      }
      return list;
    }

    function embedded(original) {
      if (!original) return h("div", { class: "svp-post-embed is-missing" }, [icon("eye-off"), h("span", { i18n: "svpPostUnavailable" })]);
      const box = h("div", { class: "svp-post-embed" }, [
        h("div", { class: "svp-post-embed-head" }, [avatar(original.channel), h("a", { href: channelUrl(original.channel), class: "svp-post-author" }, [h("bdi", { text: original.channel?.name || "" })])]),
      ]);
      if (original.content) box.append(clampedText(original.content));
      const images = [original.image, ...(original.images || [])].filter((src) => imagePattern.test(src || ""));
      if (images[0]) box.append(h("img", { class: "svp-post-image", src: images[0], alt: ui.t("svpPostImageAlt"), loading: "lazy" }));
      if (original.type === "supanote" && original.note) {
        box.append(h("section", { class: "svp-post-note" }, [
          h("span", { class: "mx-badge mx-badge-tonal" }, [icon("notebook-pen"), h("span", { i18n: "svpPostFromSupaNotes" })]),
          original.note.title ? h("h3", { dir: "auto", text: original.note.title }) : null,
        ]));
      }
      if (["poll", "quiz"].includes(original.type)) {
        box.append(h("a", { class: "mx-btn mx-btn-text", href: postUrl(original) }, [icon(original.type === "quiz" ? "circle-help" : "chart-bar"), h("span", { i18n: original.type === "quiz" ? "svpPostQuiz" : "svpPostPoll" })]));
      }
      return box;
    }

    function poll(p) {
      const quiz = p.type === "quiz";
      const answered = state.selectedOption !== null;
      const total = state.votes.reduce((sum, value) => sum + value, 0);
      const correct = Number.isInteger(p.correctOption) ? p.correctOption : null;
      const group = h("div", { class: "svp-poll" + (answered ? " is-answered" : ""), role: "group", label: quiz ? "svpPostQuiz" : "svpPostPoll" });
      p.options.forEach((label, index) => {
        const selected = state.selectedOption === index;
        const share = total ? Math.round((state.votes[index] / total) * 100) : 0;
        const option = h("button", {
          type: "button", class: "svp-poll-option", "aria-pressed": String(selected),
          disabled: quiz && answered ? true : undefined, style: "--svp-share:" + (answered ? share : 0) + "%",
        }, [h("span", { class: "svp-poll-label", dir: "auto", text: label })]);
        if (answered) {
          option.append(h("span", { class: "svp-poll-share", text: new Intl.NumberFormat(ui.locale, { style: "percent" }).format(share / 100) }));
          if (quiz && correct !== null && index === correct) { option.classList.add("is-correct"); option.prepend(icon("circle-check")); }
          else if (quiz && correct !== null && selected) { option.classList.add("is-incorrect"); option.prepend(icon("circle-x")); }
          else if (selected) option.prepend(icon("check"));
        }
        option.addEventListener("click", () => vote(index));
        group.append(option);
      });
      const foot = h("p", { class: "svp-poll-foot", text: plural("svpPostVotes", total) });
      if (quiz && answered && correct !== null) {
        foot.append(" · ", h("span", { i18n: state.selectedOption === correct ? "svpPostCorrect" : "svpPostIncorrect" }));
      }
      return h("div", { class: "svp-poll-wrap" }, [group, foot]);
    }

    async function vote(index) {
      const p = state.post;
      if (state.selectedOption === index || (p.type === "quiz" && state.selectedOption !== null)) return;
      // Shown right away; a failure keeps it on screen for now, but it isn't saved
      if (state.selectedOption !== null) state.votes[state.selectedOption] = Math.max(0, state.votes[state.selectedOption] - 1);
      state.votes[index] = (state.votes[index] || 0) + 1;
      state.selectedOption = index;
      render();
      try {
        const { post: next } = await request("PATCH", "/posts", { postId: p.id, action: "answer", optionIndex: index });
        state.post = { ...p, ...next };
        state.votes = Array.isArray(next.votes) ? next.votes.map(Number) : state.votes;
        state.selectedOption = Number.isInteger(next.selectedOption) ? next.selectedOption : index;
        render();
      } catch {
        toast("svpPostVoteFailed", "error");
      }
    }

    function actions(p) {
      const like = h("button", { type: "button", class: "mx-btn mx-btn-glass svp-react", "aria-pressed": String(state.shown === "like"), label: "svpPostLike" },
        [icon("thumbs-up"), h("span", { class: "svp-react-count", text: number(state.likeCount) })]);
      const dislike = h("button", { type: "button", class: "mx-btn mx-btn-glass svp-react", "aria-pressed": String(state.shown === "dislike"), label: "svpPostDislike" },
        [icon("thumbs-down"), h("span", { class: "svp-react-count", text: number(state.dislikeCount) })]);
      like.addEventListener("click", () => react("like"));
      dislike.addEventListener("click", () => react("dislike"));
      const share = h("button", { type: "button", class: "mx-btn mx-btn-glass svp-share", label: "share" }, [icon("share-2"), h("span", { class: "svp-share-text", i18n: "share" })]);
      share.addEventListener("click", () => sharePost(p));
      return h("footer", { class: "svp-post-actions" }, [h("div", { class: "svp-react-group" }, [like, dislike]), share]);
    }

    async function react(kind) {
      // Only a confirmed reaction makes this click a removal; otherwise it (re)sends the reaction
      const intent = state.confirmed === kind ? null : kind;
      const countKey = (name) => name + "Count";
      if (intent === null) {
        if (state.shown) state[countKey(state.shown)] = Math.max(0, state[countKey(state.shown)] - 1);
        state.shown = null;
      } else if (state.shown !== kind) {
        if (state.shown) state[countKey(state.shown)] = Math.max(0, state[countKey(state.shown)] - 1);
        state[countKey(kind)] += 1;
        state.shown = kind;
      }
      render();
      try {
        const { post: next } = await request("PATCH", "/posts", { postId: state.post.id, action: "react", reaction: intent, exact: true });
        state.post = { ...state.post, ...next };
        state.confirmed = state.shown = next.selectedReaction || null;
        state.likeCount = Number(next.likeCount) || 0;
        state.dislikeCount = Number(next.dislikeCount) || 0;
        render();
      } catch { /* Keep what's shown; the next click tries this reaction again. */ }
    }

    function buildMenu(p, trigger, anchor) {
      const id = trigger.getAttribute("data-mx-menu");
      const existing = document.getElementById(id);
      if (existing && !existing.hidden) return; // open: this click closes it
      existing?.remove();
      const item = (value, iconName, key, danger) =>
        h("button", { type: "button", class: "mx-menu-item" + (danger ? " is-danger" : ""), role: "menuitem", tabindex: "-1", "data-value": value }, [icon(iconName), h("span", { i18n: key })]);
      const items = [item("repost", "repeat-2", "svpPostRepost"), item("report", "flag", "svpPostReport")];
      if (!p.isOwner && p.channelId) items.push(item("block", "user-x", "svpBlock"));
      if (p.isOwner) items.push(item("edit", "pencil", "svpPostEdit"));
      if (p.isOwner || p.canManage) items.push(h("hr", { class: "mx-menu-sep" }), item("delete", "trash-2", "svpPostDelete", true));
      const menu = h("div", { class: "mx-menu liquid-glass svp-post-menu", id, role: "menu", label: "more", hidden: true }, items);
      menu.addEventListener("mx-select", (event) => {
        const value = event.detail.value;
        queueMicrotask(() => {
          if (value === "repost") repost(p);
          else if (value === "report") report(p);
          else if (value === "block") void window.SVPSafety.toggle({ id: p.channelId, name: p.channel?.name });
          else if (value === "edit") edit();
          else if (value === "delete") remove();
        });
      });
      ui.bindMenu(trigger, menu);
    }

    function edit() {
      const { edit: modal } = buildDialogs();
      openDialog(modal, (form) => { form.elements.content.value = state.post.content || ""; }, async (form) => {
        try {
          const { post: next } = await request("PATCH", "/posts", { postId: state.post.id, action: "edit", content: form.elements.content.value });
          state.post = { ...state.post, ...next };
          render();
          toast("svpPostSaved");
          emit("svp-post-updated", { post: state.post });
          return true;
        } catch {
          toast("svpChSaveFailed", "error");
          return false;
        }
      });
    }

    function remove() {
      const { remove: modal } = buildDialogs();
      openDialog(modal, null, async () => {
        try {
          await request("DELETE", "/posts?" + new URLSearchParams({ postId: state.post.id }));
          cards.delete(node);
          node.remove();
          options.onRemove?.(node);
          toast("svpPostDeleted");
          emit("svp-post-deleted", { id: state.post.id });
          return true;
        } catch {
          toast("svpPostDeleteFailed", "error");
          return false;
        }
      });
    }

    render();
    return node;
  }

  function report(p) {
    if (!window.SVPSettings.getAccountId()) { window.SVPVideos.signInToReport(); return; }
    const { report: modal } = buildDialogs();
    openDialog(modal, null, async (form) => {
      try {
        await request("PATCH", "/posts", { postId: p.id, action: "report", reason: form.elements.reason.value, explanation: form.elements.explanation.value });
        toast("svpPostReportSent");
        return true;
      } catch {
        toast("svpPostReportFailed", "error");
        return false;
      }
    });
  }

  async function repost(p) {
    let channel;
    try { channel = await activeChannel(); }
    catch { toast("svpPostUploadFailed", "error"); return; }
    if (!channel) { toast("svpPostNeedChannel", "warning"); return; }
    const original = p.type === "repost" && p.repost ? p.repost : p;
    const { repost: modal } = buildDialogs();
    openDialog(modal, (form) => {
      const preview = form.querySelector("[data-svp-repost-preview]");
      preview.replaceChildren(h("div", { class: "svp-post-embed-head" }, [avatar(original.channel), h("bdi", { class: "svp-post-author", text: original.channel?.name || "" })]));
      if (original.content || original.note?.title) preview.append(h("p", { class: "svp-post-text is-clamped", dir: "auto", text: original.content || original.note.title }));
    }, async (form) => {
      try {
        const { post } = await request("POST", "/posts", { channelId: channel.id, type: "repost", repostOf: original.id, content: form.elements.content.value.trim() });
        toast("svpPostRepostDone");
        emit("svp-post-created", { post });
        return true;
      } catch {
        toast("svpPostUploadFailed", "error");
        return false;
      }
    });
  }

  function sharePost(p) {
    share({ url: postUrl(p), title: p.channel?.name || "SuperVidPlayer", text: p.content || p.note?.title || "", channel: p.channel });
  }

  // ------------------------------------------------------------- image viewer (arrow keys move between images)
  let viewer;
  function viewImages(images, start = 0) {
    let index = start;
    if (!viewer) {
      document.querySelectorAll("body > #svpImageViewer").forEach((node) => node.remove());
      const prev = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-glass svp-viewer-nav", "data-viewer-prev": true, label: "svpPostPrevImage" }, [icon("chevron-left")]);
      const next = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-glass svp-viewer-nav", "data-viewer-next": true, label: "svpPostNextImage" }, [icon("chevron-right")]);
      prev.firstElementChild.classList.add("mx-icon-flip");
      next.firstElementChild.classList.add("mx-icon-flip");
      viewer = h("div", { class: "mu-modal", id: "svpImageViewer", hidden: true }, [
        h("div", { class: "mu-dialog mu-dialog-lg liquid-glass svp-viewer", role: "dialog", "aria-modal": "true", label: "svpPostImageAlt" }, [
          h("div", { class: "svp-viewer-stage" }, [prev, h("img", { class: "svp-viewer-image", alt: "", "data-viewer-image": true }), next]),
          h("div", { class: "svp-viewer-foot" }, [
            h("span", { class: "svp-viewer-count", "aria-live": "polite", "data-viewer-count": true }),
            h("button", { type: "button", class: "mx-btn", "data-mu-close": true, i18n: "close" }),
          ]),
        ]),
      ]);
      ui.enhance(viewer);
      viewer.addEventListener("keydown", (event) => {
        if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
        const rtl = getComputedStyle(viewer).direction === "rtl";
        viewer._move((event.key === "ArrowRight") !== rtl ? 1 : -1);
        event.preventDefault();
      });
      prev.addEventListener("click", () => viewer._move(-1));
      next.addEventListener("click", () => viewer._move(1));
    }
    const paint = () => {
      viewer.querySelector("[data-viewer-image]").src = images[index];
      viewer.querySelector("[data-viewer-count]").textContent = ui.t("svpPostImageOf", { n: number(index + 1), total: number(images.length) });
      for (const nav of viewer.querySelectorAll(".svp-viewer-nav")) nav.hidden = images.length < 2;
    };
    viewer._move = (step) => { index = (index + step + images.length) % images.length; paint(); };
    paint();
    ui.translate(viewer);
    controls.openModal(viewer);
  }

  // ------------------------------------------------------------- share (SuperVidPlayer's own dialog, not the system share sheet)

  function share({ url, title, text = "", channel = null }) {
    let shareDialog;
    if (!shareDialog) {
      document.querySelectorAll("body > #svpShareDialog[hidden]").forEach((node) => node.remove());
      const field = h("input", { class: "svp-share-url", readonly: true, dir: "ltr", spellcheck: "false", label: "svpShareLink", "data-share-url": true });
      const copy = h("button", { type: "button", class: "mx-btn mx-btn-filled", "data-share-copy": true }, [icon("copy"), h("span", { i18n: "svpShareCopy" })]);
      const target = (name, iconName, key) => h("a", { class: "svp-share-target", "data-share-target": name, rel: "noopener" }, [
        h("span", { class: "mx-shape mx-shape-cookie svp-share-target-icon", "aria-hidden": "true" }, [icon(iconName)]),
        h("span", { i18n: key }),
      ]);
      shareDialog = h("div", { class: "mu-modal", id: "svpShareDialog", hidden: true }, [
        h("div", { class: "mu-dialog liquid-glass svp-share-dialog", role: "dialog", "aria-modal": "true", "aria-labelledby": "svpShareTitle" }, [
          h("div", { class: "mx-dialog-hero" }, [h("span", { class: "mx-shape mx-shape-sunny", "aria-hidden": "true" }, [icon("share-2")]), h("h2", { id: "svpShareTitle", i18n: "share" })]),
          h("div", { class: "svp-share-preview", "data-share-preview": true }),
          h("div", { class: "svp-share-link" }, [field, copy]),
          h("div", { class: "svp-share-targets" }, [target("email", "mail", "svpShareEmail"), target("message", "message-circle", "svpShareMessage"), target("open", "external-link", "svpShareOpen"), h("button", { type: "button", class: "svp-share-target", "data-share-embed": true }, [h("span", { class: "mx-shape mx-shape-cookie svp-share-target-icon" }, [icon("code")]), h("span", { i18n: "svpEmbed" })])]),
          h("div", { class: "mu-dialog-actions" }, [h("button", { type: "button", class: "mx-btn", "data-mu-close": true, i18n: "close" })]),
        ]),
      ]);
      field.addEventListener("click", () => field.select());
      copy.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(field.value);
          copy.replaceChildren(icon("check"), h("span", { i18n: "svpShareCopied" }));
          ui.translate(copy);
          setTimeout(() => { copy.replaceChildren(icon("copy"), h("span", { i18n: "svpShareCopy" })); ui.translate(copy); }, 1800);
          toast("svpChLinkCopied");
        } catch {
          field.focus();
          toast("svpChCopyFailed", "error");
        }
      });
      ui.enhance(shareDialog);
    }
    const body = text ? text.replace(/\s+/g, " ").trim().slice(0, 140) : "";
    const embed = shareDialog.querySelector('[data-share-embed]');
    const address = new URL(url, location.href);
    embed.hidden = !/\/(?:watch|shorts)\/?$/.test(address.pathname) || !address.searchParams.get('v') && !address.searchParams.get('video');
    embed.onclick = () => { controls.closeModal(shareDialog); window.SVPEmbed.open({ url, title }); };
    shareDialog.querySelector("[data-share-url]").value = url;
    const preview = shareDialog.querySelector("[data-share-preview]");
    preview.replaceChildren(
      channel ? avatar(channel) : h("span", { class: "mx-avatar mx-avatar-sm", "aria-hidden": "true" }, [icon("play")]),
      h("div", { class: "svp-share-preview-text" }, [
        h("bdi", { class: "svp-share-preview-title", text: title }),
        h("bdi", { class: "svp-share-preview-sub", dir: body ? "auto" : "ltr", text: body || url.replace(/^https?:\/\//, "") }),
      ]),
    );
    const message = [title, url].join("\n");
    shareDialog.querySelector('[data-share-target="email"]').href = "mailto:?" + new URLSearchParams({ subject: title, body: message }).toString().replace(/\+/g, "%20");
    shareDialog.querySelector('[data-share-target="message"]').href = "sms:?&body=" + encodeURIComponent(message);
    const open = shareDialog.querySelector('[data-share-target="open"]');
    open.href = url;
    open.target = "_blank";
    ui.translate(shareDialog);
    controls.openModal(shareDialog);
    requestAnimationFrame(() => { shareDialog.querySelector("[data-share-url]").scrollLeft = 0; shareDialog.querySelector("[data-share-copy]").focus(); });
  }

  // Dates and counts follow the language
  ui.onLocale(() => {
    for (const node of cards) {
      if (!node.isConnected) { cards.delete(node); continue; }
      node._svp.render();
    }
  });

  window.SVPPosts = Object.freeze({ card, share, preloadNotes, pickNote: () => pickNote(), sendMoment: moment => pickNote(moment), activeChannel, myChannels, request, channelUrl, postUrl, avatar, plural, number, fullDate, timeAgo, h, nmAn });
})();
