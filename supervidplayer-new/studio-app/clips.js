/*!
 * New SuperVidPlayer Studio › Clips (clips.js): the clips made from one video, and making a new one. This device cuts
 * the clip out (render-worker.js) and uploads it as its own video with a link back to the full one.
 *   S.clips.mount(ctx, holder, { video }) → { destroy() }
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt, api, errorText, clamp, clock } = S;
  // Clips being made or sent, kept while the creator uses other pages: by clip key
  const making = new Map();
  const watchUrl = (video) => S.SITE + "watch?v=" + encodeURIComponent(video.id);

  async function make({ video, start, end, title, visibility, channelId }) {
    const job = { key: S.id("clip"), sourceId: String(video.id), title, progress: 0, controller: new AbortController(), item: S.upload.tray().add({ name: title, icon: "scissors", meta: t("stClips") }) };
    making.set(job.key, job);
    const show = () => { job.item.progress(job.progress, t("stClipCutting", { percent: fmt.percent(Math.floor(job.progress * 100) / 100) })); S.emit("clip-job", job); };
    job.item.onCancel = () => job.controller.abort();
    show();
    try {
      const { file, done } = await S.videoEdit.renderPart({ video, from: start, to: end, title, signal: job.controller.signal, onProgress: (value) => { job.progress = value; show(); } });
      const { session } = await S.upload.begin(file, channelId, { allowDuplicate: true, clip: { sourceId: String(video.id), start, end }, publish: { title, visibility, publish: true } });
      job.item.done(t("stClipMade"));
      making.delete(job.key);
      // The cut file goes once the clip is ready, or the upload has given up on it
      const off = S.on("video-changed", (next) => { if (String(next?.id) !== String(session?.videoId) || !(next.removed || session.state === "ready")) return; off(); void done(); });
      if (session?.state === "failed") S.toast(session.error, "error");
    } catch (error) {
      making.delete(job.key);
      job.item.fail(t(error.code === "cancelled" ? "stEdStopped" : S.videoEdit.makeErrorKey(error.code)));
    }
    S.emit("clip-job", job);
  }

  function mount(ctx, holder, { video }) {
    let alive = true, wave = null;
    const length = Math.max(1, Number(video.durationSeconds) || 1), abort = new AbortController();
    const range = { start: 0, end: Math.min(length, 30) };
    const list = h("ul", { class: "st-list st-clip-list" }), listCard = h("section", { class: "st-card" }, [h("h2", { i18n: "stClipsMade" }), list]);
    let player = null, line = null, stopAt = 0;

    function maker() {
      if (video.status !== "ready") return h("section", { class: "st-card" }, [h("h2", { i18n: "stNewClip" }), h("p", { class: "st-muted", i18n: "stEdNotReady" })]);
      player = S.player(video, { onTime(time) { line?.setTime(time, { follow: true }); if (stopAt && time >= stopAt) { stopAt = 0; player.video?.pause(); } } });
      const set = (start, end) => { range.start = Math.round(clamp(start, 0, length - 1) * 100) / 100; range.end = Math.round(clamp(end, range.start + 1, length) * 100) / 100; from.set(range.start); to.set(range.end); size.textContent = t("stClipLength", { time: clock(range.end - range.start, 1) }); line.paint(); };
      line = S.timeline({
        label: t("stNewClip"), duration: () => length, selected: () => ["range"],
        rows: () => [{ id: "clip", label: t("stSound"), icon: "audio-lines", height: 72, items: [{ id: "range", start: range.start, end: range.end, label: t("stNewClipShort"), tone: "element" }], draw: (context, view) => S.media.drawWave(context, wave, { from: view.from, scale: view.scale, width: view.width, height: view.height }) }],
        onSeek: (time) => { stopAt = 0; player.seek(time); },
        onChange(item, change, phase) { if (phase === "end") { set(change.start, change.end); player.seek(change.mode === "end" ? Math.max(0, range.end - 0.05) : range.start); } return { start: change.start, end: Math.min(length, change.end) }; },
      });
      const from = S.number("stTrimStart", { kind: "time", digits: 2, step: 0.5, min: 0, max: length - 1, value: range.start, onChange: (value) => { set(value, Math.max(range.end, value + 1)); player.seek(range.start); } });
      const to = S.number("stTrimEnd", { kind: "time", digits: 2, step: 0.5, min: 1, max: length, value: range.end, onChange: (value) => set(Math.min(range.start, value - 1), value) });
      const size = h("p", { class: "st-muted", role: "status" });
      const title = S.textInput("stTitle", { value: "", max: 100, required: true, onInput: () => title.setError("") });
      let visibility = "public";
      const see = S.select("stVisibility", { value: visibility, items: ["public", "unlisted", "private", "followers_only"].map((value) => ({ value, key: S.visibilityKey(value) })), onChange: (value) => { visibility = value; } });
      const button = (key, name, run, filled) => h("button", { type: "button", class: "mx-btn " + (filled ? "mx-btn-filled" : "mx-btn-glass"), onClick: run }, [icon(name), h("span", { i18n: key })]);
      const create = button("stMakeClip", "scissors", () => {
        if (!title.input.value.trim()) { title.setError(t("stErrTitleRequired")); title.input.focus(); return; }
        player.video?.pause();
        void make({ video, ...range, title: title.input.value.trim(), visibility, channelId: video.channelId });
        title.input.value = "";
      }, true);
      if (!S.videoEdit.supported()) create.disabled = true;
      S.media.waveform({ video, signal: abort.signal, onProgress: (values) => { wave = { rate: 20, values }; line.paint(); } }).then((value) => { if (alive) { wave = value; line.paint(); } }, () => {});
      requestAnimationFrame(() => { if (alive) set(range.start, range.end); });
      return h("section", { class: "st-card st-clip-maker" }, [
        h("h2", { i18n: "stNewClip" }), h("p", { class: "st-muted", i18n: "stClipsHelp" }), S.videoEdit.supported() ? null : h("div", { class: "st-inline-error", role: "alert" }, [icon("circle-alert"), h("span", { i18n: "stErrEdEncode" })]),
        player.node, h("div", { class: "st-row st-row-between" }, [h("div", { class: "st-row" }, [
          button("stClipStartHere", "arrow-left-to-line", () => set(player.video.currentTime, Math.max(range.end, player.video.currentTime + 1))),
          button("stClipEndHere", "arrow-right-to-line", () => set(Math.min(range.start, player.video.currentTime - 1), player.video.currentTime)),
          button("stClipPreview", "play", () => { player.seek(range.start); stopAt = range.end; void player.video?.play().catch(() => S.toast(t("stErrPlayback"), "error")); }),
        ]), S.zoomButtons(line)]), line.element, size,
        h("div", { class: "st-field-row" }, [from, to]), h("div", { class: "st-field-row" }, [title, see]), h("div", { class: "st-row st-end" }, [create]),
      ]);
    }
    async function load() {
      try {
        const data = await api("videos", { query: { channelId: ctx.channelId }, signal: ctx.signal });
        if (!alive) return;
        const clips = (data.videos || []).filter((item) => String(item.clip?.sourceId) === String(video.id)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        const jobs = [...making.values()].filter((job) => job.sourceId === String(video.id));
        list.replaceChildren(...jobs.map((job) => h("li", { class: "st-list-item", "data-job": job.key }, [icon("loader"), h("span", { class: "st-list-text" }, [h("bdi", { class: "st-list-title", text: job.title }), h("span", { class: "st-list-sub", text: t("stClipCutting", { percent: fmt.percent(Math.floor(job.progress * 100) / 100) }) })])])), ...clips.map((clip) => {
          const state = S.videoState(clip);
          return h("li", { class: "st-list-item" }, [
            h("span", { class: "st-thumb" }, [clip.thumbnail ? h("img", { src: clip.thumbnail, alt: "", loading: "lazy" }) : icon("film")]),
            h("span", { class: "st-list-text" }, [h("a", { class: "st-title-link", href: S.href(S.BASE + "/video/" + encodeURIComponent(clip.id)) }, [h("bdi", { text: clip.title || t("stUntitled") })]), h("span", { class: "st-list-sub", dir: "ltr", text: clock(clip.clip.start, 0) + " – " + clock(clip.clip.end, 0) }), h("span", { class: "st-row" }, [S.status(state.key, state.tone, state.icon), h("span", { class: "st-muted", text: t("stViewsN", { n: fmt.number(clip.viewCount) }) })])]),
            h("span", { class: "st-row" }, [clip.published ? h("a", { class: "mx-icon-btn", href: watchUrl(clip), "aria-label": t("stWatchOnSvp"), title: t("stWatchOnSvp") }, [icon("external-link")]) : null, h("a", { class: "mx-btn mx-btn-glass", href: S.href(S.BASE + "/video/" + encodeURIComponent(clip.id)) }, [icon("pencil"), h("span", { i18n: "stEdit" })])]),
          ]);
        }));
        if (!list.childElementCount) list.append(h("li", { class: "st-muted", i18n: "stNoClips" }));
      } catch (error) { if (!S.aborted(error) && alive) S.failure(list, error, "stErrLoadVideos", load); }
    }
    let timer = 0;
    const soon = () => { clearTimeout(timer); timer = setTimeout(load, 400); };
    const offs = [
      S.on("clip-job", (job) => { const sub = list.querySelector('[data-job="' + job.key + '"] .st-list-sub'); if (sub && making.has(job.key)) sub.textContent = t("stClipCutting", { percent: fmt.percent(Math.floor(job.progress * 100) / 100) }); else soon(); }),
      S.on("video-changed", soon),
    ];
    list.append(S.skeleton(3));
    holder.replaceChildren(...[S.can("upload") ? maker() : null, listCard].filter(Boolean));
    window.MunetiosExpressive.enhance(holder);
    void load();
    return { destroy() { alive = false; abort.abort(); clearTimeout(timer); offs.forEach((off) => off()); player?.destroy(); line?.destroy(); } };
  }
  addEventListener("beforeunload", (event) => { if (making.size) { event.preventDefault(); event.returnValue = ""; } });
  S.clips = { mount };
})();
