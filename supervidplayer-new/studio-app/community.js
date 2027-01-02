/*!
 * New SuperVidPlayer Studio community (community.js), from /api/supervidplayer/studio/community:
 * published, held-for-review and hidden comments on the channel's videos and posts, with search, a video filter,
 * paging, each author's profile picture, replies as the channel, and the actions the API supports (approve, hide, pin, heart, delete), one at a time or for a selection.
 * A row updates in place after a successful action; a failed one shows its error with Try again on that row.
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt, api, errorText } = S;
  const STATES = [{ value: "held", key: "stHeld", icon: "shield-alert" }, { value: "published", key: "stPublishedComments", icon: "message-square" }, { value: "hidden", key: "stHidden", icon: "eye-off" }];

  async function render(ctx) {
    const { view, route } = ctx;
    view.append(h("header", { class: "st-page-head" }, [h("div", {}, [h("h1", { i18n: "stCommunityTitle" }), h("p", { text: S.channel().name })]), h("div", { class: "st-head-actions" }, [S.linkButton("stModerationSettings", S.BASE + "/settings/community", "sliders-horizontal", false)])]));
    await mount(ctx, view);
  }
  // The list with its tabs and tools; with videoId, only that video's comments (the video's Edit page)
  async function mount(ctx, view, { videoId = "" } = {}) {
    const { route } = ctx;
    let state = STATES.some((item) => item.value === route.params.get("state")) ? route.params.get("state") : videoId ? "published" : "held";
    const filters = { q: route.params.get("q") || "", videoId: videoId || route.params.get("video") || "" };
    const tabBar = S.tabs(STATES.map((item) => (videoId ? item : { ...item, href: S.BASE + "/community?" + new URLSearchParams({ state: item.value }) })), state, { label: "stCommentQueues", onSelect: (value) => { state = value; remember("state", value === "published" ? "" : value); for (const tab of tabBar.querySelectorAll('[role="tab"]')) tab.setAttribute("aria-selected", String(tab.dataset.value === value)); window.MunetiosExpressive.enhance(tabBar); void load(true); } });
    view.append(tabBar);
    const search = S.textInput("stSearchComments", { value: filters.q, type: "search" });
    search.classList.add("is-search");
    const videoFilter = S.select("stFilterVideo", { value: filters.videoId, items: [{ value: "", key: "stAllVideos" }] , onChange: (value) => { filters.videoId = value; setParam("video", value); void load(true); } });
    let debounce = 0;
    search.input.addEventListener("input", () => { clearTimeout(debounce); debounce = setTimeout(() => { filters.q = search.input.value.trim(); setParam("q", filters.q); void load(true); }, 300); });
    ctx.onHide(() => { clearTimeout(debounce); search.input.value = filters.q; }); // a search that didn't start yet isn't for the next tab
    const bulk = h("div", { class: "st-bulkbar", hidden: true, role: "region", "aria-label": t("stBulkActions") });
    const list = h("div", { class: "st-stack", style: "gap:4px", "aria-live": "polite" });
    const more = h("button", { type: "button", class: "mx-btn mx-btn-glass st-more", hidden: true }, [h("span", { i18n: "stLoadMore" })]);
    view.append(h("section", { class: "st-card" }, [h("div", { class: "st-toolbar" }, [search, videoFilter]), bulk, list, more]));
    function setParam(key, value) { if (!videoId) remember(key, value); }
    function remember(key, value) { const url = new URL(location.href); if (value) url.searchParams.set(key, value); else url.searchParams.delete(key); S.replaceUrl(url.pathname + url.search, ctx); }

    // Videos for the filter (needs Content rights; moderators without them filter by search only)
    if (S.can("content") && !videoId) {
      api("videos", { query: { channelId: ctx.channelId }, signal: ctx.signal }).then((data) => {
        if (!ctx.alive()) return;
        videoFilter.setItems([{ value: "", key: "stAllVideos" }, ...(data.videos || []).map((video) => ({ value: String(video.id), label: video.title || t("stUntitled") }))]);
        videoFilter.box.value = filters.videoId;
      }).catch(() => {});
    } else videoFilter.hidden = true;

    let comments = [];
    let cursor = null;
    const selected = new Set();
    let ticket = 0;
    function actionsFor(comment) {
      const actions = [];
      if (state !== "published") actions.push({ action: "approve", key: "stApprove", icon: "check" });
      if (state !== "hidden") actions.push({ action: "hide", key: "stHide", icon: "eye-off" });
      if (state === "published") actions.push(comment.pinned ? { action: "unpin", key: "stUnpin", icon: "pin-off" } : { action: "pin", key: "stPin", icon: "pin" });
      if (state === "published") actions.push(comment.hearted ? { action: "unheart", key: "stUnheart", icon: "heart-off" } : { action: "heart", key: "stHeart", icon: "heart" });
      actions.push({ action: "delete", key: "stDelete", icon: "trash-2", danger: true });
      return actions;
    }
    // Approve, hide and delete move a comment out of this queue; pin and heart change it in place
    const leaves = (action) => ["approve", "hide", "delete"].includes(action);
    async function act(items, action, rowError) {
      if (action === "delete" && !(await S.confirm({ title: t("stDeleteCommentsTitle"), body: t(items.length > 1 ? "stDeleteCommentsBody" : "stDeleteCommentBody", { n: fmt.number(items.length) }), confirmLabel: t("stDelete"), danger: true, icon: "trash-2" }))) return;
      try {
        // The API takes up to 50 comments per request, so a larger selection goes in batches
        for (let index = 0; index < items.length; index += 50) {
          await api("studio/community", { method: "PATCH", body: { channelId: ctx.channelId, action, items: items.slice(index, index + 50).map((item) => ({ id: item.id, kind: item.kind })) } });
        }
        if (!ctx.alive()) return;
        for (const item of items) {
          if (leaves(action)) { comments = comments.filter((entry) => entry !== item); selected.delete(item.id); }
          else if (action === "pin" || action === "unpin") item.pinned = action === "pin";
          else item.hearted = action === "heart";
        }
        S.toast(t("stCommentAction_" + action, { n: fmt.number(items.length) }), "success");
        paint();
      } catch (error) {
        if (!ctx.alive()) return;
        const message = errorText(error, "stErrCommentAction");
        if (rowError) { rowError.replaceChildren(icon("circle-alert"), h("span", { text: message }), S.actionButton("stTryAgain", "refresh-cw", () => act(items, action, rowError), false)); rowError.hidden = false; }
        else S.toast(message, "error");
      }
    }
    // A reply is posted as the channel that's open in Studio
    function openReply(comment, slot) {
      if (slot.childElementCount) { slot.querySelector("textarea").focus(); return; }
      const name = comment.authorName || t("stUnknownAuthor");
      const text = S.textInput(t("stReplyTo", { name }), { multiline: true, rows: 2, max: 10000, value: comment.parentId && comment.authorHandle ? "@" + comment.authorHandle + " " : "" });
      const send = S.actionButton("stSendReply", "send", async () => {
        const content = text.input.value.trim();
        if (!content) { text.input.focus(); return; }
        send.disabled = true;
        try {
          const onVideo = comment.kind === "video-comment";
          const result = await api(onVideo ? "video-comments" : "comments", { method: "POST", body: { [onVideo ? "videoId" : "postId"]: comment.targetId, channelId: ctx.channelId, parentId: comment.id, content } });
          if (!ctx.alive()) return;
          slot.replaceChildren();
          S.toast(t(result?.held ? "stReplyHeld" : "stReplySent"), "success");
          void load(true);
        } catch (error) { if (ctx.alive()) text.setError(errorText(error, "stErrReply")); }
        finally { send.disabled = false; }
      });
      slot.replaceChildren(h("div", { class: "st-stack st-reply" }, [h("div", { class: "st-reply-row" }, [S.avatar(S.channel().name, S.channel().profilePictureUrl, "sm"), text]), h("div", { class: "st-row", style: "justify-content:flex-end" }, [h("button", { type: "button", class: "mx-btn mx-btn-text", onClick: () => slot.replaceChildren() }, [h("span", { i18n: "stCancel" })]), send])]));
      text.input.focus();
    }
    function row(comment) {
      const check = S.check({ checked: selected.has(comment.id), label: t("stSelectComment", { name: comment.authorName || t("stUnknownAuthor") }), onChange: (on) => { if (on) selected.add(comment.id); else selected.delete(comment.id); paintBulk(); } });
      const profile = comment.authorHandle ? S.publicChannelUrl({ username: comment.authorHandle }) : "";
      const picture = S.avatar(comment.authorName || "", comment.authorAvatar, "md");
      const replySlot = h("div", {});
      const canReply = state === "published" && S.can("publish");
      const rowError = h("div", { class: "st-inline-error", role: "alert", hidden: true });
      const target = comment.kind === "video-comment" ? h("a", { class: "st-link", href: S.SITE + "watch?v=" + encodeURIComponent(comment.targetId) }, [comment.targetTitle ? h("bdi", { dir: "auto", text: comment.targetTitle }) : h("span", { i18n: "stOnVideo" })]) : comment.targetTitle ? h("span", {}, [h("span", { i18n: "stOnPost" }), ": ", h("bdi", { dir: "auto", text: comment.targetTitle })]) : h("span", { i18n: "stOnPost" });
      target.classList.add("st-comment-target");
      if (comment.targetThumbnail) target.prepend(h("img", { src: comment.targetThumbnail, alt: "", loading: "lazy" }));
      return h("article", { class: "st-comment", "aria-label": t("stCommentBy", { name: comment.authorName || t("stUnknownAuthor") }) }, [
        check, picture,
        h("div", { class: "st-comment-body" }, [
          h("div", { class: "st-comment-meta" }, [profile ? h("a", { class: "st-title-link st-comment-author", href: profile }, [h("bdi", { text: comment.authorName || t("stUnknownAuthor") })]) : h("bdi", { class: "st-comment-author", text: comment.authorName || t("stUnknownAuthor") }), comment.authorHandle ? h("bdi", { dir: "ltr", text: "@" + comment.authorHandle }) : null, comment.byChannel ? S.status("stYourChannel", "info") : null, h("span", { text: "·" }), h("span", { text: fmt.relative(comment.createdAt) }), comment.parentId ? h("span", { i18n: "stIsReply" }) : null,
            comment.pinned ? S.status("stPinned", "info", "pin") : null, comment.hearted ? S.status("stHearted", "ok", "heart") : null,
            ...(comment.flags || []).map((flag) => h("span", { class: "st-status is-warn", text: t("stFlag_" + flag) === "stFlag_" + flag ? flag : t("stFlag_" + flag) }))]),
          h("p", { dir: "auto", text: comment.content }),
          h("div", { class: "st-comment-meta" }, [target, h("span", { class: "st-row", style: "gap:6px", role: "img", "aria-label": t("stLikesN", { n: fmt.number(comment.likes) }) }, [icon("thumbs-up"), fmt.number(comment.likes)]), h("span", { class: "st-row", style: "gap:6px", role: "img", "aria-label": t("stDislikesN", { n: fmt.number(comment.dislikes) }) }, [icon("thumbs-down"), fmt.number(comment.dislikes)])]),
          h("div", { class: "st-comment-actions" }, [canReply ? h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick: () => openReply(comment, replySlot) }, [icon("reply"), h("span", { i18n: "stReply" })]) : null, ...actionsFor(comment).map((item) => h("button", { type: "button", class: "mx-btn " + (item.danger ? "mx-btn-text is-danger" : "mx-btn-glass"), onClick: () => act([comment], item.action, rowError) }, [icon(item.icon), h("span", { i18n: item.key })]))]),
          replySlot, rowError,
        ]),
      ]);
    }
    function paintBulk() {
      const chosen = comments.filter((item) => selected.has(item.id));
      bulk.hidden = !chosen.length;
      if (!chosen.length) return;
      const common = actionsFor({}).filter((item) => !["pin", "unpin", "heart", "unheart"].includes(item.action));
      bulk.replaceChildren(...[h("span", { text: t("stSelectedCount", { n: fmt.number(chosen.length) }) }), ...common.map((item) => h("button", { type: "button", class: "mx-btn " + (item.danger ? "mx-btn-text is-danger" : "mx-btn-glass"), onClick: () => act(chosen, item.action) }, [icon(item.icon), h("span", { i18n: item.key })])), h("button", { type: "button", class: "mx-btn mx-btn-text", onClick: () => { selected.clear(); paint(); } }, [h("span", { i18n: "stClearSelection" })])].filter(Boolean));
    }
    function paint() {
      if (!comments.length) {
        list.replaceChildren(...[S.stateView({ icon: state === "held" ? "shield-check" : "message-square", title: { held: "stNoHeld", published: "stNoComments", hidden: "stNoHidden" }[state], body: filters.q || filters.videoId && !videoId ? "stNoCommentMatches" : { held: "stNoHeldBody", published: "stNoCommentsBody", hidden: "stNoHiddenBody" }[state], headingLevel: "h2" })].filter(Boolean));
      } else list.replaceChildren(...comments.map(row));
      more.hidden = !cursor;
      paintBulk();
    }
    async function load(reset) {
      const mine = ++ticket;
      if (reset) { comments = []; cursor = null; selected.clear(); list.replaceChildren(S.skeleton(4)); }
      more.disabled = true;
      try {
        const data = await api("studio/community", { query: { channelId: ctx.channelId, state, q: filters.q, videoId: filters.videoId, cursor: reset ? "" : cursor }, signal: ctx.signal });
        if (!ctx.alive() || mine !== ticket) return;
        comments = comments.concat(data.comments || []);
        cursor = data.nextCursor;
        paint();
      } catch (error) {
        if (S.aborted(error) || !ctx.alive() || mine !== ticket) return;
        if (reset) S.failure(list, error, "stErrLoadComments", () => load(true));
        else S.toast(errorText(error, "stErrLoadComments"), "error");
      } finally { more.disabled = false; }
    }
    more.addEventListener("click", () => load(false));
    await load(true);
  }
  S.community = { mount };
  S.register("community", { title: "stCommunity", right: "moderate", render });
})();
