// Meeting recording, made on the recorder's device.
// - Everyone is told before recording starts: the server confirms the recording first, then capture begins.
// - Video: participant videos drawn into one frame. Audio: participant microphones and shared-screen audio,
//   mixed in a dedicated audio context. Interface sounds play in a different context and are never recorded.
// - Chunks are written to this device as they arrive (IndexedDB), so long meetings don't fill memory.
// - Recordings aren't end-to-end encrypted. They stay on this device unless you save them to Munetios Drive.
import { app } from "./app.js";
import { t, formatDuration, formatBytes, formatDateTime } from "./i18n.js";
import { el, icon, button, dialog, menu, toast, select, field, downloadBlob, safeFileName, confirmDialog, emptyState, announce } from "./ui.js";
import { api } from "./api.js";
import { preferences, local } from "./prefs.js";
import { sounds } from "./sounds.js";
import { saveFile, loadFile, deleteFile, listFiles } from "./effects.js";
import { driveAvailable, uploadToDrive } from "./drive.js";

const QUALITY = { low: { width: 854, height: 480, bitrate: 1_000_000 }, standard: { width: 1280, height: 720, bitrate: 2_500_000 }, high: { width: 1920, height: 1080, bitrate: 5_000_000 } };
const FPS = 24;

function bestMime() {
  const candidates = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4;codecs=avc1,mp4a", "video/mp4"];
  return candidates.find(type => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(type)) || "";
}
export const recordingSupported = () => typeof MediaRecorder !== "undefined" && Boolean(bestMime()) && typeof HTMLCanvasElement.prototype.captureStream === "function";
const newId = () => crypto.getRandomValues(new Uint8Array(16)).reduce((s, b) => s + "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"[b & 63], "").slice(0, 22);

