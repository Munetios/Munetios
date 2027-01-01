/*!
 * New SuperVidPlayer Studio Go live (live.js), /supervidplayer-new/studio/live
 *
 * A live stream comes from this browser: the camera, the microphone and/or a screen share. The page mixes them on the
 * device (the screen fills the picture with the camera in a corner, or the camera alone, or a title card when only
 * the microphone is on; the microphone and the screen's sound are mixed), records the mix with MediaRecorder and
 * sends it to the server about once a second (svp-live-stream.js), which makes the live stream viewers watch.
 * A stream can't start unless at least one source is on: when the camera, the microphone and screen sharing were
 * all denied, Start stays off and the page says how to allow one of them.
 * Ending the stream keeps the replay on the channel (it's processed like an upload).
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt, api, errorText } = S;
  const W = 1280, H = 720, FPS = 30;
  // Coming soon: live streaming opens when it moves to Cloudflare Stream; until then this page explains that
  const LIVE_AVAILABLE = false;
  const SOURCES = [
    { name: "camera", key: "stLiveCamera", icon: "camera", off: "camera-off" },
    { name: "microphone", key: "stLiveMicrophone", icon: "mic", off: "mic-off" },
    { name: "screen", key: "stLiveScreen", icon: "screen-share", off: "screen-share-off" },
  ];
  const VISIBILITY = ["public", "unlisted", "followers_only", "private"];
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;

  // A timer in a worker keeps the picture drawing while the tab is in the background (sharing another window)
  function ticker(fps, fn) {
    let worker = null, timer = 0;
    try {
      const url = URL.createObjectURL(new Blob(["let t=0;onmessage=e=>{clearInterval(t);if(e.data>0)t=setInterval(()=>postMessage(0),e.data)}"], { type: "text/javascript" }));
      worker = new Worker(url);
      URL.revokeObjectURL(url);
      worker.onmessage = fn;
      worker.postMessage(Math.round(1000 / fps));
    } catch { timer = setInterval(fn, Math.round(1000 / fps)); }
    return () => { if (worker) { worker.postMessage(0); worker.terminate(); } clearInterval(timer); };
  }
  function recorderType() {
    if (!window.MediaRecorder) return null;
    return ["video/webm;codecs=vp8,opus", "video/webm;codecs=vp9,opus", "video/webm;codecs=h264,opus", "video/webm", "video/mp4;codecs=avc1,mp4a.40.2", "video/mp4"].find((type) => MediaRecorder.isTypeSupported(type)) || "";
  }
  const supported = () => Boolean(navigator.mediaDevices?.getUserMedia && recorderType() !== null && HTMLCanvasElement.prototype.captureStream && AudioContextClass);
  const clock = (ms) => fmt.duration(Math.floor(ms / 1000));
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const permissionState = async (name) => { try { return (await navigator.permissions.query({ name })).state; } catch { return "prompt"; } };

  // Sends the recording in order, one piece at a time, retrying a piece that fails
  class Uploader {
    constructor(videoId, { onLive, onFatal, onBacklog }) {
      this.videoId = videoId; this.onLive = onLive; this.onFatal = onFatal; this.onBacklog = onBacklog;
      this.seq = 0; this.queue = []; this.busy = false; this.stopped = false; this.waiters = [];
    }
    push(blob) {
      if (this.stopped || !blob.size) return;
      this.queue.push({ seq: this.seq++, blob });
      this.onBacklog?.(this.queue.length);
      void this.pump();
    }
    async pump() {
      if (this.busy) return;
      this.busy = true;
      let attempt = 0;
      while (this.queue.length && !this.stopped) {
        const item = this.queue[0];
        try {
          const response = await fetch("/api/supervidplayer/live/ingest?" + new URLSearchParams({ videoId: this.videoId, seq: String(item.seq) }), {
            method: "PUT", credentials: "same-origin", headers: { "Content-Type": "application/octet-stream" }, body: item.blob,
          });
          let data = null;
          try { data = await response.json(); } catch { /* not JSON */ }
          if (!response.ok) throw new S.StudioError(response.status, data?.error || "http_" + response.status, data);
          this.queue.shift();
          attempt = 0;
          this.onBacklog?.(this.queue.length);
          if (data?.live) this.onLive?.();
        } catch (error) {
          if (["stream_not_running", "forbidden", "not_found"].includes(error.code) || [401, 403, 404].includes(error.status) || ++attempt > 10) {
            this.stopped = true;
            this.onFatal?.(error);
            break;
          }
          await sleep(Math.min(4000, 300 * 2 ** attempt));
        }
      }
      this.busy = false;
      if (!this.queue.length || this.stopped) { this.waiters.splice(0).forEach((resolve) => resolve()); }
    }
    idle(timeout = 20000) {
      if (!this.queue.length || this.stopped) return Promise.resolve();
      return Promise.race([new Promise((resolve) => this.waiters.push(resolve)), sleep(timeout)]);
    }
  }

  async function render(ctx) {
    const { view } = ctx;
    const channel = S.channel();
    view.append(h("header", { class: "st-page-head" }, [h("div", {}, [h("h1", { i18n: "stGoLive" }), h("p", { text: channel?.name || "" })])]));
    if (!LIVE_AVAILABLE) {
      view.append(S.stateView({
        icon: "radio-tower", title: "stLiveComingSoon", body: "stLiveComingSoonBody", headingLevel: "h2",
        actions: [S.actionButton("stLiveUploadInstead", "upload", () => S.upload?.open()), S.linkButton("stLiveBackToDashboard", S.BASE, "layout-dashboard", false)],
      }));
      return;
    }
    if (!supported()) { view.append(S.stateView({ icon: "monitor-x", title: "stLiveUnsupported", body: "stLiveUnsupportedBody", headingLevel: "h2" })); return; }
    if (channel?.status === "suspended" || Date.parse(channel?.restrictedUntil) > Date.now()) {
      view.append(S.stateView({ icon: "shield-alert", tone: "error", title: "stLiveRestricted", body: channel?.restrictedUntil ? t("stRestrictedUntil", { date: S.fmt.dateTime(channel.restrictedUntil) }) : "stLiveRestrictedBody", headingLevel: "h2" }));
      return;
    }

    // ---------------------------------------------------------------- state
    const sources = Object.fromEntries(SOURCES.map((item) => [item.name, { state: "off", stream: null, device: "", error: "" }]));
    let phase = "setup"; // setup, starting, live, ending, ended, failed
    let audio = null, mixer = null, analyser = null, levelData = null;
    let recorder = null, uploader = null, streamInfo = null, startedAt = 0, liveAt = 0, statsTimer = 0, clockTimer = 0;
    const audioNodes = { microphone: null, screen: null };

    // ---------------------------------------------------------------- picture
    const canvas = h("canvas", { class: "st-live-canvas", width: W, height: H, role: "img", i18nLabel: "stLivePreview" });
    const g = canvas.getContext("2d");
    const cameraVideo = h("video", { muted: true, playsinline: true, autoplay: true, hidden: true });
    const screenVideo = h("video", { muted: true, playsinline: true, autoplay: true, hidden: true });
    cameraVideo.muted = screenVideo.muted = true;
    const badge = h("span", { class: "st-live-badge", "aria-hidden": "true" });
    const stage = h("div", { class: "st-live-stage" }, [canvas, badge, cameraVideo, screenVideo]);
    const fit = (video, x, y, w, hgt, cover) => {
      const vw = video.videoWidth, vh = video.videoHeight;
      if (!vw || !vh) return;
      const scale = cover ? Math.max(w / vw, hgt / vh) : Math.min(w / vw, hgt / vh);
      const dw = vw * scale, dh = vh * scale;
      g.save();
      g.beginPath(); g.rect(x, y, w, hgt); g.clip();
      g.drawImage(video, x + (w - dw) / 2, y + (hgt - dh) / 2, dw, dh);
      g.restore();
    };
    function draw() {
      const screenOn = sources.screen.state === "on" && screenVideo.readyState >= 2;
      const cameraOn = sources.camera.state === "on" && cameraVideo.readyState >= 2;
      g.fillStyle = "#0b0a12";
      g.fillRect(0, 0, W, H);
      if (screenOn) {
        fit(screenVideo, 0, 0, W, H, false);
        if (cameraOn) {
          const w = Math.round(W * 0.24), hh = Math.round(w * 9 / 16), x = W - w - 28, y = H - hh - 28;
          g.save();
          g.beginPath(); g.roundRect ? g.roundRect(x, y, w, hh, 22) : g.rect(x, y, w, hh); g.clip();
          fit(cameraVideo, x, y, w, hh, true);
          g.restore();
          g.strokeStyle = "rgba(255,255,255,0.45)"; g.lineWidth = 3;
          g.beginPath(); g.roundRect ? g.roundRect(x, y, w, hh, 22) : g.rect(x, y, w, hh); g.stroke();
        }
      } else if (cameraOn) fit(cameraVideo, 0, 0, W, H, true);
      else {
        // Title card: the microphone alone (or nothing yet)
        const grad = g.createLinearGradient(0, 0, W, H);
        grad.addColorStop(0, "#3b1f7a"); grad.addColorStop(1, "#8a1f5c");
        g.fillStyle = grad; g.fillRect(0, 0, W, H);
        g.fillStyle = "rgba(255,255,255,0.14)";
        g.beginPath(); g.arc(W / 2, H / 2 - 70, 92, 0, Math.PI * 2); g.fill();
        g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "middle";
        g.font = "300 84px 'Munetios UI v4 Font', system-ui, sans-serif";
        g.fillText(Array.from(channel?.name || "S")[0].toUpperCase(), W / 2, H / 2 - 66);
        g.font = "300 52px 'Munetios UI v4 Font', system-ui, sans-serif";
        g.fillText(titleInput.input.value.trim() || channel?.name || "", W / 2, H / 2 + 86, W - 160);
        g.font = "400 32px 'Munetios UI v4 Font', system-ui, sans-serif";
        g.fillStyle = "rgba(255,255,255,0.82)";
        g.fillText(t(sources.microphone.state === "on" ? "stLiveAudioOnly" : "stLiveStartingSoon"), W / 2, H / 2 + 156, W - 160);
      }
      paintLevel();
    }
    const stopTicker = ticker(FPS, draw);

    // ---------------------------------------------------------------- sound
    function ensureAudio() {
      if (audio) return audio;
      audio = new AudioContextClass();
      mixer = audio.createMediaStreamDestination();
      analyser = audio.createAnalyser();
      analyser.fftSize = 512;
      levelData = new Uint8Array(analyser.fftSize);
      return audio;
    }
    function connectAudio(name, stream) {
      audioNodes[name]?.disconnect();
      audioNodes[name] = null;
      const track = stream?.getAudioTracks()[0];
      if (!track || !audio) return;
      const node = audio.createMediaStreamSource(new MediaStream([track]));
      node.connect(mixer);
      if (name === "microphone") node.connect(analyser);
      audioNodes[name] = node;
    }
    const level = h("span", { class: "st-live-level", role: "meter", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": "0", i18nLabel: "stLiveMicLevel" }, [h("span", { class: "st-live-level-fill" })]);
    function paintLevel() {
      if (!analyser || sources.microphone.state !== "on") { level.style.setProperty("--level", "0"); return; }
      analyser.getByteTimeDomainData(levelData);
      let peak = 0;
      for (const value of levelData) peak = Math.max(peak, Math.abs(value - 128));
      const percent = Math.min(100, Math.round(peak / 128 * 160));
      level.style.setProperty("--level", String(percent / 100));
      level.setAttribute("aria-valuenow", String(percent));
    }

    // ---------------------------------------------------------------- sources
    const sourceRows = {};
    const deviceSelects = {};
    function sourceStatus(name) {
      const state = sources[name].state;
      if (state === "on") return S.status("stLiveOn", "ok", "circle-check");
      if (state === "asking") return S.status("stLiveAsking", "info", "loader");
      if (state === "denied") return S.status("stLiveDenied", "bad", "ban");
      if (state === "unavailable") return S.status("stLiveUnavailable", "warn", "circle-off");
      if (state === "error") return S.status("stLiveSourceError", "bad", "circle-alert");
      return S.status("stLiveOff", "", "circle");
    }
    function stopSource(name) {
      const source = sources[name];
      source.stream?.getTracks().forEach((track) => { track.onended = null; track.stop(); });
      source.stream = null;
      if (name === "camera") cameraVideo.srcObject = null;
      if (name === "screen") { screenVideo.srcObject = null; connectAudio("screen", null); }
      if (name === "microphone") connectAudio("microphone", null);
    }
    async function startSource(name) {
      const source = sources[name];
      ensureAudio();
      void audio.resume?.();
      source.state = "asking"; source.error = "";
      paintSources();
      try {
        let stream;
        if (name === "screen") {
          if (!navigator.mediaDevices.getDisplayMedia) { source.state = "unavailable"; source.error = t("stLiveScreenUnsupported"); paintSources(); return; }
          stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: FPS }, audio: true });
        } else if (name === "camera") {
          stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: FPS }, ...(source.device ? { deviceId: { exact: source.device } } : {}) } });
        } else {
          stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, ...(source.device ? { deviceId: { exact: source.device } } : {}) } });
        }
        if (!ctx.alive() || phase === "ended") { stream.getTracks().forEach((track) => track.stop()); return; }
        stopSource(name);
        source.stream = stream;
        source.state = "on";
        // Stopping from the browser's own controls (Stop sharing, unplugging a camera) turns the source off here too
        for (const track of stream.getTracks()) track.onended = () => { if (sources[name].stream === stream) { stopSource(name); sources[name].state = "off"; paintSources(); } };
        if (name === "camera") { cameraVideo.srcObject = stream; void cameraVideo.play().catch(() => {}); }
        if (name === "screen") { screenVideo.srcObject = stream; void screenVideo.play().catch(() => {}); connectAudio("screen", stream); }
        if (name === "microphone") connectAudio("microphone", stream);
        void fillDevices();
      } catch (error) {
        if (!ctx.alive()) return;
        const denied = ["NotAllowedError", "SecurityError", "PermissionDeniedError"].includes(error.name);
        source.state = denied ? "denied" : ["NotFoundError", "OverconstrainedError", "DevicesNotFoundError", "NotReadableError"].includes(error.name) ? "unavailable" : "error";
        source.error = t(denied ? "stLiveDeniedHelp_" + name : source.state === "unavailable" ? "stLiveMissing_" + name : "stLiveSourceFailed_" + name);
      }
      paintSources();
    }
    async function toggle(name) {
      const source = sources[name];
      if (source.state === "asking") return;
      if (source.state === "on") { stopSource(name); source.state = "off"; paintSources(); return; }
      await startSource(name);
    }
    async function fillDevices() {
      let devices = [];
      try { devices = await navigator.mediaDevices.enumerateDevices(); } catch { return; }
      for (const [name, kind] of [["camera", "videoinput"], ["microphone", "audioinput"]]) {
        const list = devices.filter((item) => item.kind === kind && item.deviceId);
        const select = deviceSelects[name];
        if (!select) continue;
        select.hidden = list.length < 2 || sources[name].state !== "on";
        const current = sources[name].stream?.getTracks()[0]?.getSettings?.().deviceId || sources[name].device;
        select.setItems(list.map((item, index) => ({ value: item.deviceId, label: item.label || t(name === "camera" ? "stLiveCameraN" : "stLiveMicN", { n: index + 1 }) })));
        select.box.value = current || "";
      }
    }
    const sourceList = h("div", { class: "st-stack", style: "gap:10px" });
    for (const item of SOURCES) {
      const button = h("button", { type: "button", class: "mx-btn mx-btn-tonal st-live-source", "aria-pressed": "false", "data-source": item.name, onClick: () => toggle(item.name) }, [icon(item.icon), h("span", { i18n: item.key })]);
      const state = h("span", { class: "st-live-source-state" });
      const message = h("p", { class: "st-field-help st-live-source-help", role: "status" });
      const row = h("div", { class: "st-live-source-row" }, [h("div", { class: "st-row st-row-between", style: "flex-wrap:nowrap" }, [button, state]), message]);
      if (item.name !== "screen") {
        const select = S.select(item.name === "camera" ? "stLiveCameraDevice" : "stLiveMicDevice", { items: [], onChange: (value) => { sources[item.name].device = value; if (sources[item.name].state === "on") void startSource(item.name); } });
        select.hidden = true;
        deviceSelects[item.name] = select;
        row.append(select);
      }
      if (item.name === "microphone") row.append(h("div", { class: "st-row", style: "flex-wrap:nowrap" }, [icon("audio-lines"), level]));
      sourceRows[item.name] = { button, state, message, item };
      sourceList.append(row);
    }
    const allDenied = h("div", { class: "mx-alert mx-alert-error", role: "alert", hidden: true }, [icon("ban"), h("div", { class: "mx-alert-body" }, [h("strong", { class: "mx-alert-title", i18n: "stLiveAllDeniedTitle" }), h("span", { i18n: "stLiveAllDeniedBody" })])]);
    function activeSources() { return SOURCES.filter((item) => sources[item.name].state === "on").map((item) => item.name); }
    function paintSources() {
      for (const [name, row] of Object.entries(sourceRows)) {
        const on = sources[name].state === "on";
        row.button.setAttribute("aria-pressed", String(on));
        row.button.classList.toggle("is-on", on);
        row.button.replaceChildren(icon(on ? row.item.icon : sources[name].state === "denied" ? row.item.off : row.item.icon), h("span", { i18n: row.item.key }));
        row.button.disabled = sources[name].state === "asking";
        row.state.replaceChildren(sourceStatus(name));
        row.message.textContent = sources[name].error || "";
        if (deviceSelects[name]) deviceSelects[name].hidden = !on || deviceSelects[name].hidden;
      }
      allDenied.hidden = !SOURCES.every((item) => sources[item.name].state === "denied");
      paintStart();
    }

    // ---------------------------------------------------------------- details
    const titleInput = S.textInput("stLiveTitle", { max: 100, required: true, value: "", onInput: () => paintStart() });
    const descriptionInput = S.textInput("stDescription", { max: 5000, multiline: true, rows: 4 });
    const visibility = S.select("stVisibility", { value: "public", items: VISIBILITY.map((value) => ({ value, key: S.visibilityKey(value), icon: S.visibilityIcon(value) })) });
    const chat = S.switchRow("stLiveChat", { sub: "stLiveChatHelp", checked: true });
    const kids = S.switchRow("stMadeForKids", { sub: "stLiveKidsHelp", checked: false, onChange: (on) => { chat.input.disabled = on; if (on) chat.input.checked = false; } });
    const details = h("section", { class: "st-card st-stack" }, [h("h2", { i18n: "stLiveDetails" }), titleInput, descriptionInput, visibility, chat, kids]);

    // ---------------------------------------------------------------- controls
    const startButton = h("button", { type: "button", class: "mx-btn mx-btn-filled st-live-start", onClick: () => start() }, [icon("radio-tower"), h("span", { i18n: "stLiveStart" })]);
    const startHelp = h("p", { class: "st-field-help", role: "status" });
    const startError = h("div", { class: "st-inline-error", role: "alert", hidden: true });
    function paintStart() {
      const ready = activeSources().length > 0;
      const titled = Boolean(titleInput.input.value.trim());
      startButton.disabled = phase !== "setup" || !ready || !titled;
      startHelp.textContent = phase !== "setup" ? "" : !ready ? t(SOURCES.every((item) => sources[item.name].state === "denied") ? "stLiveAllDeniedShort" : "stLiveNeedSource") : !titled ? t("stLiveNeedTitle") : t("stLiveReady", { sources: activeSources().map((name) => t(SOURCES.find((item) => item.name === name).key)).join(", ") });
    }
    const elapsed = h("span", { class: "st-live-clock", role: "timer", "aria-live": "off" }, ["0:00"]);
    const watching = h("span", { class: "st-num" }, ["0"]);
    const health = h("span", {});
    const watchLink = h("a", { class: "mx-btn mx-btn-glass", target: "_blank", rel: "noopener", href: S.SITE }, [icon("external-link"), h("span", { i18n: "stLiveOpenWatch" })]);
    const copyLink = h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick: async () => { try { await navigator.clipboard.writeText(new URL(watchLink.getAttribute("href"), location.origin).href); S.toast(t("stLinkCopied"), "success"); } catch { S.toast(t("stErrCopy"), "error"); } } }, [icon("link"), h("span", { i18n: "stCopyLink" })]);
    const endButton = h("button", { type: "button", class: "mx-btn mx-btn-filled is-danger", onClick: () => end() }, [icon("square"), h("span", { i18n: "stLiveEnd" })]);
    const liveFacts = h("dl", { class: "st-facts" }, [
      h("div", {}, [h("dt", { i18n: "stLiveStatus" }), h("dd", {}, [badge.cloneNode()])]),
      h("div", {}, [h("dt", { i18n: "stLiveElapsed" }), h("dd", {}, [elapsed])]),
      h("div", {}, [h("dt", { i18n: "stLiveWatching" }), h("dd", {}, [watching])]),
      h("div", {}, [h("dt", { i18n: "stLiveConnection" }), h("dd", {}, [health])]),
    ]);
    const statusDd = liveFacts.querySelector("dd");
    const livePanel = h("section", { class: "st-card st-stack", hidden: true, "aria-live": "polite" }, [h("h2", { i18n: "stLiveNow" }), liveFacts, h("div", { class: "st-row" }, [watchLink, copyLink]), endButton]);
    const setupPanel = h("section", { class: "st-card st-stack" }, [h("h2", { i18n: "stLiveSources" }), h("p", { class: "st-muted", style: "margin:0", i18n: "stLiveSourcesHelp" }), allDenied, sourceList, startHelp, startError, startButton]);
    const endedPanel = h("section", { class: "st-card", hidden: true });
    view.append(h("div", { class: "st-editor st-live" }, [h("div", { class: "st-stack" }, [h("section", { class: "st-card st-stack" }, [stage]), details]), h("div", { class: "st-editor-side" }, [setupPanel, livePanel, endedPanel])]));

    function paintPhase() {
      const live = phase === "live" || phase === "starting" || phase === "ending";
      setupPanel.hidden = phase !== "setup";
      livePanel.hidden = !live;
      endedPanel.hidden = !(phase === "ended" || phase === "failed");
      for (const control of [titleInput.input, descriptionInput.input, chat.input, kids.input]) control.disabled = phase !== "setup" || (control === chat.input && kids.input.checked);
      visibility.box.setAttribute("aria-disabled", String(phase !== "setup"));
      visibility.box.classList.toggle("is-disabled", phase !== "setup");
      const label = phase === "live" ? "stLiveOnAir" : phase === "starting" ? "stLiveStarting" : phase === "ending" ? "stLiveEnding" : "stLivePreviewLabel";
      badge.className = "st-live-badge is-" + phase;
      badge.textContent = t(label);
      statusDd.replaceChildren(phase === "live" ? S.status("stLiveOnAir", "bad", "radio-tower") : phase === "ending" ? S.status("stLiveEnding", "warn", "loader") : S.status("stLiveStarting", "info", "loader"));
      endButton.disabled = phase === "ending";
      paintStart();
    }
    function paintHealth(backlog) {
      health.replaceChildren(backlog > 4 ? S.status("stLiveSlow", "warn", "wifi-low") : S.status("stLiveGood", "ok", "wifi"));
    }
    paintHealth(0);

    // ---------------------------------------------------------------- start / end
    async function start() {
      if (phase !== "setup") return;
      startError.hidden = true;
      if (!activeSources().length) { paintStart(); return; }
      if (!titleInput.input.value.trim()) { titleInput.setError(t("stErrTitleRequired")); titleInput.input.focus(); return; }
      titleInput.setError("");
      ensureAudio();
      try { await audio.resume?.(); } catch { /* resumes on the next gesture */ }
      phase = "starting";
      paintPhase();
      const active = activeSources();
      try {
        const data = await api("live/streams", { method: "POST", body: {
          action: "create", channelId: ctx.channelId, title: titleInput.input.value.trim(), description: descriptionInput.input.value,
          visibility: visibility.box.value || "public", chat: chat.input.checked, madeForKids: kids.input.checked,
          sources: Object.fromEntries(SOURCES.map((item) => [item.name, active.includes(item.name)])),
        } });
        if (!ctx.alive()) { void api("live/streams", { method: "POST", body: { action: "end", videoId: data.stream.id } }).catch(() => {}); return; }
        streamInfo = data.stream;
        watchLink.setAttribute("href", streamInfo.watchUrl);
        const mixed = new MediaStream([...canvas.captureStream(FPS).getVideoTracks(), ...mixer.stream.getAudioTracks()]);
        const type = recorderType();
        recorder = new MediaRecorder(mixed, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: 4000000, audioBitsPerSecond: 160000 });
        uploader = new Uploader(streamInfo.id, {
          onLive: () => { if (phase === "starting") { phase = "live"; liveAt = Date.now(); paintPhase(); S.toast(t("stLiveStartedToast"), "success"); } },
          onFatal: (error) => fail(error),
          onBacklog: paintHealth,
        });
        recorder.addEventListener("dataavailable", (event) => uploader.push(event.data));
        recorder.addEventListener("error", (event) => fail(event.error || new Error("recorder")));
        recorder.start(data.pieceMs || 1000);
        startedAt = Date.now();
        ctx.setGuard(() => ["starting", "live"].includes(phase));
        clockTimer = setInterval(() => { elapsed.textContent = clock(Date.now() - (liveAt || startedAt)); }, 500);
        statsTimer = setInterval(refreshStats, 10000);
      } catch (error) {
        if (!ctx.alive()) return;
        phase = "setup";
        paintPhase();
        startError.hidden = false;
        startError.replaceChildren(icon("circle-alert"), h("span", { text: error.code === "no_sources" ? t("stLiveNeedSource") : error.code === "processing_unavailable" ? t("stErrLiveUnavailable") : errorText(error, "stErrLiveStart") }));
      }
    }
    async function refreshStats() {
      if (!streamInfo || phase !== "live") return;
      try {
        const stats = await api("watch/stats", { query: { video: streamInfo.id } });
        // The creator's own check counts as one viewer
        watching.textContent = fmt.number(Math.max(0, (Number(stats.watching) || 0) - 1));
      } catch { /* keeps the last count */ }
    }
    function stopRecording() {
      return new Promise((resolve) => {
        if (!recorder || recorder.state === "inactive") { resolve(); return; }
        recorder.addEventListener("stop", () => resolve(), { once: true });
        try { recorder.stop(); } catch { resolve(); }
      });
    }
    async function end({ ask = true } = {}) {
      if (!["starting", "live"].includes(phase)) return;
      if (ask && !(await S.confirm({ title: t("stLiveEndTitle"), body: t("stLiveEndBody"), confirmLabel: t("stLiveEnd"), danger: true, icon: "square" }))) return;
      phase = "ending";
      paintPhase();
      await stopRecording();
      await uploader?.idle();
      let removed = false;
      try { removed = (await api("live/streams", { method: "POST", body: { action: "end", videoId: streamInfo.id } }))?.removed; }
      catch (error) { if (error.status !== 404) S.toast(errorText(error, "stErrLiveEnd"), "error"); }
      finish(removed ? "removed" : "ended");
    }
    function fail(error) {
      if (["ended", "failed"].includes(phase)) return;
      void stopRecording();
      finish("failed", error);
    }
    function finish(kind, error) {
      phase = kind === "failed" ? "failed" : "ended";
      clearInterval(clockTimer); clearInterval(statsTimer);
      ctx.setGuard(null);
      for (const item of SOURCES) stopSource(item.name), sources[item.name].state = "off";
      paintSources();
      const body = kind === "removed" ? "stLiveEndedNothing" : kind === "failed" ? (error?.code === "stream_not_running" ? "stLiveStoppedBody" : "stLiveFailedBody") : "stLiveEndedBody";
      endedPanel.replaceChildren(S.stateView({
        icon: kind === "failed" ? "circle-alert" : "circle-check", tone: kind === "failed" ? "error" : "", headingLevel: "h2",
        title: kind === "failed" ? "stLiveFailedTitle" : "stLiveEndedTitle", body,
        actions: [
          kind === "ended" && streamInfo ? S.linkButton("stLiveViewReplay", S.BASE + "/video/" + encodeURIComponent(streamInfo.id), "clapperboard") : null,
          S.actionButton("stLiveAgain", "radio-tower", () => ctx.rerender(), kind !== "ended"),
        ].filter(Boolean),
      }));
      paintPhase();
    }

    // Leaving the page while live ends the stream (the replay is kept)
    const leave = () => {
      if (["starting", "live"].includes(phase) && streamInfo) {
        try { recorder?.state !== "inactive" && recorder.stop(); } catch { /* stopped */ }
        void fetch("/api/supervidplayer/live/streams", { method: "POST", keepalive: true, credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "end", videoId: streamInfo.id }) }).catch(() => {});
      }
    };
    addEventListener("pagehide", leave);
    ctx.signal.addEventListener("abort", () => {
      leave();
      removeEventListener("pagehide", leave);
      stopTicker();
      clearInterval(clockTimer); clearInterval(statsTimer);
      for (const item of SOURCES) stopSource(item.name);
      void audio?.close?.().catch(() => {});
      if (["starting", "live"].includes(phase)) ctx.setGuard(null);
    }, { once: true });

    // What the browser already knows: a blocked camera or microphone shows as Not allowed before anything is asked
    for (const [name, permission] of [["camera", "camera"], ["microphone", "microphone"]]) {
      if (await permissionState(permission) === "denied" && sources[name].state === "off") { sources[name].state = "denied"; sources[name].error = t("stLiveDeniedHelp_" + name); }
    }
    if (!navigator.mediaDevices.getDisplayMedia) { sources.screen.state = "unavailable"; sources.screen.error = t("stLiveScreenUnsupported"); }
    if (!ctx.alive()) return;
    paintSources();
    paintPhase();
  }

  S.register("live", { right: "publish", title: "stGoLive", keep: false, render });
})();
