/*!
 * SuperVidPlayer comments (svp-comments.js), used by the watch page.
 *   SVPComments.mount(section, video, { seek, offline, listPending })   /   SVPComments.unmount()
 *   SVPComments.showList()   // after mounting with listPending: true (composer only), loads the list
 * The server decides what's visible (moderation, Safe Comments, Followers only); filtered comments never arrive here.
 * A failed post keeps what was typed and is never added to the list.
 */
(function () {
  "use strict";
  if (window.SVPComments) return;
  const ui = window.MunetiosExpressive;
  const posts = window.SVPPosts;
  const { h } = posts;
  let state = null;

  function request(operation, path, options) { return window.SVPApi.request(operation, path, options); }
  const errorText = error => error?.code === "duplicate_comment" || error?.status === 429 ? ui.t("errCommentProcess") : window.SVPErrors.text(error);

  function linkText(container, text, seek) {
    const pattern = /(@[\w.-]{3,30})|(?:^|(?<=\s))((?:\d{1,2}:)?\d{1,2}:\d{2})(?=\s|$|[.,)!?])/g;
    let last = 0;
    for (const match of String(text).matchAll(pattern)) {
      container.append(text.slice(last, match.index));
      if (match[1]) container.append(h("a", { href: "/supervidplayer/@" + encodeURIComponent(match[1].slice(1)), class: "svp-mention", text: match[1] }));
      else {
        const parts = match[2].split(":").map(Number);
        const seconds = parts.reduce((total, part) => total * 60 + part, 0);
        const button = h("button", { type: "button", class: "svp-timestamp", text: match[2] });
        if (seek) button.addEventListener("click", () => seek(seconds)); else button.disabled = true;
        container.append(button);
      }
      last = match.index + match[0].length;
    }
    container.append(text.slice(last));
  }

  // Formatting, written as plain text so it's safe everywhere and readable where it isn't rendered:
  //   **bold**  *italic*  __underline__  ~~strikethrough~~  `code`  ||spoiler||   (a backslash keeps a mark as text)
  // The DOM is built node by node; nothing is ever parsed as HTML.
  const MARKS = [
    { mark: "**", tag: "strong", cls: "svp-fmt-bold", key: "svpFmtBold", icon: "bold", shortcut: "b" },
    { mark: "*", tag: "em", cls: "svp-fmt-italic", key: "svpFmtItalic", icon: "italic", shortcut: "i" },
    { mark: "__", tag: "u", cls: "svp-fmt-underline", key: "svpFmtUnderline", icon: "underline", shortcut: "u" },
    { mark: "~~", tag: "s", cls: "svp-fmt-strike", key: "svpFmtStrike", icon: "strikethrough", shortcut: "s", shift: true },
    { mark: "`", tag: "code", cls: "svp-fmt-code", key: "svpFmtCode", icon: "code", shortcut: "e" },
    { mark: "||", tag: "span", cls: "svp-fmt-spoiler", key: "svpFmtSpoiler", icon: "eye-off", shortcut: "h", shift: true },
  ];
  const BY_LENGTH = [...MARKS].sort((a, b) => b.mark.length - a.mark.length);
  const ESCAPABLE = new Set(["*", "_", "~", "`", "|", "\\"]);

  // A closing mark of one character must not be part of a longer run of the same character (so * never closes **)
  function findClose(text, mark, from) {
    let at = text.indexOf(mark, from);
    while (at !== -1) {
      const run = mark.length === 1 && (text[at + 1] === mark || text[at - 1] === mark);
      if (text[at - 1] !== "\\" && !run) return at;
      at = text.indexOf(mark, at + 1);
    }
    return -1;
  }

  function formatInto(container, text, seek, depth = 0) {
    let buffer = "", i = 0;
    const flush = () => { if (buffer) linkText(container, buffer, seek); buffer = ""; };
    while (i < text.length) {
      const char = text[i];
      if (char === "\\" && ESCAPABLE.has(text[i + 1])) { buffer += text[i + 1]; i += 2; continue; }
      const style = depth < 6 && BY_LENGTH.find(item => text.startsWith(item.mark, i) && !(item.mark.length === 1 && text[i + 1] === item.mark));
      if (style) {
        const start = i + style.mark.length, end = findClose(text, style.mark, start);
        const inner = end > start ? text.slice(start, end) : "";
        if (inner && !/^\s|\s$/.test(inner)) {
          flush();
          const node = h(style.tag, { class: style.cls });
          if (style.tag === "code") node.textContent = inner;
          else formatInto(node, inner, seek, depth + 1);
          if (style.cls === "svp-fmt-spoiler") {
            node.tabIndex = 0;
            node.setAttribute("role", "button");
            node.setAttribute("aria-expanded", "false");
            node.dataset.mxI18nLabel = "svpFmtReveal";
            const reveal = event => {
              if (event.type === "keydown" && event.key !== "Enter" && event.key !== " ") return;
              if (node.classList.contains("is-revealed")) return;
              event.preventDefault();
              event.stopPropagation();
              node.classList.add("is-revealed");
              node.setAttribute("aria-expanded", "true");
              node.removeAttribute("role"); node.removeAttribute("tabindex"); node.removeAttribute("aria-label"); delete node.dataset.mxI18nLabel;
            };
            node.addEventListener("click", reveal);
            node.addEventListener("keydown", reveal);
          }
          container.append(node);
          i = end + style.mark.length;
          continue;
        }
      }
      buffer += char;
      i++;
    }
    flush();
  }

  function richText(container, text, seek) {
    formatInto(container, String(text || ""), seek);
    ui.translate(container);
  }

  // Wraps the selection in a mark (or removes it when the selection is already wrapped)
  function applyMark(field, style) {
    const { mark } = style;
    const start = field.selectionStart, end = field.selectionEnd, value = field.value;
    const selected = value.slice(start, end);
    const before = value.slice(Math.max(0, start - mark.length), start), after = value.slice(end, end + mark.length);
    field.focus();
    if (before === mark && after === mark) {
      field.setRangeText(selected, start - mark.length, end + mark.length, "select");
    } else if (selected.length > mark.length * 2 && selected.startsWith(mark) && selected.endsWith(mark)) {
      field.setRangeText(selected.slice(mark.length, -mark.length), start, end, "select");
    } else {
      // Spaces at the edges stay outside the marks, so the formatting still applies
      const lead = selected.match(/^\s*/)[0], trail = selected.slice(lead.length).match(/\s*$/)[0];
      const core = selected.slice(lead.length, selected.length - trail.length);
      field.setRangeText(lead + mark + core + mark + trail, start, end, "end");
      const caret = start + lead.length + mark.length;
      field.setSelectionRange(caret, caret + core.length);
    }
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function formatToolbar(field) {
    const bar = h("div", { class: "svp-fmt-toolbar", role: "toolbar", label: "svpFmtToolbar" });
    const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    for (const style of MARKS) {
      const hint = (mac ? "⌘" : "Ctrl+") + (style.shift ? (mac ? "⇧" : "Shift+") : "") + style.shortcut.toUpperCase();
      const button = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-sm svp-fmt-button", label: style.key, "aria-keyshortcuts": (mac ? "Meta+" : "Control+") + (style.shift ? "Shift+" : "") + style.shortcut.toUpperCase(), tabindex: style === MARKS[0] ? "0" : "-1" }, [ui.icon(style.icon)]);
      button.dataset.tooltip = ui.t(style.key) + " (" + hint + ")";
      button.dataset.svpHint = hint;
      // Keep the selection in the field while clicking
      button.addEventListener("pointerdown", event => event.preventDefault());
      button.addEventListener("click", () => applyMark(field, style));
      bar.append(button);
    }
    // Arrow keys move between the buttons (one tab stop for the whole toolbar)
    bar.addEventListener("keydown", event => {
      const buttons = [...bar.querySelectorAll("button")], index = buttons.indexOf(document.activeElement);
      if (index < 0 || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const rtl = getComputedStyle(bar).direction === "rtl";
      let next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : index + ((event.key === "ArrowRight") !== rtl ? 1 : -1);
      next = (next + buttons.length) % buttons.length;
      buttons.forEach((button, at) => { button.tabIndex = at === next ? 0 : -1; });
      buttons[next].focus();
    });
    field.addEventListener("keydown", event => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const style = MARKS.find(item => item.shortcut === event.key.toLowerCase() && Boolean(item.shift) === event.shiftKey);
      if (!style) return;
      event.preventDefault();
      applyMark(field, style);
    });
    const relabel = () => bar.querySelectorAll("button").forEach((button, index) => { button.dataset.tooltip = ui.t(MARKS[index].key) + " (" + button.dataset.svpHint + ")"; });
    bar.addEventListener("focusin", relabel);
    bar.addEventListener("pointerenter", relabel);
    return bar;
  }

  async function actingChannel() {
    await window.SVPSettings.ready;
    if (!window.SVPSettings.getAccountId()) return null;
    try {
      const channel = await posts.activeChannel();
      return channel && (channel.isOwner || ["owner", "manager", "editor", "limitedEditor"].includes(channel.role)) ? channel : null;
    } catch { return null; }
  }

  async function submissionChannel(s) {
    const channel = await actingChannel();
    if (state !== s || !channel) throw new window.SVPErrors.OperationError("commentPost", { code: "channel_unavailable" });
    return channel;
  }

  function composer({ placeholderKey = "commentAdd", parentId = null, initial = "", submitKey = "commentPost", onCancel, onSubmit }) {
    const field = h("textarea", { name: "content", rows: "1", maxlength: "10000", required: true, placeholder: " ", dir: "auto" });
    field.value = initial;
    const avatar = posts.avatar(state.channel, "mx-avatar-sm");
    avatar.dataset.commentsActorAvatar = "";
    avatar.hidden = !state.channel;
    const form = h("form", { class: "svp-comment-form" }, [
      avatar,
      h("div", { class: "svp-comment-form-main" }, [
        h("label", { class: "mx-field" }, [h("span", { class: "mx-field-box" }, [h("span", { class: "mx-field-control" }, [field, h("span", { class: "mx-field-label", i18n: placeholderKey })])])]),
        formatToolbar(field),
        h("p", { class: "svp-comment-error", role: "alert", hidden: true }),
        h("div", { class: "svp-comment-form-actions", hidden: !initial && !parentId }, [
          h("button", { type: "button", class: "mx-btn", "data-cancel": "" }, [h("span", { i18n: "cancel" })]),
          h("button", { type: "submit", class: "mx-btn mx-btn-filled", disabled: !initial.trim() }, [h("span", { i18n: submitKey })]),
        ]),
      ]),
    ]);
    const actions = form.querySelector(".svp-comment-form-actions"), submit = form.querySelector("[type=submit]"), error = form.querySelector(".svp-comment-error");
    const grow = () => { field.style.blockSize = "auto"; field.style.blockSize = Math.min(field.scrollHeight, 320) + "px"; };
    field.addEventListener("focus", () => { actions.hidden = false; });
    field.addEventListener("input", () => { submit.disabled = !field.value.trim(); error.hidden = true; grow(); });
    field.addEventListener("keydown", event => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && field.value.trim()) form.requestSubmit(); });
    form.querySelector("[data-cancel]").addEventListener("click", () => { if (onCancel) onCancel(); else { field.value = ""; actions.hidden = true; submit.disabled = true; grow(); } });
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const content = field.value.trim();
      if (!content) return;
      form.inert = true;
      try { await onSubmit(content); field.value = ""; submit.disabled = true; if (!parentId && !onCancel) actions.hidden = true; grow(); }
      catch (failure) { error.textContent = errorText(failure); error.hidden = false; } // the typed text stays
      finally { form.inert = false; }
    });
    ui.translate(form); ui.enhance(form);
    requestAnimationFrame(grow);
    return { form, field };
  }

  function timeLabel(comment) {
    const date = new Date(comment.createdAt);
    const parts = [Number.isFinite(date.getTime()) ? posts.timeAgo(date) : ""];
    if (comment.edited) parts.push(ui.t("commentEdited"));
    return parts.filter(Boolean).join(" · ");
  }

  function renderComment(comment, replies = []) {
    const s = state;
    const item = h("li", { class: "svp-comment" + (comment.parentId ? " is-reply" : ""), id: "comment-" + comment.id, "data-comment-id": comment.id });
    if (comment.id === s.highlighted) item.classList.add("is-highlighted");
    const author = h("a", { class: "svp-comment-author", href: "/supervidplayer/@" + encodeURIComponent(comment.authorHandle || "") }, [h("bdi", { text: comment.authorName })]);
    if (comment.authorVerified) { const badge = ui.icon("badge-check"); badge.setAttribute("aria-label", ui.t("svpVerified")); author.append(badge); }
    if (comment.creator) author.classList.add("is-creator");
    const labels = [];
    if (comment.pinned) labels.push(h("span", { class: "svp-comment-label" }, [ui.icon("pin"), h("span", { i18n: "commentPinned" })]));
    if (comment.held) labels.push(h("span", { class: "svp-comment-label is-held" }, [ui.icon("clock"), h("span", { i18n: "commentHeld" })]));
    if (comment.hidden) labels.push(h("span", { class: "svp-comment-label is-held" }, [ui.icon("eye-off"), h("span", { i18n: "commentHidden" })]));
    const body = h("p", { class: "svp-comment-text", dir: "auto" });
    richText(body, comment.content, s.options.seek);
    const like = h("button", { type: "button", class: "mx-btn mx-btn-text svp-comment-react", "aria-pressed": String(comment.selectedReaction === 1), label: "watchLike", disabled: s.offline }, [ui.icon("thumbs-up"), h("span", { text: comment.likes ? videosCompact(comment.likes) : "" })]);
    const dislike = h("button", { type: "button", class: "mx-btn mx-btn-text svp-comment-react", "aria-pressed": String(comment.selectedReaction === -1), label: "watchDislike", disabled: s.offline }, [ui.icon("thumbs-down")]);
    let changingReaction = false;
    const react = async value => {
      if (changingReaction) return;
      changingReaction = true;
      try {
        const data = await request("saveChanges", "/video-comments", { method: "PATCH", body: { commentId: comment.id, action: "react", reaction: comment.selectedReaction === value ? null : value === 1 ? "like" : "dislike" } });
        Object.assign(comment, data.comment);
        item.replaceWith(renderComment(comment, replies));
      } catch (error) { ui.toast(errorText(error), { type: "error" }); }
      finally { changingReaction = false; }
    };
    like.addEventListener("click", () => react(1));
    dislike.addEventListener("click", () => react(-1));
    const actions = h("div", { class: "svp-comment-actions" }, [like, dislike]);
    if (comment.canModerate && !s.offline) {
      const heart = h("button", { type: "button", class: "mx-btn mx-btn-text svp-comment-react svp-comment-heart-button" }, [ui.icon("heart")]);
      const paintHeart = () => {
        heart.dataset.mxI18nLabel = comment.hearted ? "commentUnheart" : "commentHeart";
        heart.setAttribute("aria-pressed", String(Boolean(comment.hearted)));
        ui.translate(heart);
      };
      heart.addEventListener("click", async () => {
        if (changingReaction) return;
        changingReaction = true;
        heart.setAttribute("aria-disabled", "true");
        try {
          const { comment: updated } = await request("commentModeration", "/video-comments", {
            method: "PATCH", body: { commentId: comment.id, action: comment.hearted ? "unheart" : "heart" },
          });
          comment.hearted = updated.hearted;
          paintHeart();
        } catch (error) { ui.toast(errorText(error), { type: "error" }); }
        finally { changingReaction = false; heart.removeAttribute("aria-disabled"); }
      });
      paintHeart();
      actions.append(heart);
    } else if (comment.hearted) {
      actions.append(h("span", { class: "svp-comment-heart", role: "img", label: "commentHearted" }, [ui.icon("heart")]));
    }
    if (s.channel && !s.offline && !s.disabled) {
      const reply = h("button", { type: "button", class: "mx-btn mx-btn-text" }, [h("span", { i18n: "commentReply" })]);
      reply.addEventListener("click", () => {
        if (item.querySelector(":scope > .svp-comment-main > .svp-comment-form")) return;
        const { form, field } = composer({
          placeholderKey: "commentReplyPlaceholder", parentId: comment.id, initial: comment.parentId ? "@" + comment.authorHandle + " " : "", submitKey: "commentReply",
          onCancel: () => form.remove(),
          onSubmit: async content => {
            const channel = await submissionChannel(s);
            const data = await request("replyPost", "/video-comments", { method: "POST", body: { videoId: s.video.id, channelId: channel.id, content, parentId: comment.parentId || comment.id } });
            if (state !== s) return;
            form.remove();
            if (data.held) ui.toast(ui.t("commentHeldNotice"), { icon: "clock" });
            await load(true);
          },
        });
        main.append(form);
        field.focus();
      });
      actions.append(reply);
    }
    const menuItems = [];
    if (comment.isOwner && !s.offline) menuItems.push(["edit", "pencil", "edit"], ["delete", "trash-2", "delete"]);
    if (comment.canModerate && !s.offline) {
      if (!comment.parentId) menuItems.push([comment.pinned ? "unpin" : "pin", "pin", comment.pinned ? "commentUnpin" : "commentPin"]);
      if (comment.held || comment.hidden) menuItems.push(["approve", "check", "commentApprove"]);
      else menuItems.push(["hide", "eye-off", "commentHide"]);
      if (!comment.isOwner && !comment.creator) menuItems.push(["block", "user-x", "commentBlock"]);
      if (!comment.isOwner) menuItems.push(["delete", "trash-2", "delete"]);
    }
    if (!comment.isOwner && !s.offline) menuItems.push(["report", "flag", window.SVPSettings.getAccountId() ? "menuReport" : "signInToReport"]);
    // "block" above keeps someone out of a channel's comments; this hides them from this viewer everywhere
    if (!comment.isOwner && !s.offline && comment.channelId) menuItems.push(["block-viewer", "user-x", "svpBlock"]);
    const main = h("div", { class: "svp-comment-main" }, [
      h("div", { class: "svp-comment-head" }, [author, h("span", { class: "svp-comment-time", text: timeLabel(comment) }), ...labels]),
      body, actions,
    ]);
    if (menuItems.length) {
      const id = "svpCommentMenu-" + comment.id;
      const menu = h("div", { class: "mx-menu liquid-glass mx-menu-end", id, role: "menu", hidden: true }, [...new Map(menuItems.map(item => [item[0], item])).values()].map(([value, icon, key]) => h("button", { type: "button", class: "mx-menu-item" + (value === "delete" ? " is-danger" : ""), role: "menuitem", "data-value": value, tabindex: "-1" }, [ui.icon(icon), h("span", { i18n: key })])));
      const trigger = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-sm", "data-mx-menu": id, "aria-controls": id, "aria-haspopup": "menu", "aria-expanded": "false", label: "more" }, [ui.icon("ellipsis-vertical")]);
      ui.bindMenu(trigger, menu);
      menu.addEventListener("mx-select", event => { void moderate(event.detail.value, comment, item, main); });
      item.append(h("div", { class: "mx-menu-anchor svp-comment-menu" }, [trigger]));
    }
    item.prepend(h("a", { class: "svp-comment-avatar", href: "/supervidplayer/@" + encodeURIComponent(comment.authorHandle || ""), tabindex: "-1", "aria-hidden": "true" }, [posts.avatar({ name: comment.authorName, profilePictureUrl: comment.authorAvatar }, "mx-avatar-sm")]));
    item.insertBefore(main, item.querySelector(".svp-comment-menu"));
    if (replies.length) {
      const list = h("ul", { class: "svp-comment-replies", hidden: !s.expanded.has(comment.id) && !replies.some(reply => reply.id === s.highlighted) });
      for (const reply of replies) list.append(renderComment(reply));
      const toggle = h("button", { type: "button", class: "mx-btn mx-btn-text svp-comment-toggle", "aria-expanded": String(!list.hidden) }, [ui.icon(list.hidden ? "chevron-down" : "chevron-up"), h("span", { text: ui.t(list.hidden ? "commentShowReplies" : "commentHideReplies", { n: replies.length }) })]);
      toggle.addEventListener("click", () => {
        list.hidden = !list.hidden;
        if (list.hidden) s.expanded.delete(comment.id); else s.expanded.add(comment.id);
        toggle.setAttribute("aria-expanded", String(!list.hidden));
        toggle.replaceChildren(ui.icon(list.hidden ? "chevron-down" : "chevron-up"), h("span", { text: ui.t(list.hidden ? "commentShowReplies" : "commentHideReplies", { n: replies.length }) }));
      });
      main.append(toggle, list);
    }
    ui.translate(item); ui.enhance(item);
    return item;
  }
  const videosCompact = value => window.SVPVideos.compact(value);

  async function moderate(action, comment, item, main) {
    const s = state;
    try {
      if (action === "edit") {
        const original = main.querySelector(".svp-comment-text");
        original.hidden = true;
        const { form, field } = composer({
          placeholderKey: "edit", initial: comment.content, submitKey: "save",
          onCancel: () => { form.remove(); original.hidden = false; },
          onSubmit: async content => {
            const data = await request("commentEdit", "/video-comments", { method: "PATCH", body: { commentId: comment.id, action: "edit", content } });
            Object.assign(comment, data.comment);
            form.remove();
            original.replaceChildren(); richText(original, comment.content, s.options.seek); original.hidden = false;
            main.querySelector(".svp-comment-time").textContent = timeLabel(comment);
            if (data.comment.held) ui.toast(ui.t("commentHeldNotice"), { icon: "clock" });
          },
        });
        original.after(form);
        field.focus();
        return;
      }
      if (action === "delete") {
        if (!await window.SVPVideos.confirm({ title: "commentDeleteTitle", body: "commentDeleteBody" })) return;
        await request("commentDelete", "/video-comments?" + new URLSearchParams({ commentId: comment.id }), { method: "DELETE" });
        item.remove();
        s.total = Math.max(0, s.total - 1);
        renderHeader();
        return;
      }
      if (action === "report") {
        window.SVPVideos.reportDialog({ operation: "commentReport", send: (reason, explanation) => request("commentReport", "/video-comments", { method: "PATCH", body: { commentId: comment.id, action: "report", reason, explanation } }) });
        return;
      }
      if (action === "block-viewer") { await window.SVPSafety.toggle({ id: comment.channelId, name: comment.channel?.name }); return; }
      if (action === "block") {
        if (!await window.SVPVideos.confirm({ title: "commentBlockTitle", body: "commentBlockBody", action: "commentBlock", icon: "user-x" })) return;
        await request("commentModeration", "/video-comments", { method: "PATCH", body: { commentId: comment.id, action: "block" } });
        await load(true);
        return;
      }
      if (action === "approve") {
        await request("commentModeration", "/studio/community", { method: "PATCH", body: { channelId: s.video.channelId, action: "approve", items: [{ id: comment.id, kind: "video-comment" }] } });
        await load(true);
        return;
      }
      const operation = ["pin", "unpin"].includes(action) ? "commentPin" : "commentModeration";
      await request(operation, "/video-comments", { method: "PATCH", body: { commentId: comment.id, action } });
      await load(true);
    } catch (error) { ui.toast(errorText(error), { type: "error" }); }
  }

  function renderHeader() {
    const s = state;
    const count = s.section.querySelector("[data-comments-count]");
    if (count) count.textContent = s.loaded ? ui.t("commentsCount", { n: new Intl.NumberFormat(ui.locale).format(s.total) }) : ui.t("watchComments");
    // Shorts mode shows the total on its Comments button
    if (s.loaded) s.section.dispatchEvent(new CustomEvent("svp-comments-count", { detail: { total: s.total } }));
  }

  async function load(keepPosition = false, append = false) {
    const s = state;
    if (!s) return;
    s.controller?.abort();
    const controller = new AbortController();
    s.controller = controller;
    const list = s.section.querySelector("[data-comments-list]"), status = s.section.querySelector("[data-comments-status]");
    if (!append && !keepPosition) list.replaceChildren(...Array.from({ length: 3 }, () => h("li", { class: "svp-comment-skeleton", "aria-hidden": "true" }, [h("span", { class: "mx-skeleton mx-skeleton-circle" }), h("div", { class: "svp-video-lines" }, [h("span", { class: "mx-skeleton mx-skeleton-text", style: "width:30%" }), h("span", { class: "mx-skeleton mx-skeleton-text" })])])));
    status.replaceChildren();
    if (s.listPending) return;
    const params = new URLSearchParams({ videoId: s.video.id, sort: s.sort, limit: "20" });
    if (append && s.cursor) params.set("cursor", s.cursor);
    if (!append && keepPosition && s.loadedCount > 20) params.set("limit", String(Math.min(100, s.loadedCount)));
    const comment = new URLSearchParams(location.search).get("comment");
    if (comment && !s.linkHandled) params.set("comment", comment);
    window.SVPPreferences?.apply(params);
    if (!window.SVPSettings.getAccountId()) {
      if (window.SVPStorage.local.getItem("svp-guest-safe-comments") === "1") params.set("safeComments", "1");
    }
    try {
      const data = await request("commentsLoad", "/video-comments?" + params, { signal: controller.signal });
      if (controller.signal.aborted) return;
      s.loaded = true; s.total = data.total; s.cursor = data.nextCursor; s.highlighted = data.highlighted || null; s.linkHandled = true;
      s.safe = data.safeComments;
      const roots = data.comments.filter(item => !item.parentId);
      if (!append) s.options.onPreview?.(roots[0]?.content || "");
      const replies = new Map();
      for (const item of data.comments.filter(entry => entry.parentId)) {
        const root = data.comments.find(entry => entry.id === item.parentId && !entry.parentId) ? item.parentId : findRoot(item, data.comments);
        replies.set(root, [...(replies.get(root) || []), item]);
      }
      const nodes = roots.map(root => renderComment(root, replies.get(root.id) || []));
      if (append) list.append(...nodes); else list.replaceChildren(...nodes);
      s.loadedCount = list.querySelectorAll(":scope > .svp-comment").length;
      const more = s.section.querySelector("[data-comments-more]");
      more.hidden = !s.cursor;
      if (!list.childElementCount) status.append(h("div", { class: "svp-comments-empty" }, [ui.icon("message-square"), h("p", { i18n: "commentsEmpty" })]));
      renderSafeChip();
      renderHeader();
      if (s.highlighted) requestAnimationFrame(() => document.getElementById("comment-" + s.highlighted)?.scrollIntoView({ block: "center" }));
    } catch (error) {
      if (error.name === "AbortError") return;
      if (error.code === "comments_disabled") { showDisabled(); return; }
      if (!append) list.replaceChildren();
      const retry = h("button", { type: "button", class: "mx-btn" }, [ui.icon("refresh-cw"), h("span", { i18n: "retry" })]);
      retry.addEventListener("click", () => load());
      status.append(h("div", { class: "svp-comments-error", role: "alert" }, [h("p", { text: window.SVPErrors.text(error, "commentsLoad") }), retry]));
    } finally { ui.translate(s.section); }
  }
  function findRoot(item, all) { let current = item; const seen = new Set(); while (current?.parentId && !seen.has(current.id)) { seen.add(current.id); current = all.find(entry => entry.id === current.parentId) || null; } return current?.id; }
  function renderSafeChip() {
    const s = state, chip = s.section.querySelector("[data-comments-safe]");
    chip.hidden = !s.safe?.effective;
    if (!s.safe?.effective) return;
    chip.replaceChildren(ui.icon(s.safe.locked ? "lock" : "shield-check"), h("span", { i18n: "safeCommentsOn" }));
    chip.title = s.safe.reasons?.includes("safevideo_strict") ? ui.t("safeCommentsRequired") : "";
    ui.translate(chip); ui.enhance(chip);
  }
  function showDisabled() {
    const s = state;
    s.options.onPreview?.("");
    s.disabled = true;
    s.section.querySelector("[data-comments-composer]").replaceChildren();
    s.section.querySelector("[data-comments-list]").replaceChildren();
    s.section.querySelector("[data-comments-status]").replaceChildren(h("div", { class: "svp-comments-empty" }, [ui.icon("message-square-off"), h("p", { i18n: "commentsOff" })]));
    s.section.querySelector("[data-comments-tools]").hidden = true;
    ui.translate(s.section); ui.enhance(s.section);
  }

  async function mount(section, video, options = {}) {
    unmount();
    state = { section, video, options, sort: "top", expanded: new Set(), total: 0, cursor: null, offline: Boolean(options.offline), channel: null, loaded: false, listPending: Boolean(options.listPending) };
    const sortMenu = h("div", { class: "mx-menu liquid-glass", id: "svpCommentSort", role: "menu", hidden: true }, ["top", "newest", "oldest"].map(value => h("button", { type: "button", class: "mx-menu-item", role: "menuitemradio", "aria-checked": String(value === "top"), "data-value": value, tabindex: "-1" }, [h("span", { i18n: "commentsSort_" + value })])));
    const sortTrigger = h("button", { type: "button", class: "mx-btn mx-btn-tonal", "data-mx-menu": "svpCommentSort", "aria-controls": "svpCommentSort" }, [ui.icon("arrow-up-down"), h("span", { i18n: "commentsSort" })]);
    ui.bindMenu(sortTrigger, sortMenu);
    section.replaceChildren(
      h("div", { class: "svp-comments-head" }, [
        h("h2", { id: "svpCommentsTitle", "data-comments-count": "", i18n: "watchComments" }),
        h("span", { class: "svp-chip-safe", "data-comments-safe": "", hidden: true }),
        h("div", { class: "svp-comments-tools", "data-comments-tools": "" }, [h("div", { class: "mx-menu-anchor" }, [sortTrigger])]),
      ]),
      h("div", { "data-comments-composer": "" }),
      h("ul", { class: "svp-comment-list", "data-comments-list": "" }),
      h("div", { "data-comments-status": "", role: "status" }),
      h("button", { type: "button", class: "mx-btn svp-comments-more", "data-comments-more": "", hidden: true }, [h("span", { i18n: "commentsMore" })]),
    );
    sortMenu.addEventListener("mx-select", event => { state.sort = event.detail.value; load(); });
    section.querySelector("[data-comments-more]").addEventListener("click", () => load(false, true));
    ui.translate(section); ui.enhance(section);
    if (state.offline) {
      section.querySelector("[data-comments-tools]").hidden = true;
      section.querySelector("[data-comments-status]").append(h("div", { class: "svp-comments-empty" }, [ui.icon("wifi-off"), h("p", { i18n: "commentsOffline" })]));
      ui.translate(section); ui.enhance(section);
      return;
    }
    if (video.commentsEnabled === false && !video.madeForKids) { showDisabled(); return; }
    const current = state;
    current.sortMenu = sortMenu;
    // listPending (the watch page while svp-render.js loads or didn't load): only the composer shows;
    // the sort menu and the list wait for showList()
    if (state.listPending) section.querySelector("[data-comments-tools]").hidden = true;
    load();
    await refreshComposer(current, sortMenu);
  }

  async function refreshComposer(current = state, sortMenu = current?.sortMenu) {
    if (!current || current.offline || current.disabled) return;
    const ticket = current.actorTicket = (current.actorTicket || 0) + 1;
    const channel = await actingChannel();
    if (state !== current || ticket !== current.actorTicket) return;
    current.channel = channel;
    current.sortMenu = sortMenu;
    const slot = current.section.querySelector("[data-comments-composer]");
    if (channel) {
      if (!slot.querySelector("form")) {
        const { form } = composer({
          onSubmit: async content => {
            const channel = await submissionChannel(current);
            const data = await request("commentPost", "/video-comments", { method: "POST", body: { videoId: current.video.id, channelId: channel.id, content } });
            if (data.held) ui.toast(ui.t("commentHeldNotice"), { icon: "clock" });
            if (state !== current) return;
            current.sort = "newest";
            current.sortMenu?.querySelectorAll("[role=menuitemradio]").forEach(node => node.setAttribute("aria-checked", String(node.dataset.value === "newest")));
            if (!current.listPending) await load();
          },
        });
        slot.replaceChildren(form);
      }
    } else if (!slot.querySelector("form")) {
      if (window.SVPSettings.getAccountId()) slot.replaceChildren(h("p", { class: "mu-muted" }, [h("a", { href: "/supervidplayer/channel?create=1", i18n: "commentCreateChannel" })]));
      else slot.replaceChildren(h("p", { class: "mu-muted" }, [h("a", { href: "/signin/?" + new URLSearchParams({ continue: location.pathname + location.search }), i18n: "commentSignIn" })]));
    }
    current.section.querySelectorAll("[data-comments-actor-avatar]").forEach(node => {
      const avatar = posts.avatar(channel, "mx-avatar-sm");
      avatar.dataset.commentsActorAvatar = "";
      avatar.hidden = !channel;
      node.replaceWith(avatar);
    });
    ui.translate(slot); ui.enhance(slot);
  }
  document.addEventListener("svp-settings-change", () => { void refreshComposer(); });
  document.addEventListener("svp-channels-change", () => { void refreshComposer(); });
  function unmount() {
    state?.controller?.abort();
    document.querySelectorAll("body > #svpCommentSort, body > [id^='svpCommentMenu-']").forEach(node => node.remove());
    state = null;
  }
  // Brings in the sort menu and the comments list held back by mount(..., { listPending: true })
  function showList() {
    const s = state;
    if (!s?.listPending) return;
    s.listPending = false;
    if (s.offline || s.disabled) return;
    s.section.querySelector("[data-comments-tools]").hidden = false;
    load();
  }

  window.SVPComments = Object.freeze({ mount, unmount, showList, reload: () => load(true), format: richText, formatToolbar, actingChannel });
})();