class MeetingRecorder {
  constructor(meeting, quality) {
    this.meeting = meeting;
    this.quality = QUALITY[quality] ? quality : "standard";
    this.id = newId();
    this.chunkIndex = 0;
    this.size = 0;
    this.writes = Promise.resolve();
    this.connected = new Map();
  }
  start() {
    const q = QUALITY[this.quality];
    this.canvas = Object.assign(document.createElement("canvas"), { width: q.width, height: q.height });
    this.ctx = this.canvas.getContext("2d", { alpha: false });
    this.audio = new (window.AudioContext || window.webkitAudioContext)();
    this.destination = this.audio.createMediaStreamDestination();
    this.connectAudio();
    const stream = new MediaStream([...this.canvas.captureStream(FPS).getVideoTracks(), ...this.destination.stream.getAudioTracks()]);
    this.mime = bestMime();
    this.mediaRecorder = new MediaRecorder(stream, { mimeType: this.mime, videoBitsPerSecond: q.bitrate, audioBitsPerSecond: 128_000 });
    this.mediaRecorder.ondataavailable = event => {
      if (!event.data.size) return;
      const index = this.chunkIndex++;
      this.size += event.data.size;
      this.writes = this.writes.then(() => saveFile(`recchunk:${this.id}:${String(index).padStart(7, "0")}`, event.data)).catch(() => { this.writeFailed = true; });
    };
    this.mediaRecorder.onerror = () => void this.fail();
    this.startedAt = Date.now();
    this.mediaRecorder.start(2000);
    // A worker clock keeps drawing while the tab is in the background.
    const source = `let id=setInterval(()=>postMessage(0),${Math.round(1000 / FPS)});onmessage=e=>{if(e.data==="stop"){clearInterval(id);close();}}`;
    this.workerUrl = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    this.worker = new Worker(this.workerUrl);
    this.worker.onmessage = () => this.draw();
    this.audioTimer = setInterval(() => this.connectAudio(), 2000);
    if (this.audio.state !== "running") void this.audio.resume().catch(() => {});
  }
  connectAudio() {
    const m = this.meeting;
    const tracks = [];
    if (m.media.micTrack) tracks.push(m.media.micTrack);
    if (m.media.screenAudio) tracks.push(m.media.screenAudio);
    for (const entry of m.remote.values()) for (const role of ["mic", "screenAudio"]) { const track = entry[role]?.getAudioTracks()[0]; if (track) tracks.push(track); }
    const wanted = new Set(tracks.map(track => track.id));
    for (const [id, node] of this.connected) if (!wanted.has(id)) { try { node.disconnect(); } catch { /* gone */ } this.connected.delete(id); }
    for (const track of tracks) {
      if (this.connected.has(track.id) || track.readyState !== "live") continue;
      try { const node = this.audio.createMediaStreamSource(new MediaStream([track])); node.connect(this.destination); this.connected.set(track.id, node); } catch { /* track not ready yet */ }
    }
  }
  draw() {
    const { ctx, canvas, meeting } = this;
    const W = canvas.width, H = canvas.height;
    ctx.fillStyle = "#120a2c";
    ctx.fillRect(0, 0, W, H);
    const tiles = [...meeting.tiles.values()].filter(tile => tile.root.isConnected || tile.screen);
    const screens = tiles.filter(tile => tile.screen);
    const cams = tiles.filter(tile => !tile.screen);
    const drawTile = (tile, x, y, w, h) => {
      const video = tile.video;
      const p = meeting.participant(tile.pid);
      ctx.save();
      ctx.beginPath();
      ctx.roundRect?.(x, y, w, h, Math.min(24, w / 12));
      ctx.clip();
      ctx.fillStyle = "#24164f";
      ctx.fillRect(x, y, w, h);
      if (video.srcObject && video.videoWidth) {
        const ratio = Math.max(w / video.videoWidth, h / video.videoHeight);
        const vw = video.videoWidth * (tile.screen ? Math.min(w / video.videoWidth, h / video.videoHeight) : ratio);
        const vh = video.videoHeight * (tile.screen ? Math.min(w / video.videoWidth, h / video.videoHeight) : ratio);
        ctx.drawImage(video, x + (w - vw) / 2, y + (h - vh) / 2, vw, vh);
      } else {
        ctx.fillStyle = "#8f5cff";
        ctx.beginPath();
        ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) / 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.font = `${Math.round(Math.min(w, h) / 6)}px "Munetios UI v4 Font", system-ui`;
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(([...(p?.name || "?")][0] || "?").toUpperCase(), x + w / 2, y + h / 2);
      }
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.fillRect(x, y + h - 40, w, 40);
      ctx.fillStyle = "#ffffff";
      ctx.font = `20px "Munetios UI v4 Font", system-ui`;
      ctx.textAlign = "left"; ctx.textBaseline = "middle";
      ctx.fillText((tile.screen ? t("presentationBy", { name: p?.name || "" }) : p?.name || "").slice(0, 60), x + 14, y + h - 20);
      ctx.restore();
    };
    const grid = (list, x, y, w, h) => {
      if (!list.length) return;
      const cols = Math.ceil(Math.sqrt(list.length * (w / h) / (16 / 9)));
      const rows = Math.ceil(list.length / cols);
      const gap = 12, tw = (w - gap * (cols - 1)) / cols, th = (h - gap * (rows - 1)) / rows;
      list.forEach((tile, i) => drawTile(tile, x + (i % cols) * (tw + gap), y + Math.floor(i / cols) * (th + gap), tw, th));
    };
    if (screens.length) { drawTile(screens[0], 16, 16, W * 0.75 - 24, H - 32); grid(cams.slice(0, 64), W * 0.75 + 8, 16, W * 0.25 - 24, H - 32); }
    else grid(cams, 16, 16, W - 32, H - 32);
  }
  pause() { if (this.mediaRecorder?.state === "recording") this.mediaRecorder.pause(); }
  resume() { if (this.mediaRecorder?.state === "paused") this.mediaRecorder.resume(); }
  syncPause(paused) { if (paused) this.pause(); else this.resume(); }
  async fail() {
    if (this.failed) return;
    this.failed = true;
    void sounds.play("error");
    toast(t("errSaveRecording"), "error");
    await this.meeting.session.post("/recording", { action: "stop", failed: true }).catch(() => {});
    this.cleanup();
  }
  cleanup() {
    this.worker?.postMessage("stop");
    this.worker?.terminate();
    if (this.workerUrl) URL.revokeObjectURL(this.workerUrl);
    clearInterval(this.audioTimer);
    for (const node of this.connected.values()) { try { node.disconnect(); } catch { /* gone */ } }
    this.connected.clear();
    void this.audio?.close().catch(() => {});
    this.canvas?.captureStream && this.mediaRecorder?.stream.getTracks().forEach(track => track.stop());
    if (this.meeting.recorder === this) this.meeting.recorder = null;
  }
  // Stops capture, assembles the file on this device, and records its details.
  async stop({ reason = "stopped", notifyServer = false } = {}) {
    if (this.stopping) return this.stopping;
    this.stopping = (async () => {
      if (notifyServer) await this.meeting.session.post("/recording", { action: "stop" }).catch(() => {});
      if (this.mediaRecorder && this.mediaRecorder.state !== "inactive") await new Promise(resolve => { this.mediaRecorder.onstop = resolve; this.mediaRecorder.stop(); });
      const endedAt = Date.now();
      this.cleanup();
      const processing = toast(t("processingRecording"), "info");
      void processing;
      try {
        await this.writes;
        if (this.writeFailed) throw new Error("write");
        const keys = (await listFiles(`recchunk:${this.id}:`)).sort();
        const parts = [];
        for (const key of keys) { const part = await loadFile(key); if (part) parts.push(part); }
        const blob = new Blob(parts, { type: this.mime.split(";")[0] || "video/webm" });
        const title = `${this.meeting.state.title || t("untitledMeeting")} · ${formatDateTime(this.startedAt)}`;
        await saveFile(`recording:${this.id}`, blob);
        for (const key of keys) await deleteFile(key);
        const entry = { id: this.id, code: this.meeting.code, title, startedAt: this.startedAt, endedAt, durationMs: endedAt - this.startedAt, sizeBytes: blob.size, mime: blob.type, quality: this.quality };
        local.set("recordings", [entry, ...local.get("recordings", []).filter(r => r.id !== entry.id)]);
        if (app.signedIn) api.addRecording({ ...entry, storage: "device" }).catch(() => {});
        void sounds.play("success");
        announce(t("recordingSaved"));
        toast(t("recordingSaved"), "success", { actions: [
          { label: t("download"), onClick: () => downloadBlob(blob, `${safeFileName(title)}.${blob.type.includes("mp4") ? "mp4" : "webm"}`) },
          ...(app.signedIn ? [{ label: t("saveToDrive"), onClick: () => void saveRecordingToDrive(entry) }] : []),
        ] });
        if (this.autoDrive && app.signedIn) void saveRecordingToDrive(entry);
      } catch {
        void sounds.play("error");
        toast(t("errSaveRecording"), "error");
      }
      void reason;
    })();
    return this.stopping;
  }
}

