/*!
 * New SuperVidPlayer Studio subtitles (subtitles.js): the channel's videos with their caption languages, and the caption
 * editor (captions.js) for one of them. Subtitle editors (the 'captions' right) use it too.
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt, api, errorText } = S;
  const langName = (code) => { try { return new Intl.DisplayNames([window.MunetiosExpressive.locale], { type: "language" }).of(code) || code; } catch { return code; } };

  async function renderList(ctx) {
    const { view } = ctx;
    view.append(h("header", { class: "st-page-head" }, [h("div", {}, [h("h1", { i18n: "stSubtitlesTitle" }), h("p", { text: S.channel().name })])]));
    const card = h("section", { class: "st-card" }, [S.skeleton(5)]);
    view.append(card);
    async function load() {
      try {
        const data = await api("videos", { query: { channelId: ctx.channelId, scope: "captions" }, signal: ctx.signal });
        if (!ctx.alive()) return;
        const videos = (data.videos || []).filter((video) => video.status !== "uploading").sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        if (!videos.length) { card.replaceChildren(S.stateView({ icon: "captions", title: "stNoVideosYet", body: "stSubtitlesEmpty", headingLevel: "h2" })); return; }
        card.replaceChildren(...[h("ul", { class: "st-list" }, videos.map((video) => h("li", {}, [h("a", { class: "st-list-item", href: S.href(S.BASE + "/subtitles/" + encodeURIComponent(video.id)) }, [
          h("span", { class: "st-thumb" + (video.kind === "short" ? " is-short" : "") }, [video.thumbnail ? h("img", { src: video.thumbnail, alt: "", loading: "lazy" }) : icon("film")]),
          h("span", { class: "st-list-text" }, [h("bdi", { class: "st-list-title", text: video.title || t("stUntitled") }), h("span", { class: "st-list-sub", text: (video.captions || []).length ? (video.captions || []).map((track) => langName(track.language) + (track.kind === "auto" ? " (" + t("stCaptionAuto") + ")" : "")).join(", ") : t("stNoCaptions") })]),
          h("span", { class: "mx-btn mx-btn-glass", "aria-hidden": "true" }, [icon("pencil"), h("span", { i18n: "stEdit" })]),
        ])])))].filter(Boolean));
      } catch (error) {
        if (S.aborted(error) || !ctx.alive()) return;
        S.failure(card, error, "stErrLoadVideos", load);
      }
    }
    await load();
  }

  async function renderEditor(ctx, videoId) {
    const { view, route } = ctx;
    view.append(S.skeleton(6));
    let video;
    try { video = (await api("videos", { query: { id: videoId, scope: "captions" }, signal: ctx.signal })).video; }
    catch (error) {
      if (S.aborted(error) || !ctx.alive()) return;
      view.replaceChildren(S.stateView({ icon: "circle-alert", tone: "error", title: "stErrVideoTitle", body: errorText(error, "stErrLoadVideo"), actions: [S.actionButton("stTryAgain", "refresh-cw", ctx.rerender), S.linkButton("stBackToSubtitles", S.BASE + "/subtitles", "arrow-left", false)] }));
      return;
    }
    if (!ctx.alive()) return;
    if (video.channelId !== ctx.channelId) { view.replaceChildren(S.stateView({ icon: "lock", tone: "error", title: "stOtherChannelTitle", body: "stOtherChannelBody", actions: [S.linkButton("stBackToSubtitles", S.BASE + "/subtitles", "arrow-left", false)] })); return; }
    const editor = S.captionEditor.mount({ video, signal: ctx.signal, language: route.params.get("lang") || undefined, kind: route.params.get("kind") || undefined, onSaved: (next) => { video = { ...video, captions: next.captions, revision: next.revision }; } });
    ctx.setGuard(() => editor.dirty());
    view.replaceChildren(
      h("header", { class: "st-page-head" }, [
        h("div", { class: "st-stack st-tight" }, [h("a", { class: "st-link st-row", href: S.href(S.BASE + "/subtitles") }, [icon("arrow-left"), h("span", { i18n: "stBackToSubtitles" })]), h("h1", { dir: "auto", text: video.title || t("stUntitled") })]),
        S.can("upload") ? h("div", { class: "st-head-actions" }, [S.linkButton("stEditVideo", S.BASE + "/video/" + encodeURIComponent(video.id), "pencil", false)]) : null,
      ]),
      h("section", { class: "st-card" }, [editor.element]),
    );
    ctx.setTitle("stSubtitles", video.title);
    window.MunetiosExpressive.enhance(view);
    ctx.signal.addEventListener("abort", () => editor.destroy(), { once: true });
  }

  S.register("subtitles", { title: "stSubtitles", right: "captions", render: (ctx) => (ctx.route.parts[0] ? renderEditor(ctx, ctx.route.parts[0]) : renderList(ctx)) });
})();
