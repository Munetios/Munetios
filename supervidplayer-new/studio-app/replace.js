/*!
 * New SuperVidPlayer Studio › Video file (replace.js): replaces a video's file and lists the files it had before.
 * This device processes the new file (svp-browser-process.js) while the current video keeps playing; the server
 * (svp-replace.js) switches the video once every part has arrived, so its link, views, likes, comments, title and custom
 * thumbnail stay. It keeps working while the creator moves around Studio (the uploads tray shows it) and continues after a
 * reload when this browser still has the file.
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt, api, errorText } = S;

  // ------------------------------------------------------------------ replacements running in this tab, by video
  const sessions = new Map();
  const percent = (value) => fmt.percent(Math.round((value || 0) * 100) / 100);
  const busy = (session) => ["preparing", "working"].includes(session?.state);
  function update(session, changes) {
    Object.assign(session, changes);
    if (!session.item) {
      session.item = S.upload.tray().add({ name: session.fileName, icon: "film", meta: session.title });
      session.item.onCancel = () => void cancel(session.videoId);
    }
    if (busy(session)) session.item.progress(session.progress, t("stReplacing", { percent: percent(session.progress) }));
    else if (session.state === "done") session.item.done(t("stReplaceDone"));
    else if (session.state === "failed") session.item.fail(session.error, () => void run(session));
    else if (session.state === "cancelled") session.item.fail(t("stReplaceCancelled"));
    S.emit("video-replacement", session);
  }
  async function run(session) {
    session.controller = new AbortController();
    update(session, { state: "working", progress: 0, error: "" });
    try {
      const result = await window.SVPBrowserProcess.run({
        file: session.file, uploadId: session.uploadId, videoId: session.videoId, signal: session.controller.signal,
        onProgress: (overall) => update(session, { progress: Math.max(0, Math.min(1, overall)) }),
      });
      sessions.delete(session.videoId);
      update(session, { state: "done", progress: 1 });
      S.toast(t("stReplaceDone"), "success");
      S.emit("video-changed", result.video);
      S.emit("video-file", result.video);
    } catch (error) {
      if (error.code === "cancelled" || session.controller.signal.aborted) return;
      const unsupported = error.code === "browser_unsupported" || error.code === "encode_unsupported";
      update(session, { state: "failed", error: unsupported ? t("errBrowserProcess") : ["network", "processing", "invalid_video"].includes(error.code) ? errorText(error, "stReplaceFailed") : t("stReplaceFailed") });
    }
  }
  // Throws when the server refuses the file; otherwise it goes on in the background
  async function start(video, file) {
    if (!window.SVPBrowserProcess?.supported()) throw Object.assign(new Error("browser_unsupported"), { code: "browser_unsupported" });
    const created = await api("uploads", { method: "POST", body: { action: "create", replaceVideoId: String(video.id), processing: "browser", fileName: file.name, size: file.size, contentType: file.type || "video/mp4", fingerprint: await S.upload.fingerprint(file) } });
    const session = { videoId: String(video.id), title: video.title || "", uploadId: created.uploadId || created.id, file, fileName: file.name, size: file.size, state: "preparing", progress: 0, error: "" };
    sessions.set(session.videoId, session);
    void run(session);
  }
  async function cancel(videoId) {
    const session = sessions.get(String(videoId));
    try {
      await api("videos", { method: "POST", body: { id: String(videoId), action: "cancel-replacement" } });
      if (!session) return true;
      session.controller?.abort();
      void window.SVPBrowserProcess?.clearSource(session.uploadId);
      sessions.delete(session.videoId);
      update(session, { state: "cancelled" });
      return true;
    } catch (error) { S.toast(errorText(error, "stErrUploadCancel"), "error"); return false; }
  }
  async function recover() {
    if (!S.state.account || !window.SVPBrowserProcess?.supported()) return;
    try {
      const { uploads = [] } = await api("uploads", { query: { mine: 1, replacements: 1 } });
      for (const record of uploads) {
        if (sessions.has(String(record.videoId))) continue;
        const file = await window.SVPBrowserProcess.restoreSource(record.id, { name: record.fileName, size: record.size });
        if (!file) continue;
        const { video } = await api("videos", { query: { id: record.videoId } });
        const session = { videoId: String(record.videoId), title: video.title || "", uploadId: record.id, file, fileName: record.fileName, size: record.size, state: "preparing", progress: 0, error: "" };
        sessions.set(session.videoId, session);
        await run(session);
      }
    } catch { /* Choosing the same file again also continues it */ }
  }
  S.on("ready", () => { void recover(); });
  addEventListener("beforeunload", (event) => { if ([...sessions.values()].some(busy)) { event.preventDefault(); event.returnValue = ""; } });

  // ------------------------------------------------------------------ the page
  const details = (file) => [fmt.duration(file.durationSeconds), file.width ? file.width + " × " + file.height : "", file.sizeBytes ? fmt.bytes(file.sizeBytes) : ""].filter(Boolean).join(" · ");
  const bar = (progress, label) => h("div", { class: "st-progressbar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round(progress * 100)), "aria-label": label, style: "--value:" + Math.round(progress * 100) + "%" });
  const alertLine = (text) => h("div", { class: "st-inline-error", role: "alert" }, [icon("circle-alert"), h("span", { text })]);

  function render({ ctx, video, onSwitched }) {
    let data = null, chosen = null, problem = "", starting = false, alive = true;
    const id = String(video.id);
    const work = h("div", { class: "st-stack st-replace-work" }), currentBox = h("div", { class: "st-stack st-file-section" }), earlier = h("div", { class: "st-stack st-file-section" });
    const input = h("input", { type: "file", accept: "video/*,.mkv,.mov,.avi,.mpeg,.mpg,.m4v,.webm", hidden: true });
    input.addEventListener("change", () => { const file = input.files[0]; input.value = ""; if (file) void choose(file); });

    async function choose(file) {
      problem = "";
      chosen = null;
      if (!/\.(mp4|webm|mov|mkv|avi|mpeg|mpg|m4v)$/i.test(file.name)) problem = t("stErrVideoFile");
      else if (await window.SVPUploadLimits?.check(file)) problem = t("stErrVideoTooLarge");
      else chosen = file;
      paintWork();
      work.querySelector(chosen ? "[data-replace-start]" : "[data-replace-choose]")?.focus();
    }
    async function begin() {
      if (!chosen || starting) return;
      starting = true;
      problem = "";
      paintWork();
      try { await start(video, chosen); chosen = null; }
      catch (error) { problem = error.code === "browser_unsupported" ? t("errBrowserProcess") : errorText(error, "stErrReplace"); }
      starting = false;
      if (alive) paintWork();
    }
    async function stop() {
      if (!(await S.confirm({ title: t("stCancelReplaceTitle"), body: t("stCancelReplaceBody"), confirmLabel: t("stCancelReplace"), cancelLabel: t("stKeepGoing"), danger: true, icon: "circle-x" }))) return;
      if (await cancel(id) && alive) await load();
    }
    const stopButton = () => h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick: stop }, [icon("x"), h("span", { i18n: "stCancelReplace" })]);

    // Progress changes many times a second: only its own nodes are updated then, so focus stays where it is
    let live = null;
    function paintWork() {
      const session = sessions.get(id), remote = data?.replacement;
      if (session && busy(session) && live) {
        const text = t("stReplacing", { percent: percent(session.progress) });
        live.text.textContent = text;
        live.bar.style.setProperty("--value", Math.round(session.progress * 100) + "%");
        live.bar.setAttribute("aria-valuenow", String(Math.round(session.progress * 100)));
        return;
      }
      live = null;
      let nodes;
      if (session && busy(session)) {
        live = { text: h("span", { text: t("stReplacing", { percent: percent(session.progress) }) }), bar: bar(session.progress, t("stReplaceFile")) };
        nodes = [h("bdi", { class: "st-list-title", text: session.fileName }), live.text, live.bar, h("p", { class: "st-muted", i18n: "stReplaceKeepOpen" }), h("div", { class: "st-row" }, [stopButton()])];
      } else if (session?.state === "failed") {
        nodes = [h("bdi", { class: "st-list-title", text: session.fileName }), alertLine(session.error), h("div", { class: "st-row" }, [S.actionButton("stTryAgain", "refresh-cw", () => void run(session)), stopButton()])];
      } else if (chosen) {
        nodes = [
          h("h3", { i18n: "stReplaceReady" }),
          h("div", { class: "st-list-text" }, [h("bdi", { class: "st-list-title", text: chosen.name }), h("span", { class: "st-list-sub", text: fmt.bytes(chosen.size) })]),
          problem ? alertLine(problem) : null,
          h("div", { class: "st-row" }, [
            h("button", { type: "button", class: "mx-btn mx-btn-filled", "data-replace-start": "", disabled: starting, onClick: () => void begin() }, [icon("replace"), h("span", { i18n: "stReplaceNow" })]),
            h("button", { type: "button", class: "mx-btn mx-btn-glass", disabled: starting, onClick: () => { chosen = null; problem = ""; paintWork(); } }, [h("span", { i18n: "stCancel" })]),
          ]),
        ];
      } else {
        const unfinished = remote ? h("div", { class: "st-stack" }, [
          h("p", { text: t(remote.own ? "stReplaceElsewhere" : "stReplaceOther", { name: remote.fileName, percent: percent(remote.progress) }) }), h("div", { class: "st-row" }, [stopButton()]),
        ]) : null;
        nodes = [
          unfinished, problem ? alertLine(problem) : null,
          !remote || remote.own ? h("div", { class: "st-row" }, [h("button", { type: "button", class: "mx-btn mx-btn-filled", "data-replace-choose": "", disabled: data?.canReplace === false || video.status !== "ready", onClick: () => input.click() }, [icon("file-up"), h("span", { i18n: "stChooseNewFile" })])]) : null,
          data?.canReplace === false ? h("p", { class: "st-muted", i18n: "stErrReplaceLive" }) : video.status !== "ready" ? h("p", { class: "st-muted", i18n: "stErrReplaceProcessing" }) : null,
        ];
      }
      work.replaceChildren(...nodes.filter(Boolean));
      window.MunetiosExpressive.translate?.(work);
    }
    async function change(action, version, name) {
      const back = action === "use-version";
      if (!(await S.confirm({ title: t(back ? "stGoBackTitle" : "stDeleteFileTitle"), body: t(back ? "stGoBackBody" : "stDeleteFileBody", { name }), confirmLabel: t(back ? "stGoBack" : "stDeleteFile"), danger: !back, icon: back ? "rotate-ccw" : "trash-2" }))) return;
      try {
        const result = await api("videos", { method: "POST", body: { id, action, version } });
        S.toast(t(back ? "stGoBackDone" : "stDeleteFileDone"), "success");
        if (back) { S.emit("video-changed", result.video); S.emit("video-file", result.video); }
        else if (alive) await load();
      } catch (error) { S.toast(errorText(error, back ? "stErrGoBack" : "stErrDeleteFile"), "error"); }
    }
    function paintFiles() {
      const file = data.current;
      currentBox.replaceChildren(h("h3", { i18n: "stCurrentFile" }), h("dl", { class: "st-facts" }, [
        ["stFileName", file.fileName || "—"], ["stDuration", fmt.duration(file.durationSeconds)], ["stResolution", file.width ? file.width + " × " + file.height : "—"],
        ["stFileSize", file.sizeBytes ? fmt.bytes(file.sizeBytes) : "—"], ["stFileAdded", fmt.dateTime(file.addedAt) || "—"],
      ].map(([key, text]) => h("div", {}, [h("dt", { i18n: key }), h("dd", { dir: "auto", text })]))));
      const rows = data.versions.map((item) => h("li", { class: "st-list-item st-file-version" }, [
        item.thumbnail ? h("img", { class: "st-file-thumb", src: item.thumbnail, alt: "", loading: "lazy" }) : icon("file-video"),
        h("span", { class: "st-list-text" }, [h("bdi", { class: "st-list-title", text: item.fileName || t("stTabFile") }), h("span", { class: "st-list-sub", text: details(item) }), h("span", { class: "st-list-sub", text: t("stFileAddedOn", { date: fmt.dateTime(item.addedAt) }) })]),
        h("span", { class: "st-row st-file-actions" }, [
          h("button", { type: "button", class: "mx-btn mx-btn-glass", disabled: video.status !== "ready", onClick: () => void change("use-version", item.id, item.fileName) }, [icon("rotate-ccw"), h("span", { i18n: "stGoBack" })]),
          h("button", { type: "button", class: "mx-icon-btn", "aria-label": t("stDeleteFileLabel", { name: item.fileName }), onClick: () => void change("remove-version", item.id, item.fileName) }, [icon("trash-2")]),
        ]),
      ]));
      earlier.replaceChildren(h("h3", { i18n: "stEarlierFiles" }), h("p", { class: "st-muted", i18n: rows.length ? "stEarlierHelp" : "stNoEarlier" }), ...(rows.length ? [h("ul", { class: "st-list" }, rows)] : []));
      for (const box of [currentBox, earlier]) window.MunetiosExpressive.translate?.(box);
    }
    async function load() {
      try {
        const next = await api("videos", { query: { id, versions: 1 }, signal: ctx.signal });
        if (!alive) return;
        const first = !data;
        data = next;
        paintFiles();
        if (!chosen || first) paintWork();
      } catch (error) { if (!S.aborted(error) && alive && !data) S.failure(currentBox, error, "stErrFiles", load); }
    }
    const offs = [
      S.on("video-replacement", (session) => { if (alive && session.videoId === id) { if (session.state === "cancelled" && data) data.replacement = null; paintWork(); } }),
      S.on("video-file", (next) => { if (alive && String(next?.id) === id) onSwitched(next); }),
    ];
    // A replacement running in another tab or by someone else on the channel
    const poll = setInterval(() => { if (data?.replacement && !sessions.has(id) && !S.idle(currentBox)) void load(); }, 5000);
    currentBox.append(S.skeleton(4));
    paintWork();
    void load();
    return {
      nodes: [
        h("section", { class: "st-stack st-replace-panel" }, [
          h("h3", { i18n: "stReplaceFile" }),
          h("p", { i18n: "stReplaceHelp" }),
          h("ul", { class: "st-replace-notes" }, [["stReplaceWhile", "circle-play"], ["stReplaceTimes", "clock"], ["stReplaceChecks", "shield-check"]].map(([key, name]) => h("li", {}, [icon(name), h("span", { i18n: key })]))),
          work, input,
        ]),
        currentBox, earlier,
      ],
      destroy() { alive = false; clearInterval(poll); offs.forEach((off) => off()); },
    };
  }
  S.videoFile = { start, session: (videoId) => sessions.get(String(videoId)) || null, render, sessions: () => [...sessions.values()] };
})();
