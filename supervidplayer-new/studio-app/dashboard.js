/*!
 * New SuperVidPlayer Studio dashboard (dashboard.js): the selected channel, active uploads, processing issues,
 * scheduled content, recent videos and posts, comments waiting for review, the newest comments, the latest video's performance, and
 * a compact analytics summary with the follower count and a live counter.
 * Each card loads on its own, so one failed request never hides the others; every card offers Try again.
 */
(() => {
  "use strict";
  const S = window.Studio;
  const doc = document;
  const { h, icon, t, fmt, api, errorText } = S;

  function card(titleKey, iconName, action) {
    const body = h("div", { class: "st-stack" }, [S.skeleton(3)]);
    const node = h("section", { class: "st-card", "aria-labelledby": "" }, [
      h("div", { class: "st-card-head" }, [h("h2", { class: "st-row", style: "gap:10px", id: S.id("dc") }, [icon(iconName), h("span", { i18n: titleKey })]), action || null]),
      body,
    ]);
    node.setAttribute("aria-labelledby", node.querySelector("h2").id);
    node.body = body;
    return node;
  }
  function videoRow(video) {
    const st = S.videoState(video);
    const short = video.kind === "short";
    return h("li", {}, [h("a", { class: "st-list-item", href: S.href(S.BASE + "/video/" + encodeURIComponent(video.id)) }, [
      h("span", { class: "st-thumb" + (short ? " is-short" : "") }, [video.thumbnail ? h("img", { src: video.thumbnail, alt: "" }) : icon(short ? "zap" : "film")]),
      h("span", { class: "st-list-text" }, [h("bdi", { class: "st-list-title", text: video.title || t("stUntitled") }), h("span", { class: "st-list-sub", text: [t(S.visibilityKey(video.published ? video.visibility : "draft")), video.publishedAt ? fmt.date(video.publishedAt) : fmt.date(video.createdAt)].filter(Boolean).join(" · ") }), S.status(st.key, st.tone, st.icon)]),
    ])]);
  }
  function postRow(post) {
    const text = post.type === "supanote" ? post.note?.title || post.note?.text : post.content;
    return h("li", {}, [h("a", { class: "st-list-item", href: S.href(S.BASE + "/content/posts") }, [
      h("span", { class: "mx-avatar mx-avatar-sm", "aria-hidden": "true" }, [icon({ image: "image", images: "images", poll: "list-checks", quiz: "circle-help", supanote: "notebook-pen", video: "film" }[post.type] || "type")]),
      h("span", { class: "st-list-text" }, [h("bdi", { class: "st-list-title", dir: "auto", text: text || t("stPostNoText") }), h("span", { class: "st-list-sub", text: fmt.date(post.createdAt) })]),
      S.status(post.state === "scheduled" ? "stStateScheduled" : post.state === "expired" ? "stStateExpired" : "stStatePublished", post.state === "scheduled" ? "info" : post.state === "expired" ? "" : "ok"),
    ])]);
  }
  const empty = (key) => h("p", { class: "st-muted", style: "margin:0", i18n: key });

  async function render(ctx) {
    const { view } = ctx;
    const channel = S.channel();
    const head = h("header", { class: "st-page-head" }, [
      h("div", { class: "st-row", style: "flex-wrap:nowrap;gap:16px" }, [S.avatar(channel.name, channel.profilePictureUrl, "lg"), h("div", {}, [
        h("h1", { i18n: "stDashboardTitle" }),
        h("p", {}, [h("bdi", { text: channel.name }), channel.username ? " · @" + channel.username : "", " · ", h("span", { class: "st-chip-role", i18n: S.roleKey(S.state.access.role) })]),
      ])]),
      h("div", { class: "st-head-actions" }, [
        S.can("upload") ? S.actionButton("stUploadVideo", "upload", () => S.upload.open()) : null,
        S.can("publish") ? S.actionButton("stCreatePost", "square-pen", () => S.composer.open(), false) : null,
        h("a", { class: "mx-btn mx-btn-glass", href: S.publicChannelUrl(channel) }, [icon("external-link"), h("span", { i18n: "stViewChannel" })]),
        h("a", { class: "mx-btn mx-btn-glass", href: S.SITE }, [icon("arrow-left"), h("span", { i18n: "stBackToSvp" })]),
      ]),
    ]);
    view.append(head);
    if (channel.status === "suspended" || Date.parse(channel.restrictedUntil) > Date.now()) {
      view.append(...[h("div", { class: "mx-alert mx-alert-warning", role: "status" }, [icon("triangle-alert"), h("div", { class: "mx-alert-body" }, [h("strong", { class: "mx-alert-title", i18n: channel.status === "suspended" ? "stChannelSuspended" : "stChannelRestricted" }), h("span", { text: channel.restrictedUntil ? t("stRestrictedUntil", { date: fmt.dateTime(channel.restrictedUntil) }) : "" })])])].filter(Boolean));
    }
    // Videos other channels want to credit this one on. It's on the video only after someone accepts here
    const invites = card("stCollabInvites", "users");
    invites.hidden = true;
    view.append(invites);
    function inviteRow(invite) {
      const short = invite.kind === "short", title = invite.title || t("stUntitled");
      const answer = async (action) => {
        row.querySelectorAll("button").forEach((button) => { button.disabled = true; });
        try {
          await api("studio/collaborations", { method: "POST", body: { channelId: ctx.channelId, videoId: invite.id, action } });
          if (!ctx.alive()) return;
          S.toast(t(action === "accept" ? "stCollabJoined" : "stCollabRefused", { title }), "success");
        } catch (error) {
          if (!ctx.alive() || S.aborted(error)) return;
          // The owner took it back, or it was answered somewhere else
          S.toast(error.status === 404 ? t("stCollabGone") : errorText(error, "stErrCollab"), "error");
          if (error.status !== 404) { row.querySelectorAll("button").forEach((button) => { button.disabled = false; }); return; }
        }
        const next = row.nextElementSibling || row.previousElementSibling;
        row.remove();
        if (next) next.querySelector("button").focus(); else { invites.hidden = true; doc.querySelector("[data-st-main] h1")?.focus?.(); }
      };
      const text = [h("bdi", { class: "st-list-title", dir: "auto", text: title }), h("span", { class: "st-list-sub", text: t("stCollabFrom", { channel: invite.channel.name }) })];
      const row = h("li", { class: "st-invite" }, [
        h("span", { class: "st-thumb" + (short ? " is-short" : "") }, [invite.thumbnail ? h("img", { src: invite.thumbnail, alt: "" }) : icon(short ? "zap" : "film")]),
        invite.canWatch ? h("a", { class: "st-list-text st-invite-link", href: S.SITE + "watch?v=" + encodeURIComponent(invite.id) }, text) : h("span", { class: "st-list-text" }, text),
        h("div", { class: "st-row" }, [
          h("button", { type: "button", class: "mx-btn mx-btn-glass", "aria-label": t("stDecline") + ": " + title, onClick: () => answer("decline") }, [h("span", { i18n: "stDecline" })]),
          h("button", { type: "button", class: "mx-btn mx-btn-filled", "aria-label": t("stAccept") + ": " + title, onClick: () => answer("accept") }, [icon("check"), h("span", { i18n: "stAccept" })]),
        ]),
      ]);
      return row;
    }
    if (S.can("publish")) api("studio/collaborations", { query: { channelId: ctx.channelId }, signal: ctx.signal }).then((data) => {
      if (!ctx.alive() || !data.invites.length) return;
      invites.body.replaceChildren(h("p", { class: "st-muted", style: "margin:0", i18n: "stCollabInvitesHelp" }), h("ul", { class: "st-list" }, data.invites.map(inviteRow)));
      invites.hidden = false;
    }, () => { /* the rest of the dashboard still shows */ });
    const firstRun = h("div", { hidden: true });
    view.append(firstRun);
    const grid = h("div", { class: "st-grid" });
    view.append(grid);

    const uploads = card("stActiveUploads", "upload");
    const issues = card("stProcessingIssues", "triangle-alert");
    const scheduled = card("stScheduledContent", "calendar-clock");
    const recentVideos = card("stRecentVideos", "clapperboard", h("a", { class: "mx-btn mx-btn-text", href: S.href(S.BASE + "/content/videos") }, [h("span", { i18n: "stSeeAll" })]));
    const recentPosts = card("stRecentPosts", "square-pen", h("a", { class: "mx-btn mx-btn-text", href: S.href(S.BASE + "/content/posts") }, [h("span", { i18n: "stSeeAll" })]));
    const analytics = card("stAnalyticsSummary", "chart-column", h("a", { class: "mx-btn mx-btn-text", href: S.href(S.BASE + "/analytics") }, [h("span", { i18n: "stOpenAnalytics" })]));
    const review = card("stCommentsReview", "messages-square", h("a", { class: "mx-btn mx-btn-text", href: S.href(S.BASE + "/community", { state: "held" }) }, [h("span", { i18n: "stOpenCommunity" })]));
    if (S.can("content")) grid.append(uploads, issues, scheduled, recentVideos, recentPosts);
    const latestVideo = card("stLatestVideo", "trophy");
    const latestComments = card("stLatestComments", "message-square", h("a", { class: "mx-btn mx-btn-text", href: S.href(S.BASE + "/community", { state: "published" }) }, [h("span", { i18n: "stSeeAll" })]));
    // Numbers first, the way creators read a dashboard
    if (S.can("analytics")) { analytics.classList.add("st-span"); grid.prepend(analytics); if (S.can("content")) analytics.after(latestVideo); }
    const insights = h("div", { class: "st-insights" });
    if (S.can("analytics")) analytics.after(insights);
    if (S.can("moderate")) grid.append(latestComments, review);
    if (S.can("captions") && !S.can("content")) grid.append(h("section", { class: "st-card" }, [h("h2", { i18n: "stSubtitles" }), empty("stSubtitleRoleHelp"), S.linkButton("stOpenSubtitles", S.BASE + "/subtitles", "captions")]));

    let videos = null, posts = null, pending = [];
    function paintUploads() {
      if (!S.can("content")) return;
      const local = S.upload.sessions().filter((session) => session.channelId === ctx.channelId && !["cancelled"].includes(session.state));
      const rows = local.map((session) => h("li", { class: "st-list-item" }, [
        h("span", { class: "mx-avatar mx-avatar-sm", "aria-hidden": "true" }, [icon(session.state === "failed" ? "circle-alert" : session.state === "ready" ? "circle-check" : "upload")]),
        h("span", { class: "st-list-text" }, [h("bdi", { class: "st-list-title", text: session.video?.title || session.fileName }), h("span", { class: "st-list-sub", text: session.state === "uploading" ? fmt.percent(session.progress) : session.state === "failed" ? session.error : t({ preparing: "stUploadPreparing", processing: "stUploadProcessing", ready: "stUploadReady" }[session.state] || "stUploadUploading") })]),
        h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick: () => S.upload.open(session.key) }, [h("span", { i18n: "stOpen" })]),
      ]));
      for (const record of pending.filter((item) => !local.some((session) => session.uploadId === item.uploadId))) {
        rows.push(h("li", { class: "st-list-item" }, [
          h("span", { class: "mx-avatar mx-avatar-sm", "aria-hidden": "true" }, [icon("circle-pause")]),
          h("span", { class: "st-list-text" }, [h("bdi", { class: "st-list-title", text: record.fileName }), h("span", { class: "st-list-sub", text: t("stUploadInterrupted", { done: fmt.bytes(record.received), total: fmt.bytes(record.size) }) })]),
          h("button", { type: "button", class: "mx-btn mx-btn-filled", onClick: () => S.upload.resume(record) }, [icon("play"), h("span", { i18n: "stResume" })]),
        ]));
      }
      uploads.body.replaceChildren(...[rows.length ? h("ul", { class: "st-list" }, rows) : empty("stNoActiveUploads")].filter(Boolean));
    }
    function paintVideoCards() {
      if (!videos) return;
      const problems = videos.filter((video) => video.status === "failed" || video.status === "processing" || video.captionJob?.state === "failed");
      issues.body.replaceChildren(...[problems.length ? h("ul", { class: "st-list" }, problems.slice(0, 8).map((video) => {
        const row = videoRow(video);
        if (video.status === "failed") row.append(h("div", { class: "st-row", style: "padding-inline:10px" }, [S.actionButton("stRetryProcessing", "refresh-cw", async () => {
          try { const result = await api("videos", { method: "POST", body: { id: video.id, action: "retry-processing" } }); Object.assign(video, result.video); paintVideoCards(); S.toast(t("stRetryStarted"), "success"); }
          catch (error) { S.toast(errorText(error, "stErrRetryProcessing"), "error"); }
        }, false)]));
        return row;
      })) : empty("stNoIssues")].filter(Boolean));
      const upcoming = [...videos.filter((video) => video.visibility === "scheduled").map((video) => ({ when: video.publishAt, node: videoRow(video) })), ...(posts || []).filter((post) => post.state === "scheduled").map((post) => ({ when: post.publishAt, node: postRow(post) }))]
        .sort((a, b) => String(a.when).localeCompare(String(b.when)));
      scheduled.body.replaceChildren(...[upcoming.length ? h("ul", { class: "st-list" }, upcoming.map((item) => { item.node.querySelector(".st-list-sub")?.replaceChildren(t("stScheduledFor", { date: fmt.dateTime(item.when) })); return item.node; })) : empty("stNoScheduled")].filter(Boolean));
      const recent = videos.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 5);
      paintLatest();
      recentVideos.body.replaceChildren(...[recent.length ? h("ul", { class: "st-list" }, recent.map(videoRow)) : empty("stNoVideosYet")].filter(Boolean));
    }
    // The newest published video: its figures, and where its views place it among the channel's published videos
    function paintLatest() {
      const live = videos.filter((video) => video.published && video.visibility !== "scheduled" && video.status === "ready");
      const video = live.slice().sort((a, b) => String(b.publishedAt || b.createdAt).localeCompare(String(a.publishedAt || a.createdAt)))[0];
      if (!video) { latestVideo.body.replaceChildren(empty("stNoVideosYet")); return; }
      const views = Number(video.viewCount) || 0, likes = Number(video.likeCount) || 0, dislikes = Number(video.dislikeCount) || 0;
      // Videos that allow multiple likes and dislikes from one person aren't ranked
      const ranked = live.filter((item) => !item.multipleReactions);
      const rank = ranked.filter((item) => (Number(item.viewCount) || 0) > views).length + 1;
      const fact = (key, value) => h("div", {}, [h("dt", { i18n: key }), h("dd", { text: value })]);
      latestVideo.body.replaceChildren(h("ul", { class: "st-list" }, [videoRow(video)]), h("dl", { class: "st-facts" }, [
        fact("stRankByViews", video.multipleReactions ? t("stNotRanked") : t("stRankOf", { n: fmt.number(rank), total: fmt.number(ranked.length) })), fact("stViews", fmt.number(views)), fact("stLikes", fmt.number(likes)), fact("stDislikes", fmt.number(dislikes)),
        fact("stLikeRatio", likes + dislikes ? fmt.ratio(likes / (likes + dislikes)) : "—"), fact("stComments", fmt.number(video.commentCount)),
      ]), S.linkButton("stVideoAnalytics", S.BASE + "/video/" + encodeURIComponent(video.id) + "/analytics", "chart-column", false));
    }
    async function loadLatestComments() {
      latestComments.body.replaceChildren(S.skeleton(3));
      try {
        const data = await api("studio/community", { query: { channelId: ctx.channelId, state: "published" }, signal: ctx.signal });
        if (!ctx.alive()) return;
        const newest = (data.comments || []).slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 4);
        latestComments.body.replaceChildren(newest.length ? h("ul", { class: "st-list" }, newest.map((comment) => h("li", {}, [h("a", { class: "st-list-item", href: S.href(S.BASE + "/community", { state: "published", video: comment.kind === "video-comment" ? comment.targetId : "" }) }, [
          S.avatar(comment.authorName, comment.authorAvatar, "md"),
          h("span", { class: "st-list-text" }, [h("span", { class: "st-list-sub" }, [h("bdi", { text: comment.authorName || t("stUnknownAuthor") }), " · " + fmt.relative(comment.createdAt)]), h("bdi", { class: "st-list-title", dir: "auto", text: comment.content }), comment.targetTitle ? h("bdi", { class: "st-list-sub", dir: "auto", text: comment.targetTitle }) : null]),
        ])]))) : empty("stNoComments"));
      } catch (error) {
        if (S.aborted(error) || !ctx.alive()) return;
        S.failure(latestComments.body, error, "stErrLoadComments", loadLatestComments);
      }
    }
    function paintFirstRun() {
      if (!videos || !posts || videos.length || posts.length) { firstRun.hidden = true; return; }
      firstRun.hidden = false;
      firstRun.replaceChildren(...[h("section", { class: "st-card st-state" }, [
        h("span", { class: "mx-shape mx-shape-flower", "aria-hidden": "true" }, [icon("sparkles")]),
        h("h2", { i18n: "stFirstRunTitle" }),
        h("p", { i18n: "stFirstRunBody" }),
        h("div", { class: "st-row", style: "justify-content:center" }, [
          S.can("content") ? S.actionButton("stUploadFirstVideo", "upload", () => S.upload.open()) : null,
          S.can("publish") ? S.actionButton("stCreateFirstPost", "square-pen", () => S.composer.open(), false) : null,
          S.can("profile") ? S.linkButton("stCustomizeChannel", S.BASE + "/customization", "wand-sparkles", false) : null,
        ]),
      ])].filter(Boolean));
    }
    async function loadVideos() {
      recentVideos.body.replaceChildren(S.skeleton(3));
      try {
        const [list, unfinished] = await Promise.all([api("videos", { query: { channelId: ctx.channelId }, signal: ctx.signal }), api("uploads", { query: { mine: "1" }, signal: ctx.signal }).catch(() => ({ uploads: [] }))]);
        if (!ctx.alive()) return;
        videos = list.videos || [];
        pending = (unfinished.uploads || []).filter((item) => item.channelId === ctx.channelId);
        paintVideoCards(); paintUploads(); paintFirstRun();
      } catch (error) {
        if (S.aborted(error) || !ctx.alive()) return;
        for (const target of [recentVideos, issues, scheduled]) S.failure(target.body, error, "stErrLoadVideos", loadVideos);
      }
    }
    async function loadPosts() {
      try {
        const data = await api("studio/posts", { query: { channelId: ctx.channelId }, signal: ctx.signal });
        if (!ctx.alive()) return;
        posts = data.posts || [];
        recentPosts.body.replaceChildren(...[posts.length ? h("ul", { class: "st-list" }, posts.slice(0, 4).map(postRow)) : empty("stNoPostsYet")].filter(Boolean));
        paintVideoCards(); paintFirstRun();
      } catch (error) {
        if (S.aborted(error) || !ctx.alive()) return;
        S.failure(recentPosts.body, error, "stErrLoadPosts", loadPosts);
      }
    }
    async function loadAnalytics() {
      analytics.body.replaceChildren(S.skeleton(2));
      try {
        const data = await api("studio/analytics", { query: { channelId: ctx.channelId }, signal: ctx.signal });
        if (!ctx.alive()) return;
        const total = data.total || {};
        analytics.body.replaceChildren(...[
          h("div", { class: "st-row-between" }, [h("div", { class: "st-an-count" }, [h("span", { class: "st-muted", i18n: "stCurrentFollowers" }), h("strong", { class: "st-live-number", text: fmt.number(data.followerCount) })]), S.analytics.liveButton({ channelId: ctx.channelId })]),
          h("p", { class: "st-muted", style: "margin:0", text: t("stRangeDates", { start: fmt.date(data.start + "T00:00"), end: fmt.date(data.end + "T00:00") }) }),
          h("div", { class: "st-kpis" }, ["views", "watch", "followers", "likes", "dislikes", "comments"].map((name) => h("div", { class: "st-kpi" }, S.analytics.kpi(name, total, data.previous || {})))),
          Number(total.views) ? S.analytics.dailyChart("views", data) : empty("stNoViewsPeriod"),
        ].filter(Boolean));
        insights.replaceChildren(S.insights.found(data, { card: S.analytics.card }));
      } catch (error) {
        if (S.aborted(error) || !ctx.alive()) return;
        S.failure(analytics.body, error, "stErrLoadAnalytics", loadAnalytics);
      }
    }
    async function loadReview() {
      review.body.replaceChildren(S.skeleton(2));
      try {
        const data = await api("studio/community", { query: { channelId: ctx.channelId, state: "held" }, signal: ctx.signal });
        if (!ctx.alive()) return;
        const count = (data.comments || []).length;
        review.body.replaceChildren(...[count ? h("p", { style: "margin:0", text: data.nextCursor ? t("stHeldCountMore", { n: fmt.number(count) }) : t("stHeldCount", { n: fmt.number(count) }) }) : empty("stNoHeld")].filter(Boolean));
      } catch (error) {
        if (S.aborted(error) || !ctx.alive()) return;
        S.failure(review.body, error, "stErrLoadComments", loadReview);
      }
    }
    if (S.can("content")) { paintUploads(); void loadVideos(); void loadPosts(); }
    if (S.can("analytics")) void loadAnalytics();
    if (S.can("moderate")) { void loadLatestComments(); void loadReview(); }
    const offs = [
      S.on("uploads", () => { if (ctx.alive()) paintUploads(); }),
      S.on("video-changed", (video) => { if (!ctx.alive() || !videos) return; const found = videos.find((item) => String(item.id) === String(video?.id)); if (video?.removed) videos = videos.filter((item) => item !== found); else if (found) Object.assign(found, video); else if (video?.channelId === ctx.channelId) videos.unshift(video); paintVideoCards(); paintFirstRun(); }),
      S.on("posts-changed", () => { if (ctx.alive()) void loadPosts(); }),
    ];
    ctx.signal.addEventListener("abort", () => offs.forEach((off) => off()), { once: true });
  }
  S.register("dashboard", { title: "stDashboard", render });
})();