export async function recordingMenu(meeting, anchor) {
  const r = meeting.state.recording;
  if (r.status === "off") return startDialog(meeting);
  const owner = r.by === meeting.selfPid || meeting.isModerator;
  if (!owner) { toast(t("recordingBy", { name: r.byName }), "info"); return; }
  menu(anchor, [
    { heading: t("recordingBy", { name: r.by === meeting.selfPid ? t("you") : r.byName }) },
    r.status === "recording" ? { icon: "pause_circle", label: t("pauseRecording"), action: () => void control(meeting, "pause") } : { icon: "play_circle", label: t("resumeRecording"), action: () => void control(meeting, "resume") },
    { icon: "stop_circle", label: t("stopRecording"), danger: true, action: () => void stopRecording(meeting) },
  ], { label: t("recordingOptions") });
}
async function control(meeting, action) {
  try {
    await meeting.session.post("/recording", { action });
    if (meeting.recorder) { if (action === "pause") meeting.recorder.pause(); else meeting.recorder.resume(); }
  } catch (error) { meeting.errorToast(error, "errRecordingAction"); }
}
async function stopRecording(meeting) {
  if (meeting.recorder) await meeting.recorder.stop({ notifyServer: true });
  else { try { await meeting.session.post("/recording", { action: "stop" }); } catch (error) { meeting.errorToast(error, "errRecordingAction"); } }
}

async function startDialog(meeting) {
  if (meeting.state.settings.recording === "hosts" && !meeting.isModerator) { void sounds.play("error"); toast(t("errRecordingRestricted"), "error"); return; }
  if (!recordingSupported()) { toast(t("errRecordingUnsupported"), "error"); return; }
  let quality = "standard", toDrive = false;
  const drive = app.signedIn ? await driveAvailable() : "signedOut";
  const driveRow = el("label", { class: "mu-check" + (drive !== "available" ? " is-disabled" : "") }, (() => { const c = el("input", { type: "checkbox", disabled: drive !== "available" || undefined }); c.addEventListener("change", () => { toDrive = c.checked; }); return c; })(), t("alsoSaveToDrive"));
  const d = dialog({
    title: t("startRecordingTitle"), iconName: "radio_button_checked", size: "md",
    content: [
      el("ul", { class: "meet-info-list", role: "list" },
        el("li", {}, icon("campaign"), el("span", { text: t("recordingEveryoneTold") })),
        el("li", {}, icon("devices"), el("span", { text: t("recordingLocal") })),
        el("li", {}, icon("volume_off"), el("span", { text: t("recordingNoUiSounds") })),
        el("li", {}, icon("info"), el("span", { text: t("recordingNotE2ee") }))),
      field(t("recordingQuality"), select(t("recordingQuality"), [{ value: "low", label: t("quality_low") }, { value: "standard", label: t("quality_standard") }, { value: "high", label: t("quality_high") }], quality, v => { quality = v; })),
      driveRow,
      drive !== "available" ? el("p", { class: "mu-muted", text: t(drive === "signedOut" ? "driveSignInNeeded" : "driveUnavailable") }) : null,
    ],
    actions: [button(t("cancel"), () => d.close()), button(t("startRecording"), async () => {
      d.close();
      // The server confirms first, so everyone sees the recording indicator before capture starts.
      try { await meeting.session.post("/recording", { action: "start", quality }); }
      catch (error) { void sounds.play("error"); meeting.errorToast(error, error.code === "alreadyRecording" ? "errAlreadyRecording" : "errStartRecording"); return; }
      const recorder = new MeetingRecorder(meeting, quality);
      recorder.autoDrive = toDrive;
      try { recorder.start(); meeting.recorder = recorder; }
      catch {
        recorder.cleanup();
        await meeting.session.post("/recording", { action: "stop", failed: true }).catch(() => {});
        void sounds.play("error");
        toast(t("errStartRecording"), "error");
      }
    }, { primary: true, iconName: "radio_button_checked" })],
  });
}

export async function saveRecordingToDrive(entry) {
  const blob = await loadFile(`recording:${entry.id}`);
  if (!blob) { toast(t("errRecordingMissing"), "error"); return; }
  const status = await driveAvailable();
  if (status !== "available") { toast(t(status === "signedOut" ? "driveSignInNeeded" : "driveUnavailable"), "error"); return; }
  toast(t("savingToDrive"), "info");
  try {
    await uploadToDrive(blob, `${safeFileName(entry.title)}.${blob.type.includes("mp4") ? "mp4" : "webm"}`);
    toast(t("savedToDrive"), "success", { actions: [{ label: t("openDrive"), onClick: () => window.open("/drive/", "_blank", "noopener") }] });
  } catch (error) {
    toast(t(error.code === "storageFull" ? "errDriveFull" : "errSaveToDrive"), "error");
  }
}

// Deletes recordings on this device that are older than the retention setting.
export async function applyRetention() {
  const days = Number(preferences.get().privacy.recordingRetention);
  if (!days) return;
  const cutoff = Date.now() - days * 86400000;
  const list = local.get("recordings", []);
  const keep = [];
  for (const entry of list) { if (entry.endedAt < cutoff) await deleteFile(`recording:${entry.id}`); else keep.push(entry); }
  if (keep.length !== list.length) local.set("recordings", keep);
}

export async function showRecordingHistory() {
  await applyRetention();
  const localList = local.get("recordings", []);
  let remote = [];
  if (app.signedIn) { try { remote = (await api.recordings()).recordings; } catch { remote = []; } }
  const merged = [...localList.map(r => ({ ...r, onDevice: true })), ...remote.filter(r => !localList.some(l => l.id === r.id)).map(r => ({ ...r, onDevice: false }))].sort((a, b) => b.startedAt - a.startedAt);
  const listNode = el("div", { class: "meet-recordings" });
  function render() {
    listNode.replaceChildren(...(merged.length ? merged.map(r => el("div", { class: "mu-row meet-recording-row" },
      el("span", { class: "mu-icon-circle" }, icon("movie")),
      el("div", { class: "mu-row-info" }, el("span", { class: "mu-row-title", text: r.title }), el("span", { class: "mu-row-subtitle", text: [formatDuration(r.durationMs), formatBytes(r.sizeBytes), r.onDevice ? t("onThisDevice") : t("onAnotherDevice")].join(" · ") })),
      r.onDevice ? button(t("download"), async () => { const blob = await loadFile(`recording:${r.id}`); if (blob) downloadBlob(blob, `${safeFileName(r.title)}.${blob.type.includes("mp4") ? "mp4" : "webm"}`); else toast(t("errRecordingMissing"), "error"); }, { iconName: "download" }) : null,
      r.onDevice && app.signedIn ? button(t("saveToDrive"), () => void saveRecordingToDrive(r), { iconName: "add_to_drive" }) : null,
      button(t("delete"), async () => {
        if (!(await confirmDialog({ title: t("deleteRecordingTitle"), message: t("deleteRecordingText"), confirm: t("delete"), danger: true, iconName: "delete" }))) return;
        await deleteFile(`recording:${r.id}`);
        local.set("recordings", local.get("recordings", []).filter(x => x.id !== r.id));
        if (app.signedIn) await api.deleteRecording(r.id).catch(() => {});
        merged.splice(merged.indexOf(r), 1);
        render();
        toast(t("recordingDeleted"), "success");
      }, { iconName: "delete", danger: true }))) : [emptyState("videocam_off", t("noRecordings"), t("noRecordingsDetail"))]));
  }
  render();
  const d = dialog({ title: t("recordingHistory"), iconName: "video_library", size: "lg", content: [el("p", { class: "mu-muted", text: t("recordingHistoryNote") }), listNode], actions: [button(t("close"), () => d.close(), { primary: true })] });
}
